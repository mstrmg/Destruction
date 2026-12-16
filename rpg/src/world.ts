import { fbm, hash2, mulberry, segDist, smoothstep } from './noise';

/** Edge of one block in metres. */
export const B = 0.5;
/** Columns along x and z. */
export const N = 256;
/** Blocks of height. */
export const NY = 72;
/** Height of the sea surface in metres. */
export const SEA = 2.4;
/** The player can't walk further than this from the island's middle. */
export const WORLD_RADIUS = 61;

export const enum Bk {
  Air = 0,
  Grass,
  Dirt,
  Stone,
  Sand,
  Path,
  Log,
  Leaves,
  Planks,
  Roof,
  Cobble,
  Iron,
  Gloam,
  Lantern,
  GloamGlow,
  Brass,
  DarkPlank,
  Moss,
  Flower,
}

export interface BlockLook {
  color: number;
  rough: number;
  metal: number;
  /** Drawn unlit and bright, so bloom picks it up. */
  glow?: boolean;
  /** How much each block's shade may wander, for a hand-made look. */
  jitter: number;
}

export const LOOK: Record<number, BlockLook> = {
  [Bk.Grass]: { color: 0x5f8c3b, rough: 0.86, metal: 0, jitter: 0.09 },
  [Bk.Dirt]: { color: 0x7a593b, rough: 0.95, metal: 0, jitter: 0.08 },
  [Bk.Stone]: { color: 0x8c8b86, rough: 0.78, metal: 0, jitter: 0.1 },
  [Bk.Sand]: { color: 0xd9c89c, rough: 0.92, metal: 0, jitter: 0.05 },
  [Bk.Path]: { color: 0x9e8667, rough: 0.96, metal: 0, jitter: 0.1 },
  [Bk.Log]: { color: 0x5b3f27, rough: 0.82, metal: 0, jitter: 0.06 },
  [Bk.Leaves]: { color: 0x3d6b2b, rough: 0.7, metal: 0, jitter: 0.14 },
  [Bk.Planks]: { color: 0xa47b4d, rough: 0.68, metal: 0, jitter: 0.07 },
  [Bk.Roof]: { color: 0x8d3a2b, rough: 0.5, metal: 0, jitter: 0.08 },
  [Bk.Cobble]: { color: 0x76726b, rough: 0.72, metal: 0, jitter: 0.12 },
  [Bk.Iron]: { color: 0x3b3936, rough: 0.34, metal: 0.9, jitter: 0.05 },
  [Bk.Gloam]: { color: 0x2e1846, rough: 0.16, metal: 0.2, jitter: 0.1 },
  [Bk.Lantern]: { color: 0xffc46a, rough: 1, metal: 0, glow: true, jitter: 0 },
  [Bk.GloamGlow]: { color: 0xa65cff, rough: 1, metal: 0, glow: true, jitter: 0.1 },
  [Bk.Brass]: { color: 0xc9a24a, rough: 0.28, metal: 1, jitter: 0.04 },
  [Bk.DarkPlank]: { color: 0x6a4a2e, rough: 0.7, metal: 0, jitter: 0.06 },
  [Bk.Moss]: { color: 0x58703f, rough: 0.85, metal: 0, jitter: 0.12 },
  [Bk.Flower]: { color: 0xd8c14a, rough: 0.8, metal: 0, jitter: 0.25 },
};

export interface Landmark {
  id: 'east' | 'west' | 'north';
  name: string;
  x: number;
  z: number;
  /** World position of the brazier's bowl, where the flame sits. */
  flame: { x: number; y: number; z: number };
}

export interface LightSpot {
  x: number;
  y: number;
  z: number;
}

/** The island: a dense block grid plus the places the story needs. */
export class World {
  readonly blocks = new Uint8Array(N * N * NY);
  readonly beacons: Landmark[] = [];
  readonly lanterns: LightSpot[] = [];
  /** Gloam crystal blocks, grouped by the beacon whose light clears them. */
  readonly gloamCells = new Map<string, number[]>();
  /** Chunks touched since the last remesh. */
  readonly dirty = new Set<number>();
  readonly village = { x: 0, z: 36 };
  readonly spawn = { x: 0, z: 30 };
  readonly keeper = { x: 2.6, z: 32.6 };
  readonly trader = { x: 1.2, z: 42.5 };
  private heights = new Float32Array(N * N);

