import { BoxGeometry, Color, CylinderGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, PointLight, SphereGeometry, Vector3 } from 'three';
import { HammerSprite, type ToolLook } from '../player/hammerSprite';
import type { Piece } from '../sim/piece';
import { Mat } from '../voxel/materials';
import type { Tool, ToolContext } from './context';

const REACH = 3.2;
const MAX_CHARGES = 12;
const BLAST_RADIUS = 1.25;
const BLAST_DAMAGE = 260;
const FUSE_GAP = 0.18;

const olive = new MeshStandardMaterial({ color: 0x5b6142, roughness: 0.8 });
const red = new MeshStandardMaterial({ color: 0xb3241c, roughness: 0.6 });
const black = new MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.5 });
const led = new MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2a1a, emissiveIntensity: 2 });

/** A demolition charge: an olive block with red bands, a detonator cap, wires and an LED. */
function chargeModel(): Group {
  const g = new Group();
  const box = new Mesh(new BoxGeometry(0.22, 0.13, 0.09), olive);
  g.add(box);
  for (const x of [-0.06, 0.06]) {
    const band = new Mesh(new BoxGeometry(0.025, 0.135, 0.095), red);
    band.position.x = x;
    g.add(band);
  }
  const cap = new Mesh(new BoxGeometry(0.07, 0.05, 0.03), black);
  cap.position.set(0, 0.02, 0.055);
  g.add(cap);
  const light = new Mesh(new SphereGeometry(0.008, 8, 6), led);
  light.position.set(0.022, 0.035, 0.072);
  g.add(light);
  for (const [x, c] of [
    [-0.015, red],
    [0.0, black],
  ] as const) {
    const wire = new Mesh(new CylinderGeometry(0.004, 0.004, 0.12, 6), c);
    wire.position.set(x, 0.07, 0.06);
    wire.rotation.z = 0.5;
    g.add(wire);
  }
  return g;
}

const CHARGE_LOOK: ToolLook = {
  build: () => {
    const rig = new Group();
    const m = chargeModel();
    m.scale.setScalar(0.85);
    rig.add(m);
    return rig;
  },
  poses: {
    raised: { p: [0.2, -0.06, -0.42], r: [-0.35, -0.45, 0.25] },
    rest: { p: [0.2, -0.2, -0.46], r: [0.25, -0.55, 0.12] },
    struck: { p: [0.04, -0.07, -0.58], r: [0.75, -0.1, 0.0] },
  },
  scale: 1,
};

interface Placed {
  mesh: Group;
  piece: Piece | null;
  local: Matrix4;
}

/**
 * Explosive charges: click to stick one to whatever you aim at (up to 12), then detonate them
 * all in sequence with the second action (right mouse, F, or the BOOM button).
 */
export class ChargesTool implements Tool {
  readonly id = 'charges';
  readonly label = 'Charges';
  readonly action = 'PLACE';
  readonly action2 = 'BOOM';
  readonly hint = '<b>Click</b> to stick a charge &middot; <b>F</b> or <b>right click</b> to detonate';
  readonly vehicle = false;
  power = 1;
  private sprite: HammerSprite;
  private placed: Placed[] = [];
  private anim = 0; // >0 placing, <0 detonating
  private fuse: Vector3[] = [];
  private fuseTimer = 0;
  private flash: PointLight;
  private flashT = 0;
  private blink = 0;
  /** Charges set off so far (billed per job). */
  detonated = 0;

  constructor(private ctx: ToolContext) {
    this.sprite = new HammerSprite(ctx.overlay, CHARGE_LOOK);
    this.sprite.canvas.style.display = 'none';
    this.flash = new PointLight(0xffc27a, 0, 18, 2);
    ctx.scene.add(this.flash);
  }

  select(): void {
    this.sprite.canvas.style.display = '';
  }

  deselect(): void {
    this.sprite.canvas.style.display = 'none';
  }

  status(): string {
    return `Charges ${this.placed.length}/${MAX_CHARGES}`;
  }

