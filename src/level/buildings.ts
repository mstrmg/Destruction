import { VoxelGrid } from '../voxel/grid';
import { Mat, Tag } from '../voxel/materials';

/**
 * Voxel building generators for the test map. Each draws into its own site grid; `m` is the
 * margin in cells between the site edge and the footprint. Sizes are in 10 cm cells.
 */

const T = Tag.Target;

export function fill(g: VoxelGrid, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, m: number, tag: number = T): void {
  for (let z = z0; z < z1; z++) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) g.set(x, y, z, m, tag);
}

/** Perimeter walls `t` cells thick around [x0,x1)×[z0,z1), from y0 to y1. */
function walls(g: VoxelGrid, x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, t: number, m: number): void {
  for (let y = y0; y < y1; y++)
    for (let z = z0; z < z1; z++)
      for (let x = x0; x < x1; x++) {
        if (x < x0 + t || x >= x1 - t || z < z0 + t || z >= z1 - t) g.set(x, y, z, m, T);
      }
}

/** Cut an opening, optionally filling the wall's middle layer with glass (a window). */
function opening(g: VoxelGrid, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, glass = false): void {
  fill(g, x0, y0, z0, x1, y1, z1, Mat.Air, 0);
  if (!glass) return;
  if (x1 - x0 <= z1 - z0) {
    const x = Math.floor((x0 + x1 - 1) / 2);
    fill(g, x, y0, z0, x + 1, y1, z1, Mat.Glass);
  } else {
    const z = Math.floor((z0 + z1 - 1) / 2);
    fill(g, x0, y0, z, x1, y1, z + 1, Mat.Glass);
  }
}

/**
 * Give each target voxel a structural member id from where it sits: the four walls,
 * the roof, and each floor. Members come apart from each other once loose.
 */
function assignParts(g: VoxelGrid, x0: number, z0: number, x1: number, z1: number, wallTop: number, floors: number[] = []): void {
  for (let z = 0; z < g.sz; z++)
    for (let y = 1; y < g.sy; y++)
      for (let x = 0; x < g.sx; x++) {
        const i = g.idx(x, y, z);
        if (g.tag[i] !== T) continue;
        let part = 0;
        const fl = floors.findIndex((fy) => y >= fy && y < fy + 3);
        if (y >= wallTop) part = 6;
        else if (fl >= 0) part = 10 + fl;
        else if (z < z0 + 3) part = 2;
        else if (z >= z1 - 3) part = 3;
        else if (x < x0 + 3) part = 5;
        else if (x >= x1 - 3) part = 4;
        else part = 1;
        g.part[i] = part;
      }
}

// ------------------------------------------------------------------ garage

export const GARAGE = { w: 70, d: 60, h: 30 };

/** Single brick garage with a roll-up sheet-metal door facing +z and a timber-and-shingle flat roof. */
export function buildGarage(g: VoxelGrid, m: number): void {
  const { w, d, h } = GARAGE;
  const x0 = m,
    z0 = m,
    x1 = m + w,
    z1 = m + d;
  fill(g, x0 - 2, 0, z0 - 2, x1 + 2, 1, z1 + 8, Mat.Concrete, Tag.Slab);
  walls(g, x0, z0, x1, z1, 1, h + 1, 2, Mat.Brick);
  // Roll-up door: 3 m wide, 2.3 m high, a single sheet of corrugated metal.
  opening(g, x0 + 15, 1, z1 - 2, x1 - 15, 24, z1);
  for (let y = 1; y < 24; y++) for (let x = x0 + 15; x < x1 - 15; x++) g.set(x, y, z1 - 1, Mat.Sheet, T);
  fill(g, x0 + 13, 24, z1 - 2, x1 - 13, 27, z1, Mat.Concrete); // lintel
  // Side windows and a back door.
  opening(g, x0, 12, z0 + 20, x0 + 2, 22, z0 + 38, true);
  opening(g, x1 - 2, 12, z0 + 20, x1, 22, z0 + 38, true);
  opening(g, x0 + 10, 1, z0, x0 + 19, 21, z0 + 2);
  for (let y = 1; y < 21; y++) for (let x = x0 + 10; x < x0 + 19; x++) g.set(x, y, z0, Mat.Door, T);
  // Roof: timber joists across the short span, plank deck, shingles, with a little overhang.
  for (let x = x0 + 2; x < x1 - 2; x += 6) fill(g, x, h + 1, z0, x + 1, h + 3, z1, Mat.Timber);
  fill(g, x0 - 1, h + 3, z0 - 1, x1 + 1, h + 4, z1 + 1, Mat.Wood);
  fill(g, x0 - 1, h + 4, z0 - 1, x1 + 1, h + 5, z1 + 1, Mat.Shingle);
  // A workbench and shelving inside.
  fill(g, x0 + 3, 1, z0 + 3, x0 + 25, 9, z0 + 8, Mat.Timber);
  fill(g, x0 + 3, 9, z0 + 3, x0 + 25, 10, z0 + 8, Mat.Wood);
  assignParts(g, x0, z0, x1, z1, h + 1);
}

