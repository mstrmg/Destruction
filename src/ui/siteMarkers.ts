import { CanvasTexture, Group, SRGBColorSpace, Sprite, SpriteMaterial, Vector3 } from 'three';
import type { Destruction } from '../sim/destruction';
import { Tag } from '../voxel/materials';
import { VOXEL } from '../voxel/grid';

interface Cluster {
  center: Vector3;
  top: number;
}

/** How far from the job's building a car, fence or building counts as a hazard (m). */
const NEAR = 28;
/** Seconds the markers stay up at the start of a job. */
const SHOW_TIME = 18;

/**
 * Floating labels over a job site: the building to knock down, and the cars, fences and
 * neighbouring buildings that must not be touched. Drawn on top of everything at a fixed
 * screen size, shown for a while at the start of a job (H brings them back).
 */
export class SiteMarkers {
  readonly group = new Group();
  private cache = new Map<Destruction, Partial<Record<number, Cluster | null>>>();
  private timer = 0;
  private pinned = false;

  constructor(parent: Group | { add(o: Group): void }) {
    this.group.visible = false;
    parent.add(this.group);
  }

  /** Centre and top of the voxels with this tag on a site (cached; null if none). */
  private cluster(site: Destruction, tag: number): Cluster | null {
    let c = this.cache.get(site);
    if (!c) this.cache.set(site, (c = {}));
    if (c[tag] !== undefined) return c[tag]!;
    const g = site.world.grid;
    let n = 0,
      sx = 0,
      sz = 0,
      top = -1;
    const xyz: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < g.tag.length; i++) {
      if (g.tag[i] !== tag || !g.mat[i]) continue;
      g.coords(i, xyz);
      sx += xyz[0];
      sz += xyz[2];
      if (xyz[1] > top) top = xyz[1];
      n++;
    }
    const o = site.world.origin;
    const res = n
      ? { center: new Vector3(o.x + (sx / n + 0.5) * VOXEL, 0, o.z + (sz / n + 0.5) * VOXEL), top: (top + 1) * VOXEL }
      : null;
    c[tag] = res;
    return res;
  }

  /** Put up markers for a job on `target`; `title` names it. */
  show(target: Destruction, title: string, sites: Destruction[]): void {
    this.clear();
    const main = this.cluster(target, Tag.Target);
    if (!main) return;
    this.add(`Knock down: ${title}`, '#f2b233', '#1b1404', main.center, main.top + 1.2);
    for (const s of sites) {
      for (const [tag, text] of [
        [Tag.Car, 'Car · protected'],
        [Tag.Fence, 'Fence · protected'],
      ] as const) {
        const c = this.cluster(s, tag);
        if (c && c.center.distanceTo(main.center) < NEAR) this.add(text, '#c93a30', '#fff', c.center, c.top + 0.7);
      }
      if (s === target) continue;
      const b = this.cluster(s, Tag.Target);
      if (b && b.center.distanceTo(main.center) < NEAR) this.add('Neighbour · don’t touch', '#c93a30', '#fff', b.center, b.top + 1.0);
    }
    this.timer = SHOW_TIME;
    this.pinned = false;
    this.group.visible = true;
  }

  clear(): void {
    for (const o of [...this.group.children]) {
      const s = o as Sprite;
      s.material.map?.dispose();
      s.material.dispose();
      this.group.remove(s);
    }
    this.group.visible = false;
  }

  /** H key: bring the markers back, or hide them. */
  toggle(): void {
    if (!this.group.children.length) return;
    this.pinned = !this.group.visible || this.timer <= 0 ? true : false;
    this.group.visible = this.pinned;
    if (!this.pinned) this.timer = 0;
    this.setOpacity(1);
  }

  update(dt: number): void {
    if (!this.group.visible || this.pinned) return;
    this.timer -= dt;
    if (this.timer <= 0) this.group.visible = false;
    else this.setOpacity(Math.min(1, this.timer / 2));
  }

  private setOpacity(a: number): void {
    for (const o of this.group.children) (o as Sprite).material.opacity = a;
  }

  private add(text: string, bg: string, fg: string, at: Vector3, y: number): void {
    const dpr = 2;
    const font = `700 ${15 * dpr}px Inter, system-ui, sans-serif`;
    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d')!;
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 24 * dpr;
    const h = 30 * dpr;
    cv.width = w;
    cv.height = h + 10 * dpr;
    ctx.font = font;
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, 8 * dpr);
    ctx.fill();
    // Little pointer under the label.
    ctx.beginPath();
    ctx.moveTo(w / 2 - 8 * dpr, h);
    ctx.lineTo(w / 2 + 8 * dpr, h);
    ctx.lineTo(w / 2, h + 9 * dpr);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(text, w / 2, h / 2 + dpr);
    const tex = new CanvasTexture(cv);
    tex.colorSpace = SRGBColorSpace;
    const mat = new SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, sizeAttenuation: false, transparent: true });
    const s = new Sprite(mat);
    const k = 0.06 / (h / dpr / 30);
    s.scale.set((k * cv.width) / cv.height, k, 1);
    s.center.set(0.5, 0);
    s.position.set(at.x, y, at.z);
    s.renderOrder = 999;
    this.group.add(s);
  }

  /** Forget cached positions (after a site is rebuilt they are the same, so only on demand). */
  forget(): void {
    this.cache.clear();
  }
}
