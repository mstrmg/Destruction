import './style.css';
import { Color, MathUtils, PointLight, Vector3 } from 'three';
import { Audio } from './audio';
import { Enemies, Enemy, Kind, Zone } from './enemies';
import { Effects, Flame } from './fx';
import { Terrain } from './mesher';
import { Npc } from './npc';
import { Player } from './player';
import {
  BEACON_ORDER,
  MAX_POTIONS,
  SHOP,
  Save,
  fresh,
  gainXp,
  keeperLines,
  load,
  maxHp,
  maxStamina,
  store,
  swordDamage,
  traderGreeting,
  wipe,
  xpToNext,
} from './progress';
import { Quality, Stage } from './stage';
import { Sword } from './sword';
import { TouchControls, isTouchDevice } from './touch';
import { Landmark, World } from './world';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const touch = isTouchDevice();
document.body.classList.toggle('touch', touch);

type Mode = 'title' | 'play' | 'paused' | 'dialogue' | 'shop' | 'dead' | 'ending';
let mode: Mode = 'title';

// ---- settings ---------------------------------------------------------------------------------
const settings = (() => {
  const d = { quality: 'auto' as 'auto' | Quality, sens: 1, vol: 0.7 };
  try {
    return { ...d, ...JSON.parse(localStorage.getItem('wickhaven-settings') || '{}') };
  } catch {
    return d;
  }
})();
const saveSettings = () => {
  try {
    localStorage.setItem('wickhaven-settings', JSON.stringify(settings));
  } catch {
    /* ignore */
  }
};
const resolvedQuality = (): Quality => (settings.quality === 'auto' ? (touch ? 'low' : 'high') : settings.quality);

// ---- world --------------------------------------------------------------------------------------
const stage = new Stage($('app'));
stage.setQuality(resolvedQuality());
const world = new World();
const terrain = new Terrain(world);
stage.scene.add(terrain.group);
const fx = new Effects(stage.scene, world);
const audio = new Audio();
audio.setVolume(settings.vol);
const player = new Player(world);
const sword = new Sword();
sword.visible = false;
let save: Save = load() ?? fresh();

const keeper = new Npc(
  'Keeper Maren',
  world.keeper.x,
  world.groundBelow(world.keeper.x, world.keeper.z),
  world.keeper.z,
  0.6,
  { robe: 0x4b5263, trim: 0xc9a24a, skin: 0xd9a77e, hair: 0xd8d4cc },
  'lantern-staff',
  fx.flameTex,
);
const trader = new Npc(
  'Tobble',
  world.trader.x,
  world.groundBelow(world.trader.x, world.trader.z),
  world.trader.z,
  -2.2,
  { robe: 0x3f6b46, trim: 0x8a5a2b, skin: 0xc58c64, hair: 0x5a3a22, hat: 0x6a4a2e },
  'pack',
);
stage.scene.add(keeper.obj, trader.obj);
const npcs = [keeper, trader];

// Beacon flames.
const flames = new Map<string, Flame>();
for (const b of world.beacons) {
  const f = new Flame(fx.flameTex, 2.8, 0xff9440, 30);
  f.root.position.set(b.flame.x, b.flame.y, b.flame.z);
  f.target = 0;
  f.size = 0;
  stage.scene.add(f.root);
  flames.set(b.id, f);
}
// Real light from the lanterns nearest the square; the rest just glow.
const lanternLights: PointLight[] = [];
for (const l of [...world.lanterns].sort((a, b) => Math.hypot(a.x - world.village.x, a.z - world.village.z) - Math.hypot(b.x - world.village.x, b.z - world.village.z)).slice(0, 4)) {
  const p = new PointLight(0xffb866, 6, 11, 1.6);
  p.position.set(l.x, l.y, l.z);
  stage.scene.add(p);
  lanternLights.push(p);
}

// ---- creatures ------------------------------------------------------------------------------
const enemies = new Enemies(stage.scene, world, {
  hurtPlayer: (dmg, from, knock) => hurtPlayer(dmg, from, knock),
  died: (e) => onKill(e),
  bolt: (from, dir) => {
    fx.bolt(from, dir);
    audio.play('bolt', volAt(from));
  },
  slam: (at) => {
    fx.slamRing(at);
    audio.play('slam', volAt(at));
    const d = Math.hypot(player.pos.x - at.x, player.pos.z - at.z);
    player.addShake(Math.max(0, 1 - d / 14));
  },
  sound: (name, at) => audio.play(name, volAt(at)),
});

