import { VoxelGrid } from '../voxel/grid';
import { Mat, Tag } from '../voxel/materials';

/**
 * Level layout, in world-grid cells (10 cm). The grid is 24 m square, centred on the
 * world origin, so world x = (cell - 120) * 0.1.
 */
export const SHED = { x0: 100, x1: 130, z0: 95, z1: 120, wallTop: 24 };
export const FENCE = { x0: 75, x1: 155, z: 75, height: 12 };
export const CAR = { x0: 98, z0: 135, length: 42, width: 18 };
/** Player start, world metres, looking toward -x at the shed's door. */
export const SPAWN = { x: 6.5, z: -0.8, yaw: Math.PI / 2 };

export function buildLot(g: VoxelGrid): void {
  buildShed(g);
  buildFence(g);
  buildCar(g);
}

function fillBox(g: VoxelGrid, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, m: number, tag: number): void {
  for (let z = z0; z < z1; z++) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g.set(x, y, z, m, tag);
}

function buildShed(g: VoxelGrid): void {
  const { x0, x1, z0, z1, wallTop } = SHED;
  const T = Tag.Target;

  // Concrete slab the shed stands on. It stays after the job.
  fillBox(g, x0 - 1, 0, z0 - 1, x1 + 1, 1, z1 + 1, Mat.Concrete, Tag.Slab);

  // Walls: one board thick, with 2×2 timber corner posts.
  for (let y = 1; y <= wallTop; y++) {
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const edgeX = x === x0 || x === x1 - 1;
        const edgeZ = z === z0 || z === z1 - 1;
        if (!edgeX && !edgeZ) continue;
        g.set(x, y, z, Mat.Wood, T);
      }
    }
    // Corner posts (2×2, inside the corners)
    for (const [cx, cz] of [
      [x0 + 1, z0 + 1],
      [x1 - 2, z0 + 1],
      [x0 + 1, z1 - 2],
      [x1 - 2, z1 - 2],
    ]) {
      g.set(cx, y, cz, Mat.Timber, T);
    }
  }
  // Studs on the inside face every 60 cm, plus bottom and top plates.
  for (let y = 1; y <= wallTop; y++) {
    for (let x = x0 + 1; x < x1 - 1; x++) {
      const stud = (x - x0) % 6 === 0;
      if (stud || y === 1 || y === wallTop) {
        g.set(x, y, z0 + 1, Mat.Timber, T);
        g.set(x, y, z1 - 2, Mat.Timber, T);
      }
    }
    for (let z = z0 + 1; z < z1 - 1; z++) {
      const stud = (z - z0) % 6 === 0;
      if (stud || y === 1 || y === wallTop) {
        g.set(x0 + 1, y, z, Mat.Timber, T);
        g.set(x1 - 2, y, z, Mat.Timber, T);
      }
    }
  }
  for (let x = x0; x < x1; x++) {
    g.set(x, wallTop, z0, Mat.Timber, T);
    g.set(x, wallTop, z1 - 1, Mat.Timber, T);
  }

  // Door in the east (+x) end wall, facing the player's start.
  const dz0 = 103,
    dz1 = 112,
    dTop = 20;
  for (let y = 1; y <= dTop + 1; y++) {
    for (let z = dz0 - 1; z <= dz1; z++) {
      const frame = z === dz0 - 1 || z === dz1 || y === dTop + 1;
      g.set(x1 - 1, y, z, frame ? Mat.Timber : Mat.Door, T);
      g.set(x1 - 2, y, z, frame ? Mat.Timber : 0, frame ? T : 0);
    }
  }
  g.set(x1, 10, dz1 - 2, Mat.Chrome, T); // handle

  // Windows: south wall faces the car, north wall faces the fence.
  for (const wz of [z1 - 1, z0]) {
    const inner = wz === z0 ? z0 + 1 : z1 - 2;
    for (let y = 10; y <= 18; y++) {
      for (let x = 110; x <= 120; x++) {
        const frame = x === 110 || x === 120 || y === 10 || y === 18;
        g.set(x, y, wz, frame ? Mat.Timber : Mat.Glass, T);
        if (!frame) g.set(x, y, inner, 0);
      }
    }
  }

  // Gable roof, ridge along x, 20 cm overhang all round.
  const zc = (z0 + z1 - 1) / 2;
  const rx0 = x0 - 2,
    rx1 = x1 + 2;
  const rz0 = z0 - 2,
    rz1 = z1 + 2;
  const half = (rz1 - rz0) / 2;
  const roofY = (z: number) => wallTop + Math.round((half - Math.abs(z + 0.5 - (zc + 0.5))) * 0.62);
  for (let z = rz0; z < rz1; z++) {
    const h = roofY(z);
    for (let x = rx0; x < rx1; x++) {
      g.set(x, h, z, Mat.Wood, T); // sheathing
      g.set(x, h + 1, z, Mat.Shingle, T);
      // Fill the step to the next column so the roof has no pinholes
      const hn = roofY(z + (z < zc ? 1 : -1));
      if (Math.abs(hn - h) > 1) g.set(x, h + 1, z, Mat.Wood, T);
    }
    // Gable end walls fill the triangle under the roof
    if (z >= z0 && z < z1) {
      for (let y = wallTop + 1; y < h; y++) {
        g.set(x0, y, z, Mat.Wood, T);
        g.set(x1 - 1, y, z, Mat.Wood, T);
      }
    }
    // Rafters every 60 cm under the sheathing
    if (z >= z0 && z < z1) {
      for (let x = x0 + 1; x < x1 - 1; x += 6) {
        if (h - 1 > wallTop) g.set(x, h - 1, z, Mat.Timber, T);
      }
    }
  }
  // Ridge beam
  const ridge = roofY(Math.floor(zc));
  for (let x = x0; x < x1; x++) g.set(x, ridge - 1, Math.floor(zc), Mat.Timber, T);
  for (let x = x0; x < x1; x++) g.set(x, ridge - 1, Math.ceil(zc), Mat.Timber, T);

  // Workbench along the north wall
  const by = 8;
  fillBox(g, 104, by, z0 + 3, 119, by + 1, z0 + 8, Mat.Wood, T);
  for (const [lx, lz] of [
    [104, z0 + 3],
    [118, z0 + 3],
    [104, z0 + 7],
    [118, z0 + 7],
  ])
    fillBox(g, lx, 1, lz, lx + 1, by, lz + 1, Mat.Timber, T);
  fillBox(g, 104, 3, z0 + 3, 119, 4, z0 + 8, Mat.Wood, T); // lower shelf

  assignShedParts(g, roofY);
}

