import { Euler, PerspectiveCamera, Vector3 } from 'three';
import { Physics, RAPIER } from '../sim/physics';

const RADIUS = 0.3;
const HALF_HEIGHT = 0.55; // capsule total height = 2 * (0.55 + 0.3) = 1.7 m
const EYE = 0.72; // eye height above the capsule centre
const WALK = 3.6;
const RUN = 5.6;
const JUMP = 4.6;
const GRAVITY = 18;
/** How fast walking speed eases in, out, and in the air (1/s). */
const ACCEL = 14;
const DECEL = 11;
const AIR_ACCEL = 2.5;
/** Solver groups: member of group 2, interacts with everything except pieces (group 3). */
const PLAYER_SOLVER_GROUPS = (0x0002 << 16) | 0xfffb;

/** First-person walker using Rapier's kinematic character controller. */
export class Player {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  private controller: RAPIER.KinematicCharacterController;
  yaw = 0;
  pitch = 0;
  private vy = 0;
  private knock = new Vector3();
  readonly keys = new Set<string>();
  grounded = false;
  /** Walk-cycle phase (radians) and 0..1 strength, for the head bob and the tool sprite. */
  bob = 0;
  bobAmount = 0;
  /** Analog move from touch controls: x strafe right, y forward, each -1..1. */
  readonly stick = { x: 0, y: 0 };
  /** Touch buttons. */
  touchJump = false;
  /** Camera shake amount, decays over time. */
  shake = 0;
  private euler = new Euler(0, 0, 0, 'YXZ');
  /** Horizontal walking velocity (eased toward the wished speed). */
  private vel = new Vector3();
  /** Body position after the previous and the latest physics step. */
  private prev = new Vector3();
  private cur = new Vector3();
  private eyeY = 0;
  private speed = 0;
  private tmpF = new Vector3();
  private tmpR = new Vector3();
  private tmpW = new Vector3();
  private tmpP = new Vector3();

