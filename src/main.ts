import { loading } from './ui/loading';
import { Vector3 } from 'three';
import { Stage } from './render/stage';
import { createGlassMaterial, createVoxelMaterial } from './render/voxelMaterial';
import { FIXED_DT, Physics, RAPIER } from './sim/physics';
import { StaticWorld } from './sim/world';
import { Destruction, type DestructionListener } from './sim/destruction';
import { SHED, SPAWN } from './level/lot';
import { SITES, buildStreet } from './level/map';
import { buildScenery } from './level/scenery';
import { Debris, Dust, Sparks } from './fx/particles';
import { Audio } from './fx/audio';
import { Player } from './player/player';
import { TouchControls, isTouchDevice } from './ui/touch';
import { JobTracker, SHED_JOB } from './game/job';
import { CHARGE_COST, JOBS, SCRAP_PRICE, UPGRADES, contractFor, equip, gradeJob, loadSave, repairCost, resetSave, toolPower, upgradeCost, writeSave, type JobDef, type Save, type ToolId } from './game/career';
import { Menus, money } from './ui/menus';
import { SiteMarkers } from './ui/siteMarkers';
import { loadSettings, saveSettings, type QualityPref } from './game/settings';
import { Tag, matColor, matDef } from './voxel/materials';
import { Hud } from './ui/hud';
import type { Cause } from './sim/destruction';
import type { Tool, ToolContext } from './tools/context';
import { HammerTool, voxelMaterialAt } from './tools/hammerTool';
import { ChargesTool } from './tools/charges';
import { JACKHAMMER, PowerTool, PryBarTool, SAW, TORCH } from './tools/handTools';
const params = new URLSearchParams(location.search);
const now = () => performance.now() / 1000;

type Mode = 'loading' | 'menu' | 'playing' | 'paused';

/** Neighbouring buildings damaged during a job, billed per voxel. */
const NEIGHBOUR_VOXEL_COST = 8;

interface ActiveJob {
  def: JobDef;
  site: Destruction;
  bring: ToolId[];
  /** Voxels already down on every other site when the job started. */
  baseline: number[];
  chargesAtStart: number;
  /** Standing scrap-metal voxels by material at the start. */
  metalStart: Record<number, number>;
  /** Seconds each tool was in hand. */
  use: Partial<Record<ToolId, number>>;
}

class Game {
  stage: Stage;
  physics!: Physics;
  world!: StaticWorld;
  destruction!: Destruction;
  debris!: Debris;
  dust!: Dust;
  sparks!: Sparks;
  charges!: ChargesTool;
  audio = new Audio();
  player!: Player;
  /** Hand tools: 1 hammer, 2 pry bar, 3 saw, 4 jackhammer, 5 torch, 6 charges. */
  tools: Tool[] = [];
  toolIndex = 0;
  private siteCursor = 0;
  private totalTargets = 0;
  /** Which tools can be picked right now (all in the sandbox; what you brought on a job). */
  private available: boolean[] = [];
  session: 'sandbox' | 'career' = 'sandbox';
  save: Save = loadSave();
  activeJob: ActiveJob | null = null;
  menus!: Menus;
  markers!: SiteMarkers;
  private neighbourCache = { voxels: 0, cost: 0 };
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
  settings = loadSettings();
  /** Panel to return to when the settings panel closes. */
  private settingsFrom = 'start';
  /** First-job tips: which one is up and how long it has shown. */
  private coach: { step: number; t: number } | null = null;
  private playTime = 0;
  private lastCarToast = 0;
  private lastCloud = 0;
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
    const t0 = performance.now();
    loading.start();
    loading.set(0.02, 'Starting the physics');
    await loading.paint();
    this.physics = await Physics.create();
    loading.set(0.08, 'Laying out the street');
    await loading.paint();
    if (params.has('timing')) console.log(`[timing] physics ${(performance.now() - t0).toFixed(0)} ms`);
    const opaque = createVoxelMaterial();
    const glass = createGlassMaterial();
    const scene = this.stage.scene;

