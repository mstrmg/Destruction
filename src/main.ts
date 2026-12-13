import { Color, Vector3 } from 'three';
import { Stage } from './render/stage';
import { createGlassMaterial, createVoxelMaterial } from './render/voxelMaterial';
import { FIXED_DT, Physics, RAPIER } from './sim/physics';
import { StaticWorld } from './sim/world';
import { Destruction, type DestructionListener } from './sim/destruction';
import { SHED, SPAWN } from './level/lot';
import { SITES } from './level/map';
import { buildScenery } from './level/scenery';
import { Debris, Dust } from './fx/particles';
import { Audio } from './fx/audio';
import { Player } from './player/player';
import { Hammer } from './player/hammer';
import { TouchControls, isTouchDevice } from './ui/touch';
import { JobTracker, SHED_JOB, type JobResult } from './game/job';
import { HP_PER_HIT, Tag, matColor, matDef } from './voxel/materials';
import { VOXEL } from './voxel/grid';
import { Hud } from './ui/hud';

const REACH = 2.4;
const params = new URLSearchParams(location.search);

type Mode = 'loading' | 'briefing' | 'playing' | 'paused' | 'done';

class Game {
  stage: Stage;
  physics!: Physics;
  world!: StaticWorld;
  destruction!: Destruction;
  debris!: Debris;
  dust!: Dust;
  audio = new Audio();
  player!: Player;
  hammer!: Hammer;
  /** Every voxel site on the map; [0] is the shed lot. */
  readonly sites: Destruction[] = [];
  /** Phone/tablet play: on-screen controls instead of mouse and pointer lock. */
  readonly touch = isTouchDevice() || params.has('touch');
  private touchUi?: TouchControls;
  job = new JobTracker(SHED_JOB);
  hud = new Hud();
  mode: Mode = 'loading';
  elapsed = 0;
  private acc = 0;
  private last = performance.now();
  private demolishedCache = 0;
  private demolishedTimer = 0;
  private frameTimes: number[] = [];
  private qualityChecked = false;
  private playTime = 0;
  private lastCarToast = 0;
  private pendingCarCost = 0;
  private pendingFenceCost = 0;
  private hurtCooldown = 0;
  /** Worst frame (ms) since the last reset; used by the collapse test. */
  worstFrame = 0;
  physicsMs = 0;
  /** Worst CPU time spent in one simulation step since the last reset. */
  worstSim = 0;
  simMs = 0;

  constructor() {
    this.stage = new Stage(document.getElementById('app')!);
  }

