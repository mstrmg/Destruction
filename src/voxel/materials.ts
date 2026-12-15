import { Color } from 'three';

/** Material ids stored in one byte per voxel. 0 is empty space. */
export const Mat = {
  Air: 0,
  Wood: 1, // light planks
  Timber: 2, // darker framing: studs, posts, plates
  Shingle: 3, // asphalt roof shingles
  Glass: 4,
  Brick: 5,
  Concrete: 6,
  Steel: 7,
  Paint: 8, // car body sheet metal, painted
  Rubber: 9,
  Chrome: 10,
  Fabric: 11,
  WhiteWood: 12, // painted fence pickets
  Lamp: 13, // headlights
  TailLamp: 14,
  Door: 15,
  Leaves: 16,
  Sheet: 17, // corrugated sheet metal: silos, warehouse cladding, roll-up doors
  PaintBlue: 18, // second car colour
  Plaster: 19, // rendered masonry
  Asphalt: 20,
  Beam: 21, // heavy structural timber (farmhouse frame)
  BarnRed: 22, // red-painted barn boards
  Hay: 23,
} as const;
export type MatId = (typeof Mat)[keyof typeof Mat];

export type SoundKind = 'wood' | 'glass' | 'stone' | 'metal' | 'soft';

export interface MatDef {
  name: string;
  /** Full-charge hammer hits needed to break one voxel. */
  strength: number;
  /** Mass of one 10 cm voxel. */
  kg: number;
  /** Charged when a protected voxel of this material is destroyed or knocked loose. */
  cost: number;
  /** Load in kg one voxel can carry before it cracks (game tuning, not real engineering). */
  capacity: number;
  color: number; // sRGB hex
  /** Per-voxel brightness jitter for the blocky look. */
  noise: number;
  roughness: number;
  metalness: number;
  clearcoat: number;
  emissive?: number;
  sound: SoundKind;
  transparent?: boolean;
}

/** Hit points per "hit" of strength. Stored per voxel in a byte. */
export const HP_PER_HIT = 10;