const ring = (kind: Kind, zone: Zone, cx: number, cz: number, n: number, r0: number, r1: number, phase = 0) => {
  for (let i = 0; i < n; i++) {
    const a = phase + (i / n) * Math.PI * 2;
    const r = r0 + ((i * 37) % 10) / 10 * (r1 - r0);
    enemies.spawn(kind, zone, cx + Math.cos(a) * r, cz + Math.sin(a) * r);
  }
};
const beaconAt = (id: string) => world.beacons.find((b) => b.id === id)!;
{
  const E = beaconAt('east');
  const W = beaconAt('west');
  const Nb = beaconAt('north');
  ring('crawler', 'east', E.x, E.z, 5, 7, 12);
  ring('wisp', 'west', W.x, W.z, 3, 8, 11, 0.5);
  ring('crawler', 'west', W.x, W.z, 3, 5, 9, 1.2);
  enemies.spawn('warden', 'north', Nb.x, Nb.z + 6);
  ring('crawler', 'north', Nb.x, Nb.z, 2, 9, 11, 1);
  ring('wisp', 'north', Nb.x, Nb.z, 2, 10, 12, 2.5);
  enemies.spawn('crawler', 'wild', 22, 14);
  enemies.spawn('crawler', 'wild', 26, 18);
  enemies.spawn('crawler', 'wild', -16, 10);
  enemies.spawn('crawler', 'wild', -24, 8);
  enemies.spawn('crawler', 'wild', 0, -12);
  enemies.spawn('crawler', 'wild', 3, -20);
  enemies.spawn('wisp', 'wild', -4, -24);
}
const warden = enemies.list.find((e) => e.kind === 'warden')!;

// ---- input ----------------------------------------------------------------------------------
const keys = new Set<string>();
let lookDX = 0;
let lookDY = 0;
let dragLook = false;
const canvas = stage.renderer.domElement;

function addLook(dx: number, dy: number): void {
  const k = 0.0022 * settings.sens;
  player.yaw -= dx * k;
  player.pitch = MathUtils.clamp(player.pitch - dy * k, -1.45, 1.45);
  lookDX += dx;
  lookDY += dy;
}

const touchUi = new TouchControls({
  look: (dx, dy) => mode === 'play' && addLook(dx, dy),
  attack: () => mode === 'play' && attack(),
  roll: () => mode === 'play' && dodge(),
  jump: () => mode === 'play' && player.tryJump(),
  use: () => (mode === 'play' ? interact() : mode === 'dialogue' ? nextLine() : undefined),
  potion: () => mode === 'play' && drink(),
  pause: () => mode === 'play' && pause(),
});

function lockPointer(): void {
  if (touch) return;
  const p = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
  if (p && typeof p.catch === 'function') p.catch(() => (dragLook = true));
}
document.addEventListener('pointerlockerror', () => (dragLook = true));
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && mode === 'play' && !touch && !dragLook) pause();
});
window.addEventListener('mousemove', (e) => {
  if (mode !== 'play') return;
  if (document.pointerLockElement === canvas || (dragLook && e.buttons)) addLook(e.movementX, e.movementY);
});
canvas.addEventListener('mousedown', (e) => {
  if (touch) return;
  if (mode === 'dialogue') {
    nextLine();
    return;
  }
  if (mode !== 'play') return;
  if (!document.pointerLockElement && !dragLook) {
    lockPointer();
    return;
  }
  if (e.button === 0) attack();
  if (e.button === 2) dodge();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
$('dialogue').addEventListener('pointerdown', () => mode === 'dialogue' && nextLine());

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  keys.add(e.code);
  if (mode === 'dialogue' && (e.code === 'KeyE' || e.code === 'Space' || e.code === 'Enter')) {
    nextLine();
    return;
  }
  if (mode === 'shop' && (e.code === 'Escape' || e.code === 'KeyE')) {
    closeShop();
    return;
  }
  if (mode !== 'play') return;
  if (e.code === 'Space') player.tryJump();
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyQ') drink();
  if (e.code === 'KeyC' || e.code === 'AltLeft') dodge();
  if (e.code === 'KeyF') attack();
  if (e.code === 'Escape' && dragLook) pause();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

function moveInput() {
  let x = 0;
  let y = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) y += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) y -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) x += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) x -= 1;
  let sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
  if (touch) {
    x += touchUi.move.x;
    y += touchUi.move.y;
    sprint = sprint || touchUi.sprint;
  }
  return { x, y, sprint };
}

