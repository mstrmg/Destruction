import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Group,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
  type Material,
} from 'three';
import { FIXED_DT, RAPIER } from '../sim/physics';
import { matColor, matDef } from '../voxel/materials';
import { voxelMaterialAt } from './hammerTool';
import type { Tool, ToolContext } from './context';

const GRAVITY = 18;
/** How far the machine is brought to you when you pick it from further away than this. */
const FETCH_DISTANCE = 30;

const paint = new MeshStandardMaterial({ color: 0xe0a21a, roughness: 0.45, metalness: 0.1 });
const darkPaint = new MeshStandardMaterial({ color: 0x2a2b2d, roughness: 0.7, metalness: 0.2 });
const steel = new MeshStandardMaterial({ color: 0x5e6266, roughness: 0.35, metalness: 0.85 });
const rubber = new MeshStandardMaterial({ color: 0x1a1a1b, roughness: 0.9 });
const glassMat = new MeshStandardMaterial({ color: 0x3d5866, roughness: 0.05, metalness: 0.6, transparent: true, opacity: 0.16, depthWrite: false });
const craneRed = new MeshStandardMaterial({ color: 0xb8322a, roughness: 0.5, metalness: 0.15 });
const ballMat = new MeshStandardMaterial({ color: 0x2b2c2e, roughness: 0.32, metalness: 0.9 });

