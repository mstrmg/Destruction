/**
 * Career mode: the job board, equipment and the money you carry between jobs.
 * Saved in the browser (localStorage), so progress survives a reload.
 */

export type ToolId = 'hammer' | 'charges' | 'mini' | 'excavator' | 'crane';
export type Letter = 'S' | 'A' | 'B' | 'C' | 'D' | 'F';

const ORDER: Letter[] = ['F', 'D', 'C', 'B', 'A', 'S'];
export const gradeAtLeast = (g: Letter | undefined, need: Letter): boolean =>
  g !== undefined && ORDER.indexOf(g) >= ORDER.indexOf(need);

export function letterFor(total: number): Letter {
  if (total >= 95) return 'S';
  if (total >= 85) return 'A';
  if (total >= 70) return 'B';
  if (total >= 55) return 'C';
  if (total >= 40) return 'D';
  return 'F';
}

export interface JobDef {
  id: string;
  /** Name of the site in the map that is to come down. */
  site: string;
  title: string;
  location: string;
  brief: string;
  fee: number;
  /** Seconds. */
  timeLimit: number;
  hazards: string;
  /** Grade needed on an earlier job before this one is offered. */
  unlock?: { job: string; grade: Letter };
  /** Small jobs are still offered while you are in debt. */
  small: boolean;
  /** What the client suggests bringing (just advice). */
  suggest: string;
}

export const JOBS: JobDef[] = [
  {
    id: 'shed',
    site: 'Shed lot',
    title: 'Old garden shed',
    location: '12 Elm Row, back garden',
    brief: 'A rotten timber shed. The owner wants it gone before the new one arrives.',
    fee: 1200,
    timeLimit: 300,
    hazards: 'Picket fence 2 m behind, the owner’s car 1.5 m to the side',
    small: true,
    suggest: 'Sledgehammer',
  },
  {
    id: 'garage',
    site: 'Garage',
    title: 'Brick garage',
    location: '14 Elm Row',
    brief: 'Single brick garage with a timber roof. Their car is parked on the drive.',
    fee: 3500,
    timeLimit: 420,
    hazards: 'Car on the drive, the road',
    unlock: { job: 'shed', grade: 'C' },
    small: true,
    suggest: 'Sledgehammer or mini excavator',
  },
  {
    id: 'farmhouse',
    site: 'Farmhouse',
    title: 'Two-storey farmhouse',
    location: 'Hollow Farm, west end of the road',
    brief: 'Brick ground floor, timber upstairs, chimney and porch. Everything goes.',
    fee: 9000,
    timeLimit: 600,
    hazards: 'Garden fence, farm car, the grain silo across the road',
    unlock: { job: 'garage', grade: 'C' },
    small: false,
    suggest: 'Mini excavator, charges for the chimney',
  },
  {
    id: 'silo',
    site: 'Grain silo',
    title: 'Grain silo',
    location: 'Hollow Farm, north yard',
    brief: 'A 12 m sheet-steel silo with steel rings. Tall, thin and it will fall a long way.',
    fee: 14000,
    timeLimit: 600,
    hazards: 'The warehouse next door',
    unlock: { job: 'farmhouse', grade: 'C' },
    small: false,
    suggest: 'Charges at the base, or an excavator',
  },
  {
    id: 'warehouse',
    site: 'Warehouse',
    title: 'Steel-frame warehouse',
    location: 'Unit 3, north side of the road',
    brief: 'Concrete lower walls, steel frames and trusses, sheet cladding and racking inside.',
    fee: 32000,
    timeLimit: 840,
    hazards: 'Grain silo and apartment block on either side, parked cars',
    unlock: { job: 'silo', grade: 'B' },
    small: false,
    suggest: 'Full excavator',
  },
  {
    id: 'apartment',
    site: 'Apartment block',
    title: 'Three-storey apartment block',
    location: 'Corner of the high street',
    brief: 'Concrete frame and slabs, plaster infill, balconies and a stair core.',
    fee: 60000,
    timeLimit: 1080,
    hazards: 'Warehouse next door, cars on the street',
    unlock: { job: 'warehouse', grade: 'B' },
    small: false,
    suggest: 'Wrecking ball, full excavator',
  },
  {
    id: 'smokestack',
    site: 'Smokestack',
    title: 'Brick smokestack',
    location: 'Old works, east end of the road',
    brief: 'A 22 m tapering brick chimney. Bring it down without hitting the garage.',
    fee: 95000,
    timeLimit: 900,
    hazards: 'Garage and its car to the west, the road',
    unlock: { job: 'apartment', grade: 'B' },
    small: false,
    suggest: 'Explosive charges or wrecking ball',
  },
];