  constructor(
    private physics: Physics,
    private camera: PerspectiveCamera,
    spawn: { x: number; z: number; yaw: number },
  ) {
    const w = physics.world;
    this.body = w.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, HALF_HEIGHT + RADIUS + 0.05, spawn.z),
    );
    // Falling pieces pass through the player in the solver (a kinematic body would hold up
    // a whole roof); the game detects the overlap and knocks the player aside instead.
    this.collider = w.createCollider(
      RAPIER.ColliderDesc.capsule(HALF_HEIGHT, RADIUS).setFriction(0).setSolverGroups(PLAYER_SOLVER_GROUPS),
      this.body,
    );
    physics.owners.set(this.collider.handle, { kind: 'player' });
    this.controller = w.createCharacterController(0.02);
    this.controller.enableAutostep(0.32, 0.12, true);
    this.controller.enableSnapToGround(0.25);
    this.controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setCharacterMass(80);
    this.yaw = spawn.yaw;
    this.cur.set(spawn.x, HALF_HEIGHT + RADIUS + 0.05, spawn.z);
    this.prev.copy(this.cur);
    this.eyeY = this.cur.y;

    window.addEventListener('keydown', (e) => this.keys.add(e.code));
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  look(dx: number, dy: number): void {
    const sens = 0.0022;
    this.yaw -= dx * sens;
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch - dy * sens));
  }

  /** Shove the player, e.g. when a falling piece clips them. */
  knockback(dir: Vector3, strength: number): void {
    this.knock.addScaledVector(dir, strength);
    this.vy = Math.max(this.vy, strength * 0.35);
    this.shake = Math.min(1, this.shake + strength * 0.08);
  }

  /**
   * Movement, run once per physics step (fixed 60 Hz) just before the world steps, so the
   * kinematic body always gets exactly one target per step. The camera is drawn between
   * the last two steps in `updateCamera`, which keeps motion smooth at any frame rate.
   */
  fixedUpdate(dt: number, enabled: boolean): void {
    const forward = this.tmpF.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = this.tmpR.set(-forward.z, 0, forward.x);
    const wish = this.tmpW.set(0, 0, 0);
    if (enabled) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) wish.add(forward);
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) wish.sub(forward);
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) wish.add(right);
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) wish.sub(right);
    }
    if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? RUN : WALK);
    else if (enabled) {
      // Touch stick: speed follows how far it is pushed; full tilt runs.
      const mag = Math.min(1, Math.hypot(this.stick.x, this.stick.y));
      if (mag > 0.08) {
        wish.addScaledVector(forward, this.stick.y).addScaledVector(right, this.stick.x).normalize();
        wish.multiplyScalar(mag > 0.92 ? RUN : WALK * mag);
      }
    }
    // Ease into and out of a walk instead of snapping to full speed: quick on the ground,
    // a little control in the air.
    const accel = this.grounded ? (wish.lengthSq() > 0 ? ACCEL : DECEL) : AIR_ACCEL;
    const k = 1 - Math.exp(-accel * dt);
    this.vel.x += (wish.x - this.vel.x) * k;
    this.vel.z += (wish.z - this.vel.z) * k;

    if (this.grounded && enabled && (this.keys.has('Space') || this.touchJump)) this.vy = JUMP;
    this.touchJump = false;
    this.vy -= GRAVITY * dt;
    const move = { x: (this.vel.x + this.knock.x) * dt, y: this.vy * dt, z: (this.vel.z + this.knock.z) * dt };
    this.knock.multiplyScalar(Math.max(0, 1 - 6 * dt));

    this.controller.computeColliderMovement(this.collider, move, undefined, undefined, (c) => {
      // Don't get stuck on tiny loose bits; walk through them.
      const o = this.physics.ownerOf(c);
      return !(o?.kind === 'piece' && o.piece.mass < 6);
    });
    const m = this.controller.computedMovement();
    this.grounded = this.controller.computedGrounded();
    if (this.grounded && this.vy < 0) this.vy = 0;
    if (this.vy > 0 && m.y < move.y * 0.5) this.vy = 0; // bumped head
    // Walking into a wall: drop the speed that went into it so you don't stick to it.
    if (Math.abs(m.x) < Math.abs(move.x) * 0.5) this.vel.x *= 0.5;
    if (Math.abs(m.z) < Math.abs(move.z) * 0.5) this.vel.z *= 0.5;
    const c = this.cur;
    this.prev.copy(c);
    c.set(c.x + m.x, c.y + m.y, c.z + m.z);
    if (c.y < -5) {
      c.y = 2;
      this.prev.copy(c);
      this.vy = 0;
    }
    this.body.setNextKinematicTranslation(c);
    this.speed = Math.hypot(m.x, m.z) / dt;
  }

  /** Per frame: place the camera between the last two physics steps (`alpha` 0..1). */
  updateCamera(dt: number, alpha: number): void {
    const p = this.tmpP.lerpVectors(this.prev, this.cur, Math.min(1, Math.max(0, alpha)));
    // Steps and kerbs lift the body in one go; let the eye follow over a moment.
    const lift = p.y - this.eyeY;
    this.eyeY = lift > 0 && lift < 0.45 ? this.eyeY + lift * (1 - Math.exp(-14 * dt)) : p.y;
    if (this.grounded && this.speed > 0.5) this.bob += dt * this.speed * 2.4;
    const target = this.grounded ? Math.min(1, this.speed / WALK) : 0;
    this.bobAmount += (target - this.bobAmount) * Math.min(1, dt * 8);
    const bobY = Math.sin(this.bob) * 0.028 * this.bobAmount;
    const sway = Math.cos(this.bob * 0.5) * 0.012 * this.bobAmount;
    this.shake = Math.max(0, this.shake - dt * 2.5);
    const s = this.shake * this.shake * 0.06;
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    this.camera.position.set(
      p.x + rx * sway + (Math.random() - 0.5) * s,
      this.eyeY + EYE + bobY + (Math.random() - 0.5) * s,
      p.z + rz * sway + (Math.random() - 0.5) * s,
    );
    this.euler.set(this.pitch + (Math.random() - 0.5) * s, this.yaw + (Math.random() - 0.5) * s, 0);
    this.camera.quaternion.setFromEuler(this.euler);
  }

  /** Move the player (teleport); y is put back on the ground. */
  teleport(x: number, z: number, yaw?: number): void {
    this.body.setTranslation({ x, y: HALF_HEIGHT + RADIUS + 0.4, z }, true);
    this.body.setNextKinematicTranslation({ x, y: HALF_HEIGHT + RADIUS + 0.4, z });
    this.cur.set(x, HALF_HEIGHT + RADIUS + 0.4, z);
    this.prev.copy(this.cur);
    this.eyeY = this.cur.y;
    this.vel.set(0, 0, 0);
    this.vy = 0;
    this.knock.set(0, 0, 0);
    if (yaw !== undefined) {
      this.yaw = yaw;
      this.pitch = 0;
    }
  }

  /** On foot or not: while driving a machine the walker's collider is switched off. */
  setPresent(on: boolean): void {
    this.collider.setEnabled(on);
  }

  position(): Vector3 {
    return this.cur.clone();
  }
}