// ---- player actions -------------------------------------------------------------------------
let hp = maxHp(save);
let hpLag = hp;
let hurtFlash = 0;
let hurtRoll = 0;
let hitStop = 0;
let invuln = 0;

sword.onSwingStart = () => {
  if (!player.useStamina(9)) {
    audio.play('deny', 0.5);
    return false;
  }
  audio.play('swing');
  return true;
};

function attack(): void {
  sword.press();
}

function dodge(): void {
  if (player.tryDodge(moveInput())) {
    audio.play('dodge');
    sword.cancel();
  }
}

function drink(): void {
  if (save.potions <= 0) {
    toast('No tonics left. Tobble sells them.');
    audio.play('deny');
    return;
  }
  if (hp >= maxHp(save)) {
    toast('You are already at full health.');
    return;
  }
  save.potions--;
  hp = Math.min(maxHp(save), hp + 55);
  audio.play('drink');
  fx.motes(player.pos.clone(), new Color(3, 0.8, 0.8), 18, 1.2);
  store(save);
}

const tmpV = new Vector3();
const fwd = new Vector3();

function resolveSwing(): void {
  player.forward(fwd);
  // Look direction including pitch, for a little vertical reach.
  let hits = 0;
  for (const e of enemies.list) {
    if (!e.alive) continue;
    const r = e.stats.radius;
    const cy = e.pos.y + e.stats.height * 0.5;
    tmpV.set(e.pos.x - player.pos.x, 0, e.pos.z - player.pos.z);
    const d = tmpV.length();
    if (d > 2.5 + r) continue;
    if (Math.abs(cy - (player.pos.y + 1.1)) > 1.6 + e.stats.height * 0.5) continue;
    tmpV.divideScalar(Math.max(d, 0.001));
    if (d > r + 0.5 && tmpV.dot(fwd) < 0.42) continue;
    const dmg = Math.round(swordDamage(save) * sword.hitPower * (0.9 + Math.random() * 0.2));
    const died = enemies.hit(e, dmg, tmpV, 6 * sword.hitPower);
    const at = new Vector3(e.pos.x, cy, e.pos.z).addScaledVector(tmpV, -r * 0.8);
    fx.hitSparks(at, tmpV.clone().negate(), new Color(3, 2.2, 1.4));
    numbers.push({ p: at.clone().add(new Vector3(0, 0.4, 0)), text: String(dmg), t: 0, color: sword.hitPower > 1.5 ? '#ffb35a' : '#fff4e0', big: sword.hitPower > 1.5 });
    hits++;
    if (!died) audio.play('hit');
  }
  if (hits) {
    hitStop = sword.hitPower > 1.5 ? 0.09 : 0.055;
    player.addShake(0.35 + 0.15 * sword.hitPower);
  }
}

function hurtPlayer(dmg: number, from: Vector3, knock: number): void {
  if (mode !== 'play') return;
  if (player.dodgeT > 0 || invuln > 0) {
    if (player.dodgeT > 0) numbers.push({ p: player.pos.clone().add(new Vector3(0, 1.4, 0)).addScaledVector(player.forward(fwd), 1.2), text: 'dodged', t: 0, color: '#bfe3ff', big: false });
    return;
  }
  hp -= dmg;
  invuln = 0.35;
  hurtFlash = 1;
  const dir = tmpV.set(player.pos.x - from.x, 0, player.pos.z - from.z).normalize();
  player.kick(dir, knock);
  player.addShake(0.6);
  // Roll the view away from the blow.
  const right = new Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  hurtRoll = -Math.sign(dir.dot(right) || 1) * 0.06;
  audio.play('hurt');
  if (hp <= 0) die();
}

// ---- story ------------------------------------------------------------------------------------
let dlgLines: string[] = [];
let dlgIndex = 0;
let dlgDone: (() => void) | null = null;

function talk(name: string, lines: string[], done?: () => void): void {
  mode = 'dialogue';
  dlgLines = lines;
  dlgIndex = 0;
  dlgDone = done ?? null;
  $('dlg-name').textContent = name;
  $('dlg-text').textContent = lines[0];
  $('dialogue').classList.remove('hidden');
  audio.play('talk');
  touchUi.showUse('NEXT');
}

function nextLine(): void {
  dlgIndex++;
  if (dlgIndex >= dlgLines.length) {
    $('dialogue').classList.add('hidden');
    mode = 'play';
    const d = dlgDone;
    dlgDone = null;
    d?.();
    return;
  }
  $('dlg-text').textContent = dlgLines[dlgIndex];
  audio.play('talk');
}

