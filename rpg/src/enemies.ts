import {
  BoxGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Scene,
  SphereGeometry,
  Vector3,
} from 'three';
import { World } from './world';

export type Kind = 'crawler' | 'wisp' | 'warden';
export type Zone = 'east' | 'west' | 'north' | 'wild';

interface Stats {
  hp: number;
  speed: number;
  damage: number;
  xp: number;
  embers: number;
  aggro: number;
  radius: number;
  height: number;
}

export const STATS: Record<Kind, Stats> = {
  crawler: { hp: 34, speed: 3.4, damage: 11, xp: 12, embers: 4, aggro: 13, radius: 0.55, height: 0.8 },
  wisp: { hp: 26, speed: 3.0, damage: 12, xp: 15, embers: 5, aggro: 17, radius: 0.45, height: 2.2 },
  warden: { hp: 320, speed: 2.7, damage: 24, xp: 140, embers: 60, aggro: 16, radius: 1.0, height: 2.9 },
};

type State = 'idle' | 'chase' | 'wind' | 'attack' | 'cool' | 'dead';

const BODY = new Color(0x1d1628);
const GLOW = new Color(0xb36bff);

function bodyMat(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: BODY, roughness: 0.32, metalness: 0.25, emissive: 0x000000 });
}
function glowMat(): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: 0x2a0d40, emissive: GLOW, emissiveIntensity: 4, roughness: 0.4 });
}

const box = (w: number, h: number, d: number) => new BoxGeometry(w, h, d);

export class Enemy {
  readonly obj = new Group();
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  readonly home = new Vector3();
  hp: number;
  readonly maxHp: number;
  state: State = 'idle';
  t = 0;
  cool = 0;
  flash = 0;
  /** Last time it was hurt, so its health bar shows. */
  shownT = 0;
  attacks = 0;
  facing = 0;
  wanderT = 0;
  wanderTo = new Vector3();
  readonly body: MeshStandardMaterial;
  readonly glow: MeshStandardMaterial;
  parts: Record<string, Object3D> = {};
  lungeDir = new Vector3();
  hitThisAttack = false;

  constructor(
    readonly kind: Kind,
    readonly zone: Zone,
  ) {
    this.maxHp = this.hp = STATS[kind].hp;
    this.body = bodyMat();
    this.glow = glowMat();
    this.build();
    this.obj.traverse((o) => {
      if ((o as Mesh).isMesh) o.castShadow = true;
    });
  }

  get stats(): Stats {
    return STATS[this.kind];
  }

  get alive(): boolean {
    return this.state !== 'dead';
  }

  private add(name: string, geo: BoxGeometry | SphereGeometry, mat: MeshStandardMaterial, x: number, y: number, z: number, parent: Object3D = this.obj): Mesh {
    const m = new Mesh(geo, mat);
    m.position.set(x, y, z);
    parent.add(m);
    this.parts[name] = m;
    return m;
  }

