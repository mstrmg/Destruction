import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
} from 'three';
import { hash3 } from './noise';
import { B, Bk, CHUNK, CHUNKS, LOOK, N, NY, World } from './world';

/**
 * Turns the block grid into one mesh per 32×32-column chunk. Only faces next to air are
 * built, and each corner is darkened by the blocks around it (ambient occlusion baked into
 * vertex colours), which gives voxels their soft contact shadows.
 */

const isOpaque = (b: number) => b !== Bk.Air && b !== Bk.Flower;

// For each of the six face directions: axis, sign, and the two in-plane axes.
const DIRS = [
  { a: 0, s: 1 },
  { a: 0, s: -1 },
  { a: 1, s: 1 },
  { a: 1, s: -1 },
  { a: 2, s: 1 },
  { a: 2, s: -1 },
];
const AO_CURVE = [0.5, 0.68, 0.84, 1];

/** Material shared by every chunk: vertex colour, with roughness and metalness per vertex. */
export function makeVoxelMaterial(): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 pbr;\nvarying vec2 vPbr;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = pbr;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPbr;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vPbr.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vPbr.y;');
  };
  return m;
}

const tmp = new Color();

interface Buffers {
  pos: number[];
  nrm: number[];
  col: number[];
  pbr: number[];
  idx: number[];
}

const newBuffers = (): Buffers => ({ pos: [], nrm: [], col: [], pbr: [], idx: [] });

function toGeometry(b: Buffers, withPbr: boolean): BufferGeometry | null {
  if (b.idx.length === 0) return null;
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(b.pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Int8Array(b.nrm), 3, true));
  g.setAttribute('color', new BufferAttribute(new Uint8Array(b.col), 3, true));
  if (withPbr) g.setAttribute('pbr', new BufferAttribute(new Uint8Array(b.pbr), 2, true));
  const vcount = b.pos.length / 3;
  g.setIndex(vcount > 65535 ? new BufferAttribute(new Uint32Array(b.idx), 1) : new BufferAttribute(new Uint16Array(b.idx), 1));
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

/** Linear colours per block type, cached. */
const baseCol = new Map<number, Color>();
function colorOf(b: number): Color {
  let c = baseCol.get(b);
  if (!c) {
    c = new Color(LOOK[b]?.color ?? 0xff00ff);
    baseCol.set(b, c);
  }
  return c;
}