  constructor() {
    this.generate();
  }

  // ---- grid access -------------------------------------------------------------------------

  idx(i: number, j: number, k: number): number {
    return (i + k * N) * NY + j;
  }

  get(i: number, j: number, k: number): number {
    if (i < 0 || k < 0 || i >= N || k >= N || j >= NY) return Bk.Air;
    if (j < 0) return Bk.Stone;
    return this.blocks[(i + k * N) * NY + j];
  }

  set(i: number, j: number, k: number, b: number): void {
    if (i < 0 || k < 0 || i >= N || k >= N || j < 0 || j >= NY) return;
    this.blocks[(i + k * N) * NY + j] = b;
    this.dirty.add(chunkOf(i, k));
    // Faces on a chunk edge belong to the neighbour as well.
    if (i % CHUNK === 0 && i > 0) this.dirty.add(chunkOf(i - 1, k));
    if (i % CHUNK === CHUNK - 1 && i < N - 1) this.dirty.add(chunkOf(i + 1, k));
    if (k % CHUNK === 0 && k > 0) this.dirty.add(chunkOf(i, k - 1));
    if (k % CHUNK === CHUNK - 1 && k < N - 1) this.dirty.add(chunkOf(i, k + 1));
  }

  /** World metres → block index. */
  static toI(x: number): number {
    return Math.floor(x / B + N / 2);
  }
  static toJ(y: number): number {
    return Math.floor(y / B);
  }

  solidAt(x: number, y: number, z: number): boolean {
    const b = this.get(World.toI(x), World.toJ(y), World.toI(z));
    return b !== Bk.Air && b !== Bk.Flower;
  }

  /** Height (m) of the top of the highest solid block at or below `y`. */
  groundBelow(x: number, z: number, y = NY * B): number {
    const i = World.toI(x);
    const k = World.toI(z);
    if (i < 0 || k < 0 || i >= N || k >= N) return 0;
    let j = Math.min(NY - 1, World.toJ(y));
    const base = (i + k * N) * NY;
    for (; j >= 0; j--) {
      const b = this.blocks[base + j];
      if (b !== Bk.Air && b !== Bk.Flower) return (j + 1) * B;
    }
    return 0;
  }

  /** Smooth terrain height (m) before blocks were placed; used for placing things. */
  terrainHeight(x: number, z: number): number {
    const i = Math.max(0, Math.min(N - 1, World.toI(x)));
    const k = Math.max(0, Math.min(N - 1, World.toI(z)));
    return this.heights[i + k * N];
  }

  // ---- generation --------------------------------------------------------------------------