// --------------------------------------------------------------- farmhouse

export const FARMHOUSE = { w: 120, d: 80, storey: 28 };

/** Two-storey timber farmhouse: painted siding on a stud frame, plank floors, gable shingle roof, brick chimney, porch. */
export function buildFarmhouse(g: VoxelGrid, m: number): void {
  const { w, d, storey } = FARMHOUSE;
  const x0 = m,
    z0 = m,
    x1 = m + w,
    z1 = m + d;
  const top = 1 + storey * 2;
  fill(g, x0 - 1, 0, z0 - 1, x1 + 1, 1, z1 + 16, Mat.Concrete, Tag.Slab);
  // Ground floor: brick, 2 thick. Upper floor: painted siding on a stud frame.
  walls(g, x0, z0, x1, z1, 1, storey + 1, 2, Mat.Brick);
  walls(g, x0, z0, x1, z1, storey + 1, top, 1, Mat.WhiteWood);
  for (let y = storey + 1; y < top; y++) {
    for (let x = x0 + 1; x < x1 - 1; x++)
      if ((x - x0) % 2 === 0 || y === storey + 1 || y === top - 1) {
        g.set(x, y, z0 + 1, Mat.Beam, T);
        g.set(x, y, z1 - 2, Mat.Beam, T);
      }
    for (let z = z0 + 1; z < z1 - 1; z++)
      if ((z - z0) % 2 === 0 || y === storey + 1 || y === top - 1) {
        g.set(x0 + 1, y, z, Mat.Beam, T);
        g.set(x1 - 2, y, z, Mat.Beam, T);
      }
    for (const [cx, cz] of [
      [x0 + 1, z0 + 1],
      [x1 - 3, z0 + 1],
      [x0 + 1, z1 - 3],
      [x1 - 3, z1 - 3],
    ])
      fill(g, cx, y, cz, cx + 2, y + 1, cz + 2, Mat.Beam);
    // Doubled studs under each rafter, which carries the roof straight down.
    for (let x = x0 + 6; x < x1 - 2; x += 6) {
      g.set(x, y, z0 + 2, Mat.Beam, T);
      g.set(x, y, z1 - 3, Mat.Beam, T);
      g.set(x + 1, y, z0 + 1, Mat.Beam, T);
      g.set(x + 1, y, z1 - 2, Mat.Beam, T);
    }
  }
  // Interior bearing wall down the middle, with a doorway each floor.
  const xm = x0 + (w >> 1);
  fill(g, xm, 1, z0 + 2, xm + 2, storey, z1 - 2, Mat.Brick);
  fill(g, xm, storey, z0 + 2, xm + 2, top, z1 - 2, Mat.Beam);
  for (const fy of [1, 1 + storey]) opening(g, xm, fy, z0 + 30, xm + 2, fy + 21, z0 + 40);
  // First floor: joists every 60 cm across the short span, plank deck on top.
  const fy = storey;
  for (let x = x0 + 2; x < x1 - 2; x += 6) fill(g, x, fy - 1, z0 + 2, x + 1, fy + 1, z1 - 2, Mat.Beam);
  fill(g, x0 + 2, fy + 1, z0 + 2, x1 - 2, fy + 2, z1 - 2, Mat.Wood);
  opening(g, x0 + 6, fy - 1, z0 + 4, x0 + 16, fy + 2, z0 + 24); // stair hole
  // Windows on every side, both floors; front door on +z.
  for (const wy of [9, 9 + storey]) {
    for (const wx of [x0 + 12, x0 + 36, x1 - 46, x1 - 22]) {
      opening(g, wx, wy, z0, wx + 10, wy + 13, z0 + 2, true);
      opening(g, wx, wy, z1 - 2, wx + 10, wy + 13, z1, true);
    }
    for (const wz of [z0 + 14, z1 - 26]) {
      opening(g, x0, wy, wz, x0 + 2, wy + 13, wz + 10, true);
      opening(g, x1 - 2, wy, wz, x1, wy + 13, wz + 10, true);
    }
  }
  // Doubled jamb studs beside the upper windows: they carry the header and roof above.
  for (let y = storey + 1; y < top; y++) {
    for (const wx of [x0 + 12, x0 + 36, x1 - 46, x1 - 22])
      for (const jx of [wx - 1, wx - 2, wx + 10, wx + 11])
        for (const jz of [z0 + 1, z0 + 2, z1 - 2, z1 - 3]) g.set(jx, y, jz, Mat.Beam, T);
    for (const wz of [z0 + 14, z1 - 26])
      for (const jz of [wz - 1, wz - 2, wz + 10, wz + 11])
        for (const jx of [x0 + 1, x0 + 2, x1 - 2, x1 - 3]) g.set(jx, y, jz, Mat.Beam, T);
  }
  opening(g, xm - 12, 1, z1 - 2, xm - 3, 22, z1);
  for (let y = 1; y < 22; y++) for (let x = xm - 12; x < xm - 3; x++) g.set(x, y, z1 - 1, Mat.Door, T);
  // Gable roof along x: rafters + plank deck + shingles, ridge at the middle.
  const zc = (z0 + z1 - 1) / 2;
  const half = (z1 - z0) / 2 + 3;
  const rise = 22;
  for (let z = z0 - 3; z < z1 + 3; z++) {
    const dz = Math.abs(z - zc);
    const ry = top + Math.round(rise * (1 - dz / half));
    for (let x = x0 - 2; x < x1 + 2; x++) {
      g.set(x, ry, z, Mat.Shingle, T);
      g.set(x, ry - 1, z, Mat.Wood, T);
      if ((x - x0) % 6 === 0 && x >= x0 && x < x1) g.set(x, ry - 2, z, Mat.Beam, T);
    }
    // Gable ends: siding up to the roof line.
    if (z >= z0 && z < z1)
      for (let y = top; y < ry - 1; y++) {
        g.set(x0, y, z, Mat.WhiteWood, T);
        g.set(x1 - 1, y, z, Mat.WhiteWood, T);
      }
  }
  // Ceiling joists tie the walls under the roof.
  for (let x = x0 + 2; x < x1 - 2; x += 6) fill(g, x, top, z0, x + 1, top + 1, z1, Mat.Beam);
  // Brick chimney on the west end, up past the roof.
  fill(g, x0 + 4, 1, z0 + 34, x0 + 12, top + rise + 6, z0 + 46, Mat.Brick);
  fill(g, x0 + 6, 2, z0 + 36, x0 + 10, top + rise + 6, z0 + 44, Mat.Air, 0);
  // Front porch: deck, two posts, a small shingle roof.
  fill(g, xm - 30, 1, z1, xm + 30, 2, z1 + 14, Mat.Wood);
  for (const px of [xm - 30, xm + 28]) fill(g, px, 2, z1 + 12, px + 2, 24, z1 + 14, Mat.Beam);
  for (let z = z1; z < z1 + 15; z++) {
    const y = 26 - Math.round((z - z1) * 0.15);
    // Two thick so each step of the slope shares a face with the next.
    fill(g, xm - 31, y, z, xm + 31, y + 2, z + 1, Mat.Shingle);
  }
  assignParts(g, x0, z0, x1, z1, top + 1, [fy - 1]);
}