function box(w: number, h: number, d: number, mat: Material, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(new BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** Shortest signed angle from a to b. */
function angleTo(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

interface ChassisSpec {
  /** Track length, overall width, collider height (m). */
  len: number;
  width: number;
  height: number;
  /** Drive speed (m/s), track turn rate and upper-body slew rate (rad/s). */
  speed: number;
  turn: number;
  slew: number;
  /** Driver's eye, in the upper body's frame. */
  seat: Vector3;
  /** Outside view: distance behind and height above. */
  thirdDist: number;
  thirdUp: number;
}

/**
 * A tracked machine you sit in: drive with WASD or the stick (tank style), look with the mouse
 * or a drag; the upper body slews round to follow where you look. F / right click / VIEW
 * switches between the cab and an outside view.
 */
abstract class Vehicle implements Tool {
  abstract readonly id: string;
  abstract readonly label: string;
  abstract readonly action: string;
  abstract readonly hint: string;
  readonly action2 = 'VIEW';
  readonly vehicle = true;
  power = 1;
  /** Placed in the world at the ground under the machine, turned to the track heading. */
  readonly root = new Group();
  /** Slewing upper body, child of root. */
  readonly upper = new Group();
  heading = 0;
  upperYaw = 0;
  camYaw = 0;
  camPitch = -0.12;
  outside = false;
  protected body: RAPIER.RigidBody;
  protected collider: RAPIER.Collider;
  private controller: RAPIER.KinematicCharacterController;
  private vy = 0;
  protected active = false;
  protected throttle = 0;
  private euler = new Euler(0, 0, 0, 'YXZ');

  constructor(
    protected ctx: ToolContext,
    protected spec: ChassisSpec,
    x: number,
    z: number,
    heading: number,
  ) {
    const w = ctx.physics.world;
    this.body = w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, spec.height / 2 + 0.03, z));
    this.collider = w.createCollider(
      RAPIER.ColliderDesc.cuboid(spec.width / 2, spec.height / 2, spec.len / 2).setFriction(0.8),
      this.body,
    );
    ctx.physics.owners.set(this.collider.handle, { kind: 'tool' });
    this.controller = w.createCharacterController(0.03);
    this.controller.enableSnapToGround(0.4);
    this.controller.enableAutostep(0.25, 0.3, true);
    this.controller.setMaxSlopeClimbAngle((35 * Math.PI) / 180);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setCharacterMass(spec.len * spec.width * 900);
    this.heading = this.upperYaw = this.camYaw = heading;
    this.root.add(this.upper);
    ctx.scene.add(this.root);
    this.syncRoot();
  }

  protected abstract updateUpper(dt: number, active: boolean): void;
  protected onRelocate(): void {}

  select(): void {
    const ctx = this.ctx;
    const pp = ctx.player.position();
    const t = this.body.translation();
    if (Math.hypot(pp.x - t.x, pp.z - t.z) > FETCH_DISTANCE) {
      const spot = this.findClearSpot(pp.x, pp.z, ctx.player.yaw);
      this.relocate(spot.x, spot.z, ctx.player.yaw);
      ctx.hud.toast(`${this.label} brought over`, 'info');
    }
    this.camYaw = this.upperYaw;
    this.camPitch = -0.12;
    this.active = true;
    ctx.player.setPresent(false);
  }

  deselect(): void {
    this.active = false;
    this.release();
    const t = this.body.translation();
    const side = new Vector3(Math.cos(this.heading), 0, -Math.sin(this.heading));
    const d = this.spec.width / 2 + 1.0;
    // Step out on whichever side is clear.
    let out = { x: t.x + side.x * d, z: t.z + side.z * d };
    if (this.blocked(out.x, out.z, 0.4, 0.9)) out = { x: t.x - side.x * d, z: t.z - side.z * d };
    this.ctx.player.teleport(out.x, out.z, this.camYaw);
    this.ctx.player.setPresent(true);
    this.ctx.audio.engine(0);
  }

  abstract press(): void;
  abstract release(): void;

  secondary(): void {
    this.outside = !this.outside;
  }

  look(dx: number, dy: number): void {
    const sens = 0.0022;
    this.camYaw -= dx * sens;
    this.camPitch = Math.max(-1.2, Math.min(0.9, this.camPitch - dy * sens));
  }

  /** Is a box of this half-size at (x, z) overlapping anything solid other than the ground? */
  private blocked(x: number, z: number, hw: number, hh: number, hl = hw, yaw = 0): boolean {
    const shape = new RAPIER.Cuboid(hw, hh, hl);
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
    const hit = this.ctx.physics.world.intersectionWithShape(
      { x, y: hh + 0.05, z },
      q,
      shape,
      undefined,
      undefined,
      this.collider,
      undefined,
      (c) => this.ctx.physics.ownerOf(c)?.kind !== 'ground',
    );
    return hit !== null;
  }

  /** A free spot near (x, z) for the machine, searching outwards in rings. */
  private findClearSpot(x: number, z: number, yaw: number): { x: number; z: number } {
    const s = this.spec;
    for (let r = 0; r <= 20; r += 2) {
      const n = r === 0 ? 1 : 12;
      for (let i = 0; i < n; i++) {
        const a = yaw + Math.PI + (i / n) * Math.PI * 2;
        const cx = x - Math.sin(a) * r;
        const cz = z - Math.cos(a) * r;
        if (!this.blocked(cx, cz, s.width / 2 + 0.2, s.height / 2, s.len / 2 + 0.2, yaw)) return { x: cx, z: cz };
      }
    }
    return { x, z };
  }

  /** Park the machine at the nearest clear spot to (x, z). */
  bringTo(x: number, z: number, yaw: number): void {
    const spot = this.findClearSpot(x, z, yaw);
    this.relocate(spot.x, spot.z, yaw);
  }

  relocate(x: number, z: number, yaw: number): void {
    const p = { x, y: this.spec.height / 2 + 0.03, z };
    this.body.setTranslation(p, true);
    this.body.setNextKinematicTranslation(p);
    this.heading = this.upperYaw = this.camYaw = yaw;
    this.vy = 0;
    this.syncRoot();
    this.onRelocate();
  }

  /** Where the machine sits (ground level under its centre). */
  position(): Vector3 {
    return this.root.position.clone();
  }

  private syncRoot(): void {
    const t = this.body.translation();
    this.root.position.set(t.x, t.y - this.spec.height / 2 - 0.03, t.z);
    this.root.rotation.y = this.heading;
    this.upper.rotation.y = this.upperYaw - this.heading;
    this.root.updateMatrixWorld(true);
  }

  private drive(dt: number, active: boolean): void {
    const keys = this.ctx.player.keys;
    const stick = this.ctx.player.stick;
    let fwd = 0;
    let turn = 0;
    if (active) {
      if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1;
      if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1;
      if (keys.has('KeyA') || keys.has('ArrowLeft')) turn += 1;
      if (keys.has('KeyD') || keys.has('ArrowRight')) turn -= 1;
      if (Math.abs(stick.y) > 0.12) fwd += stick.y;
      if (Math.abs(stick.x) > 0.12) turn -= stick.x;
    }
    fwd = Math.max(-1, Math.min(1, fwd));
    turn = Math.max(-1, Math.min(1, turn));
    this.throttle += (Math.min(1, Math.abs(fwd) + Math.abs(turn) * 0.6) - this.throttle) * Math.min(1, dt * 4);
    const dh = turn * this.spec.turn * dt;
    this.heading += dh;
    // The upper body turns with the tracks unless it is slewing.
    this.upperYaw += dh;
    const dir = new Vector3(-Math.sin(this.heading), 0, -Math.cos(this.heading));
    this.vy = Math.min(0, this.vy - GRAVITY * dt);
    const move = dir.multiplyScalar(fwd * this.spec.speed * dt);
    move.y = this.vy * dt;
    this.controller.computeColliderMovement(this.collider, move, undefined, undefined, (c) => {
      const o = this.ctx.physics.ownerOf(c);
      // Push through small loose bits rather than stopping on them.
      return !(o?.kind === 'piece' && o.piece.mass < 120) && o?.kind !== 'tool';
    });
    const m = this.controller.computedMovement();
    if (this.controller.computedGrounded()) this.vy = 0;
    const t = this.body.translation();
    const next = { x: t.x + m.x, y: Math.max(this.spec.height / 2, t.y + m.y), z: t.z + m.z };
    this.body.setNextKinematicTranslation(next);
    this.body.setNextKinematicRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.heading));
    this.body.setTranslation(next, true);
    this.body.setRotation(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), this.heading), true);
  }

  update(dt: number, active: boolean): void {
    this.drive(dt, active);
    if (active) {
      const d = angleTo(this.upperYaw, this.camYaw);
      const step = this.spec.slew * dt;
      this.upperYaw += Math.max(-step, Math.min(step, d));
    }
    this.syncRoot();
    this.updateUpper(dt, active);
    if (active) this.placeCamera(dt);
  }

  private placeCamera(dt: number): void {
    const cam = this.ctx.camera;
    const player = this.ctx.player;
    player.shake = Math.max(0, player.shake - dt * 2.5);
    const s = player.shake * player.shake * 0.06 + this.throttle * 0.004;
    if (this.outside) {
      const back = new Vector3(Math.sin(this.camYaw), 0, Math.cos(this.camYaw));
      const p = this.root.position.clone().addScaledVector(back, this.spec.thirdDist * Math.cos(this.camPitch * 0.6));
      p.y += this.spec.thirdUp - Math.sin(this.camPitch) * this.spec.thirdDist * 0.6;
      p.y = Math.max(0.6, p.y);
      // Keep the camera out of buildings: pull it in along the line from the machine.
      const from = this.root.position.clone();
      from.y += this.spec.thirdUp * 0.5;
      const to = p.clone().sub(from);
      const len = to.length();
      to.divideScalar(len);
      const hit = this.ctx.physics.world.castRay(new RAPIER.Ray(from, to), len, true, undefined, undefined, undefined, undefined, (c) => {
        const k = this.ctx.physics.ownerOf(c)?.kind;
        return k === 'world' || k === 'ground';
      });
      if (hit) p.copy(from).addScaledVector(to, Math.max(1, hit.timeOfImpact - 0.4));
      cam.position.copy(p);
    } else {
      cam.position.copy(this.upper.localToWorld(this.spec.seat.clone()));
    }
    cam.position.x += (Math.random() - 0.5) * s;
    cam.position.y += (Math.random() - 0.5) * s;
    this.euler.set(this.camPitch + (Math.random() - 0.5) * s, this.camYaw, 0);
    cam.quaternion.setFromEuler(this.euler);
  }

  /** Reach of an aim ray from the camera, allowing for the outside view. */
  protected aimReach(reach: number): number {
    return reach + (this.outside ? this.spec.thirdDist + 2 : 1.5);
  }
}

