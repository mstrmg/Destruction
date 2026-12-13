import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, PerspectiveCamera } from 'three';

/** Wind-up time for a full-power swing. */
export const MAX_CHARGE = 0.8;
const SWING_TIME = 0.13;
const RECOVER_TIME = 0.6;

type State = 'idle' | 'charging' | 'swinging' | 'recovering';

/**
 * The sledgehammer: a held viewmodel plus the charge → swing → recover cycle.
 * `onStrike(power)` fires at the bottom of the swing; it returns whether anything was hit.
 */
export class Hammer {
  readonly group = new Group();
  private pivot = new Group();
  private state: State = 'idle';
  private t = 0;
  private charge = 0;
  private power = 0;
  private hitStop = 0;
  private hitSomething = false;
  onStrike: (power: number) => boolean = () => false;
  onSwing: () => void = () => {};

  constructor(camera: PerspectiveCamera) {
    const wood = new MeshStandardMaterial({ color: 0x8a6239, roughness: 0.6 });
    const steel = new MeshPhysicalMaterial({ color: 0x5b6066, roughness: 0.35, metalness: 1, clearcoat: 0.3 });
    const grip = new MeshStandardMaterial({ color: 0x1d1d1f, roughness: 0.9 });
    const handle = new Mesh(new CylinderGeometry(0.018, 0.022, 0.85, 10), wood);
    handle.position.y = 0.32;
    const gripM = new Mesh(new CylinderGeometry(0.024, 0.024, 0.18, 10), grip);
    gripM.position.y = 0.0;
    const head = new Mesh(new BoxGeometry(0.22, 0.09, 0.09), steel);
    head.position.y = 0.76;
    for (const m of [handle, gripM, head]) {
      m.castShadow = false;
      this.pivot.add(m);
    }
    // Pivot sits at the hands; the hammer rests on the right shoulder.
    this.group.add(this.pivot);
    this.pivot.scale.setScalar(0.85);
    this.group.position.set(0.32, -0.38, -0.45);
    camera.add(this.group);
    this.pose(0, 0);
  }

  get busy(): boolean {
    return this.state === 'swinging' || this.state === 'recovering';
  }

  get chargeFraction(): number {
    return this.state === 'charging' ? Math.min(1, this.charge / MAX_CHARGE) : 0;
  }

  press(): void {
    if (this.state === 'idle') {
      this.state = 'charging';
      this.charge = 0;
    }
  }

  release(): void {
    if (this.state !== 'charging') return;
    // A tap still swings at a third of full power.
    this.power = 0.33 + 0.67 * Math.min(1, this.charge / MAX_CHARGE);
    this.state = 'swinging';
    this.t = 0;
    this.onSwing();
  }

  /** Brief freeze on a solid hit sells the weight. */
  freeze(seconds: number): void {
    this.hitStop = seconds;
  }

  update(dt: number): void {
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      return;
    }
    switch (this.state) {
      case 'idle':
        this.pose(0, 0);
        break;
      case 'charging':
        this.charge += dt;
        this.pose(Math.min(1, this.charge / MAX_CHARGE), 0);
        break;
      case 'swinging': {
        this.t += dt;
        const k = Math.min(1, this.t / SWING_TIME);
        this.pose(Math.max(0, this.power - k * 2), k);
        if (k >= 1) {
          this.hitSomething = this.onStrike(this.power);
          this.state = 'recovering';
          this.t = 0;
        }
        break;
      }
      case 'recovering': {
        this.t += dt;
        const k = Math.min(1, this.t / RECOVER_TIME);
        // Ease back to rest; bounce a little if we hit something hard.
        const e = 1 - (1 - k) * (1 - k);
        this.pose(0, (1 - e) * (this.hitSomething ? 0.85 : 1.1));
        if (k >= 1) this.state = 'idle';
        break;
      }
    }
  }

  /** windup: 0..1 raise behind the head. strike: 0..1 swing down through the target. */
  private pose(windup: number, strike: number): void {
    const restX = -0.95;
    const upX = 0.55; // raised over the shoulder, head behind
    const downX = -1.95; // driven forward and down
    const x = restX + (upX - restX) * windup + (downX - restX) * strike;
    this.pivot.rotation.set(x, 0.15 - 0.15 * strike, -0.35 + 0.25 * windup + 0.3 * strike);
    this.group.position.set(0.3 - 0.12 * strike, -0.42 + 0.1 * windup - 0.05 * strike, -0.42 - 0.1 * strike);
  }
}
