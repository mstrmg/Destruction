import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PointLight,
  Quaternion,
  RingGeometry,
  Scene,
  Sprite,
  SpriteMaterial,
  Vector3,
} from 'three';
import { World } from './world';

interface Bit {
  p: Vector3;
  v: Vector3;
  r: Vector3;
  w: Vector3;
  life: number;
  max: number;
  size: number;
  color: Color;
}

/** A pool of small tumbling cubes drawn in one call: debris, sparks, embers. */
class CubePool {
  readonly mesh: InstancedMesh;
  readonly bits: Bit[] = [];
  private m = new Matrix4();
  private q = new Quaternion();
  private s = new Vector3();
  private o = new Object3D();

  constructor(
    scene: Scene,
    private max: number,
    glow: boolean,
    private world: World,
    private gravity: number,
  ) {
    const mat = glow
      ? new MeshBasicMaterial({ color: 0xffffff, toneMapped: true })
      : new MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.2 });
    this.mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), mat, max);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.castShadow = !glow;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
  }

  add(p: Vector3, v: Vector3, size: number, color: Color, life: number): void {
    if (this.bits.length >= this.max) this.bits.shift();
    this.bits.push({
      p: p.clone(),
      v: v.clone(),
      r: new Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6),
      w: new Vector3((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14),
      life,
      max: life,
      size,
      color,
    });
  }

  update(dt: number): void {
    let n = 0;
    for (let i = this.bits.length - 1; i >= 0; i--) {
      const b = this.bits[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.bits.splice(i, 1);
        continue;
      }
      b.v.y -= this.gravity * dt;
      b.p.addScaledVector(b.v, dt);
      if (this.gravity > 0) {
        const g = this.world.groundBelow(b.p.x, b.p.z, b.p.y + 0.3);
        if (b.p.y - b.size / 2 < g) {
          b.p.y = g + b.size / 2;
          b.v.y *= -0.3;
          b.v.x *= 0.6;
          b.v.z *= 0.6;
          b.w.multiplyScalar(0.6);
        }
      }
      b.r.addScaledVector(b.w, dt);
    }
    for (const b of this.bits) {
      const k = Math.min(1, b.life / Math.min(0.5, b.max));
      this.o.rotation.set(b.r.x, b.r.y, b.r.z);
      this.q.setFromEuler(this.o.rotation);
      this.s.setScalar(b.size * k);
      this.m.compose(b.p, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m);
      this.mesh.setColorAt(n, b.color);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

export interface Pickup {
  p: Vector3;
  v: Vector3;
  value: number;
  t: number;
}

export interface Bolt {
  p: Vector3;
  v: Vector3;
  life: number;
  mesh: Mesh;
}

interface Ring {
  mesh: Mesh;
  t: number;
}

/** A flame made of a few soft additive sprites and a flickering light. */
export class Flame {
  readonly root = new Object3D();
  private sprites: Sprite[] = [];
  readonly light: PointLight;
  private seed = Math.random() * 10;
  size = 0;
  target = 1;

  constructor(tex: CanvasTexture, scale: number, color: number, lightRange: number) {
    for (let n = 0; n < 5; n++) {
      const m = new SpriteMaterial({ map: tex, color: new Color(color).multiplyScalar(3.5), blending: AdditiveBlending, depthWrite: false, transparent: true });
      const s = new Sprite(m);
      this.sprites.push(s);
      this.root.add(s);
    }
    this.light = new PointLight(color, 0, lightRange, 1.6);
    this.light.position.y = 0.4;
    this.root.add(this.light);
    this.scale = scale;
  }

  private scale: number;

  update(dt: number, time: number): void {
    this.size += (this.target - this.size) * Math.min(1, dt * 1.5);
    const t = time + this.seed;
    for (let n = 0; n < this.sprites.length; n++) {
      const s = this.sprites[n];
      const ph = (t * 1.4 + n / this.sprites.length) % 1;
      const k = this.size * this.scale * (1 - ph * 0.6);
      s.scale.set(k * 0.9, k * 1.4, 1);
      s.position.set(Math.sin(t * 3 + n) * 0.08 * this.scale, ph * 0.9 * this.scale, Math.cos(t * 2.6 + n) * 0.08 * this.scale);
      s.material.opacity = Math.sin(ph * Math.PI) * 0.95;
    }
    const flicker = 0.85 + Math.sin(t * 13) * 0.08 + Math.sin(t * 7.3) * 0.07;
    this.light.intensity = this.size * flicker * 30 * this.scale;
    this.root.visible = this.size > 0.01;
  }
}

export function makeFlameTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 76, 4, 64, 70, 60);
  grd.addColorStop(0, 'rgba(255,255,230,1)');
  grd.addColorStop(0.25, 'rgba(255,200,90,0.9)');
  grd.addColorStop(0.6, 'rgba(255,100,20,0.35)');
  grd.addColorStop(1, 'rgba(255,60,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

/** All short-lived effects: debris, sparks, ember pickups, gloam bolts, slam rings. */
export class Effects {
  private debris: CubePool;
  private sparks: CubePool;
  private emberMesh: InstancedMesh;
  readonly pickups: Pickup[] = [];
  readonly bolts: Bolt[] = [];
  private rings: Ring[] = [];
  readonly flameTex = makeFlameTexture();
  private boltMat = new MeshBasicMaterial({ color: new Color(0xc890ff).multiplyScalar(3) });
  private boltGeo = new BoxGeometry(0.28, 0.28, 0.28);
  private ringMat = new MeshBasicMaterial({ color: 0xb070ff, transparent: true, opacity: 0.8, blending: AdditiveBlending, depthWrite: false });
  private m = new Matrix4();
  private q = new Quaternion();
  private sv = new Vector3();

  constructor(
    private scene: Scene,
    private world: World,
  ) {
    this.debris = new CubePool(scene, 260, false, world, 18);
    this.sparks = new CubePool(scene, 300, true, world, 3);
    this.emberMesh = new InstancedMesh(new BoxGeometry(0.16, 0.16, 0.16), new MeshBasicMaterial({ color: new Color(0xffa040).multiplyScalar(4) }), 120);
    this.emberMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.emberMesh.frustumCulled = false;
    this.emberMesh.count = 0;
    scene.add(this.emberMesh);
  }

  /** A creature bursting into shards. */
  shatter(at: Vector3, size: number, body: Color, glow: Color): void {
    const n = Math.round(10 + size * 10);
    for (let i = 0; i < n; i++) {
      const p = at.clone().add(new Vector3((Math.random() - 0.5) * size, Math.random() * size * 1.4, (Math.random() - 0.5) * size));
      const v = new Vector3((Math.random() - 0.5) * 6, 2 + Math.random() * 5, (Math.random() - 0.5) * 6);
      this.debris.add(p, v, 0.1 + Math.random() * 0.16 * size, body, 1.6 + Math.random());
    }
    for (let i = 0; i < n; i++) {
      const p = at.clone().add(new Vector3(0, size * 0.6, 0));
      const v = new Vector3((Math.random() - 0.5) * 5, Math.random() * 4, (Math.random() - 0.5) * 5);
      this.sparks.add(p, v, 0.06 + Math.random() * 0.05, glow, 0.5 + Math.random() * 0.6);
    }
  }

  /** Sparks where the blade connects. */
  hitSparks(at: Vector3, dir: Vector3, color = new Color(3, 2.4, 1.6)): void {
    for (let i = 0; i < 10; i++) {
      const v = dir.clone().multiplyScalar(2 + Math.random() * 3).add(new Vector3((Math.random() - 0.5) * 4, Math.random() * 3, (Math.random() - 0.5) * 4));
      this.sparks.add(at, v, 0.04 + Math.random() * 0.04, color, 0.2 + Math.random() * 0.3);
    }
  }

  /** Rising motes, for a beacon catching or a level up. */
  motes(at: Vector3, color: Color, count: number, spread: number): void {
    for (let i = 0; i < count; i++) {
      const p = at.clone().add(new Vector3((Math.random() - 0.5) * spread, Math.random() * 0.5, (Math.random() - 0.5) * spread));
      const v = new Vector3((Math.random() - 0.5) * 0.6, 1.5 + Math.random() * 2.5, (Math.random() - 0.5) * 0.6);
      this.sparks.add(p, v, 0.05 + Math.random() * 0.06, color, 1 + Math.random() * 1.5);
    }
  }

  dropEmbers(at: Vector3, total: number): void {
    const pieces = Math.min(8, Math.max(1, Math.ceil(total / 3)));
    for (let i = 0; i < pieces; i++) {
      const value = Math.round(total / pieces) || 1;
      this.pickups.push({
        p: at.clone().add(new Vector3(0, 0.6, 0)),
        v: new Vector3((Math.random() - 0.5) * 4, 3 + Math.random() * 2, (Math.random() - 0.5) * 4),
        value,
        t: 0,
      });
    }
  }

  bolt(from: Vector3, dir: Vector3): void {
    const mesh = new Mesh(this.boltGeo, this.boltMat);
    mesh.position.copy(from);
    this.scene.add(mesh);
    this.bolts.push({ p: from.clone(), v: dir.clone().multiplyScalar(11), life: 3, mesh });
  }

  slamRing(at: Vector3): void {
    const mesh = new Mesh(new RingGeometry(0.6, 1, 40), this.ringMat.clone());
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(at).y += 0.08;
    this.scene.add(mesh);
    this.rings.push({ mesh, t: 0 });
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2;
      const v = new Vector3(Math.cos(a) * 5, 2 + Math.random() * 2, Math.sin(a) * 5);
      this.debris.add(at.clone().add(new Vector3(0, 0.2, 0)), v, 0.12 + Math.random() * 0.1, new Color(0x6a5a48), 0.9);
    }
  }

  /**
   * Step everything. Embers drift toward `player` and are collected by `collect`;
   * bolts call `boltHits` and vanish when it returns true or they hit the ground.
   */
  update(dt: number, time: number, player: Vector3, collect: (value: number) => void, boltHits: (p: Vector3) => boolean): void {
    this.debris.update(dt);
    this.sparks.update(dt);

    let n = 0;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const e = this.pickups[i];
      e.t += dt;
      const target = this.sv.set(player.x, player.y + 0.9, player.z);
      const d = target.distanceTo(e.p);
      if (e.t > 0.6 && d < 4.5) {
        // Pulled in, faster as it nears.
        const pull = target.sub(e.p).normalize().multiplyScalar(6 + (4.5 - d) * 5);
        e.v.lerp(pull, Math.min(1, dt * 8));
        if (d < 0.6) {
          collect(e.value);
          this.pickups.splice(i, 1);
          continue;
        }
      } else {
        e.v.y -= 12 * dt;
        e.v.x *= 1 - dt * 1.5;
        e.v.z *= 1 - dt * 1.5;
      }
      e.p.addScaledVector(e.v, dt);
      const g = this.world.groundBelow(e.p.x, e.p.z, e.p.y + 0.5) + 0.25 + Math.sin(time * 3 + i) * 0.06;
      if (e.p.y < g) {
        e.p.y = g;
        e.v.y = Math.max(0, e.v.y);
      }
    }
    for (const e of this.pickups) {
      this.q.setFromAxisAngle(this.sv.set(0.4, 1, 0.2).normalize(), time * 3 + e.value);
      this.m.compose(e.p, this.q, this.sv.setScalar(1));
      this.emberMesh.setMatrixAt(n++, this.m);
      if (n >= 120) break;
    }
    this.emberMesh.count = n;
    this.emberMesh.instanceMatrix.needsUpdate = true;
    if (Math.random() < dt * 20)
      for (const e of this.pickups) if (Math.random() < 0.1) this.sparks.add(e.p, new Vector3(0, 0.8, 0), 0.04, new Color(3, 1.5, 0.4), 0.4);

    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      b.p.addScaledVector(b.v, dt);
      b.mesh.position.copy(b.p);
      b.mesh.rotation.x += dt * 9;
      b.mesh.rotation.y += dt * 7;
      if (Math.random() < 0.6) this.sparks.add(b.p, new Vector3(0, 0.3, 0), 0.06, new Color(2, 1, 3.4), 0.35);
      const ground = this.world.solidAt(b.p.x, b.p.y, b.p.z);
      if (b.life <= 0 || ground || boltHits(b.p)) {
        this.scene.remove(b.mesh);
        this.bolts.splice(i, 1);
        for (let k = 0; k < 8; k++)
          this.sparks.add(b.p, new Vector3((Math.random() - 0.5) * 4, Math.random() * 3, (Math.random() - 0.5) * 4), 0.06, new Color(2, 1, 3.4), 0.4);
      }
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const s = 0.5 + r.t * 9;
      r.mesh.scale.set(s, s, s);
      (r.mesh.material as MeshBasicMaterial).opacity = Math.max(0, 0.9 - r.t * 2);
      if (r.t > 0.45) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        this.rings.splice(i, 1);
      }
    }
  }

  clearHostile(): void {
    for (const b of this.bolts) this.scene.remove(b.mesh);
    this.bolts.length = 0;
  }
}