  private generate(): void {
    const V = this.village;
    const E = { x: 40, z: 2 };
    const W = { x: -40, z: -6 };
    const NB = { x: 2, z: -40 };
    const flats = [
      { x: V.x, z: V.z, r: 15, h: 4.5 },
      { x: E.x, z: E.z, r: 6, h: 6 },
      { x: W.x, z: W.z, r: 8, h: 5.5 },
      { x: NB.x, z: NB.z, r: 6, h: 15.5 },
    ];
    const paths: [number, number, number, number][] = [
      [V.x, V.z - 4, 18, 22],
      [18, 22, E.x - 4, E.z + 3],
      [V.x - 3, V.z - 4, -20, 18],
      [-20, 18, W.x + 5, W.z + 5],
      [V.x + 1, V.z - 6, 4, 8],
      [4, 8, -2, -16],
      [-2, -16, NB.x, NB.z + 5],
      // Out along the jetty.
      [V.x + 2, V.z + 4, V.x + 4, V.z + 13],
    ];
    const pathDist = (x: number, z: number) => {
      let d = 1e9;
      for (const p of paths) d = Math.min(d, segDist(x, z, p[0], p[1], p[2], p[3]));
      return d;
    };

    // Heights.
    for (let k = 0; k < N; k++) {
      for (let i = 0; i < N; i++) {
        const x = (i - N / 2 + 0.5) * B;
        const z = (k - N / 2 + 0.5) * B;
        const r = Math.hypot(x, z * 1.05) / 57 + (fbm(x * 0.035, z * 0.035, 3, 5) - 0.5) * 0.32;
        const land = smoothstep(1.02, 0.78, r);
        let h = 3.6 + fbm(x * 0.045, z * 0.045, 4, 1) * 6.5;
        // The northern hill.
        const dn = Math.hypot(x - NB.x, z - NB.z);
        h += 11 * Math.exp(-(dn * dn) / (2 * 15 * 15));
        // Low cliffs and bumps in the west woods.
        h += smoothstep(-10, -35, x) * fbm(x * 0.1, z * 0.1, 2, 9) * 2.5;
        for (const f of flats) {
          const d = Math.hypot(x - f.x, z - f.z);
          h = h + (f.h - h) * smoothstep(f.r + 7, f.r, d);
        }
        // Paths are a touch smoother than the ground around them.
        const pd = pathDist(x, z);
        if (pd < 3) h = h * 0.75 + Math.round(h / B) * B * 0.25;
        h = 0.6 + (h - 0.6) * land;
        this.heights[i + k * N] = h;
      }
    }

    // Columns.
    for (let k = 0; k < N; k++) {
      for (let i = 0; i < N; i++) {
        const x = (i - N / 2 + 0.5) * B;
        const z = (k - N / 2 + 0.5) * B;
        const h = this.heights[i + k * N];
        const top = Math.max(1, Math.round(h / B));
        const slope = Math.max(
          Math.abs(this.heights[Math.min(N - 1, i + 1) + k * N] - this.heights[Math.max(0, i - 1) + k * N]),
          Math.abs(this.heights[i + Math.min(N - 1, k + 1) * N] - this.heights[i + Math.max(0, k - 1) * N]),
        );
        const beach = h < SEA + 0.9;
        const rocky = slope > 1.2 || (h > 13.5 && hash2(i, k, 4) < 0.35 + (h - 13.5) * 0.15);
        const onPath = pathDist(x, z) < 1.1 + fbm(x * 0.4, z * 0.4, 2, 3) * 0.6 && !beach;
        const base = (i + k * N) * NY;
        for (let j = 0; j < top && j < NY; j++) {
          const depth = top - 1 - j;
          let b: number;
          if (depth === 0) b = beach ? Bk.Sand : rocky ? Bk.Stone : onPath ? Bk.Path : Bk.Grass;
          else if (depth < 3) b = beach ? Bk.Sand : rocky ? Bk.Stone : Bk.Dirt;
          else b = Bk.Stone;
          this.blocks[base + j] = b;
        }
        // Wildflowers on open grass.
        if (!beach && !rocky && !onPath && top < NY - 1 && hash2(i, k, 8) < 0.012) this.blocks[base + top] = Bk.Flower;
      }
    }

    this.buildVillage();
    this.buildBeacon('east', 'Meadow Beacon', E.x, E.z);
    this.buildBeacon('west', 'Ruin Beacon', W.x, W.z);
    this.buildBeacon('north', 'Summit Beacon', NB.x, NB.z);
    this.buildRuins(W.x, W.z);
    this.plantTrees(pathDist, flats);
    this.scatterRocks(pathDist, flats);
    this.dirty.clear();
  }

  /** Place a block at world metres. */
  private put(x: number, y: number, z: number, b: number): void {
    const i = World.toI(x);
    const j = World.toJ(y);
    const k = World.toI(z);
    if (i < 0 || k < 0 || i >= N || k >= N || j < 0 || j >= NY) return;
    this.blocks[this.idx(i, j, k)] = b;
  }

  private putI(i: number, j: number, k: number, b: number): void {
    if (i < 0 || k < 0 || i >= N || k >= N || j < 0 || j >= NY) return;
    this.blocks[this.idx(i, j, k)] = b;
  }