interface Target {
  kind: 'keeper' | 'trader' | 'beacon';
  label: string;
  beacon?: Landmark;
}

function nearestTarget(): Target | null {
  const p = player.pos;
  for (const n of npcs) {
    if (Math.hypot(n.pos.x - p.x, n.pos.z - p.z) < 2.8)
      return n === keeper ? { kind: 'keeper', label: 'Talk to Keeper Maren' } : { kind: 'trader', label: "Trade with Tobble" };
  }
  for (const b of world.beacons) {
    if (Math.hypot(b.flame.x - p.x, b.flame.z - p.z) < 4.8 && Math.abs(p.y - b.flame.y) < 4) {
      const lit = save.lit.includes(b.id);
      return { kind: 'beacon', label: lit ? `Rest at the ${b.name}` : `Light the ${b.name}`, beacon: b };
    }
  }
  return null;
}

function interact(): void {
  const t = nearestTarget();
  if (!t) return;
  if (t.kind === 'keeper') {
    talk('Keeper Maren', keeperLines(save), () => {
      if (!save.metKeeper) {
        save.metKeeper = true;
        store(save);
        toast('Quest: relight the beacons');
      }
    });
  } else if (t.kind === 'trader') {
    talk('Tobble', [traderGreeting(save)], openShop);
  } else if (t.beacon) {
    const b = t.beacon;
    if (save.lit.includes(b.id)) {
      hp = maxHp(save);
      save.rest = b.id;
      store(save);
      enemies.reset(clearedZones());
      fx.motes(player.pos.clone(), new Color(3, 1.6, 0.6), 20, 1.5);
      toast('Rested. Health restored. The Gloam in the wilds stir again.');
      return;
    }
    if (b.id === 'north' && !(save.lit.includes('east') && save.lit.includes('west'))) {
      audio.play('deny');
      toast('The bowl is cold as ice. Light the Meadow and Ruin beacons first.');
      return;
    }
    const near = enemies.list.filter((e) => e.alive && e.zone === b.id).length;
    if (near > 0) {
      audio.play('deny');
      toast(`The Gloam smother the flame. Break the ${near} still guarding this beacon.`);
      return;
    }
    lightBeacon(b);
  }
}

const clearedZones = () => new Set<string>(save.lit);

function lightBeacon(b: Landmark): void {
  save.lit.push(b.id);
  save.rest = b.id;
  hp = maxHp(save);
  store(save);
  flames.get(b.id)!.target = 1;
  world.clearGloam(b.id);
  terrain.flush();
  for (const e of enemies.banish(b.id as Zone)) fx.shatter(e.pos, 1, e.body.color, new Color(2, 1, 3));
  fx.motes(new Vector3(b.flame.x, b.flame.y, b.flame.z), new Color(3.5, 1.8, 0.5), 60, 2.5);
  audio.play('ignite');
  player.addShake(0.4);
  bigToast(`${b.name} lit`);
  moodTarget = save.lit.length / 3;
  if (save.lit.length === 3) setTimeout(() => showEnding(), 3200);
  else toast(save.lit.length === 2 ? 'The Summit Beacon will take a flame now. Head north.' : 'The gloom thins. One more before the summit.');
}

function onKill(e: Enemy): void {
  const s = e.stats;
  fx.shatter(e.pos, e.kind === 'warden' ? 2.4 : 1, e.body.color, new Color(2.2, 1.1, 3.4));
  fx.dropEmbers(e.pos, s.embers);
  audio.play('shatter', volAt(e.pos));
  save.kills++;
  const ups = gainXp(save, s.xp);
  numbers.push({ p: e.pos.clone().add(new Vector3(0, s.height + 0.4, 0)), text: `+${s.xp} xp`, t: 0, color: '#d2a8ff', big: false });
  if (ups > 0) {
    hp = maxHp(save);
    player.maxStamina = maxStamina(save);
    bigToast(`Level ${save.level}`);
    toast(`Health and strength up. Health is full.`);
    fx.motes(player.pos.clone(), new Color(2.4, 1.6, 3.4), 40, 1.5);
    audio.play('level');
  }
  if (e.kind === 'warden') toast('The Warden breaks apart. The summit bowl is yours to light.');
  store(save);
}

function volAt(p: Vector3): number {
  const d = p.distanceTo(player.pos);
  return Math.max(0, 1 - d / 35);
}

