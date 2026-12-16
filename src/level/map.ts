import { BoxGeometry, CanvasTexture, Group, Mesh, MeshStandardMaterial, PlaneGeometry, RepeatWrapping, SRGBColorSpace, Vector3 } from 'three';
import { VoxelGrid } from '../voxel/grid';
import { Mat } from '../voxel/materials';
import { WORLD_ORIGIN, WORLD_X, WORLD_Y, WORLD_Z } from '../sim/world';
import { buildLot } from './lot';
import {
  APARTMENT,
  BARN,
  FARMHOUSE,
  MAST,
  GARAGE,
  SILO,
  STACK,
  WAREHOUSE,
  buildApartment,
  buildBarn,
  buildCar,
  buildMast,
  buildFarmhouse,
  buildFence,
  buildGarage,
  buildSilo,
  buildSmokestack,
  buildWarehouse,
} from './buildings';

/**
 * The test map: a street of demolition sites. Each site is its own voxel grid (only as big as
 * what stands on it), so the map can be large without one huge grid.
 *
 * World layout (metres): the road runs along x at z 15..21. The shed lot is centred on the
 * origin; the garage, farmhouse and smokestack share its side of the road; the grain silo,
 * warehouse and apartment block face them across it.
 */

export interface SiteSpec {
  name: string;
  /** Size in cells. */
  size: { x: number; y: number; z: number };
  /** World position of the site's min corner (y = 0). */
  origin: Vector3;
  build(g: VoxelGrid): void;
  /** Teleport spot for testing: where to stand and which way to face. */
  view?: { x: number; z: number; yaw: number };
}

export const ROAD = { z0: 15, z1: 21, x0: -48, x1: 56 };

const M = 4; // margin cells round each building

const at = (x: number, z: number) => new Vector3(x, 0, z);
/** Yaw that looks from (x,z) toward (tx,tz). */
const face = (x: number, z: number, tx: number, tz: number) => Math.atan2(-(tx - x), -(tz - z));

const view = (x: number, z: number, tx: number, tz: number) => ({ x, z, yaw: face(x, z, tx, tz) });

export const SITES: SiteSpec[] = [
  {
    name: 'Shed lot',
    size: { x: WORLD_X, y: WORLD_Y, z: WORLD_Z },
    origin: WORLD_ORIGIN.clone(),
    build: buildLot,
    view: { x: 6.5, z: -0.8, yaw: Math.PI / 2 },
  },
  {
    name: 'Garage',
    size: { x: GARAGE.w + 2 * M, y: GARAGE.h + 8, z: GARAGE.d + 2 * M + 8 },
    origin: at(16, 4),
    build: (g) => {
      buildGarage(g, M);
    },
    view: view(19.5, 18, 19.5, 7),
  },
  {
    name: 'Garage car',
    size: { x: 20, y: 16, z: 44 },
    origin: at(21, 12.2),
    build: (g) => buildCarAlongZ(g, Mat.PaintBlue),
  },
  {
    name: 'Farmhouse',
    size: { x: FARMHOUSE.w + 2 * M, y: FARMHOUSE.storey * 2 + 36, z: FARMHOUSE.d + 2 * M + 16 },
    origin: at(-30, 0),
    build: (g) => buildFarmhouse(g, M),
    view: view(-24, 18, -24, 4),
  },
  {
    name: 'Farm fence',
    size: { x: 160, y: 16, z: 4 },
    origin: at(-32, -2.6),
    build: (g) => buildFence(g, 0, 160, 0),
  },
  {
    name: 'Farm car',
    size: { x: 44, y: 16, z: 20 },
    origin: at(-16.5, 9),
    build: (g) => buildCar(g, 1, 1),
  },
  {
    name: 'Smokestack',
    size: { x: STACK.r0 * 2 + 9, y: STACK.h + 4, z: STACK.r0 * 2 + 9 },
    origin: at(34, 3),
    build: (g) => buildSmokestack(g, 2),
    view: view(36, 18, 36, 5),
  },
  {
    name: 'Grain silo',
    size: { x: SILO.r * 2 + 2 * M + 4, y: SILO.h + SILO.cone + 4, z: SILO.r * 2 + 2 * M + 2 },
    origin: at(-38, 25),
    build: (g) => buildSilo(g, M),
    view: view(-34.5, 13, -34.5, 28.5),
  },
  {
    name: 'Warehouse',
    size: { x: WAREHOUSE.w + 2 * M, y: WAREHOUSE.ridge + 6, z: WAREHOUSE.d + 2 * M },
    origin: at(-20, 24),
    build: (g) => buildWarehouse(g, M),
    view: view(-10, 12.5, -10, 30),
  },
  {
    name: 'Apartment block',
    size: { x: APARTMENT.w + 2 * M, y: APARTMENT.storey * APARTMENT.floors + 10, z: APARTMENT.d + 2 * M + 12 },
    origin: at(8, 24),
    build: (g) => buildApartment(g, M),
    view: view(14, 12.5, 14, 28),
  },
  {
    name: 'Barn',
    size: { x: BARN.w + 2 * M + 4, y: BARN.ridge + 6, z: BARN.d + 2 * M + 4 },
    origin: at(30, 25),
    build: (g) => buildBarn(g, M + 2),
    view: view(36.5, 13, 36.5, 30),
  },
  {
    name: 'Radio mast',
    size: { x: MAST.base + 2 * M + 40, y: MAST.h + 4, z: MAST.base + 2 * M + 4 },
    origin: at(45.5, 0.5),
    build: (g) => buildMast(g, M),
    view: view(53, 13.5, 48, 3),
  },
  {
    name: 'Street car',
    size: { x: 44, y: 16, z: 20 },
    origin: at(2, 21.6),
    build: (g) => buildCar(g, 1, 1, Mat.PaintBlue),
  },
  {
    name: 'Street car 2',
    size: { x: 44, y: 16, z: 20 },
    origin: at(-26, 21.6),
    build: (g) => buildCar(g, 1, 1),
  },
];