  private topJ(i: number, k: number): number {
    const base = this.idx(i, 0, k);
    for (let j = NY - 1; j >= 0; j--) {
      const b = this.blocks[base + j];
      if (b !== Bk.Air && b !== Bk.Flower) return j;
    }
    return -1;
  }

  private clearAbove(i: number, j: number, k: number): void {
    for (let y = j; y < NY; y++) this.putI(i, y, k, Bk.Air);
  }

  private buildVillage(): void {
    const V = this.village;
    const floorJ = World.toJ(4.5);
    // A cobbled square.
    for (let dz = -10; dz <= 10; dz += B) {
      for (let dx = -10; dx <= 10; dx += B) {
        const d = Math.hypot(dx, dz);
        if (d > 6 + fbm(dx, dz, 2, 2) * 1.5) continue;
        const i = World.toI(V.x + dx);
        const k = World.toI(V.z + dz);
        this.putI(i, floorJ - 1, k, hash2(i, k, 2) < 0.2 ? Bk.Stone : Bk.Cobble);
        this.clearAbove(i, floorJ, k);
      }
    }
    // A well in the middle.
    const wi = World.toI(V.x);
    const wk = World.toI(V.z);
    for (let a = -2; a <= 2; a++)
      for (let b = -2; b <= 2; b++) {
        const edge = Math.abs(a) === 2 || Math.abs(b) === 2;
        if (Math.abs(a) === 2 && Math.abs(b) === 2) continue;
        if (edge) {
          this.putI(wi + a, floorJ, wk + b, Bk.Cobble);
          this.putI(wi + a, floorJ + 1, wk + b, Bk.Cobble);
        } else this.putI(wi + a, floorJ - 1, wk + b, Bk.Iron);
      }
    for (const [a, b] of [
      [-2, 0],
      [2, 0],
    ]) {
      for (let y = 2; y < 5; y++) this.putI(wi + a, floorJ + y, wk + b, Bk.Log);
    }
    for (let a = -2; a <= 2; a++) this.putI(wi + a, floorJ + 5, wk, Bk.DarkPlank);

    this.house(V.x - 9, V.z - 4, 12, 10, 'east');
    this.house(V.x + 9, V.z - 5, 10, 12, 'west');
    this.house(V.x - 8, V.z + 8, 10, 9, 'north');
    this.house(V.x + 10, V.z + 7, 9, 8, 'west');

    for (const [x, z] of [
      [V.x - 4, V.z - 5],
      [V.x + 4, V.z - 5],
      [V.x - 4, V.z + 5],
      [V.x + 4, V.z + 5],
      [18, 22],
      [-20, 18],
      [4, 8],
    ]) {
      this.lanternPost(x, z);
    }
    // A wooden jetty out over the water.
    for (let dz = 6; dz < 20; dz += B) {
      for (let dx = 2.5; dx < 5; dx += B) {
        const x = V.x + dx;
        const z = V.z + dz;
        const i = World.toI(x);
        const k = World.toI(z);
        const deck = World.toJ(SEA + 0.6);
        if (this.topJ(i, k) >= deck) continue;
        this.putI(i, deck, k, Bk.Planks);
        const post = (Math.abs(dx - 2.5) < 0.1 || Math.abs(dx - 4.5) < 0.1) && Math.round(dz / B) % 6 === 0;
        if (post) for (let j = deck - 1; j >= 0 && this.get(i, j, k) === Bk.Air; j--) this.putI(i, j, k, Bk.Log);
      }
    }
  }