/* ------------------------------------------------------------------------------------------- */

interface ExcavatorSpec extends ChassisSpec {
  /** Boom foot in the upper body's frame. */
  pivot: Vector3;
  /** Boom and stick lengths. */
  l1: number;
  l2: number;
  /** Bucket radius (dig sphere) and damage per second at the teeth. */
  bucket: number;
  dig: number;
  /** How fast the bucket moves (m/s). */
  armSpeed: number;
  reach: number;
}

export const MINI_EXCAVATOR: ExcavatorSpec = {
  len: 2.3,
  width: 1.5,
  height: 1.0,
  speed: 2.6,
  turn: 1.1,
  slew: 1.8,
  seat: new Vector3(-0.36, 1.42, -0.22),
  thirdDist: 6,
  thirdUp: 3.2,
  pivot: new Vector3(0.2, 1.05, -0.62),
  l1: 2.2,
  l2: 1.6,
  bucket: 0.35,
  dig: 320,
  armSpeed: 3,
  reach: 4,
};

export const FULL_EXCAVATOR: ExcavatorSpec = {
  len: 4.4,
  width: 2.9,
  height: 1.6,
  speed: 2.2,
  turn: 0.7,
  slew: 1.1,
  seat: new Vector3(-0.72, 2.12, -0.42),
  thirdDist: 10,
  thirdUp: 5.5,
  pivot: new Vector3(0.35, 1.9, -1.15),
  l1: 4.3,
  l2: 3.3,
  bucket: 0.6,
  dig: 620,
  armSpeed: 3.5,
  reach: 7.5,
};

