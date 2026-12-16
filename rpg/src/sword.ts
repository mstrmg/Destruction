/**
 * The sword, drawn flat over the view (not an object in the 3D world), plus the timing of a
 * three-swing combo. The art is drawn once into an offscreen canvas with soft shading and an
 * ink outline; each frame it is just placed and rotated.
 */

interface Pose {
  x: number; // fraction of screen width from the grip's rest spot
  y: number; // fraction of screen height
  r: number; // degrees
}

interface Swing {
  wind: Pose;
  strike: Pose;
  /** Seconds. */
  windT: number;
  strikeT: number;
  recoverT: number;
  /** Damage multiplier. */
  power: number;
  /** Trail arc: centre (screen fractions), radius, start and end angles (degrees). */
  arc: [number, number, number, number, number];
}

const REST: Pose = { x: 0, y: 0, r: -26 };

const SWINGS: Swing[] = [
  {
    wind: { x: 0.05, y: 0.02, r: 28 },
    strike: { x: -0.42, y: -0.06, r: -96 },
    windT: 0.09,
    strikeT: 0.12,
    recoverT: 0.26,
    power: 1,
    arc: [0.5, 0.62, 0.36, -10, 200],
  },
  {
    wind: { x: -0.44, y: -0.02, r: -92 },
    strike: { x: 0.06, y: 0.03, r: 36 },
    windT: 0.1,
    strikeT: 0.12,
    recoverT: 0.26,
    power: 1.1,
    arc: [0.5, 0.6, 0.36, 195, -15],
  },
  {
    wind: { x: -0.1, y: -0.24, r: -6 },
    strike: { x: -0.2, y: 0.2, r: -58 },
    windT: 0.16,
    strikeT: 0.12,
    recoverT: 0.4,
    power: 1.7,
    arc: [0.5, 0.36, 0.34, 120, 60],
  },
];

type Phase = 'idle' | 'wind' | 'strike' | 'recover';

const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const easeIn = (t: number) => t * t;

export class Sword {
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private art: HTMLCanvasElement;
  private phase: Phase = 'idle';
  private t = 0;
  private combo = 0;
  private queued = false;
  private from: Pose = { ...REST };
  private pose: Pose = { ...REST };
  private trail = 0;
  private trailSwing = 0;
  /** Glow along the edge from upgrades, 0..3. */
  sharpness = 0;
  private sway = { x: 0, y: 0 };
  private dpr = 1;
  /** Set when the strike connects; read once per frame. */
  hitNow = false;
  hitPower = 1;
  hitIndex = 0;
  visible = true;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'sword';
    document.body.appendChild(this.canvas);
    this.g = this.canvas.getContext('2d')!;
    this.art = drawSwordArt(0);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  setSharpness(n: number): void {
    if (n === this.sharpness) return;
    this.sharpness = n;
    this.art = drawSwordArt(n);
  }

  private resize(): void {
    this.dpr = Math.min(window.devicePixelRatio, 1.5);
    this.canvas.width = Math.round(window.innerWidth * this.dpr);
    this.canvas.height = Math.round(window.innerHeight * this.dpr);
  }

  get busy(): boolean {
    return this.phase === 'wind' || this.phase === 'strike';
  }

  /** Ask for a swing. Returns true if one starts now (for stamina and sound). */
  press(): boolean {
    if (this.phase === 'idle') {
      this.start(0);
      return true;
    }
    if (this.phase === 'strike' || this.phase === 'recover') this.queued = true;
    return false;
  }

  /** Called when a queued swing begins, so the caller can spend stamina. */
  onSwingStart: (index: number) => boolean = () => true;

  private start(index: number): void {
    if (!this.onSwingStart(index)) {
      this.phase = 'recover';
      this.t = 0;
      return;
    }
    this.combo = index;
    this.phase = 'wind';
    this.t = 0;
    this.from = { ...this.pose };
    this.queued = false;
    this.struck = false;
  }

  cancel(): void {
    this.phase = 'recover';
    this.t = 0;
    this.queued = false;
    this.from = { ...this.pose };
  }