function die(): void {
  mode = 'dead';
  const lost = Math.floor(save.embers * 0.3);
  save.embers -= lost;
  store(save);
  $('dead-text').textContent = lost > 0 ? `You drop ${lost} embers in the dark. You will wake by the last fire you lit.` : 'You will wake by the last fire you lit.';
  $('dead').classList.remove('hidden');
  document.exitPointerLock?.();
  touchUi.show(false);
  sword.visible = false;
}

function respawn(): void {
  hp = maxHp(save);
  hpLag = hp;
  enemies.reset(clearedZones());
  fx.clearHostile();
  placeAtRest();
  $('dead').classList.add('hidden');
  resume();
}

function placeAtRest(): void {
  if (save.rest === 'village') {
    player.spawnAt(world.spawn.x, world.spawn.z, 0);
    return;
  }
  const b = beaconAt(save.rest);
  // Stand on the lower tier, facing the bowl, on the side toward the village.
  const dx = world.village.x - b.x;
  const dz = world.village.z - b.z;
  const l = Math.hypot(dx, dz);
  const x = b.flame.x + (dx / l) * 5.8;
  const z = b.flame.z + (dz / l) * 5.8;
  player.spawnAt(x, z, Math.atan2(dx / l, dz / l));
}

// ---- shop -----------------------------------------------------------------------------------
function openShop(): void {
  mode = 'shop';
  document.exitPointerLock?.();
  touchUi.show(false);
  renderShop();
  $('shop').classList.remove('hidden');
}

function renderShop(): void {
  const list = $('shop-list');
  list.innerHTML = '';
  for (const item of SHOP) {
    const price = item.price(save);
    const row = document.createElement('div');
    row.className = 'shop-item';
    row.innerHTML = `<div class="si-text"><div class="si-name"></div><div class="si-desc"></div></div>`;
    row.querySelector('.si-name')!.textContent = item.name;
    row.querySelector('.si-desc')!.textContent = item.desc(save);
    const btn = document.createElement('button');
    btn.textContent = price === null ? (item.id === 'potion' ? 'Full' : 'Owned') : `${price} embers`;
    btn.disabled = price === null || save.embers < price;
    btn.addEventListener('click', () => {
      if (price === null || save.embers < price) return;
      save.embers -= price;
      item.buy(save);
      audio.play('buy');
      sword.setSharpness(save.sword);
      player.maxStamina = maxStamina(save);
      store(save);
      renderShop();
    });
    row.appendChild(btn);
    list.appendChild(row);
  }
  const have = document.createElement('p');
  have.className = 'tip';
  have.textContent = `You have ${save.embers} embers.`;
  list.appendChild(have);
}

function closeShop(): void {
  $('shop').classList.add('hidden');
  resume();
}
$('shop-close').addEventListener('click', closeShop);

// ---- menus ----------------------------------------------------------------------------------
function resume(): void {
  mode = 'play';
  $('paused').classList.add('hidden');
  $('hud').classList.remove('hidden');
  sword.visible = true;
  touchUi.show(touch);
  if (!touch && !dragLook) lockPointer();
}

function pause(): void {
  if (mode !== 'play') return;
  mode = 'paused';
  document.exitPointerLock?.();
  touchUi.show(false);
  const s = save;
  $('sheet').innerHTML = '';
  const rows: [string, string][] = [
    ['Level', String(s.level)],
    ['Health', `${Math.ceil(hp)} / ${maxHp(s)}`],
    ['Sword damage', String(Math.round(swordDamage(s)))],
    ['Stamina', String(maxStamina(s))],
    ['Beacons lit', `${s.lit.length} / 3`],
    ['Gloam broken', String(s.kills)],
  ];
  for (const [k, v] of rows) {
    const d = document.createElement('div');
    d.textContent = k;
    const b = document.createElement('b');
    b.textContent = v;
    d.appendChild(b);
    $('sheet').appendChild(d);
  }
  $('paused').classList.remove('hidden');
}
$('resume-btn').addEventListener('click', () => resume());
$<HTMLInputElement>('sens').value = String(settings.sens);
$<HTMLInputElement>('vol').value = String(settings.vol);
$('sens').addEventListener('input', () => {
  settings.sens = Number($<HTMLInputElement>('sens').value);
  saveSettings();
});
$('vol').addEventListener('input', () => {
  settings.vol = Number($<HTMLInputElement>('vol').value);
  audio.setVolume(settings.vol);
  saveSettings();
});
$('respawn-btn').addEventListener('click', respawn);
$('ending-btn').addEventListener('click', () => {
  $('ending').classList.add('hidden');
  resume();
});

function showEnding(): void {
  if (mode !== 'play') return;
  mode = 'ending';
  document.exitPointerLock?.();
  touchUi.show(false);
  $('ending').classList.remove('hidden');
}

