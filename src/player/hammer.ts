import { HammerSprite } from './hammerSprite';

/** Wind-up time for a full-power swing. */
export const MAX_CHARGE = 0.8;
const SWING_TIME = 0.13;
const RECOVER_TIME = 0.45;

type State = 'idle' | 'charging' | 'swinging' | 'recovering';

/**
 * The sledgehammer: a flat 2D sprite over the view plus the charge → swing → recover cycle.
 * `onStrike(power)` fires at the bottom of the swing; it returns whether anything was hit.
 */
export class Hammer {
  readonly sprite: HammerSprite;
  private state: State = 'idle';
  private t = 0;
  private charge = 0;
  private power = 0;
  private hitStop = 0;
  private hitSomething = false;
  onStrike: (power: number) => boolean = () => false;
  onSwing: () => void = () => {};

  constructor(overlay: HTMLElement) {
    this.sprite = new HammerSprite(overlay);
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
    this.sprite.update(dt);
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
    this.sprite.setPose(windup, strike);
  }
}
