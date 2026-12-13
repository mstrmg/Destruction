import { Group, Mesh, MeshPhysicalMaterial, Vector3 } from 'three';
import { VOXEL, VoxelGrid } from '../voxel/grid';
import { meshRegion } from '../voxel/mesher';
import { greedyBoxes } from '../voxel/boxes';
import { Physics, RAPIER } from './physics';

export const WORLD_X = 240;
export const WORLD_Y = 48;
export const WORLD_Z = 240;
export const CHUNK = 16;
/** World-space position of cell (0,0,0)'s min corner. The lot is centred on the origin. */
export const WORLD_ORIGIN = new Vector3(-(WORLD_X * VOXEL) / 2, 0, -(WORLD_Z * VOXEL) / 2);


interface ChunkState {
  opaque: Mesh | null;
  glass: Mesh | null;
  colliders: RAPIER.Collider[];
}

/**
 * The static, anchored voxel world: everything still standing in place. Pieces that
 * break free leave this grid and become `Piece`s.
 */
export class StaticWorld {
  readonly grid: VoxelGrid;
  readonly group = new Group();
  /** World-space position of this site's cell (0,0,0) min corner. Its y is always 0 (ground). */
  readonly origin: Vector3;
  /** Set by the site's Destruction. */
  destruction: import('./destruction').Destruction | null = null;
  private CX: number;
  private CY: number;
  private CZ: number;
  private chunks: ChunkState[] = [];
  private meshDirty = new Set<number>();
  private colliderDirty = new Set<number>();

  constructor(
    private physics: Physics,
    private opaqueMat: MeshPhysicalMaterial,
    private glassMat: MeshPhysicalMaterial,
    size: { x: number; y: number; z: number } = { x: WORLD_X, y: WORLD_Y, z: WORLD_Z },
    origin: Vector3 = WORLD_ORIGIN,
    readonly name = 'site',
  ) {
    this.grid = new VoxelGrid(size.x, size.y, size.z);
    this.origin = origin.clone();
    this.CX = Math.ceil(size.x / CHUNK);
    this.CY = Math.ceil(size.y / CHUNK);
    this.CZ = Math.ceil(size.z / CHUNK);
    for (let i = 0; i < this.CX * this.CY * this.CZ; i++) this.chunks.push({ opaque: null, glass: null, colliders: [] });
    this.group.position.copy(this.origin);
  }

  chunkIndex(cx: number, cy: number, cz: number): number {
    return cx + this.CX * (cy + this.CY * cz);
  }

  /** Mark the cell's chunk (and neighbours when on a border, for culling and AO) as needing a rebuild. */
  markDirty(x: number, y: number, z: number): void {
    const cx = (x / CHUNK) | 0,
      cy = (y / CHUNK) | 0,
      cz = (z / CHUNK) | 0;
    const ci = this.chunkIndex(cx, cy, cz);
    this.meshDirty.add(ci);
    this.colliderDirty.add(ci);
    const lx = x - cx * CHUNK,
      ly = y - cy * CHUNK,
      lz = z - cz * CHUNK;
    if (lx === 0 && cx > 0) this.meshDirty.add(this.chunkIndex(cx - 1, cy, cz));
    if (lx === CHUNK - 1 && cx < this.CX - 1) this.meshDirty.add(this.chunkIndex(cx + 1, cy, cz));
    if (ly === 0 && cy > 0) this.meshDirty.add(this.chunkIndex(cx, cy - 1, cz));
    if (ly === CHUNK - 1 && cy < this.CY - 1) this.meshDirty.add(this.chunkIndex(cx, cy + 1, cz));
    if (lz === 0 && cz > 0) this.meshDirty.add(this.chunkIndex(cx, cy, cz - 1));
    if (lz === CHUNK - 1 && cz < this.CZ - 1) this.meshDirty.add(this.chunkIndex(cx, cy, cz + 1));
  }

  buildAll(): void {
    for (let cz = 0; cz < this.CZ; cz++)
      for (let cy = 0; cy < this.CY; cy++)
        for (let cx = 0; cx < this.CX; cx++) {
          const ci = this.chunkIndex(cx, cy, cz);
          this.rebuildMesh(ci);
          this.rebuildColliders(ci);
        }
    this.meshDirty.clear();
    this.colliderDirty.clear();
  }