// ---------------------------------------------------------------- grain silo

export const SILO = { r: 30, h: 120, cone: 22 };

/** Corrugated steel grain silo on a concrete ring footing, with a conical roof and a ladder. */
export function buildSilo(g: VoxelGrid, m: number): void {
  const { r, h, cone } = SILO;
  const cx = m + r,
    cz = m + r;
  for (let z = cz - r - 3; z <= cz + r + 3; z++)
    for (let x = cx - r - 3; x <= cx + r + 3; x++) {
      const d = Math.hypot(x - cx, z - cz);
      if (d <= r + 3) {
        g.set(x, 0, z, Mat.Concrete, Tag.Slab);
        if (d >= r - 3) g.set(x, 1, z, Mat.Concrete, T);
        if (d >= r - 3) g.set(x, 2, z, Mat.Concrete, T);
      }
    }
  for (let y = 3; y < h; y++)
    for (let z = cz - r; z <= cz + r; z++)
      for (let x = cx - r; x <= cx + r; x++) {
        const d = Math.hypot(x - cx, z - cz);
        if (d <= r + 0.5 && d > r - 1.2) {
          // Ring stiffeners every 1.5 m.
          const ring = y % 15 === 0;
          g.set(x, y, z, Mat.Sheet, T);
          if (ring && d > r - 0.2) g.set(x, y, z, Mat.Steel, T);
        }
      }
  // Cone roof.
  for (let k = 0; k < cone; k++) {
    const rr = r * (1 - k / cone);
    const y = h + k;
    for (let z = cz - r; z <= cz + r; z++)
      for (let x = cx - r; x <= cx + r; x++) {
        const d = Math.hypot(x - cx, z - cz);
        if (d <= rr + 0.5 && d > rr - 1.8) g.set(x, y, z, Mat.Sheet, T);
      }
  }
  // Ladder up the +x side and a little door at the bottom.
  for (let y = 3; y < h; y++) {
    g.set(cx + r + 1, y, cz - 2, Mat.Steel, T);
    g.set(cx + r + 1, y, cz + 2, Mat.Steel, T);
    if (y % 3 === 0) for (let z = cz - 1; z <= cz + 1; z++) g.set(cx + r + 1, y, z, Mat.Steel, T);
  }
  opening(g, cx - 4, 3, cz + r - 2, cx + 4, 20, cz + r + 1);
  for (let y = 3; y < 20; y++) for (let x = cx - 4; x < cx + 4; x++) g.set(x, y, cz + r, Mat.Steel, T);
}