/** Hydraulic excavator: aim to place the bucket, hold to drive it in and dig. */
export class ExcavatorTool extends Vehicle {
  readonly id: string;
  readonly label: string;
  readonly action = 'DIG';
  readonly hint =
    'Aim to place the bucket &middot; hold <b>mouse</b> to dig &middot; <b>WASD</b> drive &middot; <b>F</b> or <b>right click</b> outside view';
  private boom = new Group();
  private stick = new Group();
  private bucketG = new Group();
  private tip = new Vector3();
  private holding = false;
  private digging = 0;
  private bucketBody: RAPIER.RigidBody;
  private bucketCollider: RAPIER.Collider;
  private ex: ExcavatorSpec;

  constructor(ctx: ToolContext, kind: 'mini' | 'full', x: number, z: number, heading: number) {
    const spec = kind === 'mini' ? MINI_EXCAVATOR : FULL_EXCAVATOR;
    super(ctx, spec, x, z, heading);
    this.ex = spec;
    this.id = kind === 'mini' ? 'mini' : 'excavator';
    this.label = kind === 'mini' ? 'Mini excavator' : 'Excavator';
    this.buildModel();
    const w = ctx.physics.world;
    this.tip.copy(this.restTip());
    this.bucketBody = w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(this.tip.x, this.tip.y, this.tip.z));
    this.bucketCollider = w.createCollider(RAPIER.ColliderDesc.ball(spec.bucket * 0.8), this.bucketBody);
    ctx.physics.owners.set(this.bucketCollider.handle, { kind: 'tool' });
    this.solveArm(this.tip);
  }

  status(): string {
    return this.digging > 0.05 ? 'Digging' : this.outside ? 'Outside view' : 'In the cab';
  }

  private buildModel(): void {
    const s = this.ex;
    const trackH = s.height * 0.42;
    const tw = s.width * 0.28;
    for (const side of [-1, 1]) {
      this.root.add(box(tw, trackH, s.len, rubber, side * (s.width / 2 - tw / 2), trackH / 2, 0));
      // Idler wheels at the ends.
      for (const end of [-1, 1]) {
        const wheel = new Mesh(new CylinderGeometry(trackH * 0.42, trackH * 0.42, tw * 1.02, 14), steel);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(side * (s.width / 2 - tw / 2), trackH / 2, end * (s.len / 2 - trackH * 0.45));
        this.root.add(wheel);
      }
    }
    this.root.add(box(s.width * 0.5, trackH * 0.5, s.len * 0.7, darkPaint, 0, trackH * 0.55, 0));
    // Dozer blade at the front.
    this.root.add(box(s.width * 0.98, trackH * 0.7, 0.08 * s.width, paint, 0, trackH * 0.35, -s.len / 2 - 0.08));
    const deck = trackH + 0.06;
    const houseH = s.height * 0.75;
    const up = this.upper;
    up.add(box(s.width * 0.96, 0.12, s.len * 0.8, darkPaint, 0, deck + 0.06, 0.05));
    up.add(box(s.width * 0.5, houseH, s.len * 0.5, paint, s.width * 0.22, deck + 0.12 + houseH / 2, s.len * 0.12));
    up.add(box(s.width * 0.94, houseH * 0.7, s.len * 0.18, paint, 0, deck + 0.12 + houseH * 0.35, s.len * 0.38));
    // Cab: a frame with big windows on the left.
    const cabH = s.height * 1.15;
    const cx = -s.width * 0.25;
    const cz = -s.len * 0.08;
    const cw = s.width * 0.42;
    const cd = s.len * 0.42;
    const cy = deck + 0.12 + cabH / 2;
    up.add(box(cw, 0.06, cd, paint, cx, deck + 0.12 + cabH, cz));
    up.add(box(cw, cabH * 0.25, cd, paint, cx, deck + 0.12 + cabH * 0.125, cz));
    // Rear pillars only, so the view out of the front stays clear.
    for (const px of [-1, 1]) up.add(box(0.05, cabH, 0.05, darkPaint, cx + (px * cw) / 2, cy, cz + cd / 2));
    up.add(box(cw * 0.96, cabH * 0.74, 0.02, glassMat, cx, cy + cabH * 0.12, cz - cd / 2));
    up.add(box(0.02, cabH * 0.74, cd * 0.96, glassMat, cx - cw / 2, cy + cabH * 0.12, cz));
    up.add(box(0.02, cabH * 0.74, cd * 0.96, glassMat, cx + cw / 2, cy + cabH * 0.12, cz));
    // Exhaust stack.
    const pipe = new Mesh(new CylinderGeometry(0.03 * s.width, 0.03 * s.width, houseH * 0.5, 8), darkPaint);
    pipe.position.set(s.width * 0.35, deck + 0.12 + houseH * 1.2, s.len * 0.2);
    up.add(pipe);
    // Arm.
    const bw = 0.11 * s.width;
    this.boom.position.copy(s.pivot);
    this.boom.add(box(bw, bw * 1.4, s.l1, paint, 0, 0, -s.l1 / 2));
    this.stick.add(box(bw * 0.8, bw * 1.1, s.l2, paint, 0, 0, -s.l2 / 2));
    const r = s.bucket;
    const bucket = new Group();
    bucket.add(box(r * 1.7, 0.06 * s.width, r * 1.4, darkPaint, 0, -r * 0.55, -r * 0.2));
    bucket.add(box(r * 1.7, r * 1.2, 0.06 * s.width, darkPaint, 0, 0, r * 0.45));
    for (const side of [-1, 1]) bucket.add(box(0.05 * s.width, r * 1.2, r * 1.4, darkPaint, (side * r * 1.7) / 2, 0, -r * 0.2));
    for (let i = 0; i < 5; i++) bucket.add(box(r * 0.14, r * 0.1, r * 0.35, steel, -r * 0.7 + (i * r * 1.4) / 4, -r * 0.55, -r * 1.0));
    this.bucketG.add(bucket);
    up.add(this.boom, this.stick, this.bucketG);
    this.root.traverse((o) => {
      if ((o as Mesh).isMesh) o.castShadow = true;
    });
  }

  private restTip(): Vector3 {
    const s = this.ex;
    return this.upper.localToWorld(new Vector3(s.pivot.x, s.bucket + 0.1, s.pivot.z - (s.l1 + s.l2) * 0.55));
  }

  /** Two-bone IK in the arm's plane; returns the reachable tip in world space. */
  private solveArm(target: Vector3): Vector3 {
    const s = this.ex;
    const local = this.upper.worldToLocal(target.clone());
    let f = Math.max(0.6, -(local.z - s.pivot.z));
    let h = local.y - s.pivot.y;
    let d = Math.hypot(f, h);
    const dMin = Math.abs(s.l1 - s.l2) + 0.3;
    const dMax = s.l1 + s.l2 - 0.02;
    const dc = Math.max(dMin, Math.min(dMax, d));
    f *= dc / d;
    h *= dc / d;
    d = dc;
    const base = Math.atan2(h, f);
    const cosA = (s.l1 * s.l1 + d * d - s.l2 * s.l2) / (2 * s.l1 * d);
    const a1 = base + Math.acos(Math.max(-1, Math.min(1, cosA)));
    const ef = s.l1 * Math.cos(a1);
    const eh = s.l1 * Math.sin(a1);
    const a2 = Math.atan2(h - eh, f - ef);
    this.boom.rotation.x = a1;
    this.stick.position.set(s.pivot.x, s.pivot.y + eh, s.pivot.z - ef);
    this.stick.rotation.x = a2;
    const tipLocal = new Vector3(s.pivot.x, s.pivot.y + h, s.pivot.z - f);
    this.bucketG.position.copy(tipLocal);
    this.bucketG.rotation.x = a2 * 0.5 - 0.35;
    return this.upper.localToWorld(tipLocal);
  }

  protected onRelocate(): void {
    this.tip.copy(this.restTip());
    this.bucketBody.setTranslation(this.tip, true);
  }

  press(): void {
    this.holding = true;
  }

  release(): void {
    this.holding = false;
  }

  protected updateUpper(dt: number, active: boolean): void {
    const s = this.ex;
    const ctx = this.ctx;
    // Where the bucket should go.
    let desired: Vector3;
    let dir = new Vector3();
    if (active) {
      const reach = this.aimReach(s.reach);
      const hit = ctx.aim(reach);
      dir = new Vector3(0, 0, -1).applyQuaternion(ctx.camera.quaternion);
      if (hit) {
        const o = ctx.physics.ownerOf(hit.collider);
        if (o?.kind === 'ground') desired = hit.point.clone().add(new Vector3(0, s.bucket, 0));
        else desired = hit.point.clone().addScaledVector(dir, this.holding ? 0.5 : -s.bucket * 0.9);
      } else desired = ctx.camera.position.clone().addScaledVector(dir, reach);
    } else desired = this.restTip();
    desired.y = Math.max(s.bucket * 0.8, desired.y);
    // Move toward it at arm speed, stopping at anything solid.
    const delta = desired.clone().sub(this.tip);
    const dist = delta.length();
    let blocked = false;
    let moveDir = new Vector3();
    if (dist > 1e-4) {
      moveDir = delta.clone().divideScalar(dist);
      const step = Math.min(dist, s.armSpeed * dt);
      const ray = new RAPIER.Ray(this.tip, moveDir);
      const hit = ctx.physics.world.castRay(ray, step + s.bucket * 0.8, true, undefined, undefined, undefined, undefined, (c) => {
        const k = ctx.physics.ownerOf(c)?.kind;
        return k === 'world';
      });
      let go = step;
      if (hit) {
        go = Math.max(0, Math.min(step, hit.timeOfImpact - s.bucket * 0.8));
        blocked = true;
      }
      this.tip.addScaledVector(moveDir, go);
    }
    this.tip.copy(this.solveArm(this.tip));
    this.bucketBody.setNextKinematicTranslation(this.tip);
    // Dig.
    this.digging = Math.max(0, this.digging - dt * 3);
    if (active && this.holding) {
      const into = moveDir.lengthSq() > 0 ? moveDir : dir;
      const c = this.tip.clone().addScaledVector(into, s.bucket * 0.85);
      const broke = ctx.damageSphere(c, s.bucket * 1.15, s.dig * this.power * dt, 'impact');
      if (broke || blocked) {
        this.digging = 1;
        const hit = ctx.aim(this.aimReach(s.reach));
        const owner = hit ? ctx.physics.ownerOf(hit.collider) : undefined;
        const mat = owner && hit ? voxelMaterialAt(owner, hit.point.clone().addScaledVector(dir, 0.05)) : 0;
        ctx.audio.grind(matDef(mat || 1).sound, Math.min(1, 0.3 + broke * 0.05));
        if (broke) {
          ctx.dust.puff(c, matColor(mat || 1), Math.min(4, 1 + (broke >> 2)), 0.2, 0.5);
          ctx.player.shake = Math.min(0.5, ctx.player.shake + 0.04);
        }
      }
    }
    if (active) ctx.audio.engine(0.25 + this.throttle * 0.45 + this.digging * 0.3);
  }
}