/** Shed structural members, used when it comes apart. */
export const Part = { Bench: 1, North: 2, South: 3, East: 4, West: 5, RoofN: 6, RoofS: 7 } as const;

function assignShedParts(g: VoxelGrid, roofY: (z: number) => number): void {
  const { x0, x1, z0, z1 } = SHED;
  const zc = (z0 + z1 - 1) / 2;
  for (let z = z0 - 2; z < z1 + 2; z++)
    for (let y = 1; y < g.sy; y++)
      for (let x = x0 - 2; x <= x1 + 2; x++) {
        const i = g.idx(x, y, z);
        if (g.tag[i] !== Tag.Target) continue;
        const h = roofY(z);
        const gable = x === x0 || x === x1 - 1;
        let part: number;
        if (y >= h || (y === h - 1 && !gable) || (y > SHED.wallTop && !gable && !(z <= z0 + 1 || z >= z1 - 2))) {
          part = z < zc ? Part.RoofN : Part.RoofS;
        } else if (z <= z0 + 1 && y <= SHED.wallTop) part = Part.North;
        else if (z >= z1 - 2 && y <= SHED.wallTop) part = Part.South;
        else if (x <= x0 + 1) part = Part.West;
        else if (x >= x1 - 2) part = Part.East;
        else part = Part.Bench;
        g.part[i] = part;
      }
}

function buildFence(g: VoxelGrid): void {
  const { x0, x1, z, height } = FENCE;
  const F = Tag.Fence;
  for (let x = x0; x < x1; x++) {
    // Pickets: 10 cm wide with 10 cm gaps
    if ((x - x0) % 2 === 0) {
      for (let y = 1; y < height; y++) g.set(x, y, z + 2, Mat.WhiteWood, F);
    }
    // Two rails
    g.set(x, 3, z + 1, Mat.Timber, F);
    g.set(x, 9, z + 1, Mat.Timber, F);
  }
  // Posts every 2 m on concrete footings
  for (let px = x0; px < x1; px += 20) {
    const p = Math.min(px, x1 - 2);
    fillBox(g, p, 0, z, p + 2, 1, z + 2, Mat.Concrete, F);
    fillBox(g, p, 1, z, p + 2, height + 1, z + 2, Mat.Timber, F);
  }
  fillBox(g, x1 - 2, 0, z, x1, 1, z + 2, Mat.Concrete, F);
  fillBox(g, x1 - 2, 1, z, x1, height + 1, z + 2, Mat.Timber, F);
}

