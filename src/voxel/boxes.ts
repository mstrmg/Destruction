import { VoxelGrid } from './grid';

export interface Box {
  x0: number;
  y0: number;
  z0: number;
  x1: number; // exclusive
  y1: number;
  z1: number;
  mat: number;
}

/**
 * Greedy decomposition of solid voxels in a region into axis-aligned boxes, used as
 * physics colliders. With `byMaterial`, boxes never mix materials so each can carry the
 * right density.
 */
export function greedyBoxes(
  grid: VoxelGrid,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  byMaterial: boolean,
): Box[] {
  const w = x1 - x0,
    h = y1 - y0,
    d = z1 - z0;
  const used = new Uint8Array(w * h * d);
  const li = (x: number, y: number, z: number) => x - x0 + w * (y - y0 + h * (z - z0));
  const out: Box[] = [];
  const mat = grid.mat;
  const sx = grid.sx,
    sy = grid.sy;
  const ok = (x: number, y: number, z: number, m: number) => {
    const g = mat[x + sx * (y + sy * z)];
    if (g === 0 || used[li(x, y, z)]) return false;
    return !byMaterial || g === m;
  };

  for (let z = z0; z < z1; z++) {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const m = mat[x + sx * (y + sy * z)];
        if (m === 0 || used[li(x, y, z)]) continue;
        let ex = x + 1;
        while (ex < x1 && ok(ex, y, z, m)) ex++;
        let ey = y + 1;
        outerY: while (ey < y1) {
          for (let xx = x; xx < ex; xx++) if (!ok(xx, ey, z, m)) break outerY;
          ey++;
        }
        let ez = z + 1;
        outerZ: while (ez < z1) {
          for (let yy = y; yy < ey; yy++) for (let xx = x; xx < ex; xx++) if (!ok(xx, yy, ez, m)) break outerZ;
          ez++;
        }
        for (let zz = z; zz < ez; zz++) for (let yy = y; yy < ey; yy++) for (let xx = x; xx < ex; xx++) used[li(xx, yy, zz)] = 1;
        out.push({ x0: x, y0: y, z0: z, x1: ex, y1: ey, z1: ez, mat: m });
      }
    }
  }
  return out;
}