  /** Colliders update immediately (gameplay depends on them); meshes are rate-limited. */
  update(maxMeshes = 10): void {
    for (const ci of this.colliderDirty) this.rebuildColliders(ci);
    this.colliderDirty.clear();
    let n = 0;
    for (const ci of this.meshDirty) {
      this.rebuildMesh(ci);
      this.meshDirty.delete(ci);
      if (++n >= maxMeshes) break;
    }
  }

  get pendingMeshes(): number {
    return this.meshDirty.size;
  }

  private bounds(ci: number): [number, number, number, number, number, number] {
    const cx = ci % this.CX;
    const t = (ci - cx) / this.CX;
    const cy = t % this.CY;
    const cz = (t - cy) / this.CY;
    const x0 = cx * CHUNK,
      y0 = cy * CHUNK,
      z0 = cz * CHUNK;
    return [x0, y0, z0, Math.min(x0 + CHUNK, this.grid.sx), Math.min(y0 + CHUNK, this.grid.sy), Math.min(z0 + CHUNK, this.grid.sz)];
  }

  private rebuildMesh(ci: number): void {
    const st = this.chunks[ci];
    const [x0, y0, z0, x1, y1, z1] = this.bounds(ci);
    const res = meshRegion(this.grid, x0, y0, z0, x1, y1, z1);
    st.opaque = this.swap(st.opaque, res.opaque, this.opaqueMat, true);
    st.glass = this.swap(st.glass, res.glass, this.glassMat, false);
  }

  private swap(old: Mesh | null, geo: Mesh['geometry'] | null, mat: MeshPhysicalMaterial, shadows: boolean): Mesh | null {
    if (old) {
      old.geometry.dispose();
      if (!geo) {
        this.group.remove(old);
        return null;
      }
      old.geometry = geo;
      return old;
    }
    if (!geo) return null;
    const m = new Mesh(geo, mat);
    m.castShadow = shadows;
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    this.group.add(m);
    return m;
  }

  private rebuildColliders(ci: number): void {
    const st = this.chunks[ci];
    for (const c of st.colliders) this.physics.removeCollider(c);
    st.colliders.length = 0;
    const [x0, y0, z0, x1, y1, z1] = this.bounds(ci);
    const boxes = greedyBoxes(this.grid, x0, y0, z0, x1, y1, z1, false);
    const o = this.origin;
    for (const b of boxes) {
      const hx = ((b.x1 - b.x0) * VOXEL) / 2,
        hy = ((b.y1 - b.y0) * VOXEL) / 2,
        hz = ((b.z1 - b.z0) * VOXEL) / 2;
      const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(o.x + b.x0 * VOXEL + hx, o.y + b.y0 * VOXEL + hy, o.z + b.z0 * VOXEL + hz)
        .setFriction(0.85);
      const c = this.physics.world.createCollider(desc, this.physics.fixedBody);
      this.physics.owners.set(c.handle, { kind: 'world', chunk: ci, world: this });
      st.colliders.push(c);
    }
  }

  /** World-space centre of a cell. */
  cellCenter(x: number, y: number, z: number, out = new Vector3()): Vector3 {
    return out.set(
      this.origin.x + (x + 0.5) * VOXEL,
      this.origin.y + (y + 0.5) * VOXEL,
      this.origin.z + (z + 0.5) * VOXEL,
    );
  }

  /** True if a world-space point lies inside this site's box. */
  contains(p: { x: number; y: number; z: number }, margin = 0): boolean {
    const o = this.origin;
    const g = this.grid;
    return (
      p.x >= o.x - margin &&
      p.z >= o.z - margin &&
      p.y >= o.y - margin &&
      p.x <= o.x + g.sx * VOXEL + margin &&
      p.y <= o.y + g.sy * VOXEL + margin &&
      p.z <= o.z + g.sz * VOXEL + margin
    );
  }

  /** Cell coordinates containing a world-space point. */
  cellAt(p: { x: number; y: number; z: number }): [number, number, number] {
    return [
      Math.floor((p.x - this.origin.x) / VOXEL),
      Math.floor((p.y - this.origin.y) / VOXEL),
      Math.floor((p.z - this.origin.z) / VOXEL),
    ];
  }
}
