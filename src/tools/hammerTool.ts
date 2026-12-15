import { Color, Vector3 } from 'three';
import { Hammer } from '../player/hammer';
import { HP_PER_HIT, matColor, matDef } from '../voxel/materials';
import { VOXEL } from '../voxel/grid';
import type { Owner } from '../sim/physics';
import type { Rating, Tool, ToolContext } from './context';

const REACH = 2.4;

/** Material of the voxel at a point on a world site or a piece. */
export function voxelMaterialAt(owner: Owner, p: Vector3): number {
  if (owner.kind === 'world') {
    const [x, y, z] = owner.world.cellAt(p);
    return owner.world.grid.get(x, y, z);
  }
  if (owner.kind === 'piece') {
    const local = p.clone().applyMatrix4(owner.piece.matrix().invert());
    return owner.piece.grid.get(Math.floor(local.x / VOXEL), Math.floor(local.y / VOXEL), Math.floor(local.z / VOXEL));
  }
  return 0;
}

/** The sledgehammer: hold to wind up, release to swing. */
export class HammerTool implements Tool {
  readonly id = 'hammer';
  readonly label = 'Sledgehammer';
  readonly action = 'SWING';
  readonly hint = 'Hold <b>mouse</b> to wind up, release to swing';
  power = 1;
  readonly hammer: Hammer;

  constructor(private ctx: ToolContext) {
    this.hammer = new Hammer(ctx.overlay);
    this.hammer.onStrike = (power) => this.strike(power);
    this.hammer.onSwing = () => ctx.audio.swing();
    this.hammer.sprite.canvas.style.display = 'none';
  }

  select(): void {
    this.hammer.sprite.canvas.style.display = '';
  }

  deselect(): void {
    this.hammer.release();
    this.hammer.sprite.canvas.style.display = 'none';
  }

  update(dt: number, active: boolean): void {
    if (!active) return;
    this.hammer.sprite.setBob(this.ctx.player.bob, this.ctx.player.bobAmount);
    this.hammer.update(dt);
  }

  press(): void {
    this.hammer.press();
  }

  release(): void {
    this.hammer.release();
  }

  rating(mat: number): Rating {
    const s = matDef(mat).strength;
    return s <= 3 ? 'good' : s <= 6 ? 'ok' : 'poor';
  }

  charge(): number {
    return this.hammer.chargeFraction;
  }

  /** The hammer reaches the bottom of its swing. Returns true if it hit something solid. */
  private strike(power: number): boolean {
    const ctx = this.ctx;
    const hit = ctx.aim(REACH);
    if (!hit) {
      ctx.audio.miss();
      return false;
    }
    const { point, dir, collider } = hit;
    const inside = point.clone().addScaledVector(dir, VOXEL * 0.4);
    const owner = ctx.physics.ownerOf(collider);
    if (!owner || (owner.kind !== 'world' && owner.kind !== 'piece')) {
      ctx.audio.hammer(owner?.kind === 'tool' ? 'metal' : 'stone', power * 0.5, false);
      ctx.dust.puff(point, new Color(0x8a7a60), 2, 0.1, 0.4);
      this.hammer.freeze(0.03);
      return true;
    }
    const mat = voxelMaterialAt(owner, inside);
    const radius = 0.14 + 0.1 * power;
    const amount = HP_PER_HIT * 3.0 * power * this.power;
    const site = owner.kind === 'world' ? owner.world.destruction : owner.piece.site;
    const broke = site?.damageCollider(collider, inside, radius, amount, 'hammer') ?? 0;
    if (owner.kind === 'piece') owner.piece.body.applyImpulseAtPoint(dir.clone().multiplyScalar(30 * power), point, true);
    ctx.audio.hammer(matDef(mat || 1).sound, power, broke > 0);
    const out = point.clone().addScaledVector(dir, -0.05);
    ctx.dust.puff(out, matColor(mat || 1), broke ? 3 : 1, 0.08, broke ? 0.45 : 0.25);
    if (broke) {
      const back = dir.clone().multiplyScalar(-1.2);
      for (let i = 0; i < Math.min(3, broke); i++) ctx.debris.spawn(out, mat || 1, back, 2.2);
    }
    this.hammer.freeze(broke ? 0.04 : 0.06);
    ctx.shake(0.18 + power * 0.15);
    return true;
  }
}