/* ------------------------------------------------------------------------------------------- */

const CRANE: ChassisSpec = {
  len: 5.2,
  width: 3.4,
  height: 1.3,
  speed: 1.6,
  turn: 0.45,
  slew: 0.32,
  seat: new Vector3(-1.15, 2.45, -1.25),
  thirdDist: 20,
  thirdUp: 9,
};
const BOOM = 18;
const ROPE = 9.5;
const BALL_R = 0.5;
const BALL_KG = 2000;
const PIVOT = new Vector3(0, 2.3, -1.4);
const LUFF_MIN = 0.42;
const LUFF_MAX = 1.3;
/** Slowest and fastest a shove sends the ball (m/s). */
const PUSH = 4;
const MAX_SWING = 10;

/**
 * Crawler crane with a wrecking ball. The boom slews to where you look and luffs with your look
 * pitch (look down to lower and reach out, up to raise it). Click to give the ball a shove
 * the way you are facing; it swings on a rope and smashes what it hits.
 */
export class CraneTool extends Vehicle {
  readonly id = 'crane';
  readonly label = 'Wrecking ball';
  readonly action = 'PUSH';
  readonly hint =
    'Look to slew and raise or lower the boom &middot; <b>click</b> to swing the ball &middot; <b>WASD</b> drive &middot; <b>F</b> outside view';
  private boom = new Group();
  private luff = 0.75;
  private tipBody: RAPIER.RigidBody;
  readonly ball: RAPIER.RigidBody;
  private ballMesh: Group;
  private rope: Mesh;
  private pushCooldown = 0;
  private hitCooldown = 0;

