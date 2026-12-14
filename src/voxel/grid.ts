import { HP_PER_HIT, matDef } from './materials';

/** Edge length of one voxel in metres. */
export const VOXEL = 0.1;

/**
 * A dense box of voxels. Used both for the static world and for each falling chunk.
 * `ox/oy/oz` is the world cell this grid's (0,0,0) came from, so colour noise and
 * "did it move" checks stay stable after a piece breaks away.
 */
export class VoxelGrid {
  readonly mat: Uint8Array;
  readonly hp: Uint8Array;
  readonly tag: Uint8Array;
  /** Structural member id (wall, roof half…). Members hold together while standing and come apart once loose. */
  readonly part: Uint8Array;
  count = 0;

  /** Empty every cell. */
  clearAll(): void {
    this.mat.fill(0);
    this.hp.fill(0);
    this.tag.fill(0);
    this.part.fill(0);
    this.count = 0;
  }

  constructor(
    readonly sx: number,
    readonly sy: number,
    readonly sz: number,
    public ox = 0,
    public oy = 0,
    public oz = 0,
  ) {
    const n = sx * sy * sz;
    this.mat = new Uint8Array(n);
    this.hp = new Uint8Array(n);
    this.tag = new Uint8Array(n);
    this.part = new Uint8Array(n);
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.sx && y < this.sy && z < this.sz;
  }

  idx(x: number, y: number, z: number): number {
    return x + this.sx * (y + this.sy * z);
  }

  get(x: number, y: number, z: number): number {
    if (x < 0 || y < 0 || z < 0 || x >= this.sx || y >= this.sy || z >= this.sz) return 0;
    return this.mat[x + this.sx * (y + this.sy * z)];
  }

  set(x: number, y: number, z: number, m: number, tag = 0): void {
    if (!this.inBounds(x, y, z)) return;
    const i = this.idx(x, y, z);
    const had = this.mat[i] !== 0;
    this.mat[i] = m;
    this.tag[i] = m ? tag : 0;
    this.part[i] = 0;
    this.hp[i] = m ? Math.min(255, matDef(m).strength * HP_PER_HIT) : 0;
    if (had && !m) this.count--;
    else if (!had && m) this.count++;
  }

  clearAt(i: number): void {
    if (this.mat[i]) {
      this.mat[i] = 0;
      this.tag[i] = 0;
      this.hp[i] = 0;
      this.part[i] = 0;
      this.count--;
    }
  }

  /** Decode a flat index back to coordinates. */
  coords(i: number, out: [number, number, number]): [number, number, number] {
    const x = i % this.sx;
    const t = (i - x) / this.sx;
    const y = t % this.sy;
    out[0] = x;
    out[1] = y;
    out[2] = (t - y) / this.sy;
    return out;
  }
}

/** Cheap integer hash → [0,1). Used for per-voxel colour jitter and ragged breaks. */
export function hash3(x: number, y: number, z: number): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