// ---------------------------------------------------------------- warehouse

export const WAREHOUSE = { w: 200, d: 120, wall: 44, eave: 62, ridge: 74 };

/** Steel-framed warehouse: concrete block lower walls, sheet cladding, steel columns and roof trusses. */
export function buildWarehouse(g: VoxelGrid, m: number): void {
  const { w, d, wall, eave, ridge } = WAREHOUSE;
  const x0 = m,
    z0 = m,
    x1 = m + w,
    z1 = m + d;
  fill(g, x0 - 2, 0, z0 - 2, x1 + 2, 1, z1 + 2, Mat.Concrete, Tag.Slab);
  walls(g, x0, z0, x1, z1, 1, wall, 2, Mat.Concrete);
  walls(g, x0, z0, x1, z1, wall, eave, 1, Mat.Sheet);
  // Steel portal frames every 5 m: columns on both long walls, a truss across.
  const zc = (z0 + z1 - 1) / 2;
  const roofY = (z: number) => eave + Math.round((ridge - eave) * (1 - Math.abs(z - zc) / ((z1 - z0) / 2)));
  for (let x = x0; x < x1; x += 50) {
    const fx = Math.min(x, x1 - 3);
    fill(g, fx, 1, z0 + 2, fx + 3, eave, z0 + 5, Mat.Steel);
    fill(g, fx, 1, z1 - 5, fx + 3, eave, z1 - 2, Mat.Steel);
    for (let z = z0; z < z1; z++) {
      const ry = roofY(z);
      fill(g, fx, ry - 3, z, fx + 3, ry, z + 1, Mat.Steel);
      // Bottom chord and web of the truss.
      if (z > z0 + 4 && z < z1 - 5) g.set(fx + 1, eave, z, Mat.Steel, T);
      if (z % 12 === 0) for (let y = eave; y < ry - 3; y++) g.set(fx + 1, y, z, Mat.Steel, T);
    }
  }
  fill(g, x1 - 3, 1, z0 + 2, x1, eave, z0 + 5, Mat.Steel);
  // Purlins along the building and the roof sheet over them.
  for (let z = z0; z < z1; z += 10) {
    const ry = roofY(z);
    fill(g, x0, ry, z, x1, ry + 1, z + 1, Mat.Steel);
  }
  for (let z = z0 - 2; z < z1 + 2; z++) {
    const ry = roofY(Math.max(z0, Math.min(z1 - 1, z))) + 1;
    fill(g, x0 - 2, ry, z, x1 + 2, ry + 1, z + 1, Mat.Sheet);
  }
  // Gable ends clad up to the roof.
  for (let z = z0; z < z1; z++) {
    const ry = roofY(z);
    for (let y = eave; y <= ry; y++) {
      g.set(x0, y, z, Mat.Sheet, T);
      g.set(x1 - 1, y, z, Mat.Sheet, T);
    }
  }
  // Two big roll-up doors on the +z side and a strip of high windows.
  for (const dx of [x0 + 30, x0 + 120]) {
    opening(g, dx, 1, z1 - 2, dx + 40, 40, z1);
    for (let y = 1; y < 40; y++) for (let x = dx; x < dx + 40; x++) g.set(x, y, z1 - 1, Mat.Sheet, T);
  }
  for (let x = x0 + 10; x < x1 - 20; x += 25) {
    opening(g, x, 48, z0, x + 15, 56, z0 + 1, false);
    fill(g, x, 48, z0, x + 15, 56, z0 + 1, Mat.Glass);
  }
  // Pallet racking inside.
  for (let x = x0 + 20; x < x1 - 20; x += 40)
    for (const z of [z0 + 25, z0 + 70]) {
      for (const [px, pz] of [
        [x, z],
        [x + 28, z],
        [x, z + 10],
        [x + 28, z + 10],
      ])
        fill(g, px, 1, pz, px + 1, 30, pz + 1, Mat.Steel);
      for (const y of [10, 20, 29]) fill(g, x, y, z, x + 29, y + 1, z + 11, Mat.Timber);
    }
  assignParts(g, x0, z0, x1, z1, eave);
}

// ------------------------------------------------------------ apartment block

export const APARTMENT = { w: 120, d: 90, storey: 32, floors: 3 };