  update(dt: number, lookDX: number, lookDY: number, bob: number): void {
    this.hitNow = false;
    const s = SWINGS[this.combo];
    this.t += dt;
    if (this.phase === 'wind') {
      const k = Math.min(1, this.t / s.windT);
      lerpPose(this.pose, this.from, s.wind, ease(k));
      if (k >= 1) {
        this.phase = 'strike';
        this.t = 0;
        this.trail = 1;
        this.trailSwing = this.combo;
      }
    } else if (this.phase === 'strike') {
      const k = Math.min(1, this.t / s.strikeT);
      lerpPose(this.pose, s.wind, s.strike, easeIn(k) * 0.4 + ease(k) * 0.6);
      if (k >= 0.45 && !this.struck) {
        this.struck = true;
        this.hitIndex = this.combo;
        this.hitNow = true;
        this.hitPower = s.power;
      }
      if (k >= 1) {
        this.phase = 'recover';
        this.t = 0;
        this.from = { ...this.pose };
      }
    } else if (this.phase === 'recover') {
      const k = Math.min(1, this.t / s.recoverT);
      if (this.queued && this.t > 0.04) {
        this.start((this.combo + 1) % SWINGS.length);
      } else {
        lerpPose(this.pose, this.from, REST, ease(k));
        if (k >= 1) {
          this.phase = 'idle';
          this.combo = 0;
        }
      }
    }
    this.trail = Math.max(0, this.trail - dt * 5);
    // Sword lags a little behind the view when you turn.
    this.sway.x += (-lookDX * 0.0006 - this.sway.x) * Math.min(1, dt * 9);
    this.sway.y += (-lookDY * 0.0006 - this.sway.y) * Math.min(1, dt * 9);
    this.sway.x = Math.max(-0.05, Math.min(0.05, this.sway.x));
    this.sway.y = Math.max(-0.05, Math.min(0.05, this.sway.y));
    this.draw(bob);
  }

  private struck = false;

  private draw(bob: number): void {
    const g = this.g;
    const W = this.canvas.width;
    const H = this.canvas.height;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    if (!this.visible) return;

    // Motion trail.
    if (this.trail > 0.01) {
      const [cx, cy, rad, a0, a1] = SWINGS[this.trailSwing].arc;
      const steps = 22;
      const R = rad * H;
      g.save();
      g.globalCompositeOperation = 'lighter';
      for (let n = 0; n < steps; n++) {
        const f = n / steps;
        const a = ((a0 + (a1 - a0) * f) * Math.PI) / 180;
        const a2 = ((a0 + (a1 - a0) * (f + 1 / steps)) * Math.PI) / 180;
        const alpha = this.trail * Math.sin(f * Math.PI) * 0.32;
        g.strokeStyle = this.sharpness > 0 ? `rgba(255,190,120,${alpha})` : `rgba(230,240,255,${alpha})`;
        g.lineWidth = H * 0.05 * Math.sin(f * Math.PI);
        g.beginPath();
        g.arc(cx * W, cy * H, R, -a, -a2, a1 > a0);
        g.stroke();
      }
      g.restore();
    }

    const p = this.pose;
    const scale = (H * 0.66) / this.art.height;
    const gx = W * 0.5 + H * (0.5 + p.x * 1.6 + this.sway.x) + Math.cos(bob) * H * 0.012;
    const gy = H * (1.06 + p.y + this.sway.y) + Math.abs(Math.sin(bob)) * H * 0.016;
    g.translate(gx, gy);
    g.rotate((p.r * Math.PI) / 180);
    g.scale(scale, scale);
    // The art's grip sits at 82% of its height.
    g.drawImage(this.art, -this.art.width / 2, -this.art.height * 0.82);
  }
}

function lerpPose(out: Pose, a: Pose, b: Pose, t: number): void {
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.r = a.r + (b.r - a.r) * t;
}