  private build(): void {
    const b = this.body;
    const gl = this.glow;
    if (this.kind === 'crawler') {
      const torso = new Group();
      torso.position.y = 0.42;
      this.obj.add(torso);
      this.parts.torso = torso;
      this.add('shell', box(0.86, 0.5, 1.05), b, 0, 0, 0, torso);
      this.add('head', box(0.6, 0.4, 0.4), b, 0, 0.02, 0.62, torso);
      this.add('eyeL', box(0.12, 0.08, 0.06), gl, -0.15, 0.06, 0.83, torso);
      this.add('eyeR', box(0.12, 0.08, 0.06), gl, 0.15, 0.06, 0.83, torso);
      for (let n = 0; n < 3; n++) {
        const sp = this.add('spike' + n, box(0.14, 0.34, 0.14), n === 1 ? gl : b, 0, 0.34, -0.3 + n * 0.3, torso);
        sp.rotation.x = -0.4;
      }
      for (let n = 0; n < 4; n++) {
        const sx = n % 2 ? 1 : -1;
        const sz = n < 2 ? 1 : -1;
        const leg = new Group();
        leg.position.set(sx * 0.42, 0.42, sz * 0.32);
        this.obj.add(leg);
        this.add('legm' + n, box(0.12, 0.5, 0.12), b, sx * 0.12, -0.2, 0, leg).rotation.z = sx * 0.5;
        this.parts['leg' + n] = leg;
      }
    } else if (this.kind === 'wisp') {
      const core = new Group();
      core.position.y = 1.7;
      this.obj.add(core);
      this.parts.core = core;
      const shell = this.add('shell', box(0.5, 0.5, 0.5), b, 0, 0, 0, core);
      shell.rotation.set(Math.PI / 4, 0, Math.PI / 4);
      this.add('heart', box(0.3, 0.3, 0.3), gl, 0, 0, 0, core).rotation.set(0.3, 0.8, 0);
      for (let n = 0; n < 4; n++) {
        const orb = new Group();
        core.add(orb);
        this.parts['orb' + n] = orb;
        this.add('bit' + n, box(0.14, 0.14, 0.14), n % 2 ? gl : b, 0.62, 0, 0, orb);
        orb.rotation.y = (n / 4) * Math.PI * 2;
        orb.rotation.x = n * 0.6;
      }
    } else {
      const hips = new Group();
      hips.position.y = 1.15;
      this.obj.add(hips);
      this.parts.hips = hips;
      for (const sx of [-1, 1]) {
        const leg = new Group();
        leg.position.set(sx * 0.36, 1.15, 0);
        this.obj.add(leg);
        this.parts[sx < 0 ? 'legL' : 'legR'] = leg;
        this.add('legm' + sx, box(0.42, 1.15, 0.5), b, 0, -0.57, 0, leg);
      }
      const torso = new Group();
      torso.position.y = 0.2;
      hips.add(torso);
      this.parts.torso = torso;
      this.add('chest', box(1.4, 1.1, 0.85), b, 0, 0.6, 0, torso);
      this.add('crack', box(0.18, 0.7, 0.05), gl, 0.2, 0.6, 0.44, torso).rotation.z = 0.3;
      this.add('head', box(0.55, 0.5, 0.55), b, 0, 1.4, 0.05, torso);
      this.add('visor', box(0.42, 0.1, 0.05), gl, 0, 1.43, 0.34, torso);
      for (const sx of [-1, 1]) {
        const sh = this.add('shard' + sx, box(0.22, 0.6, 0.22), gl, sx * 0.62, 1.3, -0.1, torso);
        sh.rotation.z = -sx * 0.4;
        const arm = new Group();
        arm.position.set(sx * 0.88, 1.0, 0);
        torso.add(arm);
        this.parts[sx < 0 ? 'armL' : 'armR'] = arm;
        this.add('armm' + sx, box(0.42, 1.3, 0.48), b, 0, -0.6, 0, arm);
        this.add('fist' + sx, box(0.56, 0.5, 0.6), b, 0, -1.4, 0.05, arm);
      }
    }
  }

  setGlow(k: number): void {
    this.glow.emissiveIntensity = 4 * k;
  }
}

export interface EnemyHooks {
  hurtPlayer(dmg: number, from: Vector3, knock: number): void;
  died(e: Enemy): void;
  bolt(from: Vector3, dir: Vector3): void;
  slam(at: Vector3): void;
  sound(name: string, at: Vector3): void;
}

/** Spawning, AI and animation for every Gloam creature. */
export class Enemies {
  readonly list: Enemy[] = [];
  private tmp = new Vector3();
  private tmp2 = new Vector3();
  time = 0;

  constructor(
    private scene: Scene,
    private world: World,
    private hooks: EnemyHooks,
  ) {}

  spawn(kind: Kind, zone: Zone, x: number, z: number): Enemy {
    const e = new Enemy(kind, zone);
    e.home.set(x, this.world.groundBelow(x, z), z);
    e.pos.copy(e.home);
    e.wanderTo.copy(e.home);
    e.facing = Math.random() * Math.PI * 2;
    this.scene.add(e.obj);
    this.list.push(e);
    this.place(e, 0);
    return e;
  }

  /** Bring every creature back at home, except those in cleared zones. */
  reset(cleared: Set<string>): void {
    for (const e of this.list) {
      if (cleared.has(e.zone)) {
        e.state = 'dead';
        e.obj.visible = false;
        continue;
      }
      e.hp = e.maxHp;
      e.state = 'idle';
      e.pos.copy(e.home);
      e.vel.set(0, 0, 0);
      e.obj.visible = true;
      e.obj.scale.setScalar(1);
      e.cool = 0;
      e.attacks = 0;
      this.place(e, 0);
    }
  }