export class Terrain {
  readonly group = new Group();
  private meshes: (Mesh | null)[] = [];
  private glows: (Mesh | null)[] = [];
  private plants: (Mesh | null)[] = [];
  readonly material = makeVoxelMaterial();
  private glowMat = new MeshBasicMaterial({ vertexColors: true, color: new Color(4, 4, 4) });
  private plantMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.8 });

  constructor(private world: World) {}

  /** Build every chunk, yielding between them so a loading bar can move. */
  async buildAll(onProgress: (f: number) => void): Promise<void> {
    const total = CHUNKS * CHUNKS;
    for (let c = 0; c < total; c++) {
      this.rebuild(c);
      if (c % 4 === 3) {
        onProgress((c + 1) / total);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }

  /** Rebuild the chunks the world marked as changed. */
  flush(): void {
    for (const c of this.world.dirty) this.rebuild(c);
    this.world.dirty.clear();
  }

  rebuild(c: number): void {
    const ci = (c % CHUNKS) * CHUNK;
    const ck = Math.floor(c / CHUNKS) * CHUNK;
    const solid = newBuffers();
    const glow = newBuffers();
    const plant = newBuffers();
    const w = this.world;
    const blocks = w.blocks;

    for (let k = ck; k < ck + CHUNK; k++) {
      for (let i = ci; i < ci + CHUNK; i++) {
        const base = (i + k * N) * NY;
        for (let j = 0; j < NY; j++) {
          const b = blocks[base + j];
          if (b === Bk.Air) continue;
          if (b === Bk.Flower) {
            this.flower(plant, i, j, k);
            continue;
          }
          const look = LOOK[b];
          const out = look.glow ? glow : solid;
          for (let d = 0; d < 6; d++) {
            const { a, s } = DIRS[d];
            const ni = i + (a === 0 ? s : 0);
            const nj = j + (a === 1 ? s : 0);
            const nk = k + (a === 2 ? s : 0);
            if (nj < 0) continue;
            const nb = w.get(ni, nj, nk);
            if (isOpaque(nb)) continue;
            this.face(out, w, b, i, j, k, a, s, !look.glow);
          }
        }
      }
    }

    const old = this.meshes[c];
    if (old) {
      this.group.remove(old);
      old.geometry.dispose();
    }
    const og = this.glows[c];
    if (og) {
      this.group.remove(og);
      og.geometry.dispose();
    }
    const op = this.plants[c];
    if (op) {
      this.group.remove(op);
      op.geometry.dispose();
    }
    const g = toGeometry(solid, true);
    const mesh = g ? new Mesh(g, this.material) : null;
    if (mesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    this.meshes[c] = mesh;
    const gg = toGeometry(glow, false);
    const gm = gg ? new Mesh(gg, this.glowMat) : null;
    if (gm) this.group.add(gm);
    this.glows[c] = gm;
    const pg = toGeometry(plant, false);
    const pm = pg ? new Mesh(pg, this.plantMat) : null;
    if (pm) {
      pm.receiveShadow = true;
      this.group.add(pm);
    }
    this.plants[c] = pm;
  }

  private face(o: Buffers, w: World, b: number, i: number, j: number, k: number, a: number, s: number, ao: boolean): void {
    const u = (a + 1) % 3;
    const v = (a + 2) % 3;
    const p = [i, j, k];
    const look = LOOK[b];
    const jit = 1 + (hash3(i, j, k) - 0.5) * 2 * look.jitter;
    let c = colorOf(b);
    // Grass tops are greener than their sides, which show soil.
    if (b === Bk.Grass && !(a === 1 && s > 0)) c = tmp.copy(colorOf(Bk.Dirt)).lerp(colorOf(Bk.Grass), 0.35);
    // Light from above reads better than flat colour: tops brighter, bottoms darker.
    const shade = a === 1 ? (s > 0 ? 1 : 0.6) : 0.86;
    const start = o.pos.length / 3;
    const n = [0, 0, 0];
    n[a] = s;
    const corners = s > 0 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [0, 1], [1, 1], [1, 0]];
    const aoV: number[] = [];
    for (const [cu, cv] of corners) {
      const q = [p[0], p[1], p[2]];
      q[a] += s > 0 ? 1 : 0;
      q[u] += cu;
      q[v] += cv;
      o.pos.push((q[0] - N / 2) * B, q[1] * B, (q[2] - N / 2) * B);
      o.nrm.push(n[0] * 127, n[1] * 127, n[2] * 127);
      let occ = 3;
      if (ao) {
        const f = [p[0], p[1], p[2]];
        f[a] += s;
        const du = cu ? 1 : -1;
        const dv = cv ? 1 : -1;
        const s1 = [f[0], f[1], f[2]];
        s1[u] += du;
        const s2 = [f[0], f[1], f[2]];
        s2[v] += dv;
        const cc = [f[0], f[1], f[2]];
        cc[u] += du;
        cc[v] += dv;
        const o1 = isOpaque(w.get(s1[0], s1[1], s1[2])) ? 1 : 0;
        const o2 = isOpaque(w.get(s2[0], s2[1], s2[2])) ? 1 : 0;
        const o3 = isOpaque(w.get(cc[0], cc[1], cc[2])) ? 1 : 0;
        occ = o1 && o2 ? 0 : 3 - (o1 + o2 + o3);
      }
      aoV.push(occ);
      const l = AO_CURVE[occ] * shade * jit;
      o.col.push(
        Math.min(255, Math.round(c.r * l * 255)),
        Math.min(255, Math.round(c.g * l * 255)),
        Math.min(255, Math.round(c.b * l * 255)),
      );
      o.pbr.push(Math.round(look.rough * 255), Math.round(look.metal * 255));
    }
    // Split the quad along the diagonal that keeps AO gradients smooth.
    if (aoV[0] + aoV[2] > aoV[1] + aoV[3]) o.idx.push(start, start + 1, start + 2, start, start + 2, start + 3);
    else o.idx.push(start + 1, start + 2, start + 3, start + 1, start + 3, start);
  }

  /** A little crossed-quad flower. */
  private flower(o: Buffers, i: number, j: number, k: number): void {
    const x = (i - N / 2 + 0.5) * B;
    const y = j * B;
    const z = (k - N / 2 + 0.5) * B;
    const r = 0.18;
    const h = 0.32;
    const hue = hash3(i, j, k);
    const head = hue < 0.33 ? [230, 200, 70] : hue < 0.66 ? [220, 230, 240] : [190, 90, 170];
    for (const [dx, dz] of [
      [1, 1],
      [1, -1],
    ]) {
      const s = o.pos.length / 3;
      o.pos.push(x - dx * r, y, z - dz * r, x + dx * r, y, z + dz * r, x + dx * r, y + h, z + dz * r, x - dx * r, y + h, z - dz * r);
      for (let q = 0; q < 4; q++) o.nrm.push(0, 127, 0);
      o.col.push(12, 40, 9, 12, 40, 9, ...head.map((h) => Math.round(((h / 255) ** 2.2) * 255)), ...head.map((h) => Math.round(((h / 255) ** 2.2) * 255)));
      o.idx.push(s, s + 1, s + 2, s, s + 2, s + 3, s, s + 2, s + 1, s, s + 3, s + 2);
    }
  }
}

