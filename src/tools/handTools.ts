import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  ConeGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { HammerSprite, POSES, put, type PoseSet, type ToolLook } from '../player/hammerSprite';
import { withMatScale } from '../sim/destruction';
import { HP_PER_HIT, Mat, matColor, matDef } from '../voxel/materials';
import { VOXEL } from '../voxel/grid';
import type { Sparks } from '../fx/particles';
import { TorchFlame } from '../fx/torchFlame';
import type { Tool, ToolContext } from './context';
import { voxelMaterialAt } from './hammerTool';

/**
 * Hand tools besides the sledgehammer. Each one is good on some materials and poor on others
 * (a per-material damage multiplier), and is drawn as a flat picture over the view like the hammer.
 */

type Scale = Partial<Record<number, number>>;

/** Build a per-material multiplier table; anything not listed gets `rest`. */
function scaleTable(rest: number, s: Scale): Float32Array {
  const t = new Float32Array(32).fill(rest);
  for (const [k, v] of Object.entries(s)) t[+k] = v!;
  return t;
}

const WOODS = [Mat.Wood, Mat.Timber, Mat.Door, Mat.WhiteWood, Mat.Beam, Mat.BarnRed, Mat.Hay];
const MASONRY = [Mat.Brick, Mat.Concrete, Mat.Plaster, Mat.Asphalt];
const METALS = [Mat.Steel, Mat.Sheet, Mat.Paint, Mat.PaintBlue, Mat.Chrome];
const each = (ids: number[], v: number): Scale => Object.fromEntries(ids.map((i) => [i, v]));

// ---------------------------------------------------------------- models

let toolMats: ReturnType<typeof makeToolMats> | null = null;
const mats = () => (toolMats ??= makeToolMats());

function makeToolMats() {
  return {
    yellow: new MeshPhysicalMaterial({ color: 0xf0b22e, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3 }),
    red: new MeshPhysicalMaterial({ color: 0xc23a22, roughness: 0.35, metalness: 0.3, clearcoat: 0.6 }),
    dark: new MeshStandardMaterial({ color: 0x2a2b2e, roughness: 0.7 }),
    rubber: new MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.9 }),
    steel: new MeshPhysicalMaterial({ color: 0x8b9298, metalness: 1, roughness: 0.3 }),
    brass: new MeshPhysicalMaterial({ color: 0xc9a14a, metalness: 1, roughness: 0.28 }),
    disc: new MeshPhysicalMaterial({ color: 0x5d6166, metalness: 0.6, roughness: 0.5 }),
    hose: new MeshStandardMaterial({ color: 0x2e5a9a, roughness: 0.6 }),
    flame: new MeshBasicMaterial({ color: 0x6fb8ff, transparent: true, opacity: 0.8, depthWrite: false }),
    flameCore: new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 }),
  };
}

/** Pry bar: a red hex bar with a curved claw at the top, held like the hammer. */
function buildPryBar(): Group {
  const m = mats();
  const rig = new Group();
  put(rig, new CylinderGeometry(0.016, 0.016, 0.8, 6), m.red, 0, 0.32, 0);
  put(rig, new CylinderGeometry(0.02, 0.02, 0.16, 12), m.rubber, 0, 0, 0);
  // The claw: a quarter torus bending forward, then a flattened split tip.
  const claw = put(rig, new TorusGeometry(0.06, 0.016, 8, 16, Math.PI * 0.75), m.red, 0, 0.72, -0.06);
  claw.rotation.set(0, Math.PI / 2, 0);
  const tip = put(rig, new BoxGeometry(0.04, 0.012, 0.07), m.steel, 0, 0.72, -0.135);
  tip.rotation.x = 0.4;
  return rig;
}