  press(): void {
    if (this.anim !== 0) return;
    if (this.placed.length >= MAX_CHARGES) {
      this.ctx.hud.toast(`All ${MAX_CHARGES} charges placed: detonate first`, 'info');
      return;
    }
    const hit = this.ctx.aim(REACH);
    if (!hit) return;
    const owner = this.ctx.physics.ownerOf(hit.collider);
    if (!owner || owner.kind === 'player') return;
    this.anim = 0.001;
    const mesh = chargeModel();
    mesh.position.copy(hit.point).addScaledVector(hit.normal, 0.045);
    mesh.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), hit.normal);
    this.ctx.scene.add(mesh);
    let piece: Piece | null = null;
    const local = new Matrix4();
    if (owner.kind === 'piece') {
      piece = owner.piece;
      mesh.updateMatrix();
      local.copy(piece.matrix().invert()).multiply(mesh.matrix);
    }
    this.placed.push({ mesh, piece, local });
    this.ctx.audio.place();
  }

  release(): void {}

  secondary(): void {
    if (!this.placed.length || this.fuse.length) return;
    this.anim = -0.001;
    this.ctx.audio.arm();
    for (const c of this.placed) {
      this.detonated++;
      this.fuse.push(c.mesh.position.clone());
      this.ctx.scene.remove(c.mesh);
    }
    this.placed = [];
    this.fuseTimer = 0.35;
  }

  update(dt: number, active: boolean): void {
    // Charges ride along on loose pieces they were stuck to.
    for (const c of this.placed) {
      if (!c.piece) continue;
      const m = c.piece.matrix().multiply(c.local);
      m.decompose(c.mesh.position, c.mesh.quaternion, c.mesh.scale);
    }
    this.blink += dt;
    // Detonation sequence.
    if (this.fuse.length) {
      this.fuseTimer -= dt;
      if (this.fuseTimer <= 0) {
        this.blast(this.fuse.shift()!);
        this.fuseTimer = FUSE_GAP;
      }
    }
    if (this.flashT > 0) {
      this.flashT -= dt;
      this.flash.intensity = Math.max(0, this.flashT / 0.18) * 900;
    }
    if (!active) return;
    // Sprite animation: a quick push forward to place, a lift to detonate.
    let w = 0;
    let s = 0;
    if (this.anim > 0) {
      this.anim += dt;
      const k = this.anim / 0.3;
      s = Math.sin(Math.min(1, k) * Math.PI);
      if (k >= 1) this.anim = 0;
    } else if (this.anim < 0) {
      this.anim -= dt;
      const k = -this.anim / 0.45;
      w = Math.sin(Math.min(1, k) * Math.PI);
      if (k >= 1) this.anim = 0;
    }
    this.sprite.setPose(w, s);
    this.sprite.setBob(this.ctx.player.bob, this.ctx.player.bobAmount);
    this.sprite.update(dt);
  }

  /** One charge going off. */
  blast(p: Vector3): void {
    const ctx = this.ctx;
    const radius = BLAST_RADIUS * Math.sqrt(this.power);
    const broke = ctx.damageSphere(p, radius, BLAST_DAMAGE * this.power, 'impact');
    // Loose pieces nearby get damaged and thrown.
    for (const site of ctx.sites)
      for (const piece of [...site.pieces]) {
        const c = piece.body.worldCom();
        const d = Math.hypot(c.x - p.x, c.y - p.y, c.z - p.z);
        if (d > 8) continue;
        if (d < BLAST_RADIUS + 1.5) site.damagePiece(piece, p, radius, BLAST_DAMAGE * 0.8 * this.power, 'impact');
        if (!site.pieces.includes(piece)) continue;
        const dir = new Vector3(c.x - p.x, c.y - p.y + 0.5, c.z - p.z).normalize();
        const j = Math.min(piece.mass * 10, 30000 / (d * d + 1));
        piece.body.applyImpulse({ x: dir.x * j, y: dir.y * j, z: dir.z * j }, true);
      }
    // Fire, smoke and flying chunks.
    const grey = new Color(0x8f8a82);
    ctx.dust.puff(p, grey, 18, 1.1, 1.8);
    ctx.dust.puff(p, new Color(0x3b3632), 8, 0.6, 1.4);
    for (let i = 0; i < Math.min(40, 8 + broke); i++) {
      const v = new Vector3(Math.random() - 0.5, Math.random() * 0.8 + 0.1, Math.random() - 0.5).normalize().multiplyScalar(6 + Math.random() * 8);
      ctx.debris.spawn(p.clone().addScaledVector(v, 0.05), Mat.Concrete, v, 3);
    }
    this.flash.position.copy(p);
    this.flashT = 0.18;
    const d = p.distanceTo(ctx.camera.position);
    ctx.audio.explosion(d);
    ctx.shake(Math.min(1, 7 / (d + 2)));
    const pp = ctx.player.position();
    const away = new Vector3(pp.x - p.x, 0, pp.z - p.z);
    const pd = away.length();
    if (pd < 5) {
      if (pd < 1e-3) away.set(1, 0, 0);
      ctx.player.knockback(away.normalize(), (5 - pd) * 2.2);
      ctx.hud.hurt();
    }
  }

  /** Take back every placed charge (new job). */
  clear(): void {
    for (const c of this.placed) this.ctx.scene.remove(c.mesh);
    this.placed = [];
    this.fuse = [];
  }

  /** Placed charges (for tests). */
  get count(): number {
    return this.placed.length;
  }
}