  /** A timber house with a pitched roof; `door` says which side faces the square. */
  private house(cx: number, cz: number, w: number, d: number, door: 'east' | 'west' | 'north' | 'south'): void {
    const i0 = World.toI(cx - w / 2);
    const k0 = World.toI(cz - d / 2);
    const wi = Math.round(w / B);
    const dk = Math.round(d / B);
    let floor = 0;
    for (let a = 0; a < wi; a++) for (let b = 0; b < dk; b++) floor = Math.max(floor, this.topJ(i0 + a, k0 + b) + 1);
    const wallH = 7;
    for (let a = 0; a < wi; a++) {
      for (let b = 0; b < dk; b++) {
        const i = i0 + a;
        const k = k0 + b;
        // Foundation down to the ground.
        for (let j = floor - 1; j >= 0 && (this.get(i, j, k) === Bk.Air || this.get(i, j, k) === Bk.Flower || j === floor - 1); j--)
          this.putI(i, j, k, Bk.Cobble);
        this.clearAbove(i, floor, k);
        this.putI(i, floor - 1, k, a === 0 || b === 0 || a === wi - 1 || b === dk - 1 ? Bk.Cobble : Bk.DarkPlank);
        const edgeA = a === 0 || a === wi - 1;
        const edgeB = b === 0 || b === dk - 1;
        if (!edgeA && !edgeB) continue;
        const corner = edgeA && edgeB;
        for (let y = 0; y < wallH; y++) {
          let blk = corner ? Bk.Log : y === 0 ? Bk.Cobble : Bk.Planks;
          // Door, 2 wide and 4 high, in the middle of one side.
          const midA = Math.abs(a - wi / 2 + 0.5) < 1.1;
          const midB = Math.abs(b - dk / 2 + 0.5) < 1.1;
          const isDoor =
            y < 5 &&
            ((door === 'east' && a === wi - 1 && midB) ||
              (door === 'west' && a === 0 && midB) ||
              (door === 'north' && b === 0 && midA) ||
              (door === 'south' && b === dk - 1 && midA));
          if (isDoor) blk = Bk.Air;
          // Windows.
          const winRow = y === 3 || y === 4;
          const winA = !edgeB ? false : (a % 6 === 3 || a % 6 === 4) && a > 1 && a < wi - 2;
          const winB = !edgeA ? false : (b % 6 === 3 || b % 6 === 4) && b > 1 && b < dk - 2;
          if (!isDoor && winRow && (winA || winB) && !corner) blk = Bk.Air;
          if (y === wallH - 1 && !corner) blk = Bk.DarkPlank;
          this.putI(i, floor + y, k, blk);
        }
      }
    }
    // Gable roof along the longer side, overhanging by a block.
    const alongX = wi >= dk;
    const span = alongX ? dk : wi;
    const half = Math.ceil(span / 2) + 1;
    for (let a = -1; a <= wi; a++) {
      for (let b = -1; b <= dk; b++) {
        const across = alongX ? b : a;
        const fromEdge = Math.min(across + 1, span - across);
        const y = floor + wallH + Math.min(fromEdge, half) - 1;
        if (fromEdge < 0) continue;
        this.putI(i0 + a, y, k0 + b, Bk.Roof);
        // Fill the gable ends with planks.
        const endWall = alongX ? a === 0 || a === wi - 1 : b === 0 || b === dk - 1;
        if (endWall) for (let yy = floor + wallH; yy < y; yy++) this.putI(i0 + a, yy, k0 + b, Bk.Planks);
      }
    }
    // A lantern by the door.
    const lx = door === 'east' ? cx + w / 2 + 0.25 : door === 'west' ? cx - w / 2 - 0.25 : cx + 1.5;
    const lz = door === 'north' ? cz - d / 2 - 0.25 : door === 'south' ? cz + d / 2 + 0.25 : cz + 1.5;
    const ly = (floor + 5) * B;
    this.put(lx, ly, lz, Bk.Lantern);
    this.lanterns.push({ x: lx, y: ly + 0.25, z: lz });
  }

  private lanternPost(x: number, z: number): void {
    const i = World.toI(x);
    const k = World.toI(z);
    const g = this.topJ(i, k) + 1;
    for (let j = 0; j < 5; j++) this.putI(i, g + j, k, Bk.Log);
    this.putI(i, g + 5, k, Bk.Iron);
    this.putI(i, g + 6, k, Bk.Lantern);
    this.putI(i, g + 7, k, Bk.Iron);
    this.lanterns.push({ x: (i - N / 2 + 0.5) * B, y: (g + 6.5) * B, z: (k - N / 2 + 0.5) * B });
  }