  constructor(ctx: ToolContext, x: number, z: number, heading: number) {
    super(ctx, CRANE, x, z, heading);
    this.buildModel();
    const w = ctx.physics.world;
    const tip = this.tipWorld();
    this.tipBody = w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(tip.x, tip.y, tip.z));
    const start = { x: tip.x, y: Math.max(BALL_R, tip.y - ROPE), z: tip.z };
    this.ball = w.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(start.x, start.y, start.z).setLinearDamping(0.12).setAngularDamping(0.6).setCcdEnabled(true),
    );
    const vol = (4 / 3) * Math.PI * BALL_R ** 3;
    const bc = w.createCollider(RAPIER.ColliderDesc.ball(BALL_R).setDensity(BALL_KG / vol).setFriction(0.4).setRestitution(0.1), this.ball);
    ctx.physics.owners.set(bc.handle, { kind: 'tool' });
    w.createImpulseJoint(RAPIER.JointData.rope(ROPE, { x: 0, y: 0, z: 0 }, { x: 0, y: BALL_R, z: 0 }), this.tipBody, this.ball, true);
    this.ballMesh = new Group();
    const sphere = new Mesh(new SphereGeometry(BALL_R, 28, 18), ballMat);
    sphere.castShadow = true;
    this.ballMesh.add(sphere);
    const shackle = new Mesh(new CylinderGeometry(0.08, 0.12, 0.22, 10), steel);
    shackle.position.y = BALL_R + 0.06;
    this.ballMesh.add(shackle);
    ctx.scene.add(this.ballMesh);
    this.rope = new Mesh(new CylinderGeometry(0.025, 0.025, 1, 6), darkPaint);
    ctx.scene.add(this.rope);
    this.syncBall();
  }

  status(): string {
    const v = this.ball.linvel();
    return `Ball ${Math.hypot(v.x, v.y, v.z).toFixed(1)} m/s`;
  }

  private buildModel(): void {
    const s = CRANE;
    const trackH = 0.85;
    const tw = 0.9;
    for (const side of [-1, 1]) this.root.add(box(tw, trackH, s.len, rubber, side * (s.width / 2 - tw / 2), trackH / 2, 0));
    this.root.add(box(s.width * 0.6, 0.4, s.len * 0.6, darkPaint, 0, trackH * 0.6, 0));
    const up = this.upper;
    const deck = trackH + 0.25;
    up.add(box(2.4, 0.25, 4.6, darkPaint, 0, deck, 0.3));
    up.add(box(2.0, 1.6, 2.6, craneRed, 0.3, deck + 0.95, 1.1));
    up.add(box(2.6, 1.2, 0.9, darkPaint, 0, deck + 0.75, 2.55)); // counterweight
    // Cab on the left front.
    const cx = -1.15;
    const cz = -1.4;
    up.add(box(0.95, 0.35, 1.5, craneRed, cx, deck + 0.3, cz));
    up.add(box(0.95, 0.06, 1.5, craneRed, cx, deck + 1.9, cz));
    for (const px of [-1, 1]) up.add(box(0.05, 1.55, 0.05, darkPaint, cx + px * 0.47, deck + 1.1, cz + 0.74));
    up.add(box(0.9, 1.2, 0.02, glassMat, cx, deck + 1.15, cz - 0.75));
    up.add(box(0.02, 1.2, 1.45, glassMat, cx - 0.47, deck + 1.15, cz));
    // A-frame behind the boom foot.
    up.add(box(0.12, 2.2, 0.12, darkPaint, -0.6, deck + 1.9, 0.6));
    up.add(box(0.12, 2.2, 0.12, darkPaint, 0.6, deck + 1.9, 0.6));
    // Lattice boom: four chords with braces.
    const hw = 0.38;
    for (const [x, y] of [
      [-hw, -hw],
      [hw, -hw],
      [-hw, hw],
      [hw, hw],
    ])
      this.boom.add(box(0.09, 0.09, BOOM, craneRed, x, y, -BOOM / 2));
    const n = 12;
    for (let i = 0; i <= n; i++) {
      const z = -(i / n) * BOOM;
      this.boom.add(box(hw * 2, 0.04, 0.04, craneRed, 0, -hw, z));
      this.boom.add(box(hw * 2, 0.04, 0.04, craneRed, 0, hw, z));
      this.boom.add(box(0.04, hw * 2, 0.04, craneRed, -hw, 0, z));
      this.boom.add(box(0.04, hw * 2, 0.04, craneRed, hw, 0, z));
    }
    const sheave = new Mesh(new CylinderGeometry(0.3, 0.3, 0.2, 16), steel);
    sheave.rotation.z = Math.PI / 2;
    sheave.position.set(0, 0, -BOOM);
    this.boom.add(sheave);
    this.boom.position.copy(PIVOT);
    up.add(this.boom);
  }

  private tipWorld(): Vector3 {
    const local = new Vector3(PIVOT.x, PIVOT.y + Math.sin(this.luff) * BOOM, PIVOT.z - Math.cos(this.luff) * BOOM);
    return this.upper.localToWorld(local);
  }

  protected onRelocate(): void {
    const tip = this.tipWorld();
    this.tipBody.setTranslation(tip, true);
    this.ball.setTranslation({ x: tip.x, y: Math.max(BALL_R, tip.y - ROPE + 0.2), z: tip.z }, true);
    this.ball.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.ball.setAngvel({ x: 0, y: 0, z: 0 }, true);
  }

  press(): void {
    if (this.pushCooldown > 0) return;
    this.pushCooldown = 0.7;
    // Shove the ball toward whatever you are looking at, up to a sensible swing speed.
    const ctx = this.ctx;
    const hit = ctx.aim(90);
    const dir = new Vector3(0, 0, -1).applyQuaternion(ctx.camera.quaternion);
    const target = hit ? hit.point : ctx.camera.position.clone().addScaledVector(dir, 30);
    const p = this.ball.translation();
    const f = new Vector3(target.x - p.x, 0, target.z - p.z);
    const dist = f.length();
    if (dist < 0.1) f.set(dir.x, 0, dir.z);
    f.normalize();
    // Swing it at the target: faster the further it has to go, never slower than it already is.
    const v = this.ball.linvel();
    const along = v.x * f.x + v.z * f.z;
    const want = Math.max(along, Math.min(MAX_SWING, PUSH + dist * 1.2));
    const side = { x: v.x - f.x * along, z: v.z - f.z * along };
    this.ball.setLinvel({ x: f.x * want + side.x * 0.5, y: v.y, z: f.z * want + side.z * 0.5 }, true);
    this.ctx.audio.arm();
  }

  release(): void {}

  protected updateUpper(dt: number, active: boolean): void {
    this.pushCooldown -= dt;
    if (active) {
      const target = Math.max(LUFF_MIN, Math.min(LUFF_MAX, 0.9 + this.camPitch * 0.9));
      const d = target - this.luff;
      const step = 0.2 * dt;
      this.luff += Math.max(-step, Math.min(step, d));
      this.ctx.audio.engine(0.3 + this.throttle * 0.4 + Math.min(0.3, Math.abs(d)));
    }
    this.boom.rotation.x = this.luff;
    this.syncBall();
  }

  fixedUpdate(dt: number): void {
    const tip = this.tipWorld();
    this.tipBody.setNextKinematicTranslation(tip);
    // The ball wrecks what it swings into: damage just ahead of it, then lose some speed.
    this.hitCooldown -= dt;
    const v = this.ball.linvel();
    const speed = Math.hypot(v.x, v.y, v.z);
    if (speed < 1.8) return;
    const p = this.ball.translation();
    const ahead = new Vector3(p.x + v.x * FIXED_DT, p.y + v.y * FIXED_DT, p.z + v.z * FIXED_DT);
    const broke = this.ctx.damageSphere(ahead, BALL_R + 0.2, 6 * this.power * speed * speed, 'impact');
    if (broke > 0) {
      const k = Math.max(0.6, 1 - broke * 0.004);
      this.ball.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
      if (this.hitCooldown <= 0) {
        this.hitCooldown = 0.12;
        const d = ahead.distanceTo(this.ctx.camera.position);
        this.ctx.audio.impact('stone', Math.min(4000, broke * 60 * speed));
        this.ctx.dust.puff(ahead, new Color(0x9a948a), Math.min(10, 2 + (broke >> 2)), 0.5, 1.0);
        this.ctx.player.shake = Math.min(1, this.ctx.player.shake + Math.min(0.5, 6 / (d + 4)));
      }
    }
  }

  private syncBall(): void {
    const p = this.ball.translation();
    const r = this.ball.rotation();
    this.ballMesh.position.set(p.x, p.y, p.z);
    this.ballMesh.quaternion.set(r.x, r.y, r.z, r.w);
    const top = new Vector3(0, BALL_R + 0.12, 0).applyQuaternion(this.ballMesh.quaternion).add(this.ballMesh.position);
    const tip = this.tipWorld();
    const d = tip.clone().sub(top);
    const len = d.length();
    this.rope.position.copy(top).addScaledVector(d, 0.5);
    this.rope.scale.set(1, len, 1);
    this.rope.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), d.divideScalar(Math.max(1e-4, len)));
  }
}