/** Paint the sword: steel blade with a fuller, brass guard, leather grip, ink outline. */
function drawSwordArt(sharp: number): HTMLCanvasElement {
  const w = 220;
  const h = 1000;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const cx = w / 2;
  const tipY = 20;
  const guardY = 700;
  const bw = 34; // half blade width at the guard
  const ink = '#15110f';

  const blade = new Path2D();
  blade.moveTo(cx, tipY);
  blade.bezierCurveTo(cx + bw * 0.6, tipY + 60, cx + bw, tipY + 180, cx + bw, guardY - 40);
  blade.lineTo(cx + bw * 0.9, guardY);
  blade.lineTo(cx - bw * 0.9, guardY);
  blade.lineTo(cx - bw, guardY - 40);
  blade.bezierCurveTo(cx - bw, tipY + 180, cx - bw * 0.6, tipY + 60, cx, tipY);

  // Outline first, thick, so the colour sits inside it.
  g.lineJoin = 'round';
  g.lineWidth = 14;
  g.strokeStyle = ink;
  g.stroke(blade);

  // Two-tone steel: a lit half and a shaded half, softly banded.
  const steel = g.createLinearGradient(cx - bw, 0, cx + bw, 0);
  steel.addColorStop(0, '#8d97a3');
  steel.addColorStop(0.46, '#c9d2db');
  steel.addColorStop(0.5, '#eef3f7');
  steel.addColorStop(0.54, '#9aa5b1');
  steel.addColorStop(1, '#5d6670');
  g.fillStyle = steel;
  g.fill(blade);
  // Vertical sheen toward the tip.
  const sheen = g.createLinearGradient(0, tipY, 0, guardY);
  sheen.addColorStop(0, 'rgba(255,255,255,0.35)');
  sheen.addColorStop(0.4, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(20,30,40,0.25)');
  g.fillStyle = sheen;
  g.fill(blade);
  // Fuller groove.
  g.strokeStyle = 'rgba(40,50,60,0.55)';
  g.lineWidth = 7;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(cx, tipY + 170);
  g.lineTo(cx, guardY - 30);
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.5)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(cx + 5, tipY + 175);
  g.lineTo(cx + 5, guardY - 34);
  g.stroke();
  // Ember glow on the edge from whetstone upgrades.
  if (sharp > 0) {
    g.save();
    g.globalCompositeOperation = 'lighter';
    g.shadowColor = '#ff8a2a';
    g.shadowBlur = 10 + sharp * 8;
    g.strokeStyle = `rgba(255,150,60,${0.35 + sharp * 0.15})`;
    g.lineWidth = 3 + sharp;
    g.stroke(blade);
    g.restore();
  }

  // Cross-guard.
  const guard = new Path2D();
  guard.roundRect(cx - 96, guardY - 4, 192, 30, 12);
  g.lineWidth = 12;
  g.strokeStyle = ink;
  g.stroke(guard);
  const brass = g.createLinearGradient(0, guardY - 4, 0, guardY + 26);
  brass.addColorStop(0, '#f3d27a');
  brass.addColorStop(0.45, '#c79a3e');
  brass.addColorStop(1, '#7a5520');
  g.fillStyle = brass;
  g.fill(guard);
  g.fillStyle = 'rgba(255,255,255,0.4)';
  g.fillRect(cx - 86, guardY + 1, 172, 4);

  // Grip with leather wrap.
  const grip = new Path2D();
  grip.roundRect(cx - 20, guardY + 26, 40, 190, 8);
  g.lineWidth = 12;
  g.strokeStyle = ink;
  g.stroke(grip);
  const leather = g.createLinearGradient(cx - 20, 0, cx + 20, 0);
  leather.addColorStop(0, '#3a2414');
  leather.addColorStop(0.45, '#7a4a28');
  leather.addColorStop(1, '#2a180c');
  g.fillStyle = leather;
  g.fill(grip);
  g.strokeStyle = 'rgba(15,8,4,0.6)';
  g.lineWidth = 4;
  for (let y = guardY + 40; y < guardY + 210; y += 22) {
    g.beginPath();
    g.moveTo(cx - 19, y);
    g.lineTo(cx + 19, y + 12);
    g.stroke();
  }

  // Pommel.
  g.beginPath();
  g.arc(cx, guardY + 236, 28, 0, Math.PI * 2);
  g.lineWidth = 12;
  g.strokeStyle = ink;
  g.stroke();
  const pom = g.createRadialGradient(cx - 9, guardY + 226, 4, cx, guardY + 236, 30);
  pom.addColorStop(0, '#ffe7a0');
  pom.addColorStop(0.5, '#c79a3e');
  pom.addColorStop(1, '#6a4818');
  g.fillStyle = pom;
  g.fill();
  return c;
}