  private buildBeacon(id: Landmark['id'], name: string, x: number, z: number): void {
    const ci = World.toI(x);
    const ck = World.toI(z);
    const g = this.topJ(ci, ck) + 1;
    // Two round tiers of cobble, then an iron brazier on a pillar.
    for (let a = -8; a <= 8; a++) {
      for (let b = -8; b <= 8; b++) {
        const d = Math.hypot(a, b);
        if (d > 7.6) continue;
        const i = ci + a;
        const k = ck + b;
        const tier = d < 4.6 ? 2 : 1;
        for (let j = g - 4; j < g + tier; j++) this.putI(i, j, k, d > 6.8 && hash2(i, k, 3) < 0.3 ? Bk.Moss : Bk.Cobble);
        this.clearAbove(i, g + tier, k);
      }
    }
    for (let j = 0; j < 4; j++)
      for (let a = 0; a <= 1; a++) for (let b = 0; b <= 1; b++) this.putI(ci + a - 1 + 1, g + 2 + j, ck + b, Bk.Iron);
    const bowl = g + 6;
    for (let a = -2; a <= 3; a++) {
      for (let b = -2; b <= 3; b++) {
        const rim = a === -2 || a === 3 || b === -2 || b === 3;
        if ((a === -2 || a === 3) && (b === -2 || b === 3)) continue;
        this.putI(ci + a, bowl, ck + b, Bk.Iron);
        if (rim) this.putI(ci + a, bowl + 1, ck + b, Bk.Brass);
      }
    }
    // Pillars at the four corners of the upper tier, ringed with brass.
    for (const [a, b] of [
      [-3, -3],
      [3, -3],
      [-3, 3],
      [3, 3],
    ]) {
      for (let j = 0; j < 3; j++) this.putI(ci + a, g + 2 + j, ck + b, j === 2 ? Bk.Brass : Bk.Cobble);
    }
    const flame = { x: (ci + 1 - N / 2) * B, y: (bowl + 1.6) * B, z: (ck + 1 - N / 2) * B };
    this.beacons.push({ id, name, x, z, flame });

    // Gloam crystals have grown up around the cold beacon.
    const cells: number[] = [];
    const rnd = mulberry(ci * 7 + ck);
    for (let n = 0; n < 9; n++) {
      const ang = rnd() * Math.PI * 2;
      const rad = 9 + rnd() * 9;
      const ai = Math.round(ci + Math.cos(ang) * rad);
      const ak = Math.round(ck + Math.sin(ang) * rad);
      const base = this.topJ(ai, ak) + 1;
      const tall = 2 + Math.floor(rnd() * 5);
      for (let j = 0; j < tall; j++) {
        const wide = j < tall - 2 ? 1 : 0;
        for (let a = -wide; a <= wide; a++)
          for (let b = -wide; b <= wide; b++) {
            if (Math.abs(a) + Math.abs(b) > 1) continue;
            const glow = j === tall - 1 || (a === 0 && b === 0 && j % 2 === 1);
            const at = this.idx(ai + a, base + j, ak + b);
            if (this.blocks[at] !== Bk.Air && this.blocks[at] !== Bk.Flower) continue;
            this.blocks[at] = glow ? Bk.GloamGlow : Bk.Gloam;
            cells.push(at);
          }
      }
    }
    this.gloamCells.set(id, cells);
  }

  /** Remove the gloam crystals around a beacon once it is lit. */
  clearGloam(id: string): void {
    const cells = this.gloamCells.get(id);
    if (!cells) return;
    for (const at of cells) {
      const j = at % NY;
      const col = (at - j) / NY;
      const i = col % N;
      const k = (col - i) / N;
      this.set(i, j, k, Bk.Air);
    }
    this.gloamCells.delete(id);
  }

  private buildRuins(x: number, z: number): void {
    const rnd = mulberry(77);
    for (let n = 0; n < 7; n++) {
      const ang = (n / 7) * Math.PI * 2 + rnd() * 0.4;
      const rad = 11 + rnd() * 4;
      const ax = x + Math.cos(ang) * rad;
      const az = z + Math.sin(ang) * rad;
      const len = 6 + Math.floor(rnd() * 8);
      const dirX = Math.abs(Math.sin(ang)) > 0.7;
      for (let s = 0; s < len; s++) {
        const i = World.toI(ax) + (dirX ? s : 0);
        const k = World.toI(az) + (dirX ? 0 : s);
        const g = this.topJ(i, k) + 1;
        const h = Math.max(1, Math.round(2 + Math.sin(s * 0.7 + n) * 2 + rnd() * 3));
        for (let j = 0; j < h; j++) this.putI(i, g + j, k, rnd() < 0.18 ? Bk.Moss : Bk.Cobble);
      }
    }
  }

