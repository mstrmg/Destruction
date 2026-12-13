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

const CX = Math.ceil(WORLD_X / CHUNK);
const CY = Math.ceil(WORLD_Y / CHUNK);
const CZ = Math.ceil(WORLD_Z / CHUNK);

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
  readonly grid = new VoxelGrid(WORLD_X, WORLD_Y, WORLD_Z);
  readonly group = new Group();
  private chunks: ChunkState[] = [];
  private meshDirty = new Set<number>();
  private colliderDirty = new Set<number>();

  constructor(
    private physics: Physics,
    private opaqueMat: MeshPhysicalMaterial,
    private glassMat: MeshPhysicalMaterial,
  ) {
    for (let i = 0; i < CX * CY * CZ; i++) this.chunks.push({ opaque: null, glass: null, colliders: [] });
    this.group.position.copy(WORLD_ORIGIN);
  }

  chunkIndex(cx: number, cy: number, cz: number): number {
    return cx + CX * (cy + CY * cz);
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
    if (lx === CHUNK - 1 && cx < CX - 1) this.meshDirty.add(this.chunkIndex(cx + 1, cy, cz));
    if (ly === 0 && cy > 0) this.meshDirty.add(this.chunkIndex(cx, cy - 1, cz));
    if (ly === CHUNK - 1 && cy < CY - 1) this.meshDirty.add(this.chunkIndex(cx, cy + 1, cz));
    if (lz === 0 && cz > 0) this.meshDirty.add(this.chunkIndex(cx, cy, cz - 1));
    if (lz === CHUNK - 1 && cz < CZ - 1) this.meshDirty.add(this.chunkIndex(cx, cy, cz + 1));
  }

  buildAll(): void {
    for (let cz = 0; cz < CZ; cz++)
      for (let cy = 0; cy < CY; cy++)
        for (let cx = 0; cx < CX; cx++) {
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
    const cx = ci % CX;
    const t = (ci - cx) / CX;
    const cy = t % CY;
    const cz = (t - cy) / CY;
    const x0 = cx * CHUNK,
      y0 = cy * CHUNK,
      z0 = cz * CHUNK;
    return [x0, y0, z0, Math.min(x0 + CHUNK, WORLD_X), Math.min(y0 + CHUNK, WORLD_Y), Math.min(z0 + CHUNK, WORLD_Z)];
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
    const o = WORLD_ORIGIN;
    for (const b of boxes) {
      const hx = ((b.x1 - b.x0) * VOXEL) / 2,
        hy = ((b.y1 - b.y0) * VOXEL) / 2,
        hz = ((b.z1 - b.z0) * VOXEL) / 2;
      const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(o.x + b.x0 * VOXEL + hx, o.y + b.y0 * VOXEL + hy, o.z + b.z0 * VOXEL + hz)
        .setFriction(0.85);
      const c = this.physics.world.createCollider(desc, this.physics.fixedBody);
      this.physics.owners.set(c.handle, { kind: 'world', chunk: ci });
      st.colliders.push(c);
    }
  }

  /** World-space centre of a cell. */
  cellCenter(x: number, y: number, z: number, out = new Vector3()): Vector3 {
    return out.set(
      WORLD_ORIGIN.x + (x + 0.5) * VOXEL,
      WORLD_ORIGIN.y + (y + 0.5) * VOXEL,
      WORLD_ORIGIN.z + (z + 0.5) * VOXEL,
    );
  }

  /** Cell coordinates containing a world-space point. */
  cellAt(p: { x: number; y: number; z: number }): [number, number, number] {
    return [
      Math.floor((p.x - WORLD_ORIGIN.x) / VOXEL),
      Math.floor((p.y - WORLD_ORIGIN.y) / VOXEL),
      Math.floor((p.z - WORLD_ORIGIN.z) / VOXEL),
    ];
  }
}
