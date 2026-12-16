import { AdditiveBlending, CanvasTexture, PointLight, Sprite, SpriteMaterial, type Scene, type Vector3 } from 'three';

/**
 * The cutting torch's flame, drawn live on a flat canvas over the tool picture (like the
 * tool itself it is not in the 3D world): a white-hot core at the nozzle, a blue inner
 * flame and a flickering orange plume, with embers flying off while it cuts. At the spot
 * being cut, a small glow and a warm flickering light are placed in the world.
 */

interface Puff {
  u: number; // 0 at the nozzle .. 1 at the end of the jet
  side: number; // -1..1 sideways wander
  seed: number;
}

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
}

const PUFFS = 34;
const MAX_EMBERS = 60;

/** A soft round blob of one colour, pre-drawn once and stamped many times. */
function blob(rgb: string, size = 64): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, `rgba(${rgb},1)`);
  grad.addColorStop(0.35, `rgba(${rgb},0.55)`);
  grad.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

export class TorchFlame {
  readonly canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private puffs: Puff[] = [];
  private embers: Ember[] = [];
  private time = 0;
  private level = 0;
  private visible = false;
  private readonly white = blob('255,250,240');
  private readonly cyan = blob('150,215,255');
  private readonly blue = blob('60,120,255');
  private readonly orange = blob('255,120,30');
  private readonly yellow = blob('255,200,80');
  private readonly light: PointLight;
  private readonly glow: Sprite;

  constructor(parent: HTMLElement, scene: Scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'tool-fx';
    this.canvas.style.display = 'none';
    parent.appendChild(this.canvas);
    this.g = this.canvas.getContext('2d')!;
    for (let i = 0; i < PUFFS; i++) this.puffs.push({ u: i / PUFFS, side: Math.random() * 2 - 1, seed: Math.random() * 100 });
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      this.canvas.width = Math.round(window.innerWidth * dpr);
      this.canvas.height = Math.round(window.innerHeight * dpr);
    };
    resize();
    window.addEventListener('resize', resize);