/** Three-storey block: concrete frame (columns + slabs), plastered brick infill with windows, stair core, parapet. */
export function buildApartment(g: VoxelGrid, m: number): void {
  const { w, d, storey, floors } = APARTMENT;
  const x0 = m,
    z0 = m,
    x1 = m + w,
    z1 = m + d;
  const top = storey * floors;
  fill(g, x0 - 2, 0, z0 - 2, x1 + 2, 1, z1 + 6, Mat.Concrete, Tag.Slab);
  const colX = [x0, x0 + 39, x0 + 78, x1 - 3];
  const colZ = [z0, z0 + 43, z1 - 3];
  const slabYs: number[] = [];
  for (let f = 0; f < floors; f++) {
    const fy = 1 + f * storey;
    const sy = (f + 1) * storey - 1; // slab above this storey (2 thick)
    slabYs.push(sy);
    // Infill walls: plastered brick, 2 thick.
    walls(g, x0, z0, x1, z1, fy, sy, 2, Mat.Plaster);
    // Windows: two per bay on the long sides, one per bay on the ends.
    for (let b = 0; b < 3; b++) {
      const bx = colX[b] + 3;
      for (const k of [8, 22]) {
        if (!(f === 0 && b === 1 && k === 8)) {
          opening(g, bx + k, fy + 9, z1 - 2, bx + k + 10, fy + 24, z1, true);
        }
        opening(g, bx + k, fy + 9, z0, bx + k + 10, fy + 24, z0 + 2, true);
      }
    }
    for (const wz of [z0 + 15, z0 + 60]) {
      opening(g, x0, fy + 9, wz, x0 + 2, fy + 24, wz + 12, true);
      opening(g, x1 - 2, fy + 9, wz, x1, fy + 24, wz + 12, true);
    }
    // Columns.
    for (const cx of colX) for (const cz of colZ) fill(g, cx, fy, cz, cx + 3, sy, cz + 3, Mat.Concrete);
    // Slab and edge beams.
    fill(g, x0, sy, z0, x1, sy + 2, z1, Mat.Concrete);
    for (const cz of colZ) fill(g, x0, sy - 2, cz, x1, sy, cz + 3, Mat.Concrete);
    for (const cx of colX) fill(g, cx, sy - 2, z0, cx + 3, sy, z1, Mat.Concrete);
    // Stair core with an opening through the slab.
    walls(g, x0 + 50, z0 + 50, x0 + 70, z1 - 2, fy, sy, 2, Mat.Concrete);
    opening(g, x0 + 54, fy, z0 + 50, x0 + 62, fy + 21, z0 + 52);
    if (f < floors - 1) opening(g, x0 + 52, sy, z0 + 54, x0 + 68, sy + 2, z1 - 4);
    // A few internal partitions.
    fill(g, x0 + 2, fy, z0 + 44, x0 + 50, sy - 2, z0 + 45, Mat.Plaster);
    fill(g, x0 + 70, fy, z0 + 44, x1 - 2, sy - 2, z0 + 45, Mat.Plaster);
    opening(g, x0 + 20, fy, z0 + 44, x0 + 28, fy + 21, z0 + 45);
    opening(g, x0 + 90, fy, z0 + 44, x0 + 98, fy + 21, z0 + 45);
  }
  // Entrance on the ground floor, +z side.
  opening(g, colX[1] + 6, 1, z1 - 2, colX[1] + 20, 23, z1, false);
  fill(g, colX[1] + 4, 24, z1, colX[1] + 22, 25, z1 + 5, Mat.Concrete); // canopy
  // Parapet.
  walls(g, x0, z0, x1, z1, top + 1, top + 6, 2, Mat.Plaster);
  // Balconies on the +z face, upper floors.
  for (let f = 1; f < floors; f++) {
    const sy = f * storey - 1;
    for (const b of [0, 2]) {
      const bx = colX[b] + 6;
      fill(g, bx, sy, z1, bx + 28, sy + 2, z1 + 12, Mat.Concrete);
      for (let x = bx; x < bx + 28; x++)
        for (let y = sy + 2; y < sy + 11; y++) {
          if (x === bx || x === bx + 27 || y === sy + 10 || (x - bx) % 3 === 0) g.set(x, y, z1 + 11, Mat.Steel, T);
        }
    }
  }
  assignParts(g, x0, z0, x1, z1, top + 1, slabYs.map((y) => y - 1));
}

// --------------------------------------------------------------- smokestack

export const STACK = { r0: 17, r1: 11, h: 220 };

/** Tapering brick chimney on a concrete plinth, with a concrete cap band. */
export function buildSmokestack(g: VoxelGrid, m: number): void {
  const { r0, r1, h } = STACK;
  const cx = m + r0 + 2,
    cz = m + r0 + 2;
  const pad = r0 + 2;
  fill(g, cx - pad, 0, cz - pad, cx + pad + 1, 1, cz + pad + 1, Mat.Concrete, Tag.Slab);
  fill(g, cx - pad, 1, cz - pad, cx + pad + 1, 8, cz + pad + 1, Mat.Concrete);
  for (let y = 8; y < h; y++) {
    const k = (y - 8) / (h - 8);
    const r = r0 + (r1 - r0) * k;
    const t = 3.2 - 1.2 * k;
    const cap = y >= h - 6;
    for (let z = cz - r0 - 1; z <= cz + r0 + 1; z++)
      for (let x = cx - r0 - 1; x <= cx + r0 + 1; x++) {
        const d = Math.hypot(x - cx, z - cz);
        if (d <= r + (cap ? 1 : 0) && d > r - t) g.set(x, y, z, cap ? Mat.Concrete : Mat.Brick, T);
      }
  }
  // Flue opening near the base.
  opening(g, cx - 4, 8, cz + r0 - 4, cx + 4, 24, cz + r0 + 2);
}