  private plantTrees(pathDist: (x: number, z: number) => number, flats: { x: number; z: number; r: number }[]): void {
    const rnd = mulberry(1234);
    let placed = 0;
    for (let tries = 0; tries < 2600 && placed < 190; tries++) {
      const x = (rnd() - 0.5) * 118;
      const z = (rnd() - 0.5) * 118;
      const h = this.terrainHeight(x, z);
      if (h < SEA + 1.2 || h > 14) continue;
      if (pathDist(x, z) < 3) continue;
      if (flats.some((f) => Math.hypot(x - f.x, z - f.z) < f.r + 3)) continue;
      // Thicker woods in the west, open meadow in the east.
      const density = 0.25 + smoothstep(10, -30, x) * 0.7 - smoothstep(20, 40, x) * 0.2;
      if (rnd() > density) continue;
      const i = World.toI(x);
      const k = World.toI(z);
      const top = this.topJ(i, k);
      const b = this.get(i, top, k);
      if (b !== Bk.Grass && b !== Bk.Dirt) continue;
      this.tree(i, top + 1, k, rnd);
      placed++;
    }
  }

  private tree(i: number, g: number, k: number, rnd: () => number): void {
    const tall = 7 + Math.floor(rnd() * 6);
    for (let j = 0; j < tall; j++) this.putI(i, g + j, k, Bk.Log);
    // Roots.
    for (const [a, b] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ])
      if (rnd() < 0.5) this.putI(i + a, g, k + b, Bk.Log);
    const r = 2.6 + rnd() * 1.6;
    const cy = g + tall - 1;
    const R = Math.ceil(r);
    for (let a = -R; a <= R; a++)
      for (let b = -R; b <= R; b++)
        for (let c = -R; c <= R + 1; c++) {
          const d = Math.hypot(a, (c - 0.6) * 1.15, b);
          const n = hash2(i + a + c * 31, k + b, 6) * 0.9;
          if (d > r + n - 0.3) continue;
          const at = this.idx(i + a, cy + c, k + b);
          if (i + a < 0 || k + b < 0 || i + a >= N || k + b >= N || cy + c >= NY) continue;
          if (this.blocks[at] === Bk.Air || this.blocks[at] === Bk.Flower) this.blocks[at] = Bk.Leaves;
        }
  }

  private scatterRocks(pathDist: (x: number, z: number) => number, flats: { x: number; z: number; r: number }[]): void {
    const rnd = mulberry(99);
    for (let n = 0; n < 70; n++) {
      const x = (rnd() - 0.5) * 120;
      const z = (rnd() - 0.5) * 120;
      const h = this.terrainHeight(x, z);
      if (h < SEA - 0.4) continue;
      if (pathDist(x, z) < 2.5 || flats.some((f) => Math.hypot(x - f.x, z - f.z) < f.r + 2)) continue;
      const i = World.toI(x);
      const k = World.toI(z);
      const g = this.topJ(i, k) + 1;
      const s = 1 + Math.floor(rnd() * 3);
      for (let a = -s; a <= s; a++)
        for (let b = -s; b <= s; b++)
          for (let c = -1; c <= s; c++) {
            if (Math.hypot(a, b, c * 1.3) > s + rnd() * 0.6) continue;
            this.putI(i + a, g + c, k + b, rnd() < 0.25 && c === s - 1 ? Bk.Moss : Bk.Stone);
          }
    }
  }
}

export const CHUNK = 32;
export const CHUNKS = N / CHUNK;
export const chunkOf = (i: number, k: number): number => Math.floor(i / CHUNK) + Math.floor(k / CHUNK) * CHUNKS;