    scene.add(buildScenery(opaque));
    scene.add(buildStreet());
    this.dust = new Dust(scene);
    this.sparks = new Sparks(scene);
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
        // Heavy landings roll a dust cloud out along the ground and shake the ground.
        if (impulse > 600 && now() - this.lastCloud > 0.18) {
          this.lastCloud = now();
          const k = Math.min(1, (impulse - 600) / 8000);
          this.dust.cloud(pos, matColor(mat || 1), k);
          this.audio.rumble(0.4 + k * 0.6, d);
          this.player.shake = Math.min(1, this.player.shake + (0.15 + 0.5 * k) / Math.max(1, d * 0.25));
        }
      },
      onCreak: () => this.audio.creak(),
    };
    // Progress through the sites goes by their size, which is roughly what they cost to build.
    const vol = (s: (typeof SITES)[number]) => s.size.x * s.size.y * s.size.z;
    const total = SITES.reduce((n, s) => n + vol(s), 0);
    let built = 0;
    for (const spec of SITES) {
      loading.set(0.12 + 0.74 * (built / total), siteStep(spec.name));
      await loading.paint();
      built += vol(spec);
      const world = new StaticWorld(this.physics, opaque, glass, spec.size, spec.origin, spec.name);
      const tb = performance.now();
      spec.build(world.grid);
      const tm = performance.now();
      world.buildAll();
      if (params.has('timing')) console.log(`[timing] ${spec.name}: build ${(tm - tb).toFixed(0)} ms, meshes ${(performance.now() - tm).toFixed(0)} ms`);
      scene.add(world.group);
      const d = new Destruction(this.physics, world, scene, opaque, glass, listener);
      d.countTargets();
      d.spawnDebris = (p, m, v) => this.debris.spawn(p, m, v);
      this.sites.push(d);
    }
    this.destruction = this.sites[0];
    this.markers = new SiteMarkers(scene);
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
    this.totalTargets = this.sites.reduce((n, d) => n + d.targetTotal, 0);
    this.setupTools();

    loading.set(0.88, 'Unpacking the tools');
    await loading.paint();
    this.bindInput();
    if (this.touch) this.setupTouch();
    if (params.has('timing')) console.log(`[timing] init total ${(performance.now() - t0).toFixed(0)} ms`);
    this.mode = 'menu';
    this.menus = new Menus({
      takeJob: (job) => this.menus.showBriefing(contractFor(job, this.save), this.save),
      buy: (id) => this.buy(id),
      repair: (id) => this.repair(id),
      upgrade: (id) => this.upgrade(id),
      startJob: (job, bring) => this.startJob(job, bring),
      board: () => this.showBoard(),
    });
    this.refreshStartPanel();
    this.hud.ready();
    this.applySettings();
    // Settle physics once so the first frame isn't a hitch.
    this.physics.world.step(this.physics.events);
    this.player.update(0, false);
    // Compile the shaders now, behind the loading screen, instead of freezing the first frame.
    loading.set(0.92, 'Lighting the scene');
    await loading.paint();
    try {
      await this.stage.renderer.compileAsync(scene, this.stage.camera);
    } catch {
      // Older drivers: the first frame compiles instead.
    }
    this.stage.render();
    loading.set(1, 'Ready');
    await loading.paint();
    loading.done();
    if (params.has('test')) this.startSandbox(false);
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
        if (this.mode === 'playing') this.look(dx, dy);
      },
      swingDown: () => {
        if (this.mode === 'playing') this.tool.press();
      },
      swingUp: () => this.tool.release(),
      action2: () => {
        if (this.mode === 'playing') this.tool.secondary?.();
      },
      jump: () => {
        if (this.mode === 'playing') this.player.touchJump = true;
      },
      pause: () => {
        if (this.mode === 'playing') this.pause();
      },
    });
    this.selectTool(this.toolIndex);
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
    const on = (id: string, f: () => void) => document.getElementById(id)!.addEventListener('click', f);
    on('start-btn', () => this.startSandbox(true));
    on('career-btn', () => {
      this.audio.start();
      this.showBoard();
    });
    on('resume-btn', () => this.resume());
    on('reset-btn', () => {
      this.resetSites();
      this.resume();
    });
    on('menu-btn', () => this.mainMenu());
    on('settings-btn', () => this.openSettings('start'));
    on('pause-settings-btn', () => this.openSettings('paused'));
    on('settings-done', () => this.menus.show(this.settingsFrom));
    document.querySelectorAll<HTMLButtonElement>('#set-quality button').forEach((b) =>
      b.addEventListener('click', () => {
        this.settings.quality = b.dataset.q as QualityPref;
        this.applySettings();
        this.syncSettingsPanel();
      }),
    );
    const sens = document.getElementById('set-sens') as HTMLInputElement;
    sens.addEventListener('input', () => {
      this.settings.sens = +sens.value;
      this.applySettings();
      this.syncSettingsPanel();
    });
    const vol = document.getElementById('set-vol') as HTMLInputElement;
    vol.addEventListener('input', () => {
      this.settings.volume = +vol.value;
      this.applySettings();
      this.syncSettingsPanel();
    });
    vol.addEventListener('change', () => this.audio.place());
    on('tips-reset', () => {
      this.settings.tipsSeen = false;
      this.applySettings();
      this.hud.toast('Tips will show on your next job', 'info');
    });
    on('finish-btn', () => this.finishJob());
    const quick = document.getElementById('finish-quick')!;
    quick.addEventListener('pointerdown', (e) => e.stopPropagation());
    quick.addEventListener('click', () => {
      if (this.mode === 'playing') this.finishJob();
    });
    on('board-menu-btn', () => this.mainMenu());
    on('career-reset-btn', () => {
      if (!confirm('Start the business over? Your cash, equipment and grades will be wiped.')) return;
      this.save = resetSave();
      this.showBoard();
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener(
      'wheel',
      (e) => {
        if (this.mode !== 'playing' || Math.abs(e.deltaY) < 1) return;
        const n = this.tools.length;
        let i = this.toolIndex;
        do i = (i + (e.deltaY > 0 ? 1 : n - 1)) % n;
        while (!this.available[i]);
        this.selectTool(i);
      },
      { passive: true },
    );
    canvas.addEventListener('click', () => {
      if (this.mode === 'playing' && !this.touch && document.pointerLockElement !== canvas) void canvas.requestPointerLock();
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement !== canvas && this.mode === 'playing' && !this.touch && !params.has('test')) this.pause();
    });
    document.addEventListener('mousemove', (e) => {
      if (this.mode === 'playing' && document.pointerLockElement === canvas) this.look(e.movementX, e.movementY);
    });
    document.addEventListener('mousedown', (e) => {
      if (this.mode !== 'playing' || document.pointerLockElement !== canvas) return;
      if (e.button === 0) this.tool.press();
      if (e.button === 2) this.tool.secondary?.();
    });
    document.addEventListener('mouseup', (e) => {
      if (this.mode === 'playing' && e.button === 0) this.tool.release();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'F3') {
        e.preventDefault();
        this.hud.toggleStats();
      }
      if (e.code === 'KeyG' && this.mode === 'playing') {
        this.settings.quality = this.stage.quality === 'high' ? 'low' : 'high';
        this.applySettings();
        this.hud.toast(`Graphics: ${this.stage.quality}`, 'info');
      }
      if (this.mode === 'playing' && !e.repeat) {
        const digit = /^Digit([1-9])$/.exec(e.code);
        if (digit && this.available[+digit[1] - 1]) this.selectTool(+digit[1] - 1);
        if (e.code === 'KeyF') this.tool.secondary?.();
        if (e.code === 'KeyT' && this.session === 'sandbox') this.teleportNext();
        if (e.code === 'KeyH') this.markers.toggle();
        if (e.code === 'Enter' && this.activeJob && this.demolishedCache >= 0.5) this.finishJob();
      }
      if (e.code === 'KeyC' && e.shiftKey && this.mode === 'playing') void this.collapseTest();
    });
  }

  /** Into the sandbox: every tool, no clock. */
  startSandbox(lock: boolean): void {
    this.session = 'sandbox';
    this.activeJob = null;
    document.body.classList.remove('career');
    this.hud.setDemolishedLabel('Map wrecked');
    this.setAvailable(this.tools.map(() => true));
    for (const t of this.tools) t.power = 1;
    this.startPlaying(lock);
  }

  private startPlaying(lock: boolean): void {
    this.audio.start();
    this.mode = 'playing';
    this.menus.show(null);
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

  private openSettings(from: string): void {
    this.settingsFrom = from;
    this.syncSettingsPanel();
    this.menus.show('settings');
  }

  private syncSettingsPanel(): void {
    const s = this.settings;
    document.querySelectorAll<HTMLButtonElement>('#set-quality button').forEach((b) => b.classList.toggle('on', b.dataset.q === s.quality));
    (document.getElementById('set-sens') as HTMLInputElement).value = String(s.sens);
    (document.getElementById('set-vol') as HTMLInputElement).value = String(s.volume);
    document.getElementById('set-sens-val')!.textContent = `${s.sens.toFixed(1)}×`;
    document.getElementById('set-vol-val')!.textContent = `${Math.round(s.volume * 100)}%`;
    const auto = s.quality === 'auto' ? ` (now ${this.stage.quality})` : '';
    document.getElementById('set-quality-note')!.textContent =
      `High adds soft shadows in corners and a glow on bright spots. Low runs smoother on phones.${auto}`;
  }

  /** Push the saved options into the renderer and sound, and store them. */
  private applySettings(): void {
    const s = this.settings;
    const want = s.quality === 'auto' ? (this.qualityChecked ? this.stage.quality : this.touch ? 'low' : 'high') : s.quality;
    if (want !== this.stage.quality) this.stage.setQuality(want);
    this.audio.setVolume(s.volume);
    saveSettings(s);
  }

  // ------------------------------------------------------------ first-job tips

  private static readonly TIPS: { text: (touch: boolean) => string; until: (g: Game) => boolean }[] = [
    {
      text: () => 'The orange label is the building to knock down. Red labels are things you must not damage.',
      until: (g) => g.coach!.t > 7,
    },
    {
      text: (t) => `Walk up to it. ${t ? 'Hold SWING' : 'Hold the mouse button'} to wind up and let go to hit. Go for the bottom of the walls.`,
      until: (g) => g.demolishedCache > 0.08 || g.coach!.t > 25,
    },
    {
      text: () => 'Anything left without support falls. Stand clear, and watch where it lands: hitting the car or fence costs you.',
      until: (g) => g.demolishedCache > 0.3 || g.coach!.t > 20,
    },
    {
      text: () => 'You get paid once half of it is down. Knock down 95% for full marks, then press Finish.',
      until: (g) => g.demolishedCache > 0.6 || g.coach!.t > 14,
    },
  ];

  private updateCoach(dt: number): void {
    const el = document.getElementById('coach')!;
    const c = this.coach;
    document.body.classList.toggle('coaching', !!c && this.mode === 'playing');
    if (!c || this.mode !== 'playing') {
      el.classList.add('hidden');
      return;
    }
    c.t += dt;
    const tip = Game.TIPS[c.step];
    if (tip.until(this)) {
      c.step++;
      c.t = 0;
      if (c.step >= Game.TIPS.length) {
        this.coach = null;
        this.settings.tipsSeen = true;
        saveSettings(this.settings);
        el.classList.add('hidden');
        document.body.classList.remove('coaching');
        return;
      }
    }
    const text = Game.TIPS[c.step].text(this.touch);
    if (el.textContent !== text) {
      el.textContent = text;
      el.classList.remove('pop');
      void el.offsetWidth;
      el.classList.add('pop');
    }
    el.classList.remove('hidden');
  }

  pause(): void {
    this.mode = 'paused';
    this.tool.release();
    this.touchUi?.show(false);
    document.getElementById('coach')!.classList.add('hidden');
    this.menus.show('paused');
  }

  resume(): void {
    this.mode = 'playing';
    this.menus.show(null);
    this.hud.showPlaying();
    this.touchUi?.show(true);
    if (!this.touch) this.lockPointer();
  }

  // ------------------------------------------------------------------ career

  private refreshStartPanel(): void {
    const s = this.save;
    const done = Object.keys(s.best).length;
    document.getElementById('career-summary')!.textContent = s.jobsDone
      ? `Your business: ${money(s.cash)} cash, ${s.owned.length} of 6 tools, ${done} of ${JOBS.length} jobs done.`
      : 'Start with $500 and a sledgehammer. First job: an old garden shed.';
  }

  /** Leave whatever is running and go back to the title screen. */
  mainMenu(): void {
    this.leavePlay();
    this.refreshStartPanel();
    this.menus.show('start');
  }

  private leavePlay(): void {
    this.mode = 'menu';
    this.tool.release();
    this.touchUi?.show(false);
    this.hud.hide();
    this.markers.clear();
    this.coach = null;
    document.getElementById('coach')!.classList.add('hidden');
    document.body.classList.remove('coaching');
    if (document.pointerLockElement) document.exitPointerLock();
  }

  showBoard(): void {
    this.leavePlay();
    this.session = 'career';
    document.body.classList.add('career');
    this.menus.showBoard(this.save);
    if (this.save.refund) {
      this.hud.toast(`The excavators and crane are retired: ${money(this.save.refund)} refunded`, 'info');
      delete this.save.refund;
      writeSave(this.save);
    }
  }

  private buy(id: ToolId): void {
    const e = equip(id);
    if (this.save.owned.includes(id) || this.save.cash < e.price) return;
    this.save.cash -= e.price;
    this.save.owned.push(id);
    writeSave(this.save);
    this.audio.cash();
    this.menus.showBoard(this.save);
  }

  private repair(id: ToolId): void {
    const c = repairCost(id, this.save);
    if (!c || this.save.cash < c) return;
    this.save.cash -= c;
    this.save.condition[id] = 100;
    writeSave(this.save);
    this.audio.cash();
    this.menus.showBoard(this.save);
  }

  private upgrade(id: ToolId): void {
    const lvl = this.save.upgrades[id] ?? 0;
    if (lvl >= 2) return;
    const c = upgradeCost(id, lvl);
    if (this.save.cash < c) return;
    this.save.cash -= c;
    this.save.upgrades[id] = lvl + 1;
    writeSave(this.save);
    this.audio.cash();
    this.hud.toast(`${equip(id).name}: ${UPGRADES[id][lvl]} fitted`, 'info');
    this.menus.showBoard(this.save);
  }

  /** Rebuild every site that has been damaged, so a job starts on fresh buildings. */
  resetSites(): void {
    SITES.forEach((spec, i) => {
      const d = this.sites[i];
      if (d.touched) d.reset(spec.build);
    });
    this.charges.clear();
  }

  startJob(def: JobDef, bring: ToolId[]): void {
    const idx = SITES.findIndex((s) => s.name === def.site);
    const spec = SITES[idx];
    this.resetSites();
    const view = spec.view!;
    this.player.teleport(view.x, view.z, view.yaw);
    this.job = new JobTracker(SHED_JOB);
    this.activeJob = {
      def,
      site: this.sites[idx],
      bring,
      baseline: this.sites.map((d) => d.demolishedFraction() * d.targetTotal),
      chargesAtStart: this.charges.detonated,
      metalStart: this.countMetal(this.sites[idx]),
      use: {},
    };
    for (const t of this.tools) t.power = toolPower(t.id as ToolId, this.save);
    this.neighbourCache = { voxels: 0, cost: 0 };
    this.demolishedCache = 0;
    document.getElementById('finish-quick')!.className = 'career-only hidden';
    this.elapsed = 0;
    this.hud.setDemolishedLabel(`${def.id[0].toUpperCase()}${def.id.slice(1)} down`);
    this.setAvailable(this.tools.map((t) => bring.includes(t.id as ToolId)));
    this.markers.show(this.activeJob.site, def.title.toLowerCase(), this.sites);
    this.coach = !this.settings.tipsSeen && def.id === 'shed' ? { step: 0, t: 0 } : null;
    this.startPlaying(true);
  }

  private setAvailable(ok: boolean[]): void {
    this.available = ok;
    this.hud.setAvailable(ok);
    if (!ok[this.toolIndex]) this.selectTool(ok.indexOf(true));
    else this.selectTool(this.toolIndex);
  }

  /** Other buildings knocked about during the job. */
  private neighbourDamage(): { voxels: number; cost: number } {
    const j = this.activeJob;
    if (!j) return { voxels: 0, cost: 0 };
    let voxels = 0;
    this.sites.forEach((d, i) => {
      if (d === j.site || !d.targetTotal) return;
      voxels += Math.max(0, Math.round(d.demolishedFraction() * d.targetTotal - j.baseline[i]));
    });
    return { voxels, cost: voxels * NEIGHBOUR_VOXEL_COST };
  }

  /** Standing target voxels of each scrap metal on a site. */
  private countMetal(site: Destruction): Record<number, number> {
    const g = site.world.grid;
    const out: Record<number, number> = {};
    for (let i = 0; i < g.mat.length; i++) {
      const m = g.mat[i];
      if (m && g.tag[i] === Tag.Target && SCRAP_PRICE[m]) out[m] = (out[m] ?? 0) + 1;
    }
    return out;
  }

  finishJob(): void {
    const j = this.activeJob;
    if (!j) return;
    const used = this.charges.detonated - j.chargesAtStart;
    const supplies = j.bring.map((id) => ({ label: `${equip(id).name}: fuel and transport`, cost: equip(id).perJob }));
    if (used) supplies.push({ label: `Charges set off (${used})`, cost: used * CHARGE_COST });
    const t = this.job;
    const damage = [];
    if (t.fenceVoxels) damage.push({ label: 'Fence repairs', voxels: t.fenceVoxels, cost: t.fenceCost });
    if (t.carVoxels) damage.push({ label: 'Car repairs', voxels: t.carVoxels, cost: t.carCost });
    const n = this.neighbourDamage();
    if (n.voxels) damage.push({ label: 'Neighbouring buildings', voxels: n.voxels, cost: n.cost });
    if (j.def.twist === 'careful') for (const d of damage) d.cost *= 2;
    // Scrap: metal cut out of the building is sold by weight, but only in proportion to
    // how much of the building is actually down (cutting a few legs and leaving the
    // rest standing doesn't fill a skip).
    const down = j.site.demolishedFraction();
    const left = this.countMetal(j.site);
    let scrap = 0;
    for (const [m, n0] of Object.entries(j.metalStart)) scrap += Math.max(0, n0 - (left[+m] ?? 0)) * (SCRAP_PRICE[+m] ?? 0);
    scrap *= Math.min(1, down / 0.95);
    if (j.def.twist === 'scrap') scrap *= 2;
    const extras = scrap >= 1 ? [{ label: j.def.twist === 'scrap' ? 'Scrap metal sold (double rate)' : 'Scrap metal sold', amount: Math.round(scrap) }] : [];
    const result = gradeJob(j.def, this.save, { demolished: down, elapsed: this.elapsed, supplies, damage, use: j.use, extras });
    this.leavePlay();
    this.activeJob = null;
    this.audio.cash();
    this.menus.showResults(result);
  }

  get tool(): Tool {
    return this.tools[this.toolIndex];
  }

  private setupTools(): void {
    const stage = this.stage;
    const ctx: ToolContext = {
      physics: this.physics,
      sites: this.sites,
      scene: stage.scene,
      camera: stage.camera,
      player: this.player,
      audio: this.audio,
      dust: this.dust,
      debris: this.debris,
      hud: this.hud,
      overlay: document.getElementById('hud')!,
      shake: (a) => {
        this.player.shake = Math.min(1, this.player.shake + a);
      },
      damageSphere: (p, r, amt, cause) => this.damageSphere(p, r, amt, cause),
      aim: (reach, exclude) => {
        const cam = stage.camera;
        const dir = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
        const origin = cam.position.clone();
        const hit = this.physics.world.castRayAndGetNormal(
          new RAPIER.Ray(origin, dir),
          reach,
          true,
          undefined,
          undefined,
          exclude,
          undefined,
          (c) => {
            const k = this.physics.ownerOf(c)?.kind;
            return k !== 'player' && k !== 'tool';
          },
        );
        if (!hit) return null;
        const n = hit.normal;
        return {
          point: origin.clone().addScaledVector(dir, hit.timeOfImpact),
          normal: new Vector3(n.x, n.y, n.z),
          collider: hit.collider,
          dir,
        };
      },
    };
    this.toolCtx = ctx;
    this.tools = [
      new HammerTool(ctx),
      new PryBarTool(ctx),
      new PowerTool(ctx, SAW, this.sparks),
      new PowerTool(ctx, JACKHAMMER, this.sparks),
      new PowerTool(ctx, TORCH, this.sparks),
      new ChargesTool(ctx),
    ];
    this.charges = this.tools[5] as ChargesTool;
    this.hud.buildToolbar(
      this.tools.map((t) => ({ id: t.id, label: t.label })),
      (i) => {
        if (this.mode === 'playing') this.selectTool(i);
      },
    );
    const named = SITES.filter((s) => s.view);
    this.hud.buildSites(
      named.map((s) => s.name),
      (i) => {
        this.teleportTo(SITES.indexOf(named[i]));
        this.resume();
      },
    );
    this.tools[0].select();
    this.hud.setTool(0, this.tools[0].label, this.tools[0].hint);
    this.available = this.tools.map(() => true);
  }

  selectTool(i: number): void {
    if (i !== this.toolIndex) {
      this.tool.deselect();
      this.toolIndex = i;
      this.tool.select();
    }
    const t = this.tool;
    this.hud.setTool(i, t.label, t.hint);
    this.touchUi?.setTool(t.action, t.action2, true);
  }

  private look(dx: number, dy: number): void {
    const k = this.settings.sens;
    this.player.look(dx * k, dy * k);
  }

  /** Jump to a site's viewpoint (on foot). */
  teleportTo(siteIndex: number): void {
    const spec = SITES[siteIndex];
    if (!spec?.view) return;
    this.player.teleport(spec.view.x, spec.view.z, spec.view.yaw);
    this.siteCursor = siteIndex;
    this.hud.toast(spec.name, 'info');
  }

  teleportNext(): void {
    for (let k = 1; k <= SITES.length; k++) {
      const i = (this.siteCursor + k) % SITES.length;
      if (SITES[i].view) return this.teleportTo(i);
    }
  }

  /** Damage standing voxels on every site the sphere touches. */
  damageSphere(p: Vector3, r: number, amount: number, cause: Cause): number {
    let n = 0;
    for (const d of this.sites) if (d.world.contains(p, r)) n += d.damageWorld(p, r, amount, cause);
    return n;
  }

  /** Fraction of every building on the map that is down. */
  mapWrecked(): number {
    if (!this.totalTargets) return 0;
    let down = 0;
    for (const d of this.sites) down += d.demolishedFraction() * d.targetTotal;
    return down / this.totalTargets;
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

  private shadowAt = new Vector3();
  private toolCtx!: ToolContext;
  private aimTimer = 0;
  private aimKey = '';

  private dangerUntil = 0;
  private dangerCheck = 0;

  /**
   * A heavy piece is coming down near you: flash a warning and creak, so you get a moment
   * to step back. Checked ten times a second.
   */
  private checkDanger(dt: number): void {
    this.dangerCheck -= dt;
    const el = document.getElementById('danger')!;
    if (this.dangerCheck > 0) {
      if (now() > this.dangerUntil) el.classList.add('hidden');
      return;
    }
    this.dangerCheck = 0.1;
    const p = this.player.position();
    let near = false;
    for (const site of this.sites) {
      for (const piece of site.pieces) {
        if (piece.mass < 150 || !piece.body.isValid()) continue;
        const c = piece.body.worldCom();
        const v = piece.body.linvel();
        const dx = c.x - p.x;
        const dz = c.z - p.z;
        const horiz = Math.hypot(dx, dz);
        if (horiz > 5 || c.y < p.y + 0.5) continue;
        // Falling, or toppling toward you.
        const toward = -(dx * v.x + dz * v.z) / Math.max(0.1, horiz);
        if (v.y < -1 || toward > 1.2) {
          near = true;
          break;
        }
      }
      if (near) break;
    }
    if (near) {
      if (now() > this.dangerUntil) this.audio.creak();
      this.dangerUntil = now() + 1.2;
      el.classList.remove('hidden');
    } else if (now() > this.dangerUntil) el.classList.add('hidden');
  }

  /** The line under the crosshair: what you're aiming at and how well this tool suits it. */
  private updateAimInfo(dt: number): void {
    this.aimTimer -= dt;
    if (this.aimTimer > 0) return;
    this.aimTimer = 0.1;
    let text = '';
    let rate = '';
    let prot = false;
    const hit = this.mode === 'playing' ? this.toolCtx.aim(4) : null;
    const owner = hit ? this.physics.ownerOf(hit.collider) : null;
    if (hit && owner && (owner.kind === 'world' || owner.kind === 'piece')) {
      const inside = hit.point.clone().addScaledVector(hit.dir, 0.04);
      const mat = voxelMaterialAt(owner, inside);
      if (mat) {
        text = matDef(mat).name;
        let tag = 0;
        if (owner.kind === 'world') {
          const [x, y, z] = owner.world.cellAt(inside);
          const g = owner.world.grid;
          if (g.inBounds(x, y, z)) tag = g.tag[g.idx(x, y, z)];
        }
        if (tag === Tag.Car) text = 'Car · protected';
        else if (tag === Tag.Fence) text = 'Fence · protected';
        else if (tag === Tag.Target && this.activeJob && owner.kind === 'world' && owner.world.destruction !== this.activeJob.site)
          text = "Neighbour's building · don't touch";
        prot = text.includes('protected') || text.includes("don't");
        const r = prot ? null : this.tool.rating?.(mat);
        if (r) rate = r;
      }
    }
    const key = `${text}|${rate}`;
    if (key === this.aimKey) return;
    this.aimKey = key;
    const el = document.getElementById('aiminfo')!;
    el.classList.toggle('hidden', !text);
    const m = document.getElementById('aim-mat')!;
    m.textContent = text;
    m.classList.toggle('prot', prot);
    const rEl = document.getElementById('aim-rate')!;
    rEl.className = rate;
    rEl.textContent = rate === 'good' ? 'Good tool' : rate === 'ok' ? 'Slow' : rate === 'poor' ? 'Wrong tool' : '';
  }

  frame = (): void => {
    const now = performance.now();
    const dtReal = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.step(dtReal);
    // Centre the shadows a little ahead of where you're looking.
    const cam = this.stage.camera;
    this.shadowAt.set(0, 0, -1).applyQuaternion(cam.quaternion).setY(0).normalize().multiplyScalar(9).add(cam.position);
    this.stage.followShadow(this.shadowAt);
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
    }
    if (this.mode !== 'paused' && this.mode !== 'loading') {
      this.hurtCooldown -= dt;
      this.player.update(dt, active);
      this.tools.forEach((t, i) => t.update(dt, active && i === this.toolIndex));
      this.acc += dt;
      let steps = 0;
      const tp = performance.now();
      while (this.acc >= FIXED_DT && steps < 3) {
        for (const t of this.tools) t.fixedUpdate?.(FIXED_DT);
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
      this.sparks.update(dt);
      this.markers.update(dt);
      this.updateCoach(dt);
      this.updateAimInfo(dt);
      if (active) this.checkDanger(dt);
      this.audio.ambience(dt);
    }
    // HUD
    this.demolishedTimer -= dt;
    if (this.demolishedTimer <= 0) {
      this.demolishedTimer = 0.25;
      if (this.activeJob) {
        this.demolishedCache = this.activeJob.site.demolishedFraction();
        this.neighbourCache = this.neighbourDamage();
        // Once it's paid for, offer a quick finish; at full marks, say so.
        const quick = document.getElementById('finish-quick')!;
        quick.classList.toggle('hidden', this.demolishedCache < 0.5);
        const full = this.demolishedCache >= 0.95;
        if (full && !quick.classList.contains('ready')) {
          this.hud.toast(`${this.activeJob.def.title} is down! Finish the job when you're ready${this.touch ? '' : ' (Enter)'}`, 'info');
          this.audio.cash();
        }
        quick.classList.toggle('ready', full);
      } else this.demolishedCache = this.mapWrecked();
    }
    if (this.activeJob && active) {
      const id = this.tool.id as ToolId;
      this.activeJob.use[id] = (this.activeJob.use[id] ?? 0) + dt;
      const limit = this.activeJob.def.timeLimit;
      this.hud.setTimer(this.elapsed, limit);
      // Overtime is allowed (you lose the time points) up to half the limit again.
      if (this.elapsed > limit * 1.5) {
        this.hud.toast('Out of time: the client called it', 'info');
        this.finishJob();
      }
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
      demolished: this.demolishedCache,
      damage: this.job.damageTotal + this.neighbourCache.cost,
      charge: this.tool.charge?.() ?? 0,
      status: this.tool.status?.() ?? 'Ready',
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
      if (avg > 26 && this.stage.quality === 'high' && this.settings.quality === 'auto') {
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

/** What the loading screen says while a site is being built. */
function siteStep(name: string): string {
  const n = name.toLowerCase();
  if (n.includes('car')) return 'Parking the cars';
  if (n.includes('fence')) return 'Putting up fences';
  return `Building the ${n.replace(' lot', '')}`;
}

function failed(err: unknown): void {
  console.error(err);
  loading.fail('Could not start: this browser blocked 3D graphics or WebAssembly. Try Chrome, or turn on hardware acceleration.');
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
