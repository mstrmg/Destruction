import { Matrix4, MeshPhysicalMaterial, Object3D, Quaternion, Vector3 } from 'three';
import { VOXEL, VoxelGrid, hash3 } from '../voxel/grid';
import { Tag, isProtected, isTransparent, matDef } from '../voxel/materials';
import { FIXED_DT, Physics, RAPIER } from './physics';
import { Piece } from './piece';
import { StaticWorld } from './world';

/**
 * Per-material damage multipliers for the current hit (indexed by material id), so a tool
 * can be good on some materials and poor on others. Set with `withMatScale`.
 */
let matScale: Float32Array | null = null;

export function withMatScale<T>(scale: Float32Array | null, f: () => T): T {
  const prev = matScale;
  matScale = scale;
  try {
    return f();
  } finally {
    matScale = prev;
  }
}

export type Cause = 'hammer' | 'impact' | 'crack';

export interface DestructionListener {
  /** A voxel was destroyed (turned to debris). */
  onBreak(mat: number, tag: number, pos: Vector3, cause: Cause): void;
  /** A protected voxel left its place (destroyed or knocked loose). Charged once. */
  onProtectedLost(mat: number, tag: number, pos: Vector3): void;
  /** A real impact between a falling piece and something. */
  onImpact(pos: Vector3, impulse: number, mat: number, hitTag: number): void;
  /** Structure gave way under load. */
  onCreak(pos: Vector3): void;
}

/** Islands at or below this size become loose debris instead of rigid pieces. */
const DEBRIS_ISLAND = 6;
/** Damage dealt per N·s of impact impulse, in voxel hit points. Tuned by feel. */
const IMPACT_DAMAGE = 0.09;
const MIN_IMPULSE = 12;
/** Damage per N·s of sustained pressure on standing voxels (crushing). */
const CRUSH_DAMAGE = 0.05;
const MAX_PIECES = 160;

/**
 * Scratch arrays shared by every site (only one site works at a time), sized to the
 * largest site. Generation counters live with them so stamps never collide.
 */
const S = {
  stamp: new Uint32Array(0),
  local: new Int32Array(0),
  mark: new Uint32Array(0),
  stack: new Int32Array(1 << 20),
  gen: 1,
  gen2: 1,
};
const DOWN_LAST: [number, number, number][] = [
  [0, 1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, -1, 0],
];
/** Scratch for the time-sliced load check (one site at a time). */
const L = { stamp: new Uint32Array(0), local: new Int32Array(0), gen: 1 };
let loadOwner: Destruction | null = null;
/** Time the load check may take per frame (ms). */
const LOAD_SLICE_MS = 4;
function ensureScratch(n: number): void {
  if (L.stamp.length < n) {
    L.stamp = new Uint32Array(n);
    L.local = new Int32Array(n);
    L.gen = 1;
  }
  if (S.stamp.length >= n) return;
  S.stamp = new Uint32Array(n);
  S.local = new Int32Array(n);
  S.mark = new Uint32Array(n);
  S.gen = 1;
  S.gen2 = 1;
}
/** Rigid pieces alive across all sites. */
let livePieces = 0;

