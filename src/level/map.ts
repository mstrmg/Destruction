import { BoxGeometry, CanvasTexture, Group, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, Vector3 } from 'three';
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

/** Flat ground details for the street: asphalt road with lane markings and pavements. */
export function buildStreet(): Group {
  const group = new Group();
  const len = ROAD.x1 - ROAD.x0;
  const c = document.createElement('canvas');
  c.width = 2048;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#3b3c3f';
  g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 9000; i++) {
    const v = 40 + Math.random() * 40;
    g.fillStyle = `rgba(${v},${v},${v + 3},0.5)`;
    g.fillRect(Math.random() * c.width, Math.random() * c.height, 2, 2);
  }
  g.fillStyle = '#d9c35a';
  for (let x = 0; x < c.width; x += 64) g.fillRect(x, c.height / 2 - 2, 36, 4);
  g.fillStyle = '#d8d8d2';
  g.fillRect(0, 6, c.width, 3);
  g.fillRect(0, c.height - 9, c.width, 3);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  const road = new Mesh(new PlaneGeometry(len, ROAD.z1 - ROAD.z0), new MeshStandardMaterial({ map: tex, roughness: 0.9 }));
  road.rotation.x = -Math.PI / 2;
  road.position.set((ROAD.x0 + ROAD.x1) / 2, 0.004, (ROAD.z0 + ROAD.z1) / 2);
  road.receiveShadow = true;
  group.add(road);
  const kerb = new MeshStandardMaterial({ color: 0xb9b5ab, roughness: 0.85 });
  for (const z of [ROAD.z0 - 0.75, ROAD.z1 + 0.75]) {
    const p = new Mesh(new BoxGeometry(len, 0.06, 1.5), kerb);
    p.position.set((ROAD.x0 + ROAD.x1) / 2, 0.03, z);
    p.receiveShadow = true;
    group.add(p);
  }
  return group;
}