function markQuality(): void {
  for (const b of document.querySelectorAll<HTMLButtonElement>('#quality button')) b.classList.toggle('on', b.dataset.q === settings.quality);
}
markQuality();
for (const b of document.querySelectorAll<HTMLButtonElement>('#quality button')) {
  b.addEventListener('click', () => {
    settings.quality = b.dataset.q as typeof settings.quality;
    saveSettings();
    markQuality();
    stage.setQuality(resolvedQuality());
  });
}

function startGame(): void {
  audio.unlock();
  $('start').classList.add('hidden');
  player.maxStamina = maxStamina(save);
  player.stamina = player.maxStamina;
  hp = hpLag = maxHp(save);
  sword.setSharpness(save.sword);
  enemies.reset(clearedZones());
  placeAtRest();
  resume();
  if (!save.metKeeper) setTimeout(() => toast('Keeper Maren is waiting by the well.'), 800);
}
$('play-btn').addEventListener('click', startGame);
$('new-btn').addEventListener('click', () => {
  wipe();
  save = fresh();
  applySaveToWorld();
  startGame();
});

// ---- HUD --------------------------------------------------------------------------------------
function toast(text: string): void {
  const d = document.createElement('div');
  d.className = 'toast';
  d.textContent = text;
  $('toasts').appendChild(d);
  setTimeout(() => d.remove(), 3300);
  while ($('toasts').children.length > 3) $('toasts').firstElementChild?.remove();
}
function bigToast(text: string): void {
  const d = document.createElement('div');
  d.className = 'toast big';
  d.textContent = text;
  $('toasts').appendChild(d);
  setTimeout(() => d.remove(), 3300);
}

interface Num {
  p: Vector3;
  text: string;
  t: number;
  color: string;
  big: boolean;
}
const numbers: Num[] = [];
const overlay = $<HTMLCanvasElement>('overlay');
const og = overlay.getContext('2d')!;
function sizeOverlay(): void {
  const d = Math.min(window.devicePixelRatio, 2);
  overlay.width = Math.round(window.innerWidth * d);
  overlay.height = Math.round(window.innerHeight * d);
}
sizeOverlay();
window.addEventListener('resize', sizeOverlay);
const proj = new Vector3();

function toScreen(p: Vector3): { x: number; y: number; behind: boolean } {
  proj.copy(p).project(stage.camera);
  return { x: (proj.x * 0.5 + 0.5) * overlay.width, y: (-proj.y * 0.5 + 0.5) * overlay.height, behind: proj.z > 1 };
}

function objective(): { text: string; at: Vector3 | null } {
  if (!save.metKeeper) return { text: 'Talk to Keeper Maren by the well', at: new Vector3(keeper.pos.x, keeper.pos.y + 2.2, keeper.pos.z) };
  const lit = new Set(save.lit);
  if (lit.size === 3) return { text: 'The isle is bright again. Explore, or keep hunting the Gloam', at: null };
  let target: Landmark | null = null;
  if (lit.has('east') && lit.has('west')) target = beaconAt('north');
  else {
    // The nearer of the two unlit lower beacons.
    let best = 1e9;
    for (const id of BEACON_ORDER.slice(0, 2)) {
      if (lit.has(id)) continue;
      const b = beaconAt(id);
      const d = Math.hypot(b.x - player.pos.x, b.z - player.pos.z);
      if (d < best) {
        best = d;
        target = b;
      }
    }
  }
  if (!target) return { text: '', at: null };
  const left = enemies.list.filter((e) => e.alive && e.zone === target!.id).length;
  const text =
    target.id === 'north'
      ? left > 0
        ? 'Climb to the Summit Beacon and defeat its guardians'
        : 'Light the Summit Beacon'
      : `Relight the ${target.name}${left > 0 ? `: ${left} Gloam guard it` : ''} (${lit.size}/2)`;
  return { text, at: new Vector3(target.flame.x, target.flame.y + 1, target.flame.z) };
}