/** Jackhammer: T-handle at the grip, a long body pointing forward and down, chisel bit at the end. */
function buildJackhammer(): Group {
  const m = mats();
  const rig = new Group();
  const bar = put(rig, new CylinderGeometry(0.022, 0.022, 0.42, 14), m.dark, 0, 0, 0);
  bar.rotation.z = Math.PI / 2;
  for (const x of [-0.17, 0.17]) {
    const g = put(rig, new CylinderGeometry(0.03, 0.03, 0.12, 14), m.rubber, x, 0, 0);
    g.rotation.z = Math.PI / 2;
  }
  const body = put(rig, new CylinderGeometry(0.075, 0.07, 0.36, 20), m.yellow, 0, 0, -0.22);
  body.rotation.x = Math.PI / 2;
  const cap = put(rig, new CylinderGeometry(0.082, 0.082, 0.05, 20), m.dark, 0, 0, -0.04);
  cap.rotation.x = Math.PI / 2;
  for (let k = 0; k < 4; k++) {
    const fin = put(rig, new CylinderGeometry(0.08, 0.08, 0.012, 20), m.dark, 0, 0, -0.14 - k * 0.05);
    fin.rotation.x = Math.PI / 2;
  }
  const nose = put(rig, new CylinderGeometry(0.045, 0.06, 0.1, 16), m.steel, 0, 0, -0.45);
  nose.rotation.x = Math.PI / 2;
  const bit = put(rig, new CylinderGeometry(0.018, 0.018, 0.3, 6), m.steel, 0, 0, -0.64);
  bit.rotation.x = Math.PI / 2;
  const point = put(rig, new ConeGeometry(0.018, 0.06, 6), m.steel, 0, 0, -0.82);
  point.rotation.x = -Math.PI / 2;
  const hose = put(rig, new CylinderGeometry(0.014, 0.014, 0.3, 8), m.hose, 0.09, -0.08, -0.05);
  hose.rotation.set(0.9, 0, 0.5);
  return rig;
}

/** Cut-off saw: motor housing at the grip, an arm forward and a big disc in a half guard. */
function buildSaw(): Group {
  const m = mats();
  const rig = new Group();
  put(rig, new BoxGeometry(0.13, 0.15, 0.22), m.yellow, 0, 0.02, -0.05);
  put(rig, new BoxGeometry(0.135, 0.04, 0.2), m.dark, 0, 0.11, -0.05);
  // Top loop handle.
  const loop = put(rig, new TorusGeometry(0.07, 0.014, 8, 20, Math.PI), m.rubber, 0, 0.1, 0.02);
  loop.rotation.set(0, Math.PI / 2, 0);
  put(rig, new BoxGeometry(0.03, 0.03, 0.36), m.dark, 0.05, 0.0, -0.3);
  // The disc spins in the vertical plane along the view, so it cuts vertical slots.
  const disc = put(rig, new CylinderGeometry(0.17, 0.17, 0.008, 40), m.disc, 0.08, 0, -0.5);
  disc.rotation.z = Math.PI / 2;
  const hub = put(rig, new CylinderGeometry(0.03, 0.03, 0.02, 16), m.steel, 0.085, 0, -0.5);
  hub.rotation.z = Math.PI / 2;
  const guard = put(rig, new CylinderGeometry(0.185, 0.185, 0.04, 40, 1, true, 0, Math.PI), m.yellow, 0.08, 0, -0.5);
  guard.rotation.set(0, 0, Math.PI / 2);
  return rig;
}