  async init(): Promise<void> {
    this.physics = await Physics.create();
    const opaque = createVoxelMaterial();
    const glass = createGlassMaterial();
    const scene = this.stage.scene;

    scene.add(buildScenery(opaque));
    this.dust = new Dust(scene);
    const listener: DestructionListener = {
      onBreak: (mat, _tag, pos, cause) => {
        if (cause !== 'hammer' && Math.random() < 0.35) this.dust.puff(pos, matColor(mat), 1, 0.1, 0.35);
      },
      onProtectedLost: (mat, tag, _pos) => {
        const cost = matDef(mat).cost;
        this.job.charge(tag, cost);
        if (tag === Tag.Car) {
          this.pendingCarCost += cost;
          this.audio.carAlarm();
        } else this.pendingFenceCost += cost;
        this.hud.flashDamage();
      },
      onImpact: (pos, impulse, mat, hitTag) => {
        this.audio.impact(matDef(mat || 1).sound, impulse);
        if (impulse > 120) this.dust.puff(pos, matColor(mat || 1), Math.min(8, 1 + Math.floor(impulse / 150)), 0.5, 0.8);
        const d = pos.distanceTo(this.stage.camera.position);
        this.player.shake = Math.min(1, this.player.shake + Math.min(0.6, impulse / 3000) / Math.max(1, d * 0.4));
        if (hitTag === Tag.Car && impulse > 60) this.audio.carAlarm();
      },
      onCreak: () => this.audio.creak(),
    };
    for (const spec of SITES) {
      const world = new StaticWorld(this.physics, opaque, glass, spec.size, spec.origin, spec.name);
      spec.build(world.grid);
      world.buildAll();
      scene.add(world.group);
      const d = new Destruction(this.physics, world, scene, opaque, glass, listener);
      d.countTargets();
      d.spawnDebris = (p, m, v) => this.debris.spawn(p, m, v);
      this.sites.push(d);
    }
    this.destruction = this.sites[0];
    this.world = this.destruction.world;
    this.debris = new Debris(scene, (x, y, z) => {
      const p = { x, y, z };
      for (const d of this.sites) {
        const w = d.world;
        if (!w.contains(p)) continue;
        const [cx, cy, cz] = w.cellAt(p);
        if (w.grid.get(cx, cy, cz)) return true;
      }
      return false;
    });

    scene.add(this.stage.camera);
    this.player = new Player(this.physics, this.stage.camera, SPAWN);
    this.hammer = new Hammer(document.getElementById('hud')!);
    this.hammer.onStrike = (power) => this.strike(power);
    this.hammer.onSwing = () => this.audio.swing();

    this.bindInput();
    if (this.touch) this.setupTouch();
    this.mode = 'briefing';
    this.hud.ready();
    // Settle physics once so the first frame isn't a hitch.
    this.physics.world.step(this.physics.events);
    this.player.update(0, false);
    if (params.has('test')) this.startPlaying(false);
  }

  private setupTouch(): void {
    document.body.classList.add('touch');
    // Phones get the lighter render path from the start.
    this.stage.setQuality('low');
    this.touchUi = new TouchControls({
      move: (x, y) => {
        this.player.stick.x = x;
        this.player.stick.y = y;
      },
      look: (dx, dy) => {
        if (this.mode === 'playing') this.player.look(dx, dy);
      },
      swingDown: () => {
        if (this.mode === 'playing') this.hammer.press();
      },
      swingUp: () => this.hammer.release(),
      jump: () => {
        if (this.mode === 'playing') this.player.touchJump = true;
      },
      pause: () => {
        if (this.mode === 'playing') this.pause();
      },
    });
  }

  /** Fullscreen and landscape where the browser allows it (must run inside a tap). */
  private goFullscreen(): void {
    if (!this.touch) return;
    const el = document.documentElement;
    const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    el.requestFullscreen?.({ navigationUI: 'hide' })
      .then(() => orientation.lock?.('landscape'))
      .catch(() => {});
  }