// ------------------------------------------------------------- cars, fences

/** A parked car along +x with its front at the high-x end. */
export function buildCar(g: VoxelGrid, X: number, Z: number, paint: number = Mat.Paint): void {
  const C = Tag.Car;
  const L = 42,
    W = 18;
  const set = (lx: number, ly: number, lz: number, mm: number) => g.set(X + lx, ly, Z + lz, mm === Mat.Paint ? paint : mm, C);
  const wheels = [8, L - 9];
  const wy = 3.5;
  for (let lz = 0; lz < W; lz++)
    for (let ly = 3; ly <= 8; ly++)
      for (let lx = 0; lx < L; lx++) {
        const surface = lx === 0 || lx === L - 1 || ly === 3 || ly === 8 || lz === 0 || lz === W - 1;
        if (!surface) continue;
        const sideZone = lz <= 4 || lz >= W - 5;
        let arch = false;
        for (const wx of wheels) if (sideZone && (lx - wx) ** 2 + (ly - wy) ** 2 < 4.6 ** 2) arch = true;
        if (arch) continue;
        let mm: number = Mat.Paint;
        if (ly <= 4 && (lx === 0 || lx === L - 1)) mm = Mat.Chrome;
        if ((ly === 6 || ly === 7) && (lz <= 3 || lz >= W - 4) && lz > 0 && lz < W - 1) {
          if (lx === L - 1) mm = Mat.Lamp;
          if (lx === 0) mm = Mat.TailLamp;
        }
        set(lx, ly, lz, mm);
      }
  for (const wx of wheels) for (let lz = 1; lz < W - 1; lz++) set(wx, 3, lz, Mat.Steel);
  for (const wx of wheels)
    for (const [za, zb] of [
      [1, 3],
      [W - 4, W - 2],
    ])
      for (let lz = za; lz <= zb; lz++)
        for (let ly = 0; ly <= 7; ly++)
          for (let lx = wx - 4; lx <= wx + 4; lx++) {
            const d2 = (lx - wx) ** 2 + (ly - wy) ** 2;
            if (d2 > 3.5 ** 2 + 0.01) continue;
            const outer = lz === (za === 1 ? 1 : W - 2);
            set(lx, ly, lz, outer && d2 < 1.6 ** 2 ? Mat.Chrome : Mat.Rubber);
          }
  const front = (ly: number) => 31 - Math.round((ly - 9) * 0.8);
  const rear = (ly: number) => 11 + Math.round((ly - 9) * 0.6);
  const inCab = (lx: number, ly: number, lz: number) => ly >= 9 && ly <= 14 && lz >= 1 && lz <= W - 2 && lx >= rear(ly) && lx <= front(ly);
  for (let ly = 9; ly <= 14; ly++)
    for (let lz = 1; lz <= W - 2; lz++)
      for (let lx = rear(ly); lx <= front(ly); lx++) {
        const surface = !inCab(lx + 1, ly, lz) || !inCab(lx - 1, ly, lz) || !inCab(lx, ly + 1, lz) || !inCab(lx, ly, lz + 1) || !inCab(lx, ly, lz - 1);
        if (!surface) continue;
        let mm: number = Mat.Paint;
        if (ly >= 10 && ly <= 13) {
          const side = lz === 1 || lz === W - 2;
          const pillar = lx <= rear(ly) + 1 || lx >= front(ly) - 1 || lx === 21;
          if (side && !pillar) mm = Mat.Glass;
          if (!side && (lx === rear(ly) || lx === front(ly)) && lz > 1 && lz < W - 2) mm = Mat.Glass;
        }
        set(lx, ly, lz, mm);
      }
  for (const [za, zb] of [
    [3, 7],
    [W - 8, W - 4],
  ])
    for (let lz = za; lz <= zb; lz++) {
      for (let lx = 23; lx <= 25; lx++) for (let ly = 9; ly <= 10; ly++) set(lx, ly, lz, Mat.Fabric);
      for (let ly = 9; ly <= 12; ly++) set(22, ly, lz, Mat.Fabric);
    }
}