export interface EquipDef {
  id: ToolId;
  name: string;
  price: number;
  /** Fuel, wear and transport per job you bring it to. */
  perJob: number;
  good: string;
  weak: string;
}

export const EQUIPMENT: EquipDef[] = [
  { id: 'hammer', name: 'Sledgehammer', price: 0, perJob: 40, good: 'Precise interior work', weak: 'Very slow' },
  { id: 'charges', name: 'Explosive charges', price: 2500, perJob: 100, good: 'Tall structures', weak: 'Costly, unforgiving ($60 per charge set off)' },
  { id: 'mini', name: 'Mini excavator', price: 6000, perJob: 150, good: 'Small buildings, tight sites', weak: 'Short reach' },
  { id: 'excavator', name: 'Full excavator', price: 24000, perJob: 450, good: 'Most structures', weak: 'Needs room' },
  { id: 'crane', name: 'Wrecking ball crane', price: 45000, perJob: 900, good: 'Thick walls', weak: 'Hard to control' },
];
export const CHARGE_COST = 60;

/** Two upgrades per machine; each adds 20% to what it does. */
export const UPGRADES: Record<ToolId, [string, string]> = {
  hammer: ['Heavier forged head', 'Fibreglass shock handle'],
  charges: ['Shaped charges', 'High-yield mix'],
  mini: ['Rock teeth bucket', 'Uprated hydraulics'],
  excavator: ['Heavy-duty bucket', 'High-flow hydraulics'],
  crane: ['3-tonne ball', 'Hardened steel ball'],
};
const UPGRADE_STEP = 0.2;
/** Upgrade prices: a share of the machine's price (the hammer has its own). */
export function upgradeCost(id: ToolId, level: number): number {
  if (id === 'hammer') return level === 0 ? 300 : 900;
  return Math.round((equip(id).price * (level === 0 ? 0.3 : 0.6)) / 50) * 50;
}

/** Wear per minute of use (% condition). Charges are used up instead. */
const WEAR_PER_MIN: Record<ToolId, number> = { hammer: 4, charges: 0, mini: 3, excavator: 2.5, crane: 2 };
export function wearFor(id: ToolId, seconds: number): number {
  return Math.min(40, Math.round((WEAR_PER_MIN[id] * seconds) / 60));
}

/** Cost to bring a machine back to 100%. */
export function repairCost(id: ToolId, s: Save): number {
  const missing = 100 - (s.condition[id] ?? 100);
  if (missing <= 0) return 0;
  const base = id === 'hammer' ? 200 : equip(id).price * 0.25;
  return Math.max(10, Math.round((base * missing) / 100 / 5) * 5);
}

/** Damage multiplier: upgrades, minus up to 40% for a worn-out machine. */
export function toolPower(id: ToolId, s: Save): number {
  const up = 1 + UPGRADE_STEP * (s.upgrades[id] ?? 0);
  const cond = (s.condition[id] ?? 100) / 100;
  return up * (0.6 + 0.4 * cond);
}
export const equip = (id: ToolId): EquipDef => EQUIPMENT.find((e) => e.id === id)!;

export interface Save {
  cash: number;
  owned: ToolId[];
  best: Record<string, { letter: Letter; score: number }>;
  jobsDone: number;
  /** Condition 0..100 of each owned machine. */
  condition: Partial<Record<ToolId, number>>;
  /** Upgrade level 0..2. */
  upgrades: Partial<Record<ToolId, number>>;
}

const KEY = 'wreckingday.career.v1';
const START: Save = { cash: 500, owned: ['hammer'], best: {}, jobsDone: 0, condition: {}, upgrades: {} };

