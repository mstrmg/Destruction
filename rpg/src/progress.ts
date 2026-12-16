/** The RPG layer: stats, levelling, the shop and the save. */

const KEY = 'wickhaven-save-v1';

export interface Save {
  level: number;
  xp: number;
  embers: number;
  potions: number;
  /** Whetstone upgrades on the sword, 0..3. */
  sword: number;
  /** Owns the Lamplighter's Charm (more stamina). */
  charm: boolean;
  lit: string[];
  metKeeper: boolean;
  /** Where to wake up: 'village' or a beacon id. */
  rest: string;
  kills: number;
}

export const fresh = (): Save => ({
  level: 1,
  xp: 0,
  embers: 0,
  potions: 2,
  sword: 0,
  charm: false,
  lit: [],
  metKeeper: false,
  rest: 'village',
  kills: 0,
});

export function load(): Save | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return { ...fresh(), ...JSON.parse(raw) };
  } catch {
    return null;
  }
}

export function store(s: Save): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* private mode: play without saving */
  }
}

export function wipe(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export const xpToNext = (level: number): number => Math.round(28 * Math.pow(level, 1.45) + 22);
export const maxHp = (s: Save): number => 100 + (s.level - 1) * 12;
export const maxStamina = (s: Save): number => 100 + (s.charm ? 35 : 0) + (s.level - 1) * 3;
export const swordDamage = (s: Save): number => 12 * (1 + 0.08 * (s.level - 1)) * (1 + 0.3 * s.sword);

/** Add XP; returns how many levels were gained. */
export function gainXp(s: Save, n: number): number {
  s.xp += n;
  let ups = 0;
  while (s.xp >= xpToNext(s.level)) {
    s.xp -= xpToNext(s.level);
    s.level++;
    ups++;
  }
  return ups;
}

export interface ShopItem {
  id: string;
  name: string;
  desc: (s: Save) => string;
  price: (s: Save) => number | null;
  buy: (s: Save) => void;
}

export const SWORD_PRICES = [30, 70, 130];
export const MAX_POTIONS = 5;

export const SHOP: ShopItem[] = [
  {
    id: 'potion',
    name: 'Hearthroot tonic',
    desc: (s) => `Heals 55 health. You carry ${s.potions} of ${MAX_POTIONS}.`,
    price: (s) => (s.potions >= MAX_POTIONS ? null : 12),
    buy: (s) => s.potions++,
  },
  {
    id: 'sword',
    name: 'Ember whetstone',
    desc: (s) => (s.sword >= 3 ? 'Your blade is as keen as it gets.' : `Sword damage +30% (rank ${s.sword + 1} of 3). The edge glows a little more each time.`),
    price: (s) => (s.sword >= 3 ? null : SWORD_PRICES[s.sword]),
    buy: (s) => s.sword++,
  },
  {
    id: 'charm',
    name: "Lamplighter's charm",
    desc: (s) => (s.charm ? 'Worn. More stamina for sprinting, swinging and dodging.' : '+35 stamina for sprinting, swinging and dodging.'),
    price: (s) => (s.charm ? null : 50),
    buy: (s) => (s.charm = true),
  },
];

export const BEACON_ORDER = ['east', 'west', 'north'] as const;

/** Keeper Maren's lines, by how far along you are. */
export function keeperLines(s: Save): string[] {
  if (!s.metKeeper)
    return [
      "Ah, the new lamplighter. You came on the last boat before the dusk closed in. Good.",
      'Three beacons kept the Gloam off Wickhaven. One by one they went cold, and the dusk came in behind them and stayed.',
      'Light the Meadow Beacon to the east, and the Ruin Beacon in the western woods. The Gloam crowd round the cold ones. Break them, then put your flame to the bowl.',
      'When both burn, the Summit Beacon on the north hill will take a flame. Something big keeps watch up there. Be ready for it.',
      "Tobble by the jetty trades in embers. The Gloam drop them when they shatter. Now go on, before the dark gets comfortable.",
    ];
  const lit = new Set(s.lit);
  if (lit.has('north')) return ['Look at that sky. I had forgotten what colour it was.', 'The Gloam will be back one day. They always are. But Wickhaven has a lamplighter now.'];
  if (lit.has('east') && lit.has('west'))
    return ['Two flames. I can feel the warmth from here.', 'The path north climbs to the Summit Beacon. Whatever waits there is the reason the others went out. Rest, stock up, then go.'];
  if (lit.size === 1)
    return [`One beacon burning. The dusk has thinned already, see?`, `Now the ${lit.has('east') ? 'Ruin Beacon in the western woods' : 'Meadow Beacon to the east'}. The wisps there throw their light at you. Dodge it, then close in.`];
  return ['East to the meadow, west to the ruins. Follow the paths and the lanterns.', 'If you fall, you will wake at the last fire you lit. You will drop some embers, though.'];
}

export const traderGreeting = (s: Save): string =>
  s.embers < 12 ? "No embers, no goods. Go and break some Gloam and come back." : 'Embers! Lovely. Have a look.';