/** Cutting torch: pistol grip with two hoses, a long brass tube and a blue flame at the tip. */
function buildTorch(): Group {
  const m = mats();
  const rig = new Group();
  put(rig, new BoxGeometry(0.04, 0.12, 0.05), m.rubber, 0, -0.03, 0);
  const body = put(rig, new CylinderGeometry(0.024, 0.024, 0.18, 14), m.brass, 0, 0.04, -0.07);
  body.rotation.x = Math.PI / 2;
  for (const [x, c] of [
    [-0.03, m.red],
    [0.03, m.hose],
  ] as const) {
    const knob = put(rig, new CylinderGeometry(0.014, 0.014, 0.03, 10), c, x, 0.04, -0.03);
    knob.rotation.z = Math.PI / 2;
  }
  const tube = put(rig, new CylinderGeometry(0.011, 0.011, 0.36, 10), m.brass, 0, 0.04, -0.34);
  tube.rotation.x = Math.PI / 2;
  const head = put(rig, new CylinderGeometry(0.016, 0.012, 0.06, 10), m.steel, 0, 0.02, -0.53);
  head.rotation.x = Math.PI / 2 + 0.6;
  // The flame itself is drawn live over the picture (fx/torchFlame.ts); these markers say
  // where the nozzle is and which way it points.
  const axis = new Vector3(0, -Math.sin(0.6), -Math.cos(0.6));
  const tip = new Group();
  tip.name = 'tip';
  tip.position.set(0, 0.02, -0.53).addScaledVector(axis, 0.034);
  rig.add(tip);
  const end = new Group();
  end.name = 'tipEnd';
  end.position.copy(tip.position).addScaledVector(axis, 0.3);
  rig.add(end);
  return rig;
}

/** Held-out poses for the power tools: raised = lifted, struck = pushed into the work. */
const HELD = (p: [number, number, number], r: [number, number, number]): PoseSet => ({
  raised: { p: [p[0], p[1] + 0.04, p[2] + 0.04], r: [r[0] + 0.15, r[1], r[2]] },
  rest: { p, r },
  struck: { p: [p[0] - 0.03, p[1] + 0.03, p[2] - 0.1], r: [r[0] + 0.05, r[1] - 0.05, r[2]] },
});

export const PRYBAR_LOOK: ToolLook = {
  build: buildPryBar,
  poses: {
    raised: { p: [0.28, -0.2, -0.45], r: [0.3, -0.15, -0.35] },
    rest: POSES.rest,
    struck: { p: [0.13, -0.24, -0.42], r: [-1.5, 0.05, 0.2] },
  },
  scale: 1.1,
};
export const JACK_LOOK: ToolLook = { build: buildJackhammer, poses: HELD([0.12, -0.34, -0.45], [0.1, 0.1, 0]), scale: 1 };
export const SAW_LOOK: ToolLook = { build: buildSaw, poses: HELD([0.36, -0.39, -0.82], [0.14, 0.6, 0]), scale: 0.72 };
export const TORCH_LOOK: ToolLook = { build: buildTorch, poses: HELD([0.12, -0.22, -0.42], [0.12, 0.22, 0.05]), scale: 1.1 };

// ---------------------------------------------------------------- shared hit helper

interface HitResult {
  broke: number;
  mat: number;
  point: Vector3;
  dir: Vector3;
  normal: Vector3;
  solid: boolean;
}

function hitAhead(ctx: ToolContext, reach: number, depth: number, radius: number, amount: number, scale: Float32Array, pushPiece: number): HitResult | null {
  const hit = ctx.aim(reach);
  if (!hit) return null;
  const { point, dir, normal, collider } = hit;
  const owner = ctx.physics.ownerOf(collider);
  if (!owner || (owner.kind !== 'world' && owner.kind !== 'piece')) return { broke: 0, mat: 0, point, dir, normal, solid: false };
  const inside = point.clone().addScaledVector(dir, depth);
  const mat = voxelMaterialAt(owner, point.clone().addScaledVector(dir, VOXEL * 0.4));
  const site = owner.kind === 'world' ? owner.world.destruction : owner.piece.site;
  const broke = withMatScale(scale, () => site?.damageCollider(collider, inside, radius, amount, 'hammer') ?? 0);
  if (owner.kind === 'piece' && pushPiece && owner.piece.body.isValid())
    owner.piece.body.applyImpulseAtPoint(dir.clone().multiplyScalar(pushPiece), point, true);
  return { broke, mat, point, dir, normal, solid: true };
}

// ---------------------------------------------------------------- pry bar

