import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { B, SEA, WORLD_RADIUS, World } from './world';

const HALF = 0.3;
const HEIGHT = 1.7;
const EYE = 1.58;
const WALK = 4.6;
const SPRINT = 7.4;
const GRAVITY = 22;
const JUMP = 7.4;
const STEP = B + 0.06;

export interface MoveInput {
  /** Strafe (−1 left … 1 right) and forward (−1 back … 1 forward). */
  x: number;
  y: number;
  sprint: boolean;
}

/** First-person body: smooth acceleration, block collision, auto step-up, dodge dash. */
export class Player {
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  yaw = 0;
  pitch = 0;
  onGround = false;
  inWater = false;
  // Stats (the RPG layer owns the maximums).
  maxStamina = 100;
  stamina = 100;
  private staminaDelay = 0;
  /** Seconds of dodge left; while >0 the player can't be hurt. */
  dodgeT = 0;
  private dodgeDir = new Vector3();
  private eyeOffset = 0;
  private bob = 0;
  private bobAmp = 0;
  private landDip = 0;
  shake = 0;
  private shakeT = 0;
  /** Set for one frame when a footstep lands, for sound. */
  stepped = false;
  private lastBobSign = 1;

  constructor(private world: World) {}

  spawnAt(x: number, z: number, yaw = 0): void {
    this.pos.set(x, this.world.groundBelow(x, z) + 0.01, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = 0;
    this.eyeOffset = 0;
  }

  forward(out: Vector3): Vector3 {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  useStamina(n: number): boolean {
    if (this.stamina < n * 0.5) return false;
    this.stamina = Math.max(0, this.stamina - n);
    this.staminaDelay = 0.7;
    return true;
  }

  tryJump(): void {
    if (this.onGround && this.dodgeT <= 0) {
      this.vel.y = this.inWater ? JUMP * 0.7 : JUMP;
      this.onGround = false;
    }
  }

  tryDodge(input: MoveInput): boolean {
    if (this.dodgeT > 0 || !this.onGround) return false;
    if (!this.useStamina(26)) return false;
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    // Right is (cos yaw, 0, −sin yaw).
    let dx = fx * input.y + Math.cos(this.yaw) * input.x;
    let dz = fz * input.y - Math.sin(this.yaw) * input.x;
    const l = Math.hypot(dx, dz);
    if (l < 0.1) {
      // No direction held: hop backwards.
      dx = -fx;
      dz = -fz;
    } else {
      dx /= l;
      dz /= l;
    }
    this.dodgeDir.set(dx, 0, dz);
    this.dodgeT = 0.34;
    return true;
  }

  kick(dir: Vector3, power: number): void {
    this.vel.x += dir.x * power;
    this.vel.z += dir.z * power;
    this.vel.y = Math.max(this.vel.y, power * 0.35);
  }

  addShake(s: number): void {
    this.shake = Math.max(this.shake, s);
  }

  update(dt: number, input: MoveInput): void {
    this.stepped = false;
    this.inWater = this.pos.y < SEA - 0.35;
    const sprinting = input.sprint && !this.inWater && (input.y > 0.3 || Math.abs(input.x) > 0.3) && this.stamina > 1;
    const speed = (sprinting ? SPRINT : WALK) * (this.inWater ? 0.55 : 1);
    if (sprinting && this.onGround) {
      this.stamina = Math.max(0, this.stamina - 16 * dt);
      this.staminaDelay = 0.5;
    }
    this.staminaDelay -= dt;
    if (this.staminaDelay <= 0) this.stamina = Math.min(this.maxStamina, this.stamina + 34 * dt);

    // Wished velocity in world space.
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    let wx = fx * input.y + rx * input.x;
    let wz = fz * input.y + rz * input.x;
    const wl = Math.hypot(wx, wz);
    if (wl > 1) {
      wx /= wl;
      wz /= wl;
    }
    wx *= speed;
    wz *= speed;

    if (this.dodgeT > 0) {
      const k = this.dodgeT / 0.34;
      const s = 4 + 11 * k;
      this.vel.x = this.dodgeDir.x * s;
      this.vel.z = this.dodgeDir.z * s;
      this.dodgeT -= dt;
    } else {
      // Ease toward the wished velocity: quick to start, a little quicker to stop.
      const accel = this.onGround ? (wl > 0.05 ? 34 : 42) : 9;
      const ax = wx - this.vel.x;
      const az = wz - this.vel.z;
      const al = Math.hypot(ax, az);
      const step = accel * dt;
      if (al <= step) {
        this.vel.x = wx;
        this.vel.z = wz;
      } else {
        this.vel.x += (ax / al) * step;
        this.vel.z += (az / al) * step;
      }
    }

    this.vel.y -= GRAVITY * (this.inWater ? 0.45 : 1) * dt;
    if (this.inWater) this.vel.y = Math.max(this.vel.y, -3);

    const wasGround = this.onGround;
    const fallSpeed = this.vel.y;
    this.moveAxis(0, this.vel.x * dt);
    this.moveAxis(2, this.vel.z * dt);
    this.onGround = false;
    this.moveAxis(1, this.vel.y * dt);
    if (!wasGround && this.onGround && fallSpeed < -6) this.landDip = Math.min(0.16, -fallSpeed * 0.012);

    // Keep to the island.
    const r = Math.hypot(this.pos.x, this.pos.z);
    if (r > WORLD_RADIUS) {
      this.pos.x *= WORLD_RADIUS / r;
      this.pos.z *= WORLD_RADIUS / r;
    }

    // Head bob from ground speed.
    const hs = Math.hypot(this.vel.x, this.vel.z);
    const moving = this.onGround && hs > 0.5 && this.dodgeT <= 0;
    this.bobAmp = MathUtils.damp(this.bobAmp, moving ? Math.min(1, hs / SPRINT) : 0, 10, dt);
    if (moving) this.bob += dt * (5.2 + hs * 0.9);
    const sgn = Math.sign(Math.sin(this.bob));
    if (moving && sgn !== this.lastBobSign) this.stepped = true;
    this.lastBobSign = sgn;
    this.eyeOffset = MathUtils.damp(this.eyeOffset, 0, 14, dt);
    this.landDip = MathUtils.damp(this.landDip, 0, 9, dt);
    this.shake = Math.max(0, this.shake - dt * 2.2);
    this.shakeT += dt;
  }

  private moveAxis(axis: 0 | 1 | 2, d: number): void {
    if (d === 0) return;
    const p = this.pos;
    const steps = Math.ceil(Math.abs(d) / 0.2);
    const sd = d / steps;
    for (let n = 0; n < steps; n++) {
      if (axis === 0) p.x += sd;
      else if (axis === 1) p.y += sd;
      else p.z += sd;
      if (!this.overlaps()) continue;
      if (axis === 1) {
        if (sd < 0) {
          // Land on top of the block below.
          p.y = Math.floor(p.y / B + 1) * B;
          if (this.overlaps()) p.y -= sd;
          this.onGround = true;
        } else {
          p.y -= sd;
        }
        this.vel.y = 0;
        return;
      }
      // Horizontal: try to step up one block.
      const y0 = p.y;
      const target = Math.floor(y0 / B + 1) * B;
      if (target - y0 <= STEP && (this.onGround || this.vel.y <= 0.5) && this.dodgeT <= 0.3) {
        p.y = target + 0.001;
        if (!this.overlaps()) {
          this.eyeOffset -= p.y - y0;
          this.onGround = true;
          continue;
        }
        p.y = y0;
      }
      if (axis === 0) p.x -= sd;
      else p.z -= sd;
      if (axis === 0) this.vel.x = 0;
      else this.vel.z = 0;
      return;
    }
  }

  private overlaps(): boolean {
    const p = this.pos;
    const x0 = p.x - HALF;
    const x1 = p.x + HALF;
    const z0 = p.z - HALF;
    const z1 = p.z + HALF;
    const y0 = p.y + 0.001;
    const y1 = p.y + HEIGHT;
    for (let x = Math.floor(x0 / B); x <= Math.floor(x1 / B); x++)
      for (let z = Math.floor(z0 / B); z <= Math.floor(z1 / B); z++)
        for (let y = Math.floor(y0 / B); y <= Math.floor(y1 / B); y++)
          if (this.world.solidAt((x + 0.5) * B, (y + 0.5) * B, (z + 0.5) * B)) return true;
    return false;
  }

  /** Grounded and not blocked: ground height under the feet. */
  get eyeY(): number {
    return this.pos.y + EYE;
  }

  applyCamera(cam: PerspectiveCamera, hurtRoll: number): void {
    const bobY = Math.sin(this.bob * 2) * 0.04 * this.bobAmp;
    const bobX = Math.cos(this.bob) * 0.03 * this.bobAmp;
    const sk = this.shake * this.shake;
    const sx = (Math.sin(this.shakeT * 61) + Math.sin(this.shakeT * 37)) * 0.03 * sk;
    const sy = (Math.cos(this.shakeT * 53) + Math.sin(this.shakeT * 29)) * 0.03 * sk;
    cam.position.set(
      this.pos.x + Math.cos(this.yaw) * bobX,
      this.pos.y + EYE + this.eyeOffset - this.landDip + bobY + sy,
      this.pos.z - Math.sin(this.yaw) * bobX,
    );
    cam.rotation.order = 'YXZ';
    cam.rotation.set(this.pitch + sy * 0.5, this.yaw + sx, hurtRoll + bobX * 0.15);
  }
}
