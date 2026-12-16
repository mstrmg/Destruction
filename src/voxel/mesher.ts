import { BufferAttribute, BufferGeometry } from 'three';
import { VOXEL, VoxelGrid, hash3 } from './grid';
import { Mat, isTransparent, matColor, matDef } from './materials';

/**
 * Face-culled voxel mesher with baked per-vertex ambient occlusion.
 * Opaque faces that are fully lit (no corner occlusion) and share a material are merged
 * into larger quads, which cuts the triangle count several times over. The per-voxel
 * colour jitter that gives the blocky look is then worked out in the shader from each
 * pixel's voxel cell (see voxelMaterial.ts), so merged faces still look like separate
 * blocks. Glass goes into a separate geometry so it can use a transparent material.
 */
/** Overlap at quad edges, in voxels. */
const SEAM = 0.012;
const AO_CURVE = [0.42, 0.62, 0.8, 1.0];

class Builder {
  pos = new Float32Array(1 << 16);
  nrm = new Float32Array(1 << 16);
  col = new Float32Array(1 << 16);
  pbr = new Float32Array(1 << 16);
  vox = new Float32Array((1 << 16) * 4 / 3 + 4);
  idx = new Uint32Array(1 << 15);
  nv = 0;
  ni = 0;

  reset(): void {
    this.nv = 0;
    this.ni = 0;
  }

  private grow(): void {
    const g = (a: Float32Array) => {
      const b = new Float32Array(a.length * 2);
      b.set(a);
      return b;
    };
    this.pos = g(this.pos);
    this.nrm = g(this.nrm);
    this.col = g(this.col);
    this.pbr = g(this.pbr);
    this.vox = g(this.vox);
    const ib = new Uint32Array(this.idx.length * 2);
    ib.set(this.idx);
    this.idx = ib;
  }

  ensure(verts: number): void {
    while ((this.nv + verts) * 4 > this.vox.length || (this.nv + verts) * 3 > this.pos.length || this.ni + verts * 2 > this.idx.length) this.grow();
  }