  /** Remove a zone's creatures when its beacon is lit. Returns those that were alive. */
  banish(zone: Zone): Enemy[] {
    const gone: Enemy[] = [];
    for (const e of this.list) {
      if (e.zone !== zone || !e.alive) continue;
      e.state = 'dead';
      e.obj.visible = false;
      gone.push(e);
    }
    return gone;
  }

  aliveNear(x: number, z: number, r: number): number {
    let n = 0;
    for (const e of this.list) if (e.alive && Math.hypot(e.pos.x - x, e.pos.z - z) < r) n++;
    return n;
  }

  /** Damage an enemy. Returns true if it died. */
  hit(e: Enemy, dmg: number, dir: Vector3, knock: number): boolean {
    if (!e.alive) return false;
    e.hp -= dmg;
    e.flash = 0.14;
    e.shownT = this.time;
    const poise = e.kind === 'warden' ? 0.15 : 1;
    e.vel.x += dir.x * knock * poise;
    e.vel.z += dir.z * knock * poise;
    if (e.state === 'idle') e.state = 'chase';
    // Light enemies are knocked out of their wind-up.
    if (e.kind !== 'warden' && e.state === 'wind') {
      e.state = 'cool';
      e.t = 0;
      e.cool = 0.45;
    }
    if (e.hp <= 0) {
      e.state = 'dead';
      e.obj.visible = false;
      this.hooks.died(e);
      return true;
    }
    return false;
  }

  update(dt: number, player: Vector3, playerActive: boolean): void {
    this.time += dt;
    for (const e of this.list) {
      if (!e.alive) continue;
      this.think(e, dt, player, playerActive);
      this.animate(e, dt);
    }
    // Keep them from stacking on each other.
    for (let a = 0; a < this.list.length; a++) {
      const A = this.list[a];
      if (!A.alive) continue;
      for (let b = a + 1; b < this.list.length; b++) {
        const Bn = this.list[b];
        if (!Bn.alive) continue;
        const dx = Bn.pos.x - A.pos.x;
        const dz = Bn.pos.z - A.pos.z;
        const min = A.stats.radius + Bn.stats.radius;
        const d2 = dx * dx + dz * dz;
        if (d2 > min * min || d2 < 1e-6) continue;
        const d = Math.sqrt(d2);
        const push = (min - d) * 0.5;
        A.pos.x -= (dx / d) * push;
        A.pos.z -= (dz / d) * push;
        Bn.pos.x += (dx / d) * push;
        Bn.pos.z += (dz / d) * push;
      }
    }
  }