    // Always in the scene (intensity 0 when idle) so turning it on never recompiles shaders.
    this.light = new PointLight(0xff8a3a, 0, 3.2, 2);
    scene.add(this.light);
    const tex = new CanvasTexture(blob('255,170,90', 128));
    this.glow = new Sprite(new SpriteMaterial({ map: tex, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    this.glow.scale.setScalar(0.35);
    this.glow.visible = false;
    scene.add(this.glow);
  }

  show(on: boolean): void {
    this.visible = on;
    this.canvas.style.display = on ? '' : 'none';
    if (!on) {
      this.light.intensity = 0;
      this.glow.visible = false;
      this.embers.length = 0;
    }
  }

  /**
   * Draw one frame. `tip` is the nozzle and a point along its axis in canvas pixels,
   * `running` whether the trigger is held, `hit` the world spot being cut (or null).
   */
  update(dt: number, tip: [number, number, number, number] | null, running: boolean, hit: Vector3 | null): void {
    if (!this.visible) return;
    this.time += dt;
    this.level += ((running ? 1 : 0) - this.level) * Math.min(1, dt * (running ? 14 : 6));
    const g = this.g;
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // World glow and light where the flame meets the work.
    const flick = 0.75 + 0.25 * Math.sin(this.time * 47) * Math.sin(this.time * 13.3);
    if (hit && running) {
      this.light.position.copy(hit);
      this.light.intensity = 2.4 * flick * this.level;
      this.glow.position.copy(hit);
      this.glow.visible = true;
      this.glow.material.opacity = 0.85 * this.level * flick;
      this.glow.scale.setScalar(0.28 + 0.08 * flick);
    } else {
      this.light.intensity *= 0.6;
      this.glow.material.opacity *= 0.6;
      if (this.glow.material.opacity < 0.02) this.glow.visible = false;
    }
    if (!tip) return;

    // The jet shoots from the nozzle toward the crosshair, where the cutting happens.
    const [tx, ty] = tip;
    let dx = this.canvas.width / 2 - tx;
    let dy = this.canvas.height / 2 - ty;
    const axisLen = Math.hypot(dx, dy) || 1;
    dx /= axisLen;
    dy /= axisLen;
    const px = -dy;
    const py = dx;
    const k = this.canvas.height / 720;
    const lvl = this.level;
    const len = (28 + 190 * lvl) * k * (1 + 0.05 * Math.sin(this.time * 31));
    g.globalCompositeOperation = 'lighter';

    // Plume: puffs stream out along the jet, swelling and cooling from blue to orange.
    const speed = 2.2 + 2.8 * lvl;
    for (const p of this.puffs) {
      p.u += dt * speed * (0.8 + 0.4 * ((p.seed * 7) % 1));
      if (p.u >= 1) {
        p.u -= 1;
        p.side = Math.random() * 2 - 1;
      }
      const u = p.u;
      const wob = Math.sin(this.time * 20 + p.seed * 3) * 0.5 + p.side * 0.6;
      const spread = (3 + 34 * u * u) * k * (0.5 + 0.7 * lvl);
      const x = tx + dx * len * u + px * wob * spread;
      const y = ty + dy * len * u + py * wob * spread - u * u * 10 * k * lvl;
      const r = (6 + 46 * u) * k * (0.55 + 0.7 * lvl);
      const fade = Math.pow(1 - u, 1.4);
      let img: HTMLCanvasElement;
      let a: number;
      if (u < 0.22) {
        img = this.cyan;
        a = 0.55;
      } else if (u < 0.45) {
        img = lvl > 0.5 && p.side > 0.3 ? this.yellow : this.blue;
        a = 0.45;
      } else {
        img = p.side > -0.2 ? this.orange : this.yellow;
        a = 0.6 * lvl + 0.12;
      }
      g.globalAlpha = Math.min(1, a * fade * (0.7 + 0.3 * flick));
      g.drawImage(img, x - r, y - r, r * 2, r * 2);
    }

    // Inner cones: a sharp blue flame and a white-hot core right at the nozzle.
    const cone = (img: HTMLCanvasElement, l: number, w: number, alpha: number) => {
      g.save();
      g.translate(tx + dx * l * 0.5, ty + dy * l * 0.5);
      g.rotate(Math.atan2(dy, dx));
      g.globalAlpha = alpha;
      g.drawImage(img, -l * 0.6, -w, l * 1.2, w * 2);
      g.restore();
    };
    cone(this.blue, len * 0.55, (7 + 5 * lvl) * k, 0.9);
    cone(this.cyan, len * 0.32, (4 + 3 * lvl) * k, 1);
    cone(this.white, len * 0.16, (2.5 + 2 * lvl) * k, 1);
    // Heat haze glow at the nozzle.
    const hr = (14 + 18 * lvl) * k * flick;
    g.globalAlpha = 0.35 + 0.3 * lvl;
    g.drawImage(this.cyan, tx - hr, ty - hr, hr * 2, hr * 2);

    // Embers thrown off the end of the jet while cutting.
    if (running && hit && this.embers.length < MAX_EMBERS) {
      const n = Math.random() < dt * 40 ? 2 : 0;
      for (let i = 0; i < n; i++) {
        const sx = tx + dx * len * 0.95;
        const sy = ty + dy * len * 0.95;
        const sp = (120 + Math.random() * 260) * k;
        const ang = Math.atan2(dy, dx) + Math.PI + (Math.random() - 0.5) * 2.4;
        const max = 0.25 + Math.random() * 0.35;
        this.embers.push({ x: sx, y: sy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 80 * k, life: max, max });
      }
    }
    for (let i = this.embers.length - 1; i >= 0; i--) {
      const e = this.embers[i];
      e.life -= dt;
      if (e.life <= 0) {
        this.embers.splice(i, 1);
        continue;
      }
      e.vy += 900 * k * dt;
      const ox = e.x;
      const oy = e.y;
      e.x += e.vx * dt;
      e.y += e.vy * dt;
      const t = e.life / e.max;
      g.globalAlpha = t;
      g.strokeStyle = t > 0.5 ? '#ffe2a0' : '#ff9a40';
      g.lineWidth = 2 * k;
      g.beginPath();
      g.moveTo(ox, oy);
      g.lineTo(e.x, e.y);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }
}