const PRY_SCALE = scaleTable(0.5, {
  ...each(WOODS, 1.7),
  [Mat.Shingle]: 2.2,
  [Mat.Glass]: 3,
  [Mat.Sheet]: 1.1,
  [Mat.Plaster]: 0.6,
  [Mat.Brick]: 0.3,
  [Mat.Concrete]: 0.18,
  [Mat.Steel]: 0.05,
});

/** Pry bar: quick, light blows that strip wood, shingles, glass and siding. Hold to keep going. */
export class PryBarTool implements Tool {
  readonly id = 'prybar';
  readonly label = 'Pry bar';
  readonly action = 'PRY';
  readonly hint = '<b>Click</b> or hold for quick blows &middot; best on wood, glass, shingles and siding';
  power = 1;
  private sprite: HammerSprite;
  private held = false;
  private phase: 'idle' | 'swing' | 'recover' = 'idle';
  private t = 0;

  constructor(private ctx: ToolContext) {
    this.sprite = new HammerSprite(ctx.overlay, PRYBAR_LOOK);
    this.sprite.show(false);
  }

  select(): void {
    this.sprite.show(true);
  }

  deselect(): void {
    this.held = false;
    this.sprite.show(false);
  }

  press(): void {
    this.held = true;
    if (this.phase === 'idle') this.start();
  }

  release(): void {
    this.held = false;
  }

  private start(): void {
    this.phase = 'swing';
    this.t = 0;
    this.ctx.audio.swing();
  }

  update(dt: number, active: boolean): void {
    if (!active) return;
    this.t += dt;
    let w = 0;
    let s = 0;
    if (this.phase === 'swing') {
      const k = Math.min(1, this.t / 0.11);
      w = (1 - k) * 0.45;
      s = k;
      if (k >= 1) {
        this.strike();
        this.phase = 'recover';
        this.t = 0;
      }
    } else if (this.phase === 'recover') {
      const k = Math.min(1, this.t / 0.2);
      s = 1 - k;
      w = Math.sin(k * Math.PI) * 0.35;
      if (k >= 1) {
        this.phase = 'idle';
        if (this.held) this.start();
      }
    }
    this.sprite.setPose(w, s);
    this.sprite.setBob(this.ctx.player.bob, this.ctx.player.bobAmount);
    this.sprite.update(dt);
  }

  private strike(): void {
    const ctx = this.ctx;
    // Pieces get levered toward you a little, as if prised off.
    const r = hitAhead(ctx, 2.1, VOXEL * 0.4, 0.17, HP_PER_HIT * 1.6 * this.power, PRY_SCALE, -18);
    if (!r) {
      ctx.audio.miss();
      return;
    }
    const kind = r.mat ? matDef(r.mat).sound : 'metal';
    ctx.audio.hammer(kind, 0.5, r.broke > 0);
    const out = r.point.clone().addScaledVector(r.dir, -0.05);
    if (r.mat) ctx.dust.puff(out, matColor(r.mat), r.broke ? 2 : 1, 0.06, 0.3);
    if (r.broke) for (let i = 0; i < Math.min(3, r.broke); i++) ctx.debris.spawn(out, r.mat || 1, r.dir.clone().multiplyScalar(-1.5), 2);
    ctx.shake(0.08);
  }
}

// ---------------------------------------------------------------- power tools

interface PowerSpec {
  id: string;
  label: string;
  action: string;
  hint: string;
  look: ToolLook;
  sound: 'jack' | 'saw' | 'torch';
  reach: number;
  /** Damage ticks per second while running. */
  rate: number;
  /** HP per tick at the centre, before the material multiplier and power. */
  amount: number;
  radius: number;
  /** How far behind the surface the damage centre sits. */
  depth: number;
  scale: Float32Array;
  /** Screen shake per second of running. */
  vibrate: number;
}

