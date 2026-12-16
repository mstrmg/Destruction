import {
  ACESFilmicToneMapping,
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * The first-person sledgehammer as a flat picture laid over the screen.
 *
 * At start-up a modelled hammer and gloved hands are rendered once, in a private studio
 * scene, into a strip of still frames along the swing. During play those frames are drawn
 * on a 2D canvas over the game view and moved in screen space. They share no lighting,
 * shadows or depth with the world, so the hammer looks solid but never touches anything.
 */

/** Frames along the swing arc: a = -1 fully raised, 0 at rest, 1 at the bottom of the strike. */
const FRAMES = 17;
/** Frames are laid out at this design size and scaled to the screen by height. */
const DESIGN_W = 1280;
const DESIGN_H = 720;

interface Frame {
  img: HTMLCanvasElement;
  x: number; // crop offset in design pixels
  y: number;
  /** Screen spots of the rig's 'tip' and 'tipEnd' markers, in design pixels, if it has them. */
  tip?: [number, number, number, number];
}

type V3 = [number, number, number];
interface Pose {
  p: V3; // rig position in view space (camera at origin looking -Z)
  r: V3; // rig rotation, YXZ order: x tips the handle top away from the viewer
}

export interface PoseSet {
  raised: Pose;
  rest: Pose;
  struck: Pose;
}

export const POSES: PoseSet = {
  raised: { p: [0.3, -0.2, -0.45], r: [0.6, -0.1, -0.3] },
  rest: { p: [0.27, -0.3, -0.5], r: [-1.0, 0.15, 0.1] },
  struck: { p: [0.14, -0.24, -0.42], r: [-1.45, 0.05, 0.15] },
};

function poseAt(poses: PoseSet, a: number): Pose {
  const { raised, rest, struck } = poses;
  const [to, k] = a < 0 ? [raised, -a] : [struck, a];
  const e = k * k * (3 - 2 * k);
  const mix = (u: V3, v: V3) => u.map((x, i) => x + (v[i] - x) * e) as V3;
  return { p: mix(rest.p, to.p), r: mix(rest.r, to.r) };
}

/** What a held tool looks like: a model builder, its key poses and its overall size. */
export interface ToolLook {
  build(): Group;
  poses: PoseSet;
  scale: number;
}

export const HAMMER_LOOK: ToolLook = { build: () => buildHammerRig(materials()), poses: POSES, scale: 1.2 };

export class HammerSprite {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private frames: Frame[] = [];
  private windup = 0;
  private strike = 0;
  private bobX = 0;
  private bobY = 0;
  private jx = 0;
  private jy = 0;
  private lastKey = '';
  private prevFrame = -1;
  private curFrame = 0;
  private curExtra = 0;
  private scale = 1;
  /** The key poses, exposed for tuning from the console: edit, then call rebuild(). */
  readonly poses: PoseSet;

  constructor(
    parent: HTMLElement,
    readonly look: ToolLook = HAMMER_LOOK,
  ) {
    this.poses = look.poses;
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'viewmodel';
    parent.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.rebuild();
  }

  /** Re-render the frames (after changing POSES while tuning). */
  rebuild(): void {
    try {
      this.frames = renderFrames(this.look);
    } catch (err) {
      console.warn('hammer sprite: could not render frames', err);
    }
    this.lastKey = '';
  }

  setPose(windup: number, strike: number): void {
    this.windup = windup;
    this.strike = strike;
  }

  /** Walk bob: phase in radians, amount 0..1. */
  setBob(phase: number, amount: number): void {
    this.bobX = Math.cos(phase * 0.5) * 16 * amount;
    this.bobY = Math.abs(Math.sin(phase * 0.5)) * 14 * amount;
  }

  /** Extra screen offset in design pixels (vibrating power tools). */
  setJitter(x: number, y: number): void {
    this.jx = x;
    this.jy = y;
  }

  /**
   * Where the tool's tip is on screen now, in canvas pixels: [x, y] of the tip and of a
   * point further along its axis. Null if the tool has no tip markers.
   */
  tipOnScreen(): [number, number, number, number] | null {
    const fr = this.frames[this.curFrame];
    if (!fr?.tip) return null;
    const s = this.scale;
    const ox = (this.canvas.width - DESIGN_W * s) / 2 + (this.bobX + this.jx) * s;
    const oy = (this.bobY + this.jy + this.curExtra) * s;
    const t = fr.tip;
    return [ox + t[0] * s, oy + t[1] * s, ox + t[2] * s, oy + t[3] * s];
  }

  show(on: boolean): void {
    this.canvas.style.display = on ? '' : 'none';
  }

  update(_dt: number): void {
    if (!this.frames.length) return;
    const a = this.strike > 0 ? Math.min(1.1, this.strike) : -this.windup;
    const f = Math.max(0, Math.min(FRAMES - 1, Math.round(((Math.min(1, a) + 1) / 2) * (FRAMES - 1))));
    // Recovery overshoots past the last strike frame; show that as a downward nudge.
    const extra = a > 1 ? (a - 1) * 160 : 0;
    this.curFrame = f;
    this.curExtra = extra;
    const key = `${f}|${extra.toFixed(0)}|${(this.bobX + this.jx).toFixed(0)}|${(this.bobY + this.jy).toFixed(0)}|${this.canvas.width}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    const c = this.ctx;
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    const s = this.scale;
    const ox = (this.canvas.width - DESIGN_W * s) / 2 + (this.bobX + this.jx) * s;
    const oy = (this.bobY + this.jy + extra) * s;
    const draw = (fr: Frame) => c.drawImage(fr.img, ox + fr.x * s, oy + fr.y * s, fr.img.width * s, fr.img.height * s);
    // Fast swings leave a faint after-image of the previous frame.
    if (this.strike > 0.05 && this.strike < 1 && this.prevFrame >= 0 && this.prevFrame !== f && Math.abs(this.prevFrame - f) <= 4) {
      c.globalAlpha = 0.3;
      draw(this.frames[this.prevFrame]);
      c.globalAlpha = 1;
    }
    draw(this.frames[f]);
    this.prevFrame = f;
  }

  private resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.canvas.width = Math.round(window.innerWidth * dpr);
    this.canvas.height = Math.round(window.innerHeight * dpr);
    this.scale = this.canvas.height / DESIGN_H;
    this.lastKey = '';
  }
}

/** Render every swing frame in a throwaway WebGL context and keep them as cropped 2D canvases. */
function renderFrames(look: ToolLook): Frame[] {
  const res = Math.min(1, Math.max(0.6, (window.innerHeight * Math.min(window.devicePixelRatio || 1, 1.5)) / DESIGN_H));
  const w = Math.round(DESIGN_W * res);
  const h = Math.round(DESIGN_H * res);
  const renderer = new WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.outputColorSpace = SRGBColorSpace;

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.55;
  const sun = new DirectionalLight(0xfff1dc, 2.2);
  sun.position.set(-1.5, 2.5, 1.2);
  scene.add(sun);
  const rim = new DirectionalLight(0xbfd8ff, 1.2);
  rim.position.set(2, 0.5, -2);
  scene.add(rim);
  scene.add(new HemisphereLight(0xcfe3ff, 0x8a7a65, 1.0));

  const camera = new PerspectiveCamera(60, DESIGN_W / DESIGN_H, 0.01, 10);
  const rig = look.build();
  rig.scale.setScalar(look.scale);
  scene.add(rig);

  const frames: Frame[] = [];
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d', { willReadFrequently: true })!;
  for (let i = 0; i < FRAMES; i++) {
    const pose = poseAt(look.poses, (i / (FRAMES - 1)) * 2 - 1);
    rig.position.set(...pose.p);
    rig.rotation.set(pose.r[0], pose.r[1], pose.r[2], 'YXZ');
    rig.updateMatrixWorld(true);
    renderer.render(scene, camera);
    octx.clearRect(0, 0, w, h);
    octx.drawImage(renderer.domElement, 0, 0);
    flatten(octx, w, h, res);
    const fr = crop(octx, w, h, res);
    const tip = rig.getObjectByName('tip');
    const end = rig.getObjectByName('tipEnd');
    if (tip && end) {
      const a = tip.getWorldPosition(new Vector3()).project(camera);
      const b = end.getWorldPosition(new Vector3()).project(camera);
      const px = (v: Vector3): [number, number] => [((v.x + 1) / 2) * DESIGN_W, ((1 - v.y) / 2) * DESIGN_H];
      fr.tip = [...px(a), ...px(b)];
    }
    frames.push(fr);
  }
  pmrem.dispose();
  env.dispose();
  disposeTree(scene);
  renderer.dispose();
  renderer.forceContextLoss();
  return frames;
}

/**
 * Push the render a little toward a drawing: soften the shading into a few tone bands and
 * draw a dark ink outline round the silhouette.
 */
function flatten(ctx: CanvasRenderingContext2D, w: number, h: number, res: number): void {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const band = 40;
  const mixK = 0.3;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 8) continue;
    for (let k = 0; k < 3; k++) {
      const v = d[i + k];
      d[i + k] = v * (1 - mixK) + Math.round(v / band) * band * mixK;
    }
  }
  const r = Math.max(1, Math.round(2.5 * res));
  const solid = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) solid[p] = d[p * 4 + 3] > 100 ? 1 : 0;
  // Grow the silhouette by r pixels (separable max filter), then ink the new ring.
  const rowMax = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      if (!solid[o + x]) continue;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      for (let xx = x0; xx <= x1; xx++) rowMax[o + xx] = 1;
    }
  }
  const grown = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!rowMax[y * w + x]) continue;
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h - 1, y + r);
      for (let yy = y0; yy <= y1; yy++) grown[yy * w + x] = 1;
    }
  }
  for (let p = 0; p < w * h; p++) {
    if (!grown[p] || solid[p]) continue;
    const i = p * 4;
    d[i] = 24;
    d[i + 1] = 20;
    d[i + 2] = 18;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function disposeTree(root: Object3D): void {
  root.traverse((o) => {
    if (o instanceof Mesh) o.geometry.dispose();
  });
}

/** Trim transparent borders; positions are kept in design pixels. */
function crop(ctx: CanvasRenderingContext2D, w: number, h: number, res: number): Frame {
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      if (d[(y * w + x) * 4 + 3] > 4) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) {
    x0 = y0 = 0;
    x1 = y1 = 1;
  }
  x0 = Math.max(0, x0 - 2);
  y0 = Math.max(0, y0 - 2);
  x1 = Math.min(w - 1, x1 + 2);
  y1 = Math.min(h - 1, y1 + 2);
  const img = document.createElement('canvas');
  img.width = x1 - x0 + 1;
  img.height = y1 - y0 + 1;
  img.getContext('2d')!.drawImage(ctx.canvas, x0, y0, img.width, img.height, 0, 0, img.width, img.height);
  return { img: res === 1 ? img : rescale(img, 1 / res), x: x0 / res, y: y0 / res };
}

function rescale(src: HTMLCanvasElement, k: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * k);
  c.height = Math.round(src.height * k);
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

type Mats = ReturnType<typeof makeMaterials>;
let mats: Mats | null = null;
export const materials = (): Mats => (mats ??= makeMaterials());

function makeMaterials() {
  const grain = document.createElement('canvas');
  grain.width = 64;
  grain.height = 512;
  const g = grain.getContext('2d')!;
  g.fillStyle = '#b07a42';
  g.fillRect(0, 0, 64, 512);
  for (let i = 0; i < 70; i++) {
    g.strokeStyle = `rgba(${90 + Math.random() * 40},${50 + Math.random() * 25},20,${0.15 + Math.random() * 0.3})`;
    g.lineWidth = 1 + Math.random() * 2;
    const x = Math.random() * 64;
    g.beginPath();
    g.moveTo(x, 0);
    g.bezierCurveTo(x + 6, 170, x - 6, 340, x + 3, 512);
    g.stroke();
  }
  const woodTex = new CanvasTexture(grain);
  woodTex.colorSpace = SRGBColorSpace;
  woodTex.wrapS = woodTex.wrapT = RepeatWrapping;


  return {
    wood: new MeshStandardMaterial({ map: woodTex, roughness: 0.55 }),
    grip: new MeshStandardMaterial({ color: 0x232325, roughness: 0.85 }),
    steel: new MeshPhysicalMaterial({ color: 0x6c737a, metalness: 1, roughness: 0.33, clearcoat: 0.2 }),
    face: new MeshPhysicalMaterial({ color: 0xa9b0b6, metalness: 1, roughness: 0.18 }),
  };
}

export function put(parent: Object3D, geo: BufferGeometry, mat: Material, x: number, y: number, z: number): Mesh {
  const mesh = new Mesh(geo, mat);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

/**
 * The hammer. Rig origin is where the lower hand would grip; the handle runs up +Y and
 * the head's long axis runs along Z, so it points away from the viewer, not sideways.
 */
function buildHammerRig(m: Mats): Group {
  const rig = new Group();
  // Handle: slight taper, flared knob at the butt, black grip wrap at the bottom.
  put(rig, new CylinderGeometry(0.017, 0.021, 0.86, 20), m.wood, 0, 0.36, 0);
  put(rig, new CylinderGeometry(0.026, 0.022, 0.035, 20), m.wood, 0, -0.085, 0);
  put(rig, new CylinderGeometry(0.0225, 0.0225, 0.16, 20), m.grip, 0, 0, 0);

  // Head: a long steel block along Z with bevelled octagonal striking faces at both ends.
  const head = new Group();
  head.position.set(0, 0.79, 0);
  rig.add(head);
  put(head, new BoxGeometry(0.095, 0.095, 0.22), m.steel, 0, 0, 0);
  for (const z of [-0.122, 0.122]) {
    const face = put(head, new CylinderGeometry(0.058, 0.064, 0.026, 8), m.face, 0, 0, z);
    face.rotation.set(z < 0 ? -Math.PI / 2 : Math.PI / 2, Math.PI / 8, 0, 'XYZ');
  }
  put(head, new CylinderGeometry(0.026, 0.03, 0.04, 16), m.steel, 0, -0.06, 0);

  return rig;
}