export function loadSave(): Save {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as Save;
      if (typeof s.cash === 'number' && Array.isArray(s.owned)) return structuredClone({ ...START, ...s });
    }
  } catch {
    /* storage blocked or corrupt: start fresh */
  }
  return structuredClone(START);
}

export function writeSave(s: Save): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* storage blocked (e.g. some embedded viewers): progress lasts this visit only */
  }
}

export function resetSave(): Save {
  const s = structuredClone(START);
  writeSave(s);
  return s;
}

/** Can this job be taken now, and if not, why not. */
export function jobStatus(job: JobDef, s: Save): { ok: boolean; why: string } {
  if (job.unlock && !gradeAtLeast(s.best[job.unlock.job]?.letter, job.unlock.grade)) {
    const prev = JOBS.find((j) => j.id === job.unlock!.job)!;
    return { ok: false, why: `Needs grade ${job.unlock.grade} or better on the ${prev.title.toLowerCase()}` };
  }
  if (s.cash < 0 && !job.small) return { ok: false, why: 'In debt: only small jobs until you pay it off' };
  return { ok: true, why: '' };
}

export interface DamageLine {
  label: string;
  voxels: number;
  cost: number;
}

export interface JobResult {
  job: JobDef;
  demolished: number;
  demolishPoints: number;
  carePoints: number;
  timePoints: number;
  total: number;
  letter: Letter;
  elapsed: number;
  supplies: { label: string; cost: number }[];
  suppliesTotal: number;
  wear: { name: string; from: number; to: number }[];
  damage: DamageLine[];
  damageTotal: number;
  profit: number;
  cashBefore: number;
  cashAfter: number;
  newBest: boolean;
  unlocked: string[];
}

/** Damage per lost care point: $20 on the shed, scaling with the size of the contract. */
export const carePointCost = (fee: number): number => Math.max(20, Math.round(fee / 60));

export function gradeJob(
  job: JobDef,
  save: Save,
  r: { demolished: number; elapsed: number; supplies: { label: string; cost: number }[]; damage: DamageLine[]; use: Partial<Record<ToolId, number>> },
): JobResult {
  const demolishPoints = Math.round(Math.min(50, (50 * r.demolished) / 0.95));
  const damageTotal = r.damage.reduce((n, d) => n + d.cost, 0);
  // Care and time points are earned as the work gets done: walking away clean scores nothing.
  const done = Math.min(1, r.demolished / 0.95);
  const carePoints = Math.round(Math.max(0, 40 - Math.floor(damageTotal / carePointCost(job.fee))) * done);
  const timePoints = r.elapsed <= job.timeLimit ? Math.round(10 * done) : 0;
  const total = demolishPoints + carePoints + timePoints;
  const letter = letterFor(total);
  const suppliesTotal = r.supplies.reduce((n, d) => n + d.cost, 0);
  // Abandoned or barely started jobs don't pay the fee.
  const fee = r.demolished >= 0.5 ? job.fee : 0;
  const profit = fee - suppliesTotal - damageTotal;
  const before = JOBS.filter((j) => jobStatus(j, save).ok).map((j) => j.id);
  const prev = save.best[job.id];
  const newBest = !prev || total > prev.score;
  const cashBefore = save.cash;
  save.cash += profit;
  save.jobsDone++;
  if (newBest) save.best[job.id] = { letter, score: total };
  const wear: JobResult['wear'] = [];
  for (const [id, sec] of Object.entries(r.use) as [ToolId, number][]) {
    const w = wearFor(id, sec);
    if (w <= 0) continue;
    const from = save.condition[id] ?? 100;
    const to = Math.max(0, from - w);
    save.condition[id] = to;
    wear.push({ name: equip(id).name, from, to });
  }
  writeSave(save);
  const unlocked = JOBS.filter((j) => jobStatus(j, save).ok && !before.includes(j.id)).map((j) => j.title);
  return {
    job,
    demolished: r.demolished,
    demolishPoints,
    carePoints,
    timePoints,
    total,
    letter,
    elapsed: r.elapsed,
    supplies: r.supplies,
    suppliesTotal,
    wear,
    damage: r.damage,
    damageTotal,
    profit,
    cashBefore,
    cashAfter: save.cash,
    newBest,
    unlocked,
  };
}