/** Hold-to-run tools: damage the spot you aim at many times a second. */
export class PowerTool implements Tool {
  readonly id: string;
  readonly label: string;
  readonly action: string;
  readonly hint: string;
  power = 1;
  private sprite: HammerSprite;
  private running = false;
  private acc = 0;
  private push = 0;
  private load = 0;
  private soundOn = false;
  private time = 0;
  private flame: TorchFlame | null = null;
  /** Where the tool last bit into something, for the torch's glow; null when cutting air. */
  private hitPoint: Vector3 | null = null;

  constructor(
    private ctx: ToolContext,
    private spec: PowerSpec,
    private sparks: Sparks,
  ) {
    this.id = spec.id;
    this.label = spec.label;
    this.action = spec.action;
    this.hint = spec.hint;
    this.sprite = new HammerSprite(ctx.overlay, spec.look);
    this.sprite.show(false);
    if (spec.sound === 'torch') this.flame = new TorchFlame(ctx.overlay, ctx.scene);
  }

  select(): void {
    this.sprite.show(true);
    this.flame?.show(true);
  }

  deselect(): void {
    this.running = false;
    this.sprite.show(false);
    this.flame?.show(false);
    this.sound(false);
  }

  press(): void {
    this.running = true;
  }

  release(): void {
    this.running = false;
  }

  private sound(on: boolean): void {
    if (on === this.soundOn && !on) return;
    this.soundOn = on;
    this.ctx.audio.motor(on ? this.spec.sound : null, this.load);
  }

  update(dt: number, active: boolean): void {
    if (!active) {
      if (this.soundOn) this.sound(false);
      return;
    }
    this.time += dt;
    const s = this.spec;
    const on = this.running;
    // Lean into the work while running.
    this.push += ((on ? 1 : 0) - this.push) * Math.min(1, dt * 12);
    if (on) {
      this.acc += dt;
      const step = 1 / s.rate;
      let ticks = 0;
      while (this.acc >= step && ticks < 4) {
        this.acc -= step;
        ticks++;
        this.tick();
      }
      if (ticks === 4) this.acc = 0;
      this.ctx.shake(s.vibrate * dt);
    } else {
      this.acc = 0;
      this.load *= 0.8;
    }
    this.sound(on);
    // Vibration on the flat picture: hard and fast for the jackhammer, a fine buzz for the others.
    let jx = 0;
    let jy = 0;
    let strike = this.push * 0.3;
    if (on) {
      if (s.sound === 'jack') {
        const ph = (this.time * s.rate) % 1;
        strike = 0.22 + (ph < 0.5 ? 0.12 : 0);
        jx = (Math.random() - 0.5) * 6;
        jy = (ph < 0.5 ? -5 : 4) + (Math.random() - 0.5) * 3;
      } else {
        jx = (Math.random() - 0.5) * (2 + this.load * 3);
        jy = (Math.random() - 0.5) * (2 + this.load * 3);
      }
    }
    this.sprite.setJitter(jx, jy);
    this.sprite.setPose(0, strike);
    this.sprite.setBob(this.ctx.player.bob, this.ctx.player.bobAmount * (on ? 0.3 : 1));
    this.sprite.update(dt);
    if (!on) this.hitPoint = null;
    this.flame?.update(dt, this.sprite.tipOnScreen(), on, this.hitPoint);
  }