  private think(e: Enemy, dt: number, player: Vector3, active: boolean): void {
    const s = e.stats;
    const to = this.tmp.set(player.x - e.pos.x, 0, player.z - e.pos.z);
    const dist = to.length();
    if (dist > 0.001) to.divideScalar(dist);
    const dy = Math.abs(player.y - e.pos.y);
    e.t += dt;
    e.cool -= dt;
    e.flash = Math.max(0, e.flash - dt);
    e.body.emissive.setScalar(e.flash > 0 ? 0.9 * (e.flash / 0.14) : 0);

    const leash = Math.hypot(e.pos.x - e.home.x, e.pos.z - e.home.z);
    let want = 0; // desired speed along `dirX/dirZ`
    let dirX = 0;
    let dirZ = 0;
    const face = (x: number, z: number, rate: number) => {
      const target = Math.atan2(x, z);
      let d = target - e.facing;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      e.facing += d * Math.min(1, dt * rate);
    };

    switch (e.state) {
      case 'idle': {
        if (active && dist < s.aggro && dy < 6) {
          e.state = 'chase';
          this.hooks.sound('alert', e.pos);
          break;
        }
        e.wanderT -= dt;
        if (e.wanderT <= 0) {
          e.wanderT = 2 + Math.random() * 4;
          const a = Math.random() * Math.PI * 2;
          const r = Math.random() * 5;
          e.wanderTo.set(e.home.x + Math.cos(a) * r, 0, e.home.z + Math.sin(a) * r);
        }
        const wx = e.wanderTo.x - e.pos.x;
        const wz = e.wanderTo.z - e.pos.z;
        const wl = Math.hypot(wx, wz);
        if (wl > 0.4) {
          dirX = wx / wl;
          dirZ = wz / wl;
          want = s.speed * 0.3;
          face(wx, wz, 4);
        }
        break;
      }
      case 'chase': {
        if (!active || (leash > 30 && dist > 8) || dist > s.aggro * 2) {
          e.state = 'idle';
          e.wanderTo.copy(e.home);
          break;
        }
        face(to.x, to.z, 7);
        dirX = to.x;
        dirZ = to.z;
        if (e.kind === 'wisp') {
          // Keep at casting range, drifting sideways.
          const side = Math.sin(this.time * 0.7 + e.home.x) > 0 ? 1 : -1;
          const range = dist < 6 ? -1 : dist > 10 ? 1 : 0;
          dirX = to.x * range + -to.z * side * 0.6;
          dirZ = to.z * range + to.x * side * 0.6;
          want = s.speed;
          if (e.cool <= 0 && dist < 15) {
            e.state = 'wind';
            e.t = 0;
          }
        } else if (e.kind === 'crawler') {
          want = dist > 1.6 ? s.speed : 0;
          if (e.cool <= 0 && dist < 3.2) {
            e.state = 'wind';
            e.t = 0;
          }
        } else {
          want = dist > 2.4 ? s.speed : 0;
          if (e.cool <= 0) {
            const charge = e.attacks % 3 === 2 && dist > 5 && dist < 14;
            if (dist < 3.4 || charge) {
              e.state = 'wind';
              e.t = 0;
              e.lungeDir.set(charge ? 1 : 0, 0, 0);
            }
          }
        }
        break;
      }
      case 'wind': {
        face(to.x, to.z, e.kind === 'warden' ? 3 : 8);
        const windT = e.kind === 'crawler' ? 0.5 : e.kind === 'wisp' ? 0.8 : e.lungeDir.x ? 0.75 : 0.95;
        e.setGlow(1 + (e.t / windT) * 1.8);
        if (e.t >= windT) {
          e.setGlow(1);
          e.state = 'attack';
          e.t = 0;
          e.hitThisAttack = false;
          e.attacks++;
          if (e.kind === 'wisp') {
            const from = this.tmp2.set(e.pos.x, e.pos.y + 1.7, e.pos.z);
            const aim = new Vector3(player.x, player.y + 1.2, player.z).sub(from).normalize();
            this.hooks.bolt(from.clone(), aim);
          } else if (e.kind === 'crawler') {
            e.lungeDir.set(Math.sin(e.facing), 0, Math.cos(e.facing));
            this.hooks.sound('lunge', e.pos);
          } else if (e.lungeDir.x) {
            e.lungeDir.set(Math.sin(e.facing), 1, Math.cos(e.facing));
            this.hooks.sound('roar', e.pos);
          }
        }
        break;
      }
      case 'attack': {
        if (e.kind === 'crawler') {
          if (e.t < 0.24) {
            e.vel.x = e.lungeDir.x * 9;
            e.vel.z = e.lungeDir.z * 9;
          }
          if (!e.hitThisAttack && dist < 1.3 && dy < 1.5) {
            e.hitThisAttack = true;
            this.hooks.hurtPlayer(s.damage, e.pos, 5);
          }
          if (e.t > 0.35) {
            e.state = 'cool';
            e.t = 0;
            e.cool = 0.9 + Math.random() * 0.5;
          }
        } else if (e.kind === 'wisp') {
          if (e.t > 0.3) {
            e.state = 'cool';
            e.t = 0;
            e.cool = 1.6 + Math.random() * 0.8;
          }
        } else if (e.lungeDir.y) {
          // Charge.
          if (e.t < 0.65) {
            e.vel.x = e.lungeDir.x * 12;
            e.vel.z = e.lungeDir.z * 12;
          }
          if (!e.hitThisAttack && dist < 1.8 && dy < 2) {
            e.hitThisAttack = true;
            this.hooks.hurtPlayer(18, e.pos, 11);
          }
          if (e.t > 0.9) {
            e.state = 'cool';
            e.t = 0;
            e.cool = 1.2;
            e.lungeDir.set(0, 0, 0);
          }
        } else {
          // Ground slam in front.
          if (!e.hitThisAttack && e.t > 0.12) {
            e.hitThisAttack = true;
            const at = new Vector3(e.pos.x + Math.sin(e.facing) * 1.8, e.pos.y, e.pos.z + Math.cos(e.facing) * 1.8);
            this.hooks.slam(at);
            const d = Math.hypot(player.x - at.x, player.z - at.z);
            if (d < 3.2 && dy < 2) this.hooks.hurtPlayer(s.damage, at, 9);
          }
          if (e.t > 0.7) {
            e.state = 'cool';
            e.t = 0;
            e.cool = 1.0;
          }
        }
        break;
      }
      case 'cool': {
        face(to.x, to.z, 4);
        if (e.kind === 'wisp') {
          dirX = -to.z;
          dirZ = to.x;
          want = s.speed * 0.5;
        }
        if (e.t > 0.4) e.state = 'chase';
        break;
      }
    }

    // Steer, with friction on knockback.
    const tvx = dirX * want;
    const tvz = dirZ * want;
    const fr = e.state === 'attack' ? 2 : 8;
    e.vel.x += (tvx - e.vel.x) * Math.min(1, dt * fr);
    e.vel.z += (tvz - e.vel.z) * Math.min(1, dt * fr);

    const nx = e.pos.x + e.vel.x * dt;
    const nz = e.pos.z + e.vel.z * dt;
    const g0 = e.pos.y;
    if (e.kind === 'wisp') {
      e.pos.x = nx;
      e.pos.z = nz;
      e.pos.y += (this.world.groundBelow(nx, nz, g0 + 3) - e.pos.y) * Math.min(1, dt * 3);
    } else {
      const climb = e.kind === 'warden' ? 1.1 : 0.6;
      const gx = this.world.groundBelow(nx, e.pos.z, g0 + climb);
      if (gx - g0 <= climb && !this.world.solidAt(nx, g0 + climb + 0.3, e.pos.z)) e.pos.x = nx;
      else e.vel.x = 0;
      const gz = this.world.groundBelow(e.pos.x, nz, g0 + climb);
      if (gz - g0 <= climb && !this.world.solidAt(e.pos.x, g0 + climb + 0.3, nz)) e.pos.z = nz;
      else e.vel.z = 0;
      const g = this.world.groundBelow(e.pos.x, e.pos.z, g0 + climb);
      e.pos.y = g > e.pos.y ? e.pos.y + (g - e.pos.y) * Math.min(1, dt * 14) : Math.max(g, e.pos.y - dt * 9);
    }
    this.place(e, dt);
  }

