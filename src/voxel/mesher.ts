import { BufferAttribute, BufferGeometry } from 'three';
import { VOXEL, VoxelGrid, hash3 } from './grid';
import { Mat, isTransparent, matColor, matDef } from './materials';

/**
 * Face-culled voxel mesher with baked per-vertex ambient occlusion.
 * Each visible face becomes a quad; faces are not merged so every voxel keeps its own
 * colour jitter, which gives the blocky look. Glass goes into a separate geometry so
 * it can use a transparent material.
 */

const AO_CURVE = [0.42, 0.62, 0.8, 1.0];

class Builder {
  pos = new Float32Array(1 << 16);
  nrm = new Float32Array(1 << 16);
  col = new Float32Array(1 << 16);
  pbr = new Float32Array(1 << 16);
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
    const ib = new Uint32Array(this.idx.length * 2);
    ib.set(this.idx);
    this.idx = ib;
  }

  ensure(verts: number): void {
    while ((this.nv + verts) * 3 > this.pos.length || this.ni + verts * 2 > this.idx.length) this.grow();
  }

  toGeometry(): BufferGeometry | null {
    if (this.nv === 0) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos.slice(0, this.nv * 3), 3));
    g.setAttribute('normal', new BufferAttribute(this.nrm.slice(0, this.nv * 3), 3));
    g.setAttribute('color', new BufferAttribute(this.col.slice(0, this.nv * 3), 3));
    g.setAttribute('pbr', new BufferAttribute(this.pbr.slice(0, this.nv * 3), 3));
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
  const p = [0, 0, 0];
  const q = [0, 0, 0];
  const aoVals = new Int8Array(4);

  // Solid and not see-through (casts ambient occlusion, hides faces).
  const opaqueAt = (x: number, y: number, z: number): number => {
    if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return 0;
    const m = mat[x + sx * (y + sy * z)];
    return m !== 0 && m !== Mat.Glass ? 1 : 0;
  };

  for (let z = z0; z < z1; z++) {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const m = mat[x + sx * (y + sy * z)];
        if (m === 0) continue;
        const glass = isTransparent(m);
        const def = matDef(m);
        const base = matColor(m);
        // Colour jitter. Wood gets plank-level variation (20 cm boards) plus per-voxel grain.
        const wx = x + ox,
          wy = y + oy,
          wz = z + oz;
        let jitter = (hash3(wx, wy, wz) - 0.5) * 2 * def.noise;
        if (m === Mat.Wood || m === Mat.WhiteWood || m === Mat.Timber) {
          jitter = jitter * 0.5 + (hash3(wy >> 1, (wx + wz) >> 4, 7) - 0.5) * 0.18;
        }
        const bright = 1 + jitter;
        const b = glass ? glassB : opaqueB;
        const br = base.r,
          bg = base.g,
          bb = base.b;
        const rough = def.roughness,
          metal = def.metalness,
          coat = def.clearcoat;

        for (let f = 0; f < 6; f++) {
          const a = FACES[f][0];
          const s = FACES[f][1];
          p[0] = x;
          p[1] = y;
          p[2] = z;
          p[a] += s;
          const px = p[0],
            py = p[1],
            pz = p[2];
          const nm = px < 0 || py < 0 || pz < 0 || px >= sx || py >= sy || pz >= sz ? 0 : mat[px + sx * (py + sy * pz)];
          if (glass) {
            if (nm !== 0) continue;
          } else if (nm !== 0 && nm !== Mat.Glass) continue;

          const u = a === 2 ? 0 : a + 1;
          const v = a === 0 ? 2 : a - 1;
          b.ensure(4);
          const vi = b.nv;
          const nx = a === 0 ? s : 0,
            ny = a === 1 ? s : 0,
            nz = a === 2 ? s : 0;
          for (let c = 0; c < 4; c++) {
            const corner = CORNERS[s > 0 ? c : 3 - c];
            const cu = corner[0];
            const cv = corner[1];
            q[0] = x;
            q[1] = y;
            q[2] = z;
            if (s > 0) q[a] += 1;
            q[u] += cu;
            q[v] += cv;
            const o = (vi + c) * 3;
            b.pos[o] = q[0] * VOXEL;
            b.pos[o + 1] = q[1] * VOXEL;
            b.pos[o + 2] = q[2] * VOXEL;
            b.nrm[o] = nx;
            b.nrm[o + 1] = ny;
            b.nrm[o + 2] = nz;
            // Ambient occlusion from the three cells around this corner on the outside layer.
            let ao = 3;
            if (!glass) {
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
            aoVals[c] = ao;
            const shade = bright * AO_CURVE[ao];
            b.col[o] = br * shade;
            b.col[o + 1] = bg * shade;
            b.col[o + 2] = bb * shade;
            b.pbr[o] = rough;
            b.pbr[o + 1] = metal;
            b.pbr[o + 2] = coat;
          }
          b.nv += 4;
          // Flip the quad's diagonal so AO interpolates without a visible crease.
          const ix = b.idx;
          let k = b.ni;
          if (aoVals[0] + aoVals[2] > aoVals[1] + aoVals[3]) {
            ix[k++] = vi;
            ix[k++] = vi + 1;
            ix[k++] = vi + 2;
            ix[k++] = vi;
            ix[k++] = vi + 2;
            ix[k++] = vi + 3;
          } else {
            ix[k++] = vi;
            ix[k++] = vi + 1;
            ix[k++] = vi + 3;
            ix[k++] = vi + 1;
            ix[k++] = vi + 2;
            ix[k++] = vi + 3;
          }
          b.ni = k;
        }
      }
    }
  }
  return { opaque: opaqueB.toGeometry(), glass: glassB.toGeometry() };
}

export function meshGrid(grid: VoxelGrid): MeshResult {
  return meshRegion(grid, 0, 0, 0, grid.sx, grid.sy, grid.sz);
}
