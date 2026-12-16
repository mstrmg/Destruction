import RAPIER from '@dimforge/rapier3d-compat';
import type { Piece } from './piece';
import type { StaticWorld } from './world';

export { RAPIER };

export type Owner =
  | { kind: 'world'; chunk: number; world: StaticWorld }
  | { kind: 'tool' }
  | { kind: 'piece'; piece: Piece }
  | { kind: 'player' }
  | { kind: 'ground' };

export const FIXED_DT = 1 / 60;

/** Thin wrapper around the Rapier world plus a collider → owner lookup. */
export class Physics {
  readonly world: RAPIER.World;
  readonly events: RAPIER.EventQueue;
  readonly owners = new Map<number, Owner>();
  readonly fixedBody: RAPIER.RigidBody;

  static async create(): Promise<Physics> {
    await RAPIER.init();
    return new Physics();
  }

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DT;
    this.events = new RAPIER.EventQueue(true);
    this.fixedBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    // Ground: a thick slab whose top face is y = 0.
    const ground = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(300, 1, 300).setTranslation(0, -1, 0).setFriction(0.9),
      this.fixedBody,
    );
    this.owners.set(ground.handle, { kind: 'ground' });
  }

  ownerOf(c: RAPIER.Collider): Owner | undefined {
    return this.owners.get(c.handle);
  }

  removeCollider(c: RAPIER.Collider): void {
    this.owners.delete(c.handle);
    this.world.removeCollider(c, true);
  }
}