const defs: Record<number, MatDef> = {
  [Mat.Wood]: { name: 'Wood', strength: 2, kg: 0.6, cost: 4, capacity: 280, color: 0xa47a4e, noise: 0.1, roughness: 0.85, metalness: 0, clearcoat: 0, sound: 'wood' },
  [Mat.Timber]: { name: 'Wood', strength: 3, kg: 0.6, cost: 4, capacity: 420, color: 0x6e4a2c, noise: 0.08, roughness: 0.8, metalness: 0, clearcoat: 0, sound: 'wood' },
  [Mat.Door]: { name: 'Wood', strength: 2, kg: 0.6, cost: 4, capacity: 280, color: 0x3f5a4a, noise: 0.05, roughness: 0.6, metalness: 0, clearcoat: 0.2, sound: 'wood' },
  [Mat.Shingle]: { name: 'Shingle', strength: 1, kg: 0.4, cost: 3, capacity: 300, color: 0x3b3a3e, noise: 0.14, roughness: 0.95, metalness: 0, clearcoat: 0, sound: 'soft' },
  [Mat.Glass]: { name: 'Glass', strength: 1, kg: 2.5, cost: 15, capacity: 60, color: 0xbfd8e0, noise: 0, roughness: 0.03, metalness: 0, clearcoat: 0, sound: 'glass', transparent: true },
  [Mat.Brick]: { name: 'Brick', strength: 4, kg: 1.9, cost: 8, capacity: 6000, color: 0x9a4b36, noise: 0.12, roughness: 0.9, metalness: 0, clearcoat: 0, sound: 'stone' },
  [Mat.Concrete]: { name: 'Concrete', strength: 6, kg: 2.4, cost: 10, capacity: 10000, color: 0x9d9a94, noise: 0.06, roughness: 0.92, metalness: 0, clearcoat: 0, sound: 'stone' },
  [Mat.Steel]: { name: 'Steel', strength: 12, kg: 7.8, cost: 60, capacity: 5000, color: 0x7d838a, noise: 0.03, roughness: 0.4, metalness: 1, clearcoat: 0, sound: 'metal' },
  [Mat.Paint]: { name: 'Car body', strength: 3, kg: 0.8, cost: 60, capacity: 400, color: 0xb3161c, noise: 0.015, roughness: 0.3, metalness: 0.35, clearcoat: 1, sound: 'metal' },
  [Mat.Rubber]: { name: 'Tyre', strength: 4, kg: 1.2, cost: 40, capacity: 800, color: 0x1b1b1d, noise: 0.05, roughness: 0.9, metalness: 0, clearcoat: 0, sound: 'soft' },
  [Mat.Chrome]: { name: 'Chrome', strength: 4, kg: 2, cost: 60, capacity: 800, color: 0xd8dadd, noise: 0, roughness: 0.08, metalness: 1, clearcoat: 0, sound: 'metal' },
  [Mat.Fabric]: { name: 'Seat', strength: 1, kg: 0.3, cost: 30, capacity: 200, color: 0x2c2f36, noise: 0.06, roughness: 1, metalness: 0, clearcoat: 0, sound: 'soft' },
  [Mat.WhiteWood]: { name: 'Fence', strength: 2, kg: 0.5, cost: 4, capacity: 800, color: 0xe6e2d8, noise: 0.05, roughness: 0.7, metalness: 0, clearcoat: 0, sound: 'wood' },
  [Mat.Lamp]: { name: 'Headlight', strength: 1, kg: 1, cost: 60, capacity: 100, color: 0xf4f1e4, noise: 0, roughness: 0.05, metalness: 0.2, clearcoat: 1, emissive: 0x332f22, sound: 'glass' },
  [Mat.Leaves]: { name: 'Leaves', strength: 1, kg: 0.1, cost: 0, capacity: 50, color: 0x4b6e2e, noise: 0.22, roughness: 0.9, metalness: 0, clearcoat: 0, sound: 'soft' },
  [Mat.TailLamp]: { name: 'Tail light', strength: 1, kg: 1, cost: 40, capacity: 100, color: 0xb0101a, noise: 0, roughness: 0.1, metalness: 0, clearcoat: 1, emissive: 0x300000, sound: 'glass' },
  [Mat.Sheet]: { name: 'Sheet metal', strength: 5, kg: 1.6, cost: 20, capacity: 1800, color: 0xa3abb1, noise: 0.05, roughness: 0.45, metalness: 0.85, clearcoat: 0, sound: 'metal' },
  [Mat.PaintBlue]: { name: 'Car body', strength: 3, kg: 0.8, cost: 60, capacity: 400, color: 0x1d4f94, noise: 0.015, roughness: 0.3, metalness: 0.35, clearcoat: 1, sound: 'metal' },
  [Mat.Plaster]: { name: 'Plaster', strength: 4, kg: 1.8, cost: 8, capacity: 6000, color: 0xd8ccb0, noise: 0.05, roughness: 0.9, metalness: 0, clearcoat: 0, sound: 'stone' },
  [Mat.Beam]: { name: 'Wood', strength: 4, kg: 0.7, cost: 4, capacity: 1000, color: 0x6e4a2c, noise: 0.08, roughness: 0.8, metalness: 0, clearcoat: 0, sound: 'wood' },
  [Mat.BarnRed]: { name: 'Wood', strength: 2, kg: 0.6, cost: 4, capacity: 300, color: 0x8f2f24, noise: 0.1, roughness: 0.8, metalness: 0, clearcoat: 0, sound: 'wood' },
  [Mat.Hay]: { name: 'Hay', strength: 1, kg: 0.15, cost: 0, capacity: 120, color: 0xc9a64a, noise: 0.2, roughness: 1, metalness: 0, clearcoat: 0, sound: 'soft' },
  [Mat.Asphalt]: { name: 'Asphalt', strength: 6, kg: 2.2, cost: 0, capacity: 3000, color: 0x3a3a3c, noise: 0.08, roughness: 0.95, metalness: 0, clearcoat: 0, sound: 'stone' },
};

export function matDef(id: number): MatDef {
  return defs[id];
}

export function isTransparent(id: number): boolean {
  return id === Mat.Glass;
}

/** Linear-space colours for vertex colours, cached per material. */
const linear: Record<number, Color> = {};
export function matColor(id: number): Color {
  let c = linear[id];
  if (!c) {
    c = new Color().setHex(defs[id].color);
    linear[id] = c;
  }
  return c;
}

/** Who a voxel belongs to, for scoring. */
export const Tag = {
  None: 0,
  Target: 1, // buildings: meant to come down
  Fence: 2, // protected
  Car: 3, // protected
  Slab: 4, // floor slabs on the ground: stay, not scored
} as const;

export function isProtected(tag: number): boolean {
  return tag === Tag.Fence || tag === Tag.Car;
}