/** Picket fence along x at row z, from x0 to x1. */
export function buildFence(g: VoxelGrid, x0: number, x1: number, z: number, height = 12): void {
  const F = Tag.Fence;
  for (let x = x0; x < x1; x++) {
    if ((x - x0) % 2 === 0) for (let y = 1; y < height; y++) g.set(x, y, z + 2, Mat.WhiteWood, F);
    g.set(x, 3, z + 1, Mat.Timber, F);
    g.set(x, 9, z + 1, Mat.Timber, F);
  }
  for (let px = x0; px < x1; px += 20) {
    const p = Math.min(px, x1 - 2);
    fill(g, p, 0, z, p + 2, 1, z + 2, Mat.Concrete, F);
    fill(g, p, 1, z, p + 2, height + 1, z + 2, Mat.Timber, F);
  }
  fill(g, x1 - 2, 0, z, x1, 1, z + 2, Mat.Concrete, F);
  fill(g, x1 - 2, 1, z, x1, height + 1, z + 2, Mat.Timber, F);
}

// ---------------------------------------------------------------------- barn

export const BARN = { w: 120, d: 90, wall: 42, ridge: 78 };

/**
 * Timber barn: a frame of heavy posts and a top plate, red board siding, big doors at
 * both gable ends, a corrugated sheet roof on timber rafters and hay stacked inside.
 */
export function buildBarn(g: VoxelGrid, m: number): void {
  const { w, d, wall, ridge } = BARN;
  const x0 = m,
    z0 = m,
    x1 = m + w,
    z1 = m + d;
  fill(g, x0 - 2, 0, z0 - 2, x1 + 2, 1, z1 + 2, Mat.Concrete, Tag.Slab);
  // Posts every 3 m along the long walls, plus the corners; a plate along the top.
  for (let x = x0; x < x1; x += 30) {
    const px = Math.min(x, x1 - 3);
    fill(g, px, 1, z0, px + 3, wall + 1, z0 + 3, Mat.Beam);
    fill(g, px, 1, z1 - 3, px + 3, wall + 1, z1, Mat.Beam);
  }
  fill(g, x1 - 3, 1, z0, x1, wall + 1, z0 + 3, Mat.Beam);
  fill(g, x1 - 3, 1, z1 - 3, x1, wall + 1, z1, Mat.Beam);
  fill(g, x0, wall - 2, z0, x1, wall + 1, z0 + 3, Mat.Beam);
  fill(g, x0, wall - 2, z1 - 3, x1, wall + 1, z1, Mat.Beam);
  fill(g, x0, wall - 2, z0, x0 + 3, wall + 1, z1, Mat.Beam);
  fill(g, x1 - 3, wall - 2, z0, x1, wall + 1, z1, Mat.Beam);
  // Board siding, one cell thick, on the outside of the frame. Gables rise to the ridge.
  const mid = (z0 + z1) / 2;
  for (let y = 1; y <= ridge; y++)
    for (let z = z0; z < z1; z++)
      for (let x = x0; x < x1; x++) {
        const edgeX = x === x0 || x === x1 - 1;
        const edgeZ = z === z0 || z === z1 - 1;
        if (y <= wall && (edgeX || edgeZ) && !g.get(x, y, z)) g.set(x, y, z, Mat.BarnRed, T);
        if (y > wall && edgeX) {
          const top = wall + ((ridge - wall) * (1 - Math.abs(z + 0.5 - mid) / (d / 2)));
          if (y <= top) g.set(x, y, z, Mat.BarnRed, T);
        }
      }
  // Doors: 3.6 m wide, 3.4 m high at both gable ends; a hay loft hatch above one.
  opening(g, x0, 1, mid - 18, x0 + 3, 35, mid + 18);
  opening(g, x1 - 3, 1, mid - 18, x1, 35, mid + 18);
  opening(g, x1 - 1, 48, mid - 7, x1, 60, mid + 7);
  fill(g, x0, 35, mid - 20, x0 + 3, 38, mid + 20, Mat.Beam);
  fill(g, x1 - 3, 35, mid - 20, x1, 38, mid + 20, Mat.Beam);
  // Small windows along the long walls.
  for (let x = x0 + 12; x < x1 - 12; x += 30) {
    opening(g, x + 4, 22, z0, x + 12, 30, z0 + 1, true);
    opening(g, x + 4, 22, z1 - 1, x + 12, 30, z1, true);
  }
  // Rafters every 1.5 m and a sheet roof with a small overhang.
  for (let x = x0; x < x1; x += 15)
    for (let z = z0 - 2; z < z1 + 2; z++) {
      const top = wall + Math.round((ridge - wall) * (1 - Math.abs(z + 0.5 - mid) / (d / 2 + 2)));
      fill(g, x, top - 2, z, x + 2, top, z + 1, Mat.Timber);
    }
  for (let z = z0 - 3; z < z1 + 3; z++) {
    const top = wall + Math.round((ridge - wall) * (1 - Math.abs(z + 0.5 - mid) / (d / 2 + 2)));
    fill(g, x0 - 2, top, z, x1 + 2, top + 1, z + 1, Mat.Sheet);
  }
  // A loft floor over the back third, and hay bales on it and on the ground.
  fill(g, x1 - 40, wall - 2, z0 + 3, x1 - 3, wall, z1 - 3, Mat.Wood);
  for (let k = 0; k < 6; k++) {
    const bx = x1 - 38 + (k % 3) * 11;
    const bz = z0 + 8 + Math.floor(k / 3) * 40;
    fill(g, bx, wall, bz, bx + 10, wall + 6, bz + 14, Mat.Hay);
    fill(g, x0 + 6 + (k % 3) * 11, 1, z0 + 6 + Math.floor(k / 3) * 60, x0 + 16 + (k % 3) * 11, 7, z0 + 20 + Math.floor(k / 3) * 60, Mat.Hay);
  }
  assignParts(g, x0, z0, x1, z1, wall + 1, [wall - 2]);
}

