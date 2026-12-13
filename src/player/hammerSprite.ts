/**
 * Flat, pixel-art first-person sledgehammer drawn on a 2D canvas laid over the 3D view,
 * in the style of classic sprite shooters. Nothing here exists in the 3D scene.
 *
 * Each frame is painted with Canvas2D at a low resolution, then quantised: alpha is
 * dithered to on/off, colours are reduced to a small ramp with ordered dithering, and
 * silhouette edges get a dark outline. The canvas is scaled up with nearest-neighbour.
 */

const W = 540;
const H = 240;
/** Redraw rate. Low on purpose: the stepped motion is part of the look. */
const FPS = 18;

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

interface Pose {
  gx: number; // lower-hand grip position, sprite pixels
  gy: number;
  ang: number; // handle angle in degrees; 0 = straight up, positive leans right
  scale: number;
}

const REST: Pose = { gx: 352, gy: 258, ang: -22, scale: 1 };
const RAISED: Pose = { gx: 372, gy: 248, ang: 38, scale: 1.12 };
const STRUCK: Pose = { gx: 286, gy: 278, ang: -8, scale: 0.86 };

function blend(windup: number, strike: number): Pose {
  const f = (k: keyof Pose) => REST[k] + (RAISED[k] - REST[k]) * windup + (STRUCK[k] - REST[k]) * strike;
  return { gx: f('gx'), gy: f('gy'), ang: f('ang'), scale: f('scale') };
}

export class HammerSprite {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private acc = 1;
  private windup = 0;
  private strike = 0;
  private trail: Pose[] = [];
  private bobX = 0;
  private bobY = 0;

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'viewmodel';
    this.canvas.width = W;
    this.canvas.height = H;
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
  }

  /** windup 0..1 raises the hammer back over the shoulder; strike 0..1 drives it down at the crosshair. */
  setPose(windup: number, strike: number): void {
    this.windup = windup;
    this.strike = strike;
  }

  /** Walk bob: phase in radians, amount 0..1. */
  setBob(phase: number, amount: number): void {
    this.bobX = Math.cos(phase * 0.5) * 7 * amount;
    this.bobY = Math.abs(Math.sin(phase * 0.5)) * 6 * amount;
  }

  update(dt: number): void {
    this.acc += dt;
    if (this.acc < 1 / FPS) return;
    this.acc = 0;
    const pose = blend(this.windup, this.strike);
    pose.gx += this.bobX;
    pose.gy += this.bobY;
    // Keep the last couple of poses while swinging fast for a dithered smear.
    const swinging = this.strike > 0.05 && this.strike < 0.98;
    this.trail = swinging ? [...this.trail.slice(-1), pose] : [pose];
    this.draw(pose);
  }

  private draw(pose: Pose): void {
    const c = this.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, W, H);
    for (let i = 0; i < this.trail.length - 1; i++) {
      c.globalAlpha = 0.45;
      this.drawHammer(this.trail[i], false);
    }
    c.globalAlpha = 1;
    this.drawArms(pose);
    this.drawHammer(pose, true);
    this.quantise();
  }

  private drawArms(p: Pose): void {
    const c = this.ctx;
    const a = (p.ang * Math.PI) / 180;
    const ux = Math.sin(a);
    const uy = -Math.cos(a);
    const upper = { x: p.gx + ux * 46 * p.scale, y: p.gy + uy * 46 * p.scale };
    const sleeve = (x0: number, y0: number, x1: number, y1: number, w: number) => {
      c.lineCap = 'round';
      c.strokeStyle = '#7a2c08';
      c.lineWidth = w + 4;
      line(c, x0, y0, x1, y1);
      c.strokeStyle = '#e2601a';
      c.lineWidth = w;
      line(c, x0, y0, x1, y1);
      c.strokeStyle = '#ff9a4a';
      c.lineWidth = w * 0.3;
      line(c, x0 - w * 0.22, y0, x1 - w * 0.22, y1);
      // Reflective band.
      const t = 0.55;
      c.strokeStyle = '#d9dde0';
      c.lineWidth = w + 1;
      line(c, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, x0 + (x1 - x0) * (t + 0.08), y0 + (y1 - y0) * (t + 0.08));
    };
    // Left arm reaches up to the top hand, right arm holds the end of the handle.
    sleeve(upper.x - 4, upper.y + 10, upper.x - 70, H + 40, 26 * p.scale);
    sleeve(p.gx + 4, p.gy + 10, p.gx + 50, H + 50, 30 * p.scale);
  }

  private drawHammer(p: Pose, withHands: boolean): void {
    const c = this.ctx;
    const s = p.scale;
    c.save();
    c.translate(p.gx, p.gy);
    c.rotate((p.ang * Math.PI) / 180);
    c.scale(s, s);
    const len = 122;

    // Handle: hickory, lighter down the middle.
    const hw = 9;
    const wood = c.createLinearGradient(-hw / 2, 0, hw / 2, 0);
    wood.addColorStop(0, '#5a3517');
    wood.addColorStop(0.35, '#c58a4c');
    wood.addColorStop(0.6, '#a86f36');
    wood.addColorStop(1, '#4a2a10');
    c.fillStyle = '#2a170a';
    c.fillRect(-hw / 2 - 1, -len, hw + 2, len + 24);
    c.fillStyle = wood;
    c.fillRect(-hw / 2, -len, hw, len + 23);
    // Flared butt end.
    c.fillStyle = '#3a2210';
    c.fillRect(-hw / 2 - 2, 14, hw + 4, 10);
    c.fillStyle = '#9a6430';
    c.fillRect(-hw / 2 - 1, 15, hw + 2, 3);
    c.fillStyle = 'rgba(70,40,15,0.6)';
    for (let y = -len + 8; y < 18; y += 13) c.fillRect(-1, y, 1, 6);

    // Head: a steel block across the top of the handle, shaded as a box seen from
    // below and to the left so it reads as solid even though it is flat.
    const hx = 30;
    const hh = 26;
    const dx = 7; // depth offset of the far faces
    const dy = -8;
    const top = -len - hh / 2;
    const poly = (pts: number[], fill: string | CanvasGradient) => {
      c.fillStyle = fill;
      c.beginPath();
      c.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]);
      c.closePath();
      c.fill();
    };
    // Dark backing for an outline.
    poly([-hx - 2, top - 2, -hx + dx - 2, top + dy - 2, hx + dx + 2, top + dy - 2, hx + dx + 2, top + hh + dy + 2, hx + 2, top + hh + 2, -hx - 2, top + hh + 2], '#141619');
    // Top face, catching the sky.
    const topG = c.createLinearGradient(-hx, 0, hx + dx, 0);
    topG.addColorStop(0, '#d7dde2');
    topG.addColorStop(1, '#a3abb2');
    poly([-hx, top, -hx + dx, top + dy, hx + dx, top + dy, hx, top], topG);
    // Right end face (a striking face), in shadow.
    poly([hx, top, hx + dx, top + dy, hx + dx, top + hh + dy, hx, top + hh], '#3d4247');
    // Front face.
    const steel = c.createLinearGradient(0, top, 0, top + hh);
    steel.addColorStop(0, '#a9b1b8');
    steel.addColorStop(0.35, '#7d858c');
    steel.addColorStop(0.8, '#50565c');
    steel.addColorStop(1, '#2f3337');
    c.fillStyle = steel;
    c.fillRect(-hx, top, hx * 2, hh);
    // Chamfers at both ends of the front face.
    c.fillStyle = '#62696f';
    c.fillRect(-hx, top, 4, hh);
    c.fillStyle = '#41464b';
    c.fillRect(hx - 4, top, 4, hh);
    // Wear, a glint and the eye where the handle goes in.
    c.fillStyle = '#eef2f5';
    c.fillRect(-hx + 8, top + 3, 16, 2);
    c.fillRect(-hx + 8, top + 5, 5, 1);
    c.fillStyle = '#2a2d31';
    c.fillRect(-5, top + hh - 6, 10, 6);
    c.fillStyle = '#8a5a2a';
    c.fillRect(-3, top + hh - 5, 6, 5);

    if (withHands) {
      glove(c, 0, 0);
      glove(c, 0, -46);
    }
    c.restore();
  }

  /** Dither alpha to on/off, posterise colours, and outline the silhouette. */
  private quantise(): void {
    const img = this.ctx.getImageData(0, 0, W, H);
    const d = img.data;
    const solid = new Uint8Array(W * H);
    const levels = 7;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const th = BAYER[(y & 3) * 4 + (x & 3)];
        const a = d[i + 3] / 255;
        if (a <= th * 0.98) {
          d[i + 3] = 0;
          continue;
        }
        solid[y * W + x] = 1;
        // Canvas stores premultiplied-then-unpremultiplied values; partial alpha pixels
        // come back with the right colour, so just quantise them.
        for (let k = 0; k < 3; k++) {
          const v = (d[i + k] / 255) * levels + (th - 0.5);
          d[i + k] = Math.max(0, Math.min(255, Math.round(v) * (255 / levels)));
        }
        d[i + 3] = 255;
      }
    }
    // One-pixel dark rim where the sprite meets the background.
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!solid[y * W + x]) continue;
        const edge =
          (x > 0 && !solid[y * W + x - 1]) ||
          (x < W - 1 && !solid[y * W + x + 1]) ||
          (y > 0 && !solid[(y - 1) * W + x]);
        if (edge) {
          const i = (y * W + x) * 4;
          d[i] *= 0.35;
          d[i + 1] *= 0.35;
          d[i + 2] *= 0.35;
        }
      }
    }
    this.ctx.putImageData(img, 0, 0);
  }
}