  private bindInput(): void {
    const canvas = this.stage.renderer.domElement;
    document.getElementById('start-btn')!.addEventListener('click', () => this.startPlaying(true));
    document.getElementById('resume-btn')!.addEventListener('click', () => this.resume());
    document.getElementById('finish-btn')!.addEventListener('click', () => this.finish());
    document.getElementById('retry-btn')!.addEventListener('click', () => location.reload());
    canvas.addEventListener('click', () => {
      if (this.mode === 'playing' && !this.touch && document.pointerLockElement !== canvas) void canvas.requestPointerLock();
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement !== canvas && this.mode === 'playing' && !this.touch && !params.has('test')) this.pause();
    });
    document.addEventListener('mousemove', (e) => {
      if (this.mode === 'playing' && document.pointerLockElement === canvas) this.player.look(e.movementX, e.movementY);
    });
    document.addEventListener('mousedown', (e) => {
      if (this.mode === 'playing' && e.button === 0 && document.pointerLockElement === canvas) this.hammer.press();
    });
    document.addEventListener('mouseup', (e) => {
      if (this.mode === 'playing' && e.button === 0) this.hammer.release();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        this.hud.toggleStats();
      }
      if (e.code === 'KeyG' && this.mode === 'playing') {
        this.stage.setQuality(this.stage.quality === 'high' ? 'low' : 'high');
        this.hud.toast(`Graphics: ${this.stage.quality}`, 'info');
      }
      if (e.code === 'Enter' && this.mode === 'playing') this.finish();
      if (e.code === 'KeyC' && e.shiftKey && this.mode === 'playing') void this.collapseTest();
    });
  }

  startPlaying(lock: boolean): void {
    this.audio.start();
    this.mode = 'playing';
    this.hud.showPlaying();
    this.touchUi?.show(true);
    if (this.touch) this.goFullscreen();
    else if (lock) this.lockPointer();
  }

  private lockPointer(): void {
    try {
      void this.stage.renderer.domElement.requestPointerLock()?.catch?.(() => {});
    } catch {
      /* refused, e.g. inside a sandboxed frame; clicking the view retries */
    }
  }

  pause(): void {
    this.mode = 'paused';
    this.hammer.release();
    this.touchUi?.show(false);
    this.hud.showPaused();
  }

  resume(): void {
    this.mode = 'playing';
    this.hud.showPlaying();
    this.touchUi?.show(true);
    if (!this.touch) this.lockPointer();
  }

  finish(): JobResult {
    const result = this.job.grade(this.destruction.demolishedFraction(), this.elapsed);
    this.mode = 'done';
    if (document.pointerLockElement) document.exitPointerLock();
    this.touchUi?.show(false);
    this.hud.showResults(result);
    this.audio.cash();
    return result;
  }

  /** The hammer reaches the bottom of its swing. Returns true if it hit something solid. */
  private strike(power: number): boolean {
    const cam = this.stage.camera;
    const dir = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const origin = cam.position.clone();
    const ray = new RAPIER.Ray(origin, dir);
    const hit = this.physics.world.castRayAndGetNormal(ray, REACH, true, undefined, undefined, this.player.collider);
    if (!hit) {
      this.audio.miss();
      return false;
    }
    const point = origin.clone().addScaledVector(dir, hit.timeOfImpact);
    const inside = point.clone().addScaledVector(dir, VOXEL * 0.4);
    const owner = this.physics.ownerOf(hit.collider);
    if (!owner || owner.kind === 'ground' || owner.kind === 'player') {
      this.audio.hammer('stone', power * 0.5, false);
      this.dust.puff(point, new Color(0x8a7a60), 2, 0.1, 0.4);
      this.hammer.freeze(0.03);
      return true;
    }
    const mat = this.voxelMaterialAt(owner, inside);
    const radius = 0.14 + 0.1 * power;
    const amount = HP_PER_HIT * 3.0 * power;
    const broke = this.destruction.damageCollider(hit.collider, inside, radius, amount, 'hammer');
    if (owner.kind === 'piece') {
      const imp = dir.clone().multiplyScalar(30 * power);
      owner.piece.body.applyImpulseAtPoint(imp, point, true);
    }
    const kind = matDef(mat || 1).sound;
    this.audio.hammer(kind, power, broke > 0);
    const out = point.clone().addScaledVector(dir, -0.05);
    this.dust.puff(out, matColor(mat || 1), broke ? 3 : 1, 0.08, broke ? 0.45 : 0.25);
    if (broke) {
      const back = dir.clone().multiplyScalar(-1.2);
      for (let i = 0; i < Math.min(3, broke); i++) this.debris.spawn(out, mat || 1, back, 2.2);
    }
    this.hammer.freeze(broke ? 0.04 : 0.06);
    this.player.shake = Math.min(1, this.player.shake + 0.18 + power * 0.15);
    return true;
  }

  private voxelMaterialAt(owner: NonNullable<ReturnType<Physics['ownerOf']>>, p: Vector3): number {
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

  /** Falling pieces knock the player aside; resting ones gently push them out. */
  private checkPlayerHits(): void {
    const w = this.physics.world;
    const pp = this.player.position();
    w.contactPairsWith(this.player.collider, (other) => {
      const o = this.physics.ownerOf(other);
      if (o?.kind !== 'piece') return;
      const v = o.piece.body.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);
      const c = o.piece.body.worldCom();
      const away = new Vector3(pp.x - c.x, 0, pp.z - c.z);
      if (away.lengthSq() < 1e-4) away.set(1, 0, 0);
      away.normalize();
      if (speed > 1.2 && o.piece.mass > 10 && this.hurtCooldown <= 0) {
        // Hit by something falling: knocked aside.
        this.player.knockback(away, Math.min(9, 2 + speed * 1.5));
        this.hud.hurt();
        this.hurtCooldown = 0.5;
      } else {
        // Overlapping something slow: ease out of it.
        this.player.knockback(away, 0.25);
      }
    });
  }

  frame = (): void => {
    const now = performance.now();
    const dtReal = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.step(dtReal);
    this.stage.render();
    const ft = performance.now() - now;
    this.trackFrame(dtReal * 1000, ft);
    requestAnimationFrame(this.frame);
  };

  /** Test hook: run the simulation for `seconds` without rendering. Returns worst step ms. */
  advance(seconds: number): number {
    let worst = 0;
    for (let t = 0; t < seconds; t += FIXED_DT) {
      const t0 = performance.now();
      this.step(FIXED_DT);
      worst = Math.max(worst, performance.now() - t0);
    }
    return worst;
  }

  /** Advance the simulation by `dt` seconds. */
  step(dt: number): void {
    const t0 = performance.now();
    const active = this.mode === 'playing';
    if (active) {
      this.elapsed += dt;
      this.playTime += dt;
      if (this.elapsed >= SHED_JOB.timeLimit) {
        this.finish();
        return;
      }
    }
    if (this.mode !== 'paused' && this.mode !== 'loading') {
      this.hurtCooldown -= dt;
      this.player.update(dt, active);
      this.hammer.sprite.setBob(this.player.bob, this.player.bobAmount);
      this.hammer.update(dt);
      this.acc += dt;
      let steps = 0;
      const tp = performance.now();
      while (this.acc >= FIXED_DT && steps < 3) {
        this.physics.world.step(this.physics.events);
        this.destruction.processImpacts();
        this.checkPlayerHits();
        this.acc -= FIXED_DT;
        steps++;
      }
      if (steps === 3) this.acc = 0;
      this.physicsMs = performance.now() - tp;
      for (const d of this.sites) d.update(dt);
      this.debris.update(dt);
      this.dust.update(dt);
    }
    // HUD
    this.demolishedTimer -= dt;
    if (this.demolishedTimer <= 0) {
      this.demolishedTimer = 0.25;
      this.demolishedCache = this.destruction.demolishedFraction();
    }
    const now = performance.now();
    if (this.pendingCarCost && now - this.lastCarToast > 400) {
      this.hud.toast(`Car damaged −$${this.pendingCarCost}`);
      this.pendingCarCost = 0;
      this.lastCarToast = now;
    }
    if (this.pendingFenceCost && now - this.lastCarToast > 400) {
      this.hud.toast(`Fence damaged −$${this.pendingFenceCost}`);
      this.pendingFenceCost = 0;
      this.lastCarToast = now;
    }
    this.hud.update({
      timeLeft: Math.max(0, SHED_JOB.timeLimit - this.elapsed),
      demolished: this.demolishedCache,
      damage: this.job.damageTotal,
      charge: this.hammer.chargeFraction,
    });
    this.simMs = performance.now() - t0;
    this.worstSim = Math.max(this.worstSim, this.simMs);
  }

  private trackFrame(frameMs: number, workMs: number): void {
    this.worstFrame = Math.max(this.worstFrame, frameMs);
    this.frameTimes.push(frameMs);
    if (this.frameTimes.length > 120) this.frameTimes.shift();
    // Drop to low graphics automatically if the first few seconds run slow.
    if (this.mode === 'playing' && !this.qualityChecked && this.playTime > 4) {
      this.qualityChecked = true;
      const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
      if (avg > 26 && this.stage.quality === 'high') {
        this.stage.setQuality('low');
        this.hud.toast('Switched to low graphics for smoother play (G to toggle)', 'info');
      }
    }
    if (this.hud.statsVisible) {
      const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
      const info = this.stage.renderer.info.render;
      const t = this.destruction.timings;
      this.hud.setStats(
        [
          `fps        ${(1000 / avg).toFixed(0)}`,
          `frame      ${avg.toFixed(1)} ms (cpu ${workMs.toFixed(1)})`,
          `sim        ${this.simMs.toFixed(1)} ms (physics ${this.physicsMs.toFixed(1)})`,
          `  break    islands ${t.islands.toFixed(1)}  loads ${t.loads.toFixed(1)}  split ${t.split.toFixed(1)}  world ${t.world.toFixed(1)}`,
          `worst      ${this.worstFrame.toFixed(1)} ms (sim ${this.worstSim.toFixed(1)})`,
          `pieces     ${this.sites.reduce((n, d) => n + d.pieces.length, 0)}`,
          `debris     ${this.debris.live}`,
          `draws      ${info.calls}  tris ${(info.triangles / 1000).toFixed(0)}k`,
          `quality    ${this.stage.quality}  (G)`,
          `Shift+C    collapse test`,
        ].join('\n'),
      );
    }
  }

  /**
   * Scripted collapse for performance testing: cut the shed's wall bottoms on every side
   * but the far one so it racks over onto the car, and report the worst frame over the
   * next 6 seconds.
   */
  async collapseTest(): Promise<{ worst: number; avg: number; worstSim: number }> {
    this.hud.toast('Collapse test running…', 'info');
    this.cutShedBase('north');
    this.worstFrame = 0;
    this.worstSim = 0;
    const samples: number[] = [];
    const start = performance.now();
    await new Promise<void>((resolve) => {
      const tick = () => {
        samples.push(this.frameTimes[this.frameTimes.length - 1] ?? 16);
        if (performance.now() - start > 6000) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
    const result = { worst: this.worstFrame, avg, worstSim: this.worstSim };
    this.hud.toast(`Collapse test: avg ${avg.toFixed(1)} ms, worst ${this.worstFrame.toFixed(1)} ms`, 'info');
    console.log('[collapse-test]', JSON.stringify(result));
    return result;
  }

  /**
   * Knock out the bottom 40 cm of the shed's walls, keeping one side: 'south' keeps the
   * wall facing the car (shed tips away), 'north' keeps the far wall (shed tips onto the car).
   */
  cutShedBase(keep: 'south' | 'north' = 'south'): void {
    const g = this.world.grid;
    const za = keep === 'south' ? SHED.z0 : SHED.z0 + 2;
    const zb = keep === 'south' ? SHED.z1 - 2 : SHED.z1;
    for (let y = 1; y <= 4; y++) {
      for (let z = za; z < zb; z++) {
        for (let x = SHED.x0; x < SHED.x1; x++) {
          const i = g.idx(x, y, z);
          if (g.tag[i] === Tag.Target) {
            const p = this.world.cellCenter(x, y, z);
            this.destruction.damageWorld(p, 0.06, 255, 'hammer');
          }
        }
      }
    }
  }
}

function failed(err: unknown): void {
  console.error(err);
  const b = document.getElementById('start-btn') as HTMLButtonElement;
  b.textContent = 'Could not start: this browser blocked 3D graphics or WebAssembly';
}

try {
  const game = new Game();
  // Exposed for debugging and automated tests (see README).
  (window as unknown as { __wd: Game }).__wd = game;
  game.init().then(() => requestAnimationFrame(game.frame), failed);
} catch (err) {
  failed(err);
}