/** A car pointing along +z (nose toward the road), built by rotating the x-facing car. */
function buildCarAlongZ(g: VoxelGrid, paint: number): void {
  const tmp = new VoxelGrid(44, 16, 20);
  buildCar(tmp, 1, 1, paint);
  for (let z = 0; z < tmp.sz; z++)
    for (let y = 0; y < tmp.sy; y++)
      for (let x = 0; x < tmp.sx; x++) {
        const i = tmp.idx(x, y, z);
        if (tmp.mat[i]) g.set(z, y, x, tmp.mat[i], tmp.tag[i]);
      }
}

/** Small deterministic random numbers, so the street looks the same every load. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Flat ground details for the street: asphalt road with lane markings and pavements. */
export function buildStreet(): Group {
  const group = new Group();
  const len = ROAD.x1 - ROAD.x0;
  const width = ROAD.z1 - ROAD.z0;
  const r = rng(11);

  // Asphalt: fine grain, darker tyre-worn lanes, a few patches and cracks, faded markings.
  const c = document.createElement('canvas');
  c.width = 4096;
  c.height = 256;
  const g = c.getContext('2d')!;
  const H = c.height;
  g.fillStyle = '#3d3e41';
  g.fillRect(0, 0, c.width, H);
  for (const lane of [0.3, 0.7]) {
    for (const off of [-0.09, 0.09]) {
      const grad = g.createLinearGradient(0, (lane + off - 0.05) * H, 0, (lane + off + 0.05) * H);
      grad.addColorStop(0, 'rgba(20,20,22,0)');
      grad.addColorStop(0.5, 'rgba(20,20,22,0.28)');
      grad.addColorStop(1, 'rgba(20,20,22,0)');
      g.fillStyle = grad;
      g.fillRect(0, (lane + off - 0.05) * H, c.width, 0.1 * H);
    }
  }
  for (let i = 0; i < 26; i++) {
    const w = 60 + r() * 220;
    const h = 30 + r() * 90;
    g.fillStyle = `rgba(${r() < 0.5 ? '28,28,30' : '70,70,72'},${0.18 + r() * 0.2})`;
    g.fillRect(r() * c.width, r() * (H - h), w, h);
  }
  for (let i = 0; i < 40000; i++) {
    const v = 35 + r() * 55;
    g.fillStyle = `rgba(${v},${v},${v + 3},0.45)`;
    g.fillRect(r() * c.width, r() * H, 2, 2);
  }
  g.strokeStyle = 'rgba(18,18,20,0.55)';
  g.lineWidth = 1.5;
  for (let i = 0; i < 30; i++) {
    let x = r() * c.width;
    let y = r() * H;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (r() - 0.3) * 40;
      y += (r() - 0.5) * 24;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  const paint = (x: number, y: number, w: number, h: number, col: string) => {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
    // Worn: knock little holes out of the paint.
    g.fillStyle = 'rgba(60,60,62,0.55)';
    for (let i = 0; i < (w * h) / 40; i++) g.fillRect(x + r() * w, y + r() * h, 2, 2);
  };
  for (let x = 0; x < c.width; x += 128) paint(x, H / 2 - 4, 72, 8, '#d6c05c');
  paint(0, 12, c.width, 6, '#d6d4cc');
  paint(0, H - 18, c.width, 6, '#d6d4cc');
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  const road = new Mesh(new PlaneGeometry(len, width), new MeshStandardMaterial({ map: tex, roughness: 0.92 }));
  road.rotation.x = -Math.PI / 2;
  road.position.set((ROAD.x0 + ROAD.x1) / 2, 0.004, (ROAD.z0 + ROAD.z1) / 2);
  road.receiveShadow = true;
  group.add(road);

  // Pavements: 1.5 m concrete slabs with joints and the odd stain, edged by a granite kerb.
  const pc = document.createElement('canvas');
  pc.width = 512;
  pc.height = 128;
  const pg = pc.getContext('2d')!;
  pg.fillStyle = '#aaa69c';
  pg.fillRect(0, 0, 512, 128);
  for (let i = 0; i < 9000; i++) {
    const v = 150 + r() * 40;
    pg.fillStyle = `rgba(${v},${v - 3},${v - 9},0.35)`;
    pg.fillRect(r() * 512, r() * 128, 2, 2);
  }
  for (let s = 0; s < 4; s++) {
    const tint = (r() - 0.5) * 16;
    pg.fillStyle = tint > 0 ? `rgba(255,250,240,${tint / 140})` : `rgba(40,36,30,${-tint / 140})`;
    pg.fillRect(s * 128, 0, 128, 128);
  }
  for (let i = 0; i < 5; i++) {
    const x = r() * 512;
    const y = 20 + r() * 90;
    const rad = 8 + r() * 22;
    const sg = pg.createRadialGradient(x, y, 0, x, y, rad);
    sg.addColorStop(0, 'rgba(60,55,48,0.22)');
    sg.addColorStop(1, 'rgba(60,55,48,0)');
    pg.fillStyle = sg;
    pg.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  pg.fillStyle = 'rgba(70,66,60,0.75)';
  for (let x = 0; x < 512; x += 128) pg.fillRect(x, 0, 2, 128);
  pg.fillRect(0, 63, 512, 2);
  const ptex = new CanvasTexture(pc);
  ptex.colorSpace = SRGBColorSpace;
  ptex.anisotropy = 8;
  ptex.wrapS = RepeatWrapping;
  ptex.repeat.set(len / 6, 1);
  const slabs = new MeshStandardMaterial({ map: ptex, roughness: 0.88 });
  const kerb = new MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.75 });
  for (const [z, side] of [
    [ROAD.z0 - 0.75, 1],
    [ROAD.z1 + 0.75, -1],
  ] as const) {
    const p = new Mesh(new BoxGeometry(len, 0.06, 1.5), [kerb, kerb, slabs, kerb, kerb, kerb]);
    p.position.set((ROAD.x0 + ROAD.x1) / 2, 0.03, z);
    p.receiveShadow = true;
    group.add(p);
    // Kerb stones along the road edge, a little higher than the slabs.
    const k = new Mesh(new BoxGeometry(len, 0.12, 0.18), kerb);
    k.position.set((ROAD.x0 + ROAD.x1) / 2, 0.06, z + side * 0.66);
    k.receiveShadow = true;
    k.castShadow = true;
    group.add(k);
  }
  return group;
}
