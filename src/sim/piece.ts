import { Group, Matrix4, Mesh, MeshPhysicalMaterial, Quaternion, Vector3 } from 'three';
import { VOXEL, VoxelGrid } from '../voxel/grid';
import { meshGrid } from '../voxel/mesher';
import { greedyBoxes } from '../voxel/boxes';
import { matDef } from '../voxel/materials';
import { Physics, RAPIER } from './physics';

let nextId = 1;
/** Solver groups: pieces are group 3 and push on everything except the player. */
const PIECE_SOLVER_GROUPS = (0x0004 << 16) | 0xfffd;

/**
 * A loose rigid piece of voxels: something that broke away and is falling, tumbling or
 * lying as rubble. Its grid frame's (0,0,0) corner sits at the rigid body's origin.
 */
export class Piece {
  /** The site whose destruction system owns this piece. */
  site: import('./destruction').Destruction | null = null;
  readonly id = nextId++;
  readonly group = new Group();
  body: RAPIER.RigidBody;
  colliders: RAPIER.Collider[] = [];
  private opaque: Mesh | null = null;
  private glass: Mesh | null = null;
  dirty = false;
  mass = 0;
  /** Seconds since this piece was created; used to fade sounds and to age out tiny bits. */
  age = 0;
  /** While > 0, the piece is being pushed over in `leanDir` (a toppling frame racks over). */
  leanTime = 0;
  leanDir = new Vector3();

  constructor(
    readonly grid: VoxelGrid,
    private physics: Physics,
    private opaqueMat: MeshPhysicalMaterial,
    private glassMat: MeshPhysicalMaterial,
    position: Vector3,
    rotation: Quaternion,
    linvel?: Vector3,
    angvel?: Vector3,
  ) {
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation({ x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w })
      .setLinearDamping(0.05)
      .setAngularDamping(0.25)
      .setCanSleep(true);
    this.body = physics.world.createRigidBody(desc);
    if (linvel) this.body.setLinvel(linvel, true);
    if (angvel) this.body.setAngvel(angvel, true);
    this.rebuild();
    this.sync();
  }

  /** Rebuild mesh and colliders from the grid. */
  rebuild(): void {
    this.dirty = false;
    for (const c of this.colliders) this.physics.removeCollider(c);
    this.colliders.length = 0;
    const g = this.grid;
    const boxes = greedyBoxes(g, 0, 0, 0, g.sx, g.sy, g.sz, true);
    let mass = 0;
    for (const b of boxes) {
      const hx = ((b.x1 - b.x0) * VOXEL) / 2,
        hy = ((b.y1 - b.y0) * VOXEL) / 2,
        hz = ((b.z1 - b.z0) * VOXEL) / 2;
      const def = matDef(b.mat);
      const density = def.kg / (VOXEL * VOXEL * VOXEL);
      mass += def.kg * (b.x1 - b.x0) * (b.y1 - b.y0) * (b.z1 - b.z0);
      const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
        .setTranslation(b.x0 * VOXEL + hx, b.y0 * VOXEL + hy, b.z0 * VOXEL + hz)
        .setDensity(density)
        .setFriction(0.75)
        .setRestitution(0.04)
        .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
        .setSolverGroups(PIECE_SOLVER_GROUPS);
      const c = this.physics.world.createCollider(desc, this.body);
      this.physics.owners.set(c.handle, { kind: 'piece', piece: this });
      this.colliders.push(c);
    }
    this.mass = mass;
    // Report hits and heavy sustained pressure; light resting contacts stay quiet.
    const threshold = Math.max(400, mass * 9.81 * 0.3);
    for (const c of this.colliders) c.setContactForceEventThreshold(threshold);

    const res = meshGrid(g);
    this.opaque = this.swap(this.opaque, res.opaque, this.opaqueMat, true);
    this.glass = this.swap(this.glass, res.glass, this.glassMat, false);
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
    this.group.add(m);
    return m;
  }

  sync(): void {
    const t = this.body.translation();
    const r = this.body.rotation();
    this.group.position.set(t.x, t.y, t.z);
    this.group.quaternion.set(r.x, r.y, r.z, r.w);
  }

  /** Body transform as a matrix (grid-local metres → world). */
  matrix(out = new Matrix4()): Matrix4 {
    const t = this.body.translation();
    const r = this.body.rotation();
    return out.compose(new Vector3(t.x, t.y, t.z), new Quaternion(r.x, r.y, r.z, r.w), new Vector3(1, 1, 1));
  }

  dispose(): void {
    for (const c of this.colliders) this.physics.owners.delete(c.handle);
    this.physics.world.removeRigidBody(this.body);
    this.colliders.length = 0;
    this.opaque?.geometry.dispose();
    this.glass?.geometry.dispose();
    this.group.removeFromParent();
  }
}