function line(c: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): void {
  c.beginPath();
  c.moveTo(x0, y0);
  c.lineTo(x1, y1);
  c.stroke();
}

/** A tan leather work glove wrapped round the handle at local (x, y). */
function glove(c: CanvasRenderingContext2D, x: number, y: number): void {
  c.save();
  c.translate(x, y);
  // Back of the hand, mostly to the left of the handle.
  c.fillStyle = '#3b2410';
  roundRect(c, -22, -14, 34, 30, 9);
  const leather = c.createLinearGradient(-20, -12, 10, 14);
  leather.addColorStop(0, '#f0c27a');
  leather.addColorStop(0.5, '#c88f42');
  leather.addColorStop(1, '#7d5321');
  c.fillStyle = leather;
  roundRect(c, -20, -12, 30, 26, 8);
  // Fingers wrapped over the front of the handle.
  for (let i = 0; i < 4; i++) {
    const fy = -11 + i * 6.4;
    c.fillStyle = '#4a2d12';
    roundRect(c, -4, fy, 20, 6.2, 3);
    c.fillStyle = i % 2 ? '#b77f38' : '#cf9a52';
    roundRect(c, -3, fy + 0.6, 18, 4.6, 2.4);
    c.fillStyle = '#f6d39a';
    c.fillRect(9, fy + 1, 3, 2);
  }
  // Thumb over the top finger.
  c.fillStyle = '#4a2d12';
  roundRect(c, -12, -17, 18, 9, 4);
  c.fillStyle = '#d9a55c';
  roundRect(c, -11, -16, 16, 7, 3.5);
  // Cuff.
  c.fillStyle = '#5b3a18';
  c.fillRect(-22, 12, 30, 6);
  c.restore();
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}