function buildCar(g: VoxelGrid): void {
  const C = Tag.Car;
  const { x0: X, z0: Z, length: L, width: W } = CAR;
  const set = (lx: number, ly: number, lz: number, m: number) => g.set(X + lx, ly, Z + lz, m, C);
  const wheels = [8, L - 9];
  const wy = 3.5;

  // Lower body shell (hollow), with wheel arches cut at the sides
  for (let lz = 0; lz < W; lz++) {
    for (let ly = 3; ly <= 8; ly++) {
      for (let lx = 0; lx < L; lx++) {
        const surface = lx === 0 || lx === L - 1 || ly === 3 || ly === 8 || lz === 0 || lz === W - 1;
        if (!surface) continue;
        const sideZone = lz <= 4 || lz >= W - 5;
        let arch = false;
        for (const wx of wheels) if (sideZone && (lx - wx) ** 2 + (ly - wy) ** 2 < 4.6 ** 2) arch = true;
        if (arch) continue;
        let m: number = Mat.Paint;
        if (ly <= 4 && (lx === 0 || lx === L - 1)) m = Mat.Chrome; // bumpers
        if ((ly === 6 || ly === 7) && (lz <= 3 || lz >= W - 4) && lz > 0 && lz < W - 1) {
          if (lx === L - 1) m = Mat.Lamp;
          if (lx === 0) m = Mat.TailLamp;
        }
        set(lx, ly, lz, m);
      }
    }
  }
  // Axles join the wheels to the floor pan
  for (const wx of wheels) for (let lz = 1; lz < W - 1; lz++) set(wx, 3, lz, Mat.Steel);

  // Tyres: 70 cm across, 30 cm wide, with chrome hubs
  for (const wx of wheels) {
    for (const [za, zb] of [
      [1, 3],
      [W - 4, W - 2],
    ]) {
      for (let lz = za; lz <= zb; lz++) {
        for (let ly = 0; ly <= 7; ly++) {
          for (let lx = wx - 4; lx <= wx + 4; lx++) {
            const d2 = (lx - wx) ** 2 + (ly - wy) ** 2;
            if (d2 > 3.5 ** 2 + 0.01) continue;
            const outer = lz === (za === 1 ? 1 : W - 2);
            set(lx, ly, lz, outer && d2 < 1.6 ** 2 ? Mat.Chrome : Mat.Rubber);
          }
        }
      }
    }
  }

  // Cabin with sloped windscreen and rear window
  const front = (ly: number) => 31 - Math.round((ly - 9) * 0.8);
  const rear = (ly: number) => 11 + Math.round((ly - 9) * 0.6);
  const inCab = (lx: number, ly: number, lz: number) => ly >= 9 && ly <= 14 && lz >= 1 && lz <= W - 2 && lx >= rear(ly) && lx <= front(ly);
  for (let ly = 9; ly <= 14; ly++) {
    for (let lz = 1; lz <= W - 2; lz++) {
      for (let lx = rear(ly); lx <= front(ly); lx++) {
        const surface =
          !inCab(lx + 1, ly, lz) || !inCab(lx - 1, ly, lz) || !inCab(lx, ly + 1, lz) || !inCab(lx, ly, lz + 1) || !inCab(lx, ly, lz - 1);
        if (!surface) continue;
        let m: number = Mat.Paint;
        if (ly >= 10 && ly <= 13) {
          const side = lz === 1 || lz === W - 2;
          const pillar = lx <= rear(ly) + 1 || lx >= front(ly) - 1 || lx === 21;
          if (side && !pillar) m = Mat.Glass;
          if (!side && (lx === rear(ly) || lx === front(ly)) && lz > 1 && lz < W - 2) m = Mat.Glass;
        }
        set(lx, ly, lz, m);
      }
    }
  }
  // Seats
  for (const [za, zb] of [
    [3, 7],
    [W - 8, W - 4],
  ]) {
    for (let lz = za; lz <= zb; lz++) {
      for (let lx = 23; lx <= 25; lx++) for (let ly = 9; ly <= 10; ly++) set(lx, ly, lz, Mat.Fabric);
      for (let ly = 9; ly <= 12; ly++) set(22, ly, lz, Mat.Fabric);
    }
  }
  for (let lz = 3; lz <= W - 4; lz++) {
    for (let lx = 14; lx <= 16; lx++) set(lx, 9, lz, Mat.Fabric);
    for (let ly = 9; ly <= 11; ly++) set(13, ly, lz, Mat.Fabric);
  }
}