// ---------------------------------------------------------------- radio mast

export const MAST = { base: 30, top: 10, h: 250 };

/**
 * Steel lattice radio mast: four 2×2 steel legs tapering from 3 m apart at the base to 1 m
 * at the top, braced with horizontals and diagonals every 2.5 m, on a concrete footing,
 * with a small equipment cabin of sheet metal beside it.
 */
/** A line of voxels where each one shares a face with the next. */
function line6(g: VoxelGrid, a: [number, number, number], b: [number, number, number], m: number): void {
  const p = [...a];
  g.set(p[0], p[1], p[2], m, T);
  const n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), Math.abs(b[2] - a[2])) * 2 + 1;
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    for (let ax = 0; ax < 3; ax++) {
      const want = Math.round(a[ax] + (b[ax] - a[ax]) * t);
      while (p[ax] !== want) {
        p[ax] += Math.sign(want - p[ax]);
        g.set(p[0], p[1], p[2], m, T);
      }
    }
  }
}

export function buildMast(g: VoxelGrid, m: number): void {
  const { base, top, h } = MAST;
  const cx = m + base / 2 + 2,
    cz = m + base / 2 + 2;
  fill(g, cx - base / 2 - 3, 0, cz - base / 2 - 3, cx + base / 2 + 3, 1, cz + base / 2 + 3, Mat.Concrete, Tag.Slab);
  fill(g, cx - base / 2 - 2, 1, cz - base / 2 - 2, cx + base / 2 + 2, 5, cz + base / 2 + 2, Mat.Concrete);
  const half = (y: number) => (base / 2) * (1 - y / h) + (top / 2) * (y / h);
  const legs = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const set2 = (x: number, y: number, z: number) => fill(g, x, y, z, x + 2, y + 1, z + 2, Mat.Steel);
  for (let y = 5; y < h; y++) {
    const r = half(y);
    for (const [sx, sz] of legs) set2(Math.round(cx + sx * r - 1), y, Math.round(cz + sz * r - 1));
  }
  // Bracing: a ring of horizontals every 25 cells, and an X on each face between rings.
  // Members run leg to leg as face-connected voxel lines, so they hold the legs together
  // (a diagonal of corner-touching voxels would be loose bits floating in the air).
  const legAt = (sx: number, sz: number, y: number): [number, number, number] => {
    const r = half(y);
    return [Math.round(cx + sx * r - 1) + (sx > 0 ? 0 : 1), y, Math.round(cz + sz * r - 1) + (sz > 0 ? 0 : 1)];
  };
  for (let y0 = 10; y0 + 25 <= h; y0 += 25) {
    const y1 = y0 + 25;
    for (let f = 0; f < 4; f++) {
      const [ax, az] = legs[f];
      const [bx, bz] = legs[(f + 1) % 4];
      line6(g, legAt(ax, az, y0), legAt(bx, bz, y0), Mat.Steel);
      line6(g, legAt(ax, az, y0), legAt(bx, bz, y1), Mat.Steel);
      line6(g, legAt(ax, az, y1), legAt(bx, bz, y0), Mat.Steel);
    }
  }
  // Antenna panels near the top.
  for (const [sx, sz] of legs) {
    const r = half(h - 20);
    fill(g, Math.round(cx + sx * (r + 1)) - 1, h - 26, Math.round(cz + sz * (r + 1)) - 1, Math.round(cx + sx * (r + 1)) + 1, h - 12, Math.round(cz + sz * (r + 1)) + 1, Mat.Sheet);
  }
  // Equipment cabin.
  const ex = cx + base / 2 + 4;
  fill(g, ex - 1, 0, cz - 9, ex + 15, 1, cz + 9, Mat.Concrete, Tag.Slab);
  fill(g, ex, 1, cz - 8, ex + 14, 22, cz + 8, Mat.Sheet);
  fill(g, ex + 1, 1, cz - 7, ex + 13, 21, cz + 7, Mat.Air, 0);
  opening(g, ex, 1, cz - 3, ex + 1, 18, cz + 3);
}