  toGeometry(): BufferGeometry | null {
    if (this.nv === 0) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos.slice(0, this.nv * 3), 3));
    g.setAttribute('normal', new BufferAttribute(this.nrm.slice(0, this.nv * 3), 3));
    g.setAttribute('color', new BufferAttribute(this.col.slice(0, this.nv * 3), 3));
    g.setAttribute('pbr', new BufferAttribute(this.pbr.slice(0, this.nv * 3), 3));
    g.setAttribute('vox', new BufferAttribute(this.vox.slice(0, this.nv * 4), 4));
    g.setIndex(new BufferAttribute(this.idx.slice(0, this.ni), 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

const opaqueB = new Builder();
const glassB = new Builder();

// For each of the 6 faces: axis, sign.
const FACES: [number, number][] = [
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [2, 1],
  [2, -1],
];
const CORNERS = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

export interface MeshResult {
  opaque: BufferGeometry | null;
  glass: BufferGeometry | null;
}

/**
 * Mesh the cells [x0,x1)×[y0,y1)×[z0,z1) of `grid`. Positions are in metres relative to
 * the grid's own (0,0,0) corner.
 */
/** Colour jitter amount for a material; negative marks wood (plank-level variation too). */
function jitterCode(m: number): number {
  const n = matDef(m).noise;
  return m === Mat.Wood || m === Mat.WhiteWood || m === Mat.Timber ? -Math.max(n, 0.001) : n;
}

/** The same jitter the shader adds, for glass (which is not merged and keeps baked colour). */
function bakedJitter(m: number, wx: number, wy: number, wz: number): number {
  const code = jitterCode(m);
  let j = (hash3(wx, wy, wz) - 0.5) * 2 * Math.abs(code);
  if (code < 0) j = j * 0.5 + (hash3(wy >> 1, (wx + wz) >> 4, 7) - 0.5) * 0.18;
  return 1 + j;
}

const mask = new Int32Array(6 * 16 * 16 * 16);

/**
 * Mesh the cells [x0,x1)×[y0,y1)×[z0,z1) of `grid`. Positions are in metres relative to
 * the grid's own (0,0,0) corner.
 */
export function meshRegion(
  grid: VoxelGrid,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
): MeshResult {
  opaqueB.reset();
  glassB.reset();
  const { ox, oy, oz, sx, sy, sz } = grid;
  const mat = grid.mat;
  const lo = [x0, y0, z0];
  const hi = [x1, y1, z1];
  const c = [0, 0, 0];
  const q = [0, 0, 0];
  const ao4 = [0, 0, 0, 0];

  const at = (x: number, y: number, z: number): number =>
    x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz ? 0 : mat[x + sx * (y + sy * z)];
  // Solid and not see-through (casts ambient occlusion, hides faces).
  const opaqueAt = (x: number, y: number, z: number): number => {
    const m = at(x, y, z);
    return m !== 0 && m !== Mat.Glass ? 1 : 0;
  };

  /** Write one quad. `cols` holds 4 corner colours (r,g,b each) in corner order. */
  const quad = (
    b: Builder,
    a: number,
    s: number,
    layer: number,
    u0: number,
    v0: number,
    w: number,
    h: number,
    m: number,
    cols: number[],
    ao: number[],
  ): void => {
    const u = a === 2 ? 0 : a + 1;
    const v = a === 0 ? 2 : a - 1;
    const def = matDef(m);
    const code = jitterCode(m);
    b.ensure(4);
    const vi = b.nv;
    for (let k = 0; k < 4; k++) {
      const corner = CORNERS[s > 0 ? k : 3 - k];
      q[a] = layer + (s > 0 ? 1 : 0);
      // Opaque quads reach a hair past their edges so merged faces never leave pinhole
      // cracks where they meet smaller ones (T-junctions); the overlap is coplanar.
      q[u] = u0 + corner[0] * w + (b === glassB ? 0 : corner[0] ? SEAM : -SEAM);
      q[v] = v0 + corner[1] * h + (b === glassB ? 0 : corner[1] ? SEAM : -SEAM);
      const o = (vi + k) * 3;
      b.pos[o] = q[0] * VOXEL;
      b.pos[o + 1] = q[1] * VOXEL;
      b.pos[o + 2] = q[2] * VOXEL;
      b.nrm[o] = a === 0 ? s : 0;
      b.nrm[o + 1] = a === 1 ? s : 0;
      b.nrm[o + 2] = a === 2 ? s : 0;
      const ci = (s > 0 ? k : 3 - k) * 3;
      b.col[o] = cols[ci];
      b.col[o + 1] = cols[ci + 1];
      b.col[o + 2] = cols[ci + 2];
      b.pbr[o] = def.roughness;
      b.pbr[o + 1] = def.metalness;
      b.pbr[o + 2] = def.clearcoat;
      const o4 = (vi + k) * 4;
      b.vox[o4] = ox;
      b.vox[o4 + 1] = oy;
      b.vox[o4 + 2] = oz;
      b.vox[o4 + 3] = b === glassB ? 0 : code;
      ao4[k] = ao[s > 0 ? k : 3 - k];
    }
    b.nv += 4;
    // Flip the quad's diagonal so AO interpolates without a visible crease.
    const ix = b.idx;
    let n = b.ni;
    if (ao4[0] + ao4[2] > ao4[1] + ao4[3]) {
      ix[n++] = vi; ix[n++] = vi + 1; ix[n++] = vi + 2;
      ix[n++] = vi; ix[n++] = vi + 2; ix[n++] = vi + 3;
    } else {
      ix[n++] = vi; ix[n++] = vi + 1; ix[n++] = vi + 3;
      ix[n++] = vi + 1; ix[n++] = vi + 2; ix[n++] = vi + 3;
    }
    b.ni = n;
  };

  const cols = new Array<number>(12).fill(0);
  const aoList = [3, 3, 3, 3];
  // Pass 1: walk the cells once. Faces with occluded corners (and glass) are written
  // straight away; fully lit faces are marked per direction for merging in pass 2.
  const nx = x1 - x0,
    ny = y1 - y0,
    nz = z1 - z0;
  const N = nx * ny * nz;
  const msk = 6 * N <= mask.length ? mask : new Int32Array(6 * N);
  msk.fill(0, 0, 6 * N);
  const lidx = (x: number, y: number, z: number) => x - x0 + nx * (y - y0 + ny * (z - z0));
  for (let z = z0; z < z1; z++) {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const m = mat[x + sx * (y + sy * z)];
        if (m === 0) continue;
        const glass = isTransparent(m);
        let base: { r: number; g: number; b: number } | null = null;
        for (let f = 0; f < 6; f++) {
          const a = FACES[f][0];
          const s = FACES[f][1];
          const px = a === 0 ? x + s : x,
            py = a === 1 ? y + s : y,
            pz = a === 2 ? z + s : z;
          const nm = at(px, py, pz);
          if (glass ? nm !== 0 : nm !== 0 && nm !== Mat.Glass) continue;
          const u = a === 2 ? 0 : a + 1;
          const v = a === 0 ? 2 : a - 1;
          let lit = true;
          for (let k = 0; k < 4; k++) {
            let ao = 3;
            if (!glass) {
              const cu = CORNERS[k][0],
                cv = CORNERS[k][1];
              q[0] = px;
              q[1] = py;
              q[2] = pz;
              q[u] += cu ? 1 : -1;
              const s1 = opaqueAt(q[0], q[1], q[2]);
              q[v] += cv ? 1 : -1;
              const cc = opaqueAt(q[0], q[1], q[2]);
              q[u] = u === 0 ? px : u === 1 ? py : pz;
              const s2 = opaqueAt(q[0], q[1], q[2]);
              ao = s1 && s2 ? 0 : 3 - (s1 + s2 + cc);
            }
            aoList[k] = ao;
            if (ao !== 3) lit = false;
          }
          if (!glass && lit) {
            msk[f * N + lidx(x, y, z)] = m;
            continue;
          }
          base ??= matColor(m);
          const bright = glass ? bakedJitter(m, x + ox, y + oy, z + oz) : 1;
          for (let k = 0; k < 4; k++) {
            const sh = bright * AO_CURVE[aoList[k]];
            cols[k * 3] = base.r * sh;
            cols[k * 3 + 1] = base.g * sh;
            cols[k * 3 + 2] = base.b * sh;
          }
          c[0] = x;
          c[1] = y;
          c[2] = z;
          quad(glass ? glassB : opaqueB, a, s, c[a], c[u], c[v], 1, 1, m, cols, aoList);
        }
      }
    }
  }
  // Pass 2: merge the fully lit faces of each layer into rectangles of one material.
  const stride = [1, nx, nx * ny];
  for (let f = 0; f < 6; f++) {
    const a = FACES[f][0];
    const s = FACES[f][1];
    const u = a === 2 ? 0 : a + 1;
    const v = a === 0 ? 2 : a - 1;
    const nu = hi[u] - lo[u],
      nv = hi[v] - lo[v];
    const su = stride[u],
      sv = stride[v];
    for (let layer = 0; layer < hi[a] - lo[a]; layer++) {
      const L = f * N + layer * stride[a];
      for (let jv = 0; jv < nv; jv++) {
        for (let iu = 0; iu < nu; ) {
          const m = msk[L + iu * su + jv * sv];
          if (!m) {
            iu++;
            continue;
          }
          let w = 1;
          while (iu + w < nu && msk[L + (iu + w) * su + jv * sv] === m) w++;
          let h = 1;
          grow: while (jv + h < nv) {
            for (let k = 0; k < w; k++) if (msk[L + (iu + k) * su + (jv + h) * sv] !== m) break grow;
            h++;
          }
          for (let dv = 0; dv < h; dv++) for (let k = 0; k < w; k++) msk[L + (iu + k) * su + (jv + dv) * sv] = 0;
          const base = matColor(m);
          for (let k = 0; k < 4; k++) {
            cols[k * 3] = base.r;
            cols[k * 3 + 1] = base.g;
            cols[k * 3 + 2] = base.b;
          }
          aoList[0] = aoList[1] = aoList[2] = aoList[3] = 3;
          quad(opaqueB, a, s, lo[a] + layer, lo[u] + iu, lo[v] + jv, w, h, m, cols, aoList);
          iu += w;
        }
      }
    }
  }
  return { opaque: opaqueB.toGeometry(), glass: glassB.toGeometry() };
}

export function meshGrid(grid: VoxelGrid): MeshResult {
  return meshRegion(grid, 0, 0, 0, grid.sx, grid.sy, grid.sz);
}