let objText = '';
function drawHud(dt: number): void {
  const mh = maxHp(save);
  hpLag = hpLag > hp ? Math.max(hp, hpLag - dt * 40) : hp;
  $('hp-fill').style.transform = `scaleX(${Math.max(0, hp) / mh})`;
  $('hp-lag').style.transform = `scaleX(${Math.max(0, hpLag) / mh})`;
  $('hp-text').textContent = `${Math.max(0, Math.ceil(hp))} / ${mh}`;
  $('st-fill').style.transform = `scaleX(${player.stamina / player.maxStamina})`;
  $('xp-fill').style.transform = `scaleX(${save.xp / xpToNext(save.level)})`;
  $('lvl').textContent = String(save.level);
  $('embers').textContent = String(save.embers);
  $('potions').textContent = `${save.potions}/${MAX_POTIONS}`;
  hurtFlash = Math.max(0, hurtFlash - dt * 2.2);
  $('hurt').style.opacity = String(Math.max(hurtFlash, hp < mh * 0.25 ? 0.35 + Math.sin(performance.now() / 300) * 0.1 : 0));
  const o = objective();
  if (o.text !== objText) {
    objText = o.text;
    $('obj-text').textContent = o.text;
  }

  const t = nearestTarget();
  const prompt = $('prompt');
  if (t && mode === 'play') {
    prompt.classList.remove('hidden');
    prompt.innerHTML = touch ? '' : '<kbd>E</kbd>';
    prompt.append(t.label);
    touchUi.showUse(t.kind === 'beacon' ? (save.lit.includes(t.beacon!.id) ? 'REST' : 'LIGHT') : t.kind === 'trader' ? 'TRADE' : 'TALK');
  } else {
    prompt.classList.add('hidden');
    if (mode === 'play') touchUi.showUse(null);
  }

  // Boss bar.
  const bossOn = warden.alive && warden.state !== 'idle' && warden.pos.distanceTo(player.pos) < 28;
  $('boss').classList.toggle('hidden', !bossOn);
  if (bossOn) $('boss-fill').style.transform = `scaleX(${warden.hp / warden.maxHp})`;

  // World-space bits.
  og.clearRect(0, 0, overlay.width, overlay.height);
  const dpr = overlay.width / window.innerWidth;
  for (const e of enemies.list) {
    if (!e.alive || e === warden || enemies.time - e.shownT > 4 || e.hp >= e.maxHp) continue;
    const s = toScreen(tmpV.set(e.pos.x, e.pos.y + e.stats.height + 0.35, e.pos.z));
    if (s.behind) continue;
    const d = e.pos.distanceTo(player.pos);
    if (d > 30) continue;
    const w = 54 * dpr;
    const h = 5 * dpr;
    og.fillStyle = 'rgba(10,8,14,0.7)';
    og.fillRect(s.x - w / 2 - dpr, s.y - dpr, w + 2 * dpr, h + 2 * dpr);
    og.fillStyle = '#b36bff';
    og.fillRect(s.x - w / 2, s.y, (w * e.hp) / e.maxHp, h);
  }
  for (let i = numbers.length - 1; i >= 0; i--) {
    const n = numbers[i];
    n.t += dt;
    if (n.t > 0.9) {
      numbers.splice(i, 1);
      continue;
    }
    const s = toScreen(tmpV.copy(n.p).add(new Vector3(0, n.t * 0.8, 0)));
    if (s.behind) continue;
    const a = n.t < 0.7 ? 1 : 1 - (n.t - 0.7) / 0.2;
    const pop = n.t < 0.08 ? 1 + (0.08 - n.t) * 6 : 1;
    og.globalAlpha = a;
    og.font = `700 ${(n.big ? 26 : 19) * dpr * pop}px system-ui, sans-serif`;
    og.textAlign = 'center';
    og.lineWidth = 4 * dpr;
    og.strokeStyle = 'rgba(0,0,0,0.6)';
    og.strokeText(n.text, s.x, s.y);
    og.fillStyle = n.color;
    og.fillText(n.text, s.x, s.y);
    og.globalAlpha = 1;
  }
  // Objective marker.
  if (o.at && mode === 'play') {
    const s = toScreen(o.at);
    const W = overlay.width;
    const H = overlay.height;
    let x = s.x;
    let y = s.y;
    const m = 40 * dpr;
    let off = s.behind || x < m || x > W - m || y < m * 2 || y > H - m;
    if (s.behind) {
      x = W - x;
      y = H - m * 3;
    }
    if (off) {
      x = MathUtils.clamp(x, m, W - m);
      y = MathUtils.clamp(y, m * 2.2, H - m * 3);
    }
    const dist = Math.round(Math.hypot(o.at.x - player.pos.x, o.at.z - player.pos.z));
    if (dist > 8) {
      og.save();
      og.translate(x, y);
      og.rotate(Math.PI / 4);
      og.fillStyle = 'rgba(255,170,80,0.95)';
      og.strokeStyle = 'rgba(30,20,10,0.7)';
      og.lineWidth = 2 * dpr;
      const r = 7 * dpr;
      og.fillRect(-r, -r, r * 2, r * 2);
      og.strokeRect(-r, -r, r * 2, r * 2);
      og.restore();
      og.font = `600 ${12 * dpr}px system-ui, sans-serif`;
      og.textAlign = 'center';
      og.fillStyle = '#ffe3a8';
      og.strokeStyle = 'rgba(0,0,0,0.6)';
      og.lineWidth = 3 * dpr;
      og.strokeText(`${dist} m`, x, y + 24 * dpr);
      og.fillText(`${dist} m`, x, y + 24 * dpr);
    }
  }
}