  private place(e: Enemy, _dt: number): void {
    e.obj.position.copy(e.pos);
    e.obj.rotation.y = e.facing;
  }

  private animate(e: Enemy, _dt: number): void {
    const t = this.time + e.home.x;
    const speed = Math.hypot(e.vel.x, e.vel.z);
    const p = e.parts;
    if (e.kind === 'crawler') {
      const crouch = e.state === 'wind' ? Math.min(1, e.t / 0.5) : 0;
      p.torso.position.y = 0.42 - crouch * 0.16 + Math.sin(t * 12) * 0.02 * Math.min(1, speed);
      p.torso.rotation.x = e.state === 'attack' ? -0.3 : crouch * 0.25;
      for (let n = 0; n < 4; n++) p['leg' + n].rotation.x = Math.sin(t * 14 + n * 1.6) * 0.6 * Math.min(1, speed / 2);
    } else if (e.kind === 'wisp') {
      p.core.position.y = 1.7 + Math.sin(t * 2.2) * 0.15;
      p.core.rotation.y = t * 1.3;
      const spin = e.state === 'wind' ? 6 : 1.6;
      for (let n = 0; n < 4; n++) p['orb' + n].rotation.y += 0.016 * spin;
      const sc = e.state === 'wind' ? 1 + Math.min(1, e.t / 0.8) * 0.3 : 1;
      p.heart.scale.setScalar(sc);
    } else {
      const walk = Math.min(1, speed / 2);
      p.legL.rotation.x = Math.sin(t * 5) * 0.5 * walk;
      p.legR.rotation.x = -Math.sin(t * 5) * 0.5 * walk;
      let arm = Math.sin(t * 5) * 0.3 * walk;
      let both = 0;
      if (e.state === 'wind') both = e.lungeDir.x ? 0.6 : -Math.min(1, e.t / 0.95) * 2.6;
      if (e.state === 'attack') both = e.lungeDir.y ? 0.9 : -2.6 + Math.min(1, e.t / 0.12) * 3.4;
      if (both) arm = 0;
      p.armL.rotation.x = arm + both;
      p.armR.rotation.x = -arm + both;
      p.torso.rotation.x = e.state === 'attack' && !e.lungeDir.y ? 0.35 : e.state === 'wind' && e.lungeDir.x ? 0.3 : 0;
      p.hips.position.y = 1.15 + Math.abs(Math.sin(t * 5)) * 0.06 * walk;
    }
  }
}