  private tick(): void {
    const ctx = this.ctx;
    const s = this.spec;
    const r = hitAhead(ctx, s.reach, s.depth, s.radius, s.amount * this.power, s.scale, s.sound === 'jack' ? 6 : 2);
    if (!r || !r.solid) {
      this.load *= 0.7;
      this.hitPoint = null;
      return;
    }
    this.hitPoint = (this.hitPoint ?? new Vector3()).copy(r.point).addScaledVector(r.dir, -0.05);
    const eff = r.mat ? s.scale[r.mat] : 0.3;
    this.load = Math.min(1, this.load * 0.7 + 0.3 * Math.min(1, eff));
    const out = r.point.clone().addScaledVector(r.dir, -0.04);
    const bounce = r.normal.clone().multiplyScalar(0.8).addScaledVector(r.dir, -0.3).normalize();
    if (s.sound === 'jack') {
      if (Math.random() < 0.5 && r.mat) ctx.dust.puff(out, matColor(r.mat), 1, 0.08, 0.35);
      if (r.broke && r.mat) ctx.debris.spawn(out, r.mat, bounce.clone().multiplyScalar(1.5), 1.8);
      if (Math.random() < 0.25) ctx.audio.hammer(r.mat ? matDef(r.mat).sound : 'stone', 0.25, r.broke > 0);
    } else if (s.sound === 'saw') {
      const metal = r.mat && matDef(r.mat).sound === 'metal';
      const stone = r.mat && matDef(r.mat).sound === 'stone';
      // Sparks off metal, a plume of fine dust off masonry and wood. The disc throws them downward.
      const down = new Vector3(0, -1, 0).addScaledVector(bounce, 0.6).normalize();
      if (metal || stone) this.sparks.spray(out, down, metal ? 4 : 1, 6);
      if (!metal && r.mat && Math.random() < 0.6) ctx.dust.puff(out, matColor(r.mat), 1, 0.05, stone ? 0.5 : 0.3);
    } else {
      const metal = r.mat && matDef(r.mat).sound === 'metal';
      this.sparks.spray(out, new Vector3(0, -1, 0).addScaledVector(bounce, 0.4).normalize(), metal ? 3 : 1, metal ? 3 : 1.5);
      if (!metal && r.mat && Math.random() < 0.3) ctx.dust.puff(out, new Color(0x3a3530), 1, 0.05, 0.4);
    }
  }
}

export const JACKHAMMER: PowerSpec = {
  id: 'jackhammer',
  label: 'Jackhammer',
  action: 'DRILL',
  hint: 'Hold <b>mouse</b> to drill &middot; fast through brick and concrete, short reach',
  look: JACK_LOOK,
  sound: 'jack',
  reach: 1.8,
  rate: 15,
  amount: HP_PER_HIT * 0.7,
  radius: 0.22,
  depth: VOXEL * 0.6,
  scale: scaleTable(0.4, { ...each(MASONRY, 1.6), [Mat.Glass]: 1.5, ...each(WOODS, 0.55), [Mat.Steel]: 0.08, [Mat.Sheet]: 0.3, [Mat.Shingle]: 1 }),
  vibrate: 1.4,
};

export const SAW: PowerSpec = {
  id: 'saw',
  label: 'Cut-off saw',
  action: 'CUT',
  hint: 'Hold <b>mouse</b> to cut a thin slot &middot; sweep it to slice through walls and beams',
  look: SAW_LOOK,
  sound: 'saw',
  reach: 1.7,
  rate: 22,
  amount: HP_PER_HIT * 0.5,
  radius: 0.11,
  depth: VOXEL * 0.5,
  scale: scaleTable(0.8, { ...each(WOODS, 2.2), [Mat.Sheet]: 2, [Mat.Steel]: 0.7, [Mat.Concrete]: 0.9, [Mat.Brick]: 1.1, [Mat.Plaster]: 1.2, [Mat.Glass]: 1.5 }),
  vibrate: 0.35,
};

export const TORCH: PowerSpec = {
  id: 'torch',
  label: 'Cutting torch',
  action: 'BURN',
  hint: 'Hold <b>mouse</b> to cut steel &middot; melts beams and sheet metal, slow on anything else',
  look: TORCH_LOOK,
  sound: 'torch',
  reach: 1.4,
  rate: 20,
  amount: HP_PER_HIT * 1.0,
  radius: 0.14,
  depth: VOXEL * 0.5,
  scale: scaleTable(0.12, { ...each(METALS, 2.2), [Mat.Sheet]: 2.6, ...each(WOODS, 0.7), [Mat.Shingle]: 0.9, [Mat.Glass]: 0.4 }),
  vibrate: 0.05,
};