const N6 = [
  [0, -1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
  [0, 1, 0],
];

/** Per-material numbers for the hot loops (index = material id). */
const LUT = (() => {
  const kg = new Float32Array(256);
  const cap = new Float32Array(256).fill(1);
  const glass = new Uint8Array(256);
  for (let m = 1; m < 256; m++) {
    const d = matDef(m);
    if (!d) continue;
    kg[m] = d.kg;
    cap[m] = d.capacity;
    glass[m] = isTransparent(m) ? 1 : 0;
  }
  return { kg, cap, glass };
})();

/**
 * Owns everything that breaks: applying damage, finding sections that lost support,
 * spawning and splitting falling pieces, and turning impacts into more damage.
 */
export class Destruction {
  readonly pieces: Piece[] = [];
  private seeds: number[] = [];
  private loadSeeds = false;
  private loadTimer = 0;
  private get stamp(): Uint32Array {
    return S.stamp;
  }
  /** World cells already scheduled to break loose. */
  private pending: Uint8Array;
  private queue: { cells: number[]; push?: Vector3 }[] = [];
  private queueStall = 0;
  private get mark(): Uint32Array {
    return S.mark;
  }
  private get gen2(): number {
    return S.gen2;
  }
  private set gen2(v: number) {
    S.gen2 = v;
  }
  private get gen(): number {
    return S.gen;
  }
  private set gen(v: number) {
    S.gen = v;
  }
  private get stack(): Int32Array {
    return S.stack;
  }
  private tmpV = new Vector3();
  private loadIt: Generator<void, { maxRatio: number; cracked: number }> | null = null;
  private loadDeadline = 0;
  private loadBuf = { order: new Int32Array(0), dist: new Int32Array(0), load: new Float32Array(0) };
  private tmpM = new Matrix4();
  private tmpInv = new Matrix4();
  private c3: [number, number, number] = [0, 0, 0];
  /** Shed voxels still in their original place in the static world. */
  targetInWorld = 0;
  /** Debug: the most heavily loaded shed voxels from the last `checkLoads(false)`. */
  lastOverloaded: { x: number; y: number; z: number; mat: number; ratio: number; load: number }[] = [];
  targetTotal = 0;
  /** Set once anything on this site breaks or falls; cleared by reset(). */
  touched = false;
  /** Spawn debris for a destroyed voxel. Set by the game. */
  spawnDebris: (pos: Vector3, mat: number, vel?: Vector3) => void = () => {};

  constructor(
    private physics: Physics,
    readonly world: StaticWorld,
    private parent: Object3D,
    private opaqueMat: MeshPhysicalMaterial,
    private glassMat: MeshPhysicalMaterial,
    private listener: DestructionListener,
  ) {
    const n = world.grid.mat.length;
    ensureScratch(n);
    this.pending = new Uint8Array(n);
    world.destruction = this;
  }

  private targetCells = new Int32Array(0);

  countTargets(): void {
    const g = this.world.grid;
    const list: number[] = [];
    for (let i = 0; i < g.tag.length; i++) if (g.tag[i] === Tag.Target) list.push(i);
    this.targetCells = Int32Array.from(list);
    this.targetInWorld = list.length;
    this.targetTotal = list.length;
  }

  // ---------------------------------------------------------------- damage

  /** Damage whatever a ray hit: the static world or a piece. */
  damageCollider(collider: RAPIER.Collider, point: Vector3, radius: number, amount: number, cause: Cause): number {
    const owner = this.physics.ownerOf(collider);
    if (!owner) return 0;
    if (owner.kind === 'world') return owner.world.destruction?.damageWorld(point, radius, amount, cause) ?? 0;
    if (owner.kind === 'piece') return (owner.piece.site ?? this).damagePiece(owner.piece, point, radius, amount, cause);
    return 0;
  }

  damageWorld(p: Vector3, radius: number, amount: number, cause: Cause): number {
    const g = this.world.grid;
    const [cx, cy, cz] = this.world.cellAt(p);
    const rc = Math.ceil(radius / VOXEL) + 1;
    const c = this.tmpV;
    let broken = 0;
    const seed = (Math.random() * 1000) | 0;
    for (let z = cz - rc; z <= cz + rc; z++) {
      for (let y = Math.max(0, cy - rc); y <= cy + rc; y++) {
        for (let x = cx - rc; x <= cx + rc; x++) {
          if (!g.inBounds(x, y, z)) continue;
          const i = g.idx(x, y, z);
          const m = g.mat[i];
          if (!m) continue;
          this.world.cellCenter(x, y, z, c);
          const d = c.distanceTo(p);
          if (d > radius) continue;
          const f = 1 - (d / radius) ** 2;
          const dmg = amount * f * (0.7 + 0.6 * hash3(x + seed, y, z)) * (matScale ? matScale[m] : 1);
          if (dmg < 0.5) continue;
          if (dmg >= g.hp[i]) {
            this.destroyWorldCell(x, y, z, cause);
            broken++;
          } else {
            g.hp[i] -= dmg;
          }
        }
      }
    }
    return broken;
  }

  private destroyWorldCell(x: number, y: number, z: number, cause: Cause, debris = true): void {
    const g = this.world.grid;
    const i = g.idx(x, y, z);
    const m = g.mat[i];
    if (!m) return;
    this.touched = true;
    const tag = g.tag[i];
    const pos = this.world.cellCenter(x, y, z, new Vector3());
    g.clearAt(i);
    this.world.markDirty(x, y, z);
    if (tag === Tag.Target) this.targetInWorld--;
    if (isProtected(tag)) this.listener.onProtectedLost(m, tag, pos);
    this.listener.onBreak(m, tag, pos, cause);
    if (debris) this.spawnDebris(pos, m);
    for (const [dx, dy, dz] of N6) {
      const nx = x + dx,
        ny = y + dy,
        nz = z + dz;
      if (g.inBounds(nx, ny, nz) && g.mat[g.idx(nx, ny, nz)]) this.seeds.push(g.idx(nx, ny, nz));
    }
    if (tag === Tag.Target) this.loadSeeds = true;
  }

  damagePiece(piece: Piece, p: Vector3, radius: number, amount: number, cause: Cause): number {
    if (!piece.body.isValid()) return 0;
    const g = piece.grid;
    piece.matrix(this.tmpM);
    this.tmpInv.copy(this.tmpM).invert();
    const lp = p.clone().applyMatrix4(this.tmpInv);
    const cx = Math.floor(lp.x / VOXEL),
      cy = Math.floor(lp.y / VOXEL),
      cz = Math.floor(lp.z / VOXEL);
    const rc = Math.ceil(radius / VOXEL) + 1;
    const c = this.tmpV;
    const seed = (Math.random() * 1000) | 0;
    let broken = 0;
    for (let z = cz - rc; z <= cz + rc; z++) {
      for (let y = cy - rc; y <= cy + rc; y++) {
        for (let x = cx - rc; x <= cx + rc; x++) {
          if (!g.inBounds(x, y, z)) continue;
          const i = g.idx(x, y, z);
          const m = g.mat[i];
          if (!m) continue;
          c.set((x + 0.5) * VOXEL, (y + 0.5) * VOXEL, (z + 0.5) * VOXEL);
          const d = c.distanceTo(lp);
          if (d > radius) continue;
          const f = 1 - (d / radius) ** 2;
          const dmg = amount * f * (0.7 + 0.6 * hash3(x + seed, y, z)) * (matScale ? matScale[m] : 1);
          if (dmg < 0.5) continue;
          if (dmg >= g.hp[i]) {
            const tag = g.tag[i];
            g.clearAt(i);
            const wp = c.clone().applyMatrix4(this.tmpM);
            this.listener.onBreak(m, tag, wp, cause);
            this.spawnDebris(wp, m, this.pointVelocity(piece, wp));
            broken++;
          } else {
            g.hp[i] -= dmg;
          }
        }
      }
    }
    if (broken) piece.dirty = true;
    return broken;
  }

  private pointVelocity(piece: Piece, wp: Vector3): Vector3 {
    const v = piece.body.linvel();
    const w = piece.body.angvel();
    const com = piece.body.worldCom();
    const r = new Vector3(wp.x - com.x, wp.y - com.y, wp.z - com.z);
    const wv = new Vector3(w.x, w.y, w.z).cross(r);
    return new Vector3(v.x + wv.x, v.y + wv.y, v.z + wv.z);
  }

  // ------------------------------------------------------------- contacts

  /** Call right after each physics step: impacts become damage on both sides. */
  processImpacts(): void {
    const hits: [number, number, number][] = [];
    this.physics.events.drainContactForceEvents((ev) => {
      hits.push([ev.collider1(), ev.collider2(), ev.totalForceMagnitude()]);
    });
    if (!hits.length) return;
    const w = this.physics.world;
    const jobs: { c: RAPIER.Collider; p: Vector3; r: number; amt: number }[] = [];
    for (const [h1, h2, force] of hits) {
      const impulse = force * FIXED_DT;
      if (impulse < MIN_IMPULSE) continue;
      const c1 = w.getCollider(h1);
      const c2 = w.getCollider(h2);
      if (!c1 || !c2) continue;
      const o1 = this.physics.ownerOf(c1);
      const o2 = this.physics.ownerOf(c2);
      const pts: Vector3[] = [];
      w.contactPair(c1, c2, (manifold) => {
        const n = manifold.numSolverContacts();
        for (let i = 0; i < n && pts.length < 4; i++) {
          const sp = manifold.solverContactPoint(i);
          if (sp) pts.push(new Vector3(sp.x, sp.y, sp.z));
        }
      });
      if (!pts.length) continue;
      // Split the impulse into what just holds the piece up (its weight) and the excess,
      // which is a real hit. Hits damage both sides; sustained weight only crushes
      // standing world voxels (a shed leaning on a car flattens the car, not itself).
      const m1 = o1?.kind === 'piece' ? o1.piece.mass : Infinity;
      const m2 = o2?.kind === 'piece' ? o2.piece.mass : Infinity;
      const weight = Math.min(m1, m2) * 9.81 * FIXED_DT;
      const excess = impulse - weight;
      const root = Math.sqrt(pts.length);
      const hitAmt = excess > MIN_IMPULSE ? Math.min(90, (IMPACT_DAMAGE * excess) / root) : 0;
      const crushAmt = Math.min(40, (CRUSH_DAMAGE * impulse) / root);
      const r = 0.1 + Math.min(0.14, Math.max(0, excess) * 0.00004);
      for (const p of pts) {
        for (const [c, o] of [
          [c1, o1],
          [c2, o2],
        ] as const) {
          if (!o || o.kind === 'ground' || o.kind === 'player') continue;
          let amt = hitAmt;
          if (o.kind === 'world' && (o.world.destruction ?? this).tagNear(p) !== Tag.Slab) amt = Math.max(amt, crushAmt >= 3 ? crushAmt : 0);
          if (amt >= 1) jobs.push({ c, p, r, amt });
        }
      }
      if (excess > MIN_IMPULSE && (o1?.kind === 'piece' || o2?.kind === 'piece')) {
        const { mat, tag } = this.materialAt(o1?.kind === 'piece' ? c2 : c1, pts[0]);
        this.listener.onImpact(pts[0], excess, mat, tag);
      }
    }
    for (const j of jobs) this.damageCollider(j.c, j.p, j.r, j.amt, 'impact');
  }

  tagNear(p: Vector3): number {
    const g = this.world.grid;
    const [x, y, z] = this.world.cellAt(p);
    for (let dy = 0; dy >= -1; dy--) {
      const m = g.get(x, y + dy, z);
      if (m) return g.tag[g.idx(x, y + dy, z)];
    }
    return 0;
  }

  /** Material and tag of the voxel nearest a point on a collider. */
  private materialAt(c: RAPIER.Collider, p: Vector3): { mat: number; tag: number } {
    const o = this.physics.ownerOf(c);
    if (o?.kind === 'world') {
      const g = o.world.grid;
      const [x, y, z] = o.world.cellAt(p);
      for (let r = 0; r <= 1; r++)
        for (let dz = -r; dz <= r; dz++)
          for (let dy = -r; dy <= r; dy++)
            for (let dx = -r; dx <= r; dx++) {
              const m = g.get(x + dx, y + dy, z + dz);
              if (m) return { mat: m, tag: g.tag[g.idx(x + dx, y + dy, z + dz)] };
            }
    }
    if (o?.kind === 'piece') {
      const g = o.piece.grid;
      for (let i = 0; i < g.mat.length; i++) if (g.mat[i]) return { mat: g.mat[i], tag: g.tag[i] };
    }
    return { mat: 0, tag: 0 };
  }

  // ------------------------------------------------------------ structure

  /** Per-phase timings of the last update, in ms (shown in the F3 stats). */
  readonly timings = { islands: 0, loads: 0, split: 0, world: 0 };

  update(dt: number): void {
    let t = performance.now();
    const lap = () => {
      const n = performance.now();
      const d = n - t;
      t = n;
      return d;
    };
    // Scheduled pieces: build within a small time budget per frame.
    const budget = performance.now() + 6;
    while (this.queue.length && (performance.now() < budget || this.queueStall > 3)) {
      const job = this.queue.shift()!;
      for (const i of job.cells) this.pending[i] = 0;
      this.detachComponent(job.cells, job.push);
    }
    this.queueStall = this.queue.length ? this.queueStall + 1 : 0;
    // Sections that lost all support break away.
    if (this.seeds.length) {
      const seeds = this.seeds;
      this.seeds = [];
      this.findIslands(seeds);
    }
    this.timings.islands = lap();
    // Overloaded members crack, a few at a time, so collapses progress over a moment.
    this.loadTimer -= dt;
    if (!this.loadIt && this.loadSeeds && this.loadTimer <= 0 && !loadOwner) {
      this.loadSeeds = false;
      this.loadTimer = 0.06;
      loadOwner = this;
      this.loadIt = this.loadPass(true, () => performance.now() > this.loadDeadline);
    }
    if (this.loadIt) {
      // Big buildings are checked over several frames, a few ms at a time.
      this.loadDeadline = performance.now() + LOAD_SLICE_MS;
      if (this.loadIt.next().done) {
        this.loadIt = null;
        loadOwner = null;
      }
    }
    this.timings.loads = lap();
    // Pieces that lost voxels rebuild or split.
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const p = this.pieces[i];
      if (p.dirty) this.splitPiece(p);
    }
    this.timings.split = lap();
    this.world.update();
    this.timings.world = lap();
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const p = this.pieces[i];
      p.age += dt;
      if (p.leanTime > 0) {
        // Push sideways high on the piece so it keeps going over instead of settling upright.
        p.leanTime -= dt;
        const com = p.body.worldCom();
        const f = p.mass * 9.81 * 0.18 * dt;
        p.body.applyImpulseAtPoint(
          { x: p.leanDir.x * f, y: 0, z: p.leanDir.z * f },
          { x: com.x, y: com.y + 0.8, z: com.z },
          true,
        );
      }
      p.sync();
      const t = p.body.translation();
      if (t.y < -20 || p.grid.count === 0) this.removePiece(p);
    }
  }

  private findIslands(seeds: number[]): void {
    const g = this.world.grid;
    const base = this.gen;
    const stack = this.stack;
    const c = this.c3;
    for (const s of seeds) {
      if (!g.mat[s] || this.stamp[s] > base || this.pending[s]) continue;
      const id = ++this.gen;
      const cells: number[] = [];
      let grounded = false;
      let sp = 0;
      stack[sp++] = s;
      this.stamp[s] = id;
      while (sp > 0) {
        const i = stack[--sp];
        cells.push(i);
        g.coords(i, c);
        if (c[1] === 0) {
          grounded = true;
          break;
        }
        if (cells.length > 150000) {
          grounded = true;
          break;
        }
        // Downward neighbour pushed last so it is searched first: most searches hit the
        // ground in a straight line instead of wandering round the whole building.
        for (let q = 0; q < 6; q++) {
          const [dx, dy, dz] = DOWN_LAST[q];
          const nx = c[0] + dx,
            ny = c[1] + dy,
            nz = c[2] + dz;
          if (nx < 0 || ny < 0 || nz < 0 || nx >= g.sx || ny >= g.sy || nz >= g.sz) continue;
          const j = nx + g.sx * (ny + g.sy * nz);
          if (!g.mat[j]) continue;
          if (this.pending[j]) {
            // About to break loose anyway; don't treat its neighbours as a new island yet.
            grounded = true;
            break;
          }
          const st = this.stamp[j];
          if (st === id) continue;
          if (st > base) {
            // Reached a cell an earlier search this frame proved is grounded.
            grounded = true;
            break;
          }
          this.stamp[j] = id;
          if (sp >= stack.length - 8) {
            grounded = true;
            break;
          }
          stack[sp++] = j;
        }
        if (grounded) break;
      }
      if (!grounded) this.detach(cells);
    }
  }

  /**
   * Break a set of world cells loose. Structural members (walls, roof halves) come
   * apart from each other here, the way nails pop when a frame gives way. With
   * `keepAnchored`, members still standing on their own footing stay put.
   */
  private detach(cells: number[], keepAnchored = false, push?: Vector3): number {
    let detached = 0;
    const g = this.world.grid;
    const mark = this.mark;
    const inSet = ++this.gen2;
    const done = ++this.gen2;
    for (const i of cells) mark[i] = inSet;
    const sx = g.sx,
      sxy = g.sx * g.sy;
    const D = [-sx, 1, -1, sxy, -sxy, sx];
    const stack: number[] = [];
    for (const s of cells) {
      if (mark[s] !== inSet) continue;
      // Flood one member (same part id), stopping at other members.
      const part = g.part[s];
      const comp: number[] = [];
      let anchored = false;
      mark[s] = done;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop()!;
        comp.push(i);
        const y = ((i / sx) | 0) % g.sy;
        if (y === 0) anchored = true;
        else {
          const b = i - sx;
          if (g.mat[b] && mark[b] !== inSet && mark[b] !== done) anchored = true;
        }
        for (const dd of D) {
          const j = i + dd;
          if (j < 0 || j >= mark.length || mark[j] !== inSet || g.part[j] !== part) continue;
          mark[j] = done;
          stack.push(j);
        }
      }
      if (keepAnchored && anchored) continue;
      // Build pieces over the next few frames (a whole shed at once is a visible hitch).
      for (const i of comp) this.pending[i] = 1;
      this.queue.push({ cells: comp, push });
      detached++;
    }
    return detached;
  }

  /** Move one connected set of world cells into a new falling piece (or debris if tiny). */
  private detachComponent(cells: number[], push?: Vector3): void {
    // Cells can be broken while queued (a dig or a blast between frames).
    cells = cells.filter((i) => this.world.grid.mat[i] !== 0);
    if (!cells.length) return;
    this.touched = true;
    const g = this.world.grid;
    const c = this.c3;
    let minX = 1e9,
      minY = 1e9,
      minZ = 1e9,
      maxX = -1,
      maxY = -1,
      maxZ = -1;
    for (const i of cells) {
      g.coords(i, c);
      if (c[0] < minX) minX = c[0];
      if (c[1] < minY) minY = c[1];
      if (c[2] < minZ) minZ = c[2];
      if (c[0] > maxX) maxX = c[0];
      if (c[1] > maxY) maxY = c[1];
      if (c[2] > maxZ) maxZ = c[2];
    }
    if (cells.length <= DEBRIS_ISLAND || livePieces >= MAX_PIECES) {
      for (const i of cells) {
        g.coords(i, c);
        this.destroyWorldCell(c[0], c[1], c[2], 'crack');
      }
      return;
    }
    const pg = new VoxelGrid(maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1, minX, minY, minZ);
    for (const i of cells) {
      g.coords(i, c);
      const x = c[0],
        y = c[1],
        z = c[2];
      const m = g.mat[i];
      const tag = g.tag[i];
      pg.set(x - minX, y - minY, z - minZ, m, tag);
      pg.hp[pg.idx(x - minX, y - minY, z - minZ)] = g.hp[i];
      pg.part[pg.idx(x - minX, y - minY, z - minZ)] = g.part[i];
      if (tag === Tag.Target) this.targetInWorld--;
      if (isProtected(tag)) this.listener.onProtectedLost(m, tag, this.world.cellCenter(x, y, z));
      g.clearAt(i);
      this.world.markDirty(x, y, z);
    }
    // Anything that was hanging off the detached cells gets re-checked for support.
    for (const i of cells) {
      g.coords(i, c);
      for (const [dx, dy, dz] of N6) {
        const nx = c[0] + dx,
          ny = c[1] + dy,
          nz = c[2] + dz;
        if (g.inBounds(nx, ny, nz) && g.mat[g.idx(nx, ny, nz)]) this.seeds.push(g.idx(nx, ny, nz));
      }
    }
    const o = this.world.origin;
    const pos = new Vector3(o.x + minX * VOXEL, o.y + minY * VOXEL, o.z + minZ * VOXEL);
    // A small random spin breaks perfect symmetry so collapses don't look scripted. When a
    // structure topples, members also lean the way it is falling (toward the side that
    // lost its support), like a frame racking over.
    const spin = new Vector3((Math.random() - 0.5) * 0.3, 0, (Math.random() - 0.5) * 0.3);
    const lin = new Vector3();
    if (push) {
      spin.x += push.z * 0.9;
      spin.z -= push.x * 0.9;
      lin.copy(push).multiplyScalar(0.5);
    }
    const piece = this.addPiece(pg, pos, new Quaternion(), lin, spin);
    if (push) {
      piece.leanTime = 1.6;
      piece.leanDir.copy(push);
    }
  }

  private addPiece(grid: VoxelGrid, pos: Vector3, rot: Quaternion, lin: Vector3, ang: Vector3): Piece {
    const p = new Piece(grid, this.physics, this.opaqueMat, this.glassMat, pos, rot, lin, ang);
    p.site = this;
    this.pieces.push(p);
    livePieces++;
    this.parent.add(p.group);
    return p;
  }

  /** Put the site back as built: drop every piece and rebuild the grid from scratch. */
  reset(build: (g: VoxelGrid) => void): void {
    for (const p of [...this.pieces]) this.removePiece(p);
    if (this.loadIt) {
      this.loadIt = null;
      loadOwner = null;
    }
    this.queue.length = 0;
    this.pending.fill(0);
    this.seeds.length = 0;
    this.loadSeeds = false;
    const g = this.world.grid;
    g.clearAll();
    build(g);
    this.world.buildAll();
    this.countTargets();
    this.touched = false;
  }

  private removePiece(p: Piece): void {
    const i = this.pieces.indexOf(p);
    if (i >= 0) {
      this.pieces.splice(i, 1);
      livePieces--;
    }
    p.dispose();
  }

  /** After a piece lost voxels: drop it, rebuild it, or split it into separate pieces. */
  private splitPiece(piece: Piece): void {
    const g = piece.grid;
    if (g.count === 0) {
      this.removePiece(piece);
      return;
    }
    const comp = new Int32Array(g.mat.length).fill(-1);
    const groups: number[][] = [];
    const c = this.c3;
    const stack: number[] = [];
    for (let s = 0; s < g.mat.length; s++) {
      if (!g.mat[s] || comp[s] >= 0) continue;
      const id = groups.length;
      const cells: number[] = [];
      comp[s] = id;
      stack.push(s);
      while (stack.length) {
        const i = stack.pop()!;
        cells.push(i);
        g.coords(i, c);
        for (const [dx, dy, dz] of N6) {
          const nx = c[0] + dx,
            ny = c[1] + dy,
            nz = c[2] + dz;
          if (!g.inBounds(nx, ny, nz)) continue;
          const j = g.idx(nx, ny, nz);
          if (g.mat[j] && comp[j] < 0) {
            comp[j] = id;
            stack.push(j);
          }
        }
      }
      groups.push(cells);
    }
    if (groups.length === 1) {
      if (g.count <= DEBRIS_ISLAND) this.shatterPiece(piece, groups[0]);
      else piece.rebuild();
      return;
    }
    groups.sort((a, b) => b.length - a.length);
    piece.matrix(this.tmpM);
    const rot = piece.group.quaternion.clone();
    for (let k = 1; k < groups.length; k++) {
      const cells = groups[k];
      if (cells.length <= DEBRIS_ISLAND || livePieces >= MAX_PIECES) {
        this.shatterPiece(piece, cells);
        continue;
      }
      let minX = 1e9,
        minY = 1e9,
        minZ = 1e9,
        maxX = -1,
        maxY = -1,
        maxZ = -1;
      for (const i of cells) {
        g.coords(i, c);
        minX = Math.min(minX, c[0]);
        minY = Math.min(minY, c[1]);
        minZ = Math.min(minZ, c[2]);
        maxX = Math.max(maxX, c[0]);
        maxY = Math.max(maxY, c[1]);
        maxZ = Math.max(maxZ, c[2]);
      }
      const ng = new VoxelGrid(maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1, g.ox + minX, g.oy + minY, g.oz + minZ);
      for (const i of cells) {
        g.coords(i, c);
        const ni = ng.idx(c[0] - minX, c[1] - minY, c[2] - minZ);
        ng.set(c[0] - minX, c[1] - minY, c[2] - minZ, g.mat[i], g.tag[i]);
        ng.hp[ni] = g.hp[i];
        ng.part[ni] = g.part[i];
        g.clearAt(i);
      }
      const pos = new Vector3(minX * VOXEL, minY * VOXEL, minZ * VOXEL).applyMatrix4(this.tmpM);
      const vel = this.pointVelocity(piece, pos);
      const w = piece.body.angvel();
      this.addPiece(ng, pos, rot, vel, new Vector3(w.x, w.y, w.z));
    }
    if (g.count <= DEBRIS_ISLAND) this.shatterPiece(piece, groups[0]);
    else piece.rebuild();
  }

  private shatterPiece(piece: Piece, cells: number[]): void {
    const g = piece.grid;
    const c = this.c3;
    piece.matrix(this.tmpM);
    for (const i of cells) {
      if (!g.mat[i]) continue;
      g.coords(i, c);
      const wp = new Vector3((c[0] + 0.5) * VOXEL, (c[1] + 0.5) * VOXEL, (c[2] + 0.5) * VOXEL).applyMatrix4(this.tmpM);
      this.listener.onBreak(g.mat[i], g.tag[i], wp, 'impact');
      this.spawnDebris(wp, g.mat[i], this.pointVelocity(piece, wp));
      g.clearAt(i);
    }
    piece.dirty = true;
  }

  /**
   * Cheap load estimate for the shed. Every shed voxel's weight flows to the ground
   * through the neighbours that are one step closer to it (split evenly); members
   * carrying more than their material can take crack. Not real engineering, but it
   * makes a shed with its posts cut sag and fail instead of floating.
   * Uses flat typed arrays: this runs repeatedly during a collapse.
   */
  checkLoads(apply = true): { maxRatio: number; cracked: number } {
    const it = this.loadPass(apply, () => false);
    let r = it.next();
    while (!r.done) r = it.next();
    return r.value;
  }

  /**
   * The load check as a resumable pass: it yields whenever `late()` says the frame's budget
   * is spent, so a big building is checked over several frames instead of in one hitch.
   * The grid can change between slices; cells broken meanwhile are simply skipped.
   * Uses its own scratch (L), so other sites and island searches can run in between.
   */
  private *loadPass(apply: boolean, late: () => boolean): Generator<void, { maxRatio: number; cracked: number }> {
    const g = this.world.grid;
    const id = ++L.gen;
    const stamp = L.stamp;
    const local = L.local;
    const n0 = this.targetCells.length;
    if (this.loadBuf.order.length < n0)
      this.loadBuf = { order: new Int32Array(n0), dist: new Int32Array(n0), load: new Float32Array(n0) };
    const { order, dist, load } = this.loadBuf;
    const KG = LUT.kg,
      CAP = LUT.cap,
      GLASS = LUT.glass;
    const mat = g.mat,
      tag = g.tag,
      pending = this.pending;
    const sx = g.sx,
      sxy = g.sx * g.sy;
    // Sites sit well inside their grids, so neighour indices never wrap.
    const D = [-sx, 1, -1, sxy, -sxy, sx];
    let n = 0;
    // Anchors: building voxels resting on a slab or the ground.
    for (let t = 0; t < n0; t++) {
      if ((t & 4095) === 0 && late()) yield;
      const i = this.targetCells[t];
      if (tag[i] !== Tag.Target || pending[i]) continue;
      const y = ((i / sx) | 0) % g.sy;
      const below = i - sx;
      if (y === 0 || (mat[below] && tag[below] !== Tag.Target)) {
        stamp[i] = id;
        local[i] = n;
        dist[n] = 0;
        order[n++] = i;
      }
    }
    // Breadth-first distance from the anchors. No load path continues out of glass.
    for (let h = 0; h < n; h++) {
      if ((h & 4095) === 0 && late()) yield;
      const i = order[h];
      const fromGlass = GLASS[mat[i]];
      for (let q = 0; q < 6; q++) {
        const j = i + D[q];
        if (tag[j] !== Tag.Target || stamp[j] === id || pending[j]) continue;
        if (fromGlass && !GLASS[mat[j]]) continue;
        stamp[j] = id;
        local[j] = n;
        dist[n] = dist[h] + 1;
        order[n++] = j;
      }
    }
    for (let k = 0; k < n; k++) load[k] = KG[mat[order[k]]];
    const sup = new Int32Array(6);
    for (let k = n - 1; k >= 0; k--) {
      if ((k & 4095) === 0 && late()) yield;
      const d = dist[k];
      if (d === 0) continue;
      const i = order[k];
      const selfGlass = GLASS[mat[i]];
      let ns = 0;
      // Glass carries only its own weight: route other load around it when possible.
      // Pass 0: neighbours one step closer. Pass 1: any closer neighbour (a header over
      // a window leans on its sides). Glass never takes load from anything but glass.
      for (let pass = 0; pass < 2 && ns === 0; pass++) {
        for (let q = 0; q < 6; q++) {
          const j = i + D[q];
          if (stamp[j] !== id) continue;
          const lj = local[j];
          if (pass === 0 ? dist[lj] !== d - 1 : dist[lj] >= d) continue;
          if (!selfGlass && GLASS[mat[j]]) continue;
          sup[ns++] = lj;
        }
      }
      if (ns === 0) continue; // only glass below: glass never carries the frame
      const share = load[k] / ns;
      for (let q = 0; q < ns; q++) load[sup[q]] += share;
    }
    let maxRatio = 0;
    const over: [number, number][] = [];
    const c = this.c3;
    for (let k = 0; k < n; k++) {
      // Panes only carry their own weight; they break from hits, not load.
      const m = mat[order[k]];
      if (!m || GLASS[m]) continue;
      const r = load[k] / CAP[m];
      if (r > maxRatio) maxRatio = r;
      if (r > 1 || (!apply && r > 0.5)) over.push([k, r]);
    }
    over.sort((a, b) => b[1] - a[1]);
    if (!apply) {
      this.lastOverloaded = over.slice(0, 10).map(([k, r]) => {
        g.coords(order[k], c);
        return { x: c[0], y: c[1], z: c[2], mat: g.mat[order[k]], ratio: r, load: load[k] };
      });
      return { maxRatio, cracked: 0 };
    }
    if (late()) yield;
    const toppled = yield* this.checkTopple(order, dist, n, id, late);
    if (toppled) return { maxRatio, cracked: -1 };
    const failing = over.filter(([k, r]) => r > 1 && mat[order[k]]);
    if (!failing.length) return { maxRatio, cracked: 0 };
    const nc = Math.min(failing.length, Math.max(5, failing.length >> 2));
    for (let k = 0; k < nc; k++) {
      g.coords(order[failing[k][0]], c);
      this.listener.onCreak(this.world.cellCenter(c[0], c[1], c[2]));
      this.destroyWorldCell(c[0], c[1], c[2], 'crack');
    }
    this.loadSeeds = true; // keep checking until it settles
    return { maxRatio, cracked: nc };
  }

  /**
   * Tipping check. For each separate standing structure, if its centre of mass sits
   * outside the footprint of what still holds it up, cut it loose and let the physics
   * tip it over toward the side that lost its support.
   */
  private *checkTopple(order: Int32Array, dist: Int32Array, n: number, id: number, late: () => boolean): Generator<void, boolean> {
    const g = this.world.grid;
    const c = this.c3;
    const local = L.local;
    const stamp = L.stamp;
    const sx = g.sx,
      sxy = g.sx * g.sy;
    const D = [-sx, 1, -1, sxy, -sxy, sx];
    const comp = new Int32Array(n);
    let toppled = false;
    let cid = 0;
    let steps = 0;
    const stack: number[] = [];
    for (let s = 0; s < n; s++) {
      if (comp[s]) continue;
      cid++;
      const cells: number[] = [];
      comp[s] = cid;
      stack.push(s);
      let mass = 0,
        mx = 0,
        mz = 0;
      let ax0 = 1e9,
        ax1 = -1e9,
        az0 = 1e9,
        az1 = -1e9;
      while (stack.length) {
        if ((++steps & 4095) === 0 && late()) yield;
        const k = stack.pop()!;
        const i = order[k];
        if (!g.mat[i]) continue;
        cells.push(i);
        const kg = LUT.kg[g.mat[i]];
        const cx = i % sx;
        const cz = (i / sxy) | 0;
        mass += kg;
        mx += kg * cx;
        mz += kg * cz;
        if (dist[k] === 0) {
          if (cx < ax0) ax0 = cx;
          if (cx > ax1) ax1 = cx;
          if (cz < az0) az0 = cz;
          if (cz > az1) az1 = cz;
        }
        for (let q = 0; q < 6; q++) {
          const j = i + D[q];
          if (stamp[j] !== id) continue;
          const lj = local[j];
          if (!comp[lj]) {
            comp[lj] = cid;
            stack.push(lj);
          }
        }
      }
      if (cells.length < 40 || ax1 < ax0) continue;
      const cx = mx / mass,
        cz = mz / mass;
      const margin = 1.5;
      if (cx < ax0 - margin || cx > ax1 + margin || cz < az0 - margin || cz > az1 + margin) {
        const push = new Vector3(cx - (ax0 + ax1) / 2, 0, cz - (az0 + az1) / 2).normalize();
        if (this.detach(cells, true, push) > 0) {
          g.coords(cells[0], c);
          this.listener.onCreak(this.world.cellCenter(c[0], c[1], c[2]));
          toppled = true;
        }
      }
    }
    return toppled;
  }

  /** How much of the shed has come down, 0..1. */
  demolishedFraction(): number {
    if (!this.targetTotal) return 0;
    let standing = this.targetInWorld;
    const m = new Matrix4();
    const v = new Vector3();
    for (const p of this.pieces) {
      const g = p.grid;
      p.matrix(m);
      for (let i = 0; i < g.mat.length; i++) {
        if (!g.mat[i] || g.tag[i] !== Tag.Target) continue;
        g.coords(i, this.c3);
        const [x, y, z] = this.c3;
        v.set((x + 0.5) * VOXEL, (y + 0.5) * VOXEL, (z + 0.5) * VOXEL).applyMatrix4(m);
        const ox = this.world.origin.x + (g.ox + x + 0.5) * VOXEL;
        const oy = this.world.origin.y + (g.oy + y + 0.5) * VOXEL;
        const oz = this.world.origin.z + (g.oz + z + 0.5) * VOXEL;
        // Down once it has dropped to half its old height, fallen a metre, or lies on the ground.
        const down = v.y < oy * 0.5 || oy - v.y > 1.0 || (v.y < 0.35 && Math.hypot(v.x - ox, v.z - oz) > 0.3);
        if (!down) standing++;
      }
    }
    return 1 - standing / this.targetTotal;
  }
}