// ---- mood -------------------------------------------------------------------------------------
let mood = 0;
let moodTarget = 0;

function applySaveToWorld(): void {
  for (const b of world.beacons) {
    const lit = save.lit.includes(b.id);
    const f = flames.get(b.id)!;
    f.target = f.size = lit ? 1 : 0;
    if (lit) world.clearGloam(b.id);
  }
  moodTarget = mood = save.lit.length / 3;
  stage.setMood(mood);
}

// ---- loop -------------------------------------------------------------------------------------
let last = performance.now();
let time = 0;

function frame(now: number): void {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const real = dt;
  if (hitStop > 0) {
    hitStop -= dt;
    dt *= 0.08;
  }
  time += dt;
  step(dt, real);
  stage.render();
}

function step(dt: number, real: number): void {
  const playing = mode === 'play';
  if (playing) {
    touchUi.update(real);
    player.update(dt, moveInput());
    invuln = Math.max(0, invuln - dt);
    if (player.stepped) audio.play('step', 0.7);
  }
  enemies.update(dt, player.pos, playing || mode === 'dialogue');
  fx.update(
    dt,
    time,
    player.pos,
    (v) => {
      save.embers += v;
      audio.play('ember');
    },
    (p) => {
      if (mode !== 'play') return false;
      const d = Math.hypot(p.x - player.pos.x, p.y - (player.pos.y + 1.1), p.z - player.pos.z);
      if (d < 0.75 && player.dodgeT <= 0) {
        hurtPlayer(12, p, 4);
        return true;
      }
      return false;
    },
  );
  for (const n of npcs) n.update(dt, time, player.pos);
  for (const f of flames.values()) f.update(dt, time);
  for (const l of lanternLights) l.intensity = 5 + Math.sin(time * 9 + l.position.x) * 0.4 + (1 - mood) * 3;

  if (Math.abs(mood - moodTarget) > 0.001) {
    mood += Math.sign(moodTarget - mood) * Math.min(Math.abs(moodTarget - mood), dt * 0.12);
    stage.setMood(mood);
  }
  audio.setGloom(1 - mood);

  sword.update(real, lookDX, lookDY, player.onGround ? time * 6 : 0);
  if (sword.hitNow) resolveSwing();
  lookDX = lookDY = 0;
  hurtRoll = MathUtils.damp(hurtRoll, 0, 6, dt);
  player.applyCamera(stage.camera, hurtRoll);
  stage.followShadow(player.pos);
  stage.update(dt, time);
  if (mode !== 'title') drawHud(real);
}

// ---- boot -------------------------------------------------------------------------------------
(async () => {
  const btn = $<HTMLButtonElement>('play-btn');
  await terrain.buildAll((f) => (btn.textContent = `Building the island… ${Math.round(f * 100)}%`));
  applySaveToWorld();
  terrain.flush();
  // A slow drift over the island behind the title.
  player.spawnAt(world.spawn.x, world.spawn.z, 0);
  btn.disabled = false;
  const resumed = save.metKeeper || save.kills > 0;
  btn.textContent = resumed ? 'Continue' : 'Begin';
  $('new-btn').classList.toggle('hidden', !resumed);
  requestAnimationFrame(frame);
})();

// Title camera: slow orbit until play starts.
const orbit = () => {
  if (mode !== 'title') return;
  requestAnimationFrame(orbit);
  const t = performance.now() / 1000;
  const a = 0.5 + t * 0.025;
  player.pos.set(Math.sin(a) * 62, 20, Math.cos(a) * 62);
  player.yaw = a;
  player.pitch = -0.28;
};
orbit();

// Expose a little for debugging in the console.
Object.assign(window as unknown as Record<string, unknown>, { __game: { world, player, enemies, save: () => save, stage, attack, interact, nextLine, hp: () => hp, mode: () => mode, setMood: (m: number) => (moodTarget = mood = m, stage.setMood(m)) } });
