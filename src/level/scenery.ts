import { Group, Mesh, MeshPhysicalMaterial } from 'three';
import { VOXEL, VoxelGrid } from '../voxel/grid';
import { Mat } from '../voxel/materials';
import { meshGrid } from '../voxel/mesher';

/**
 * Indestructible background: blocky voxel trees and a hedge around the lot, so the
 * yard doesn't float in an empty field. Built with the same mesher as the lot (at a
 * coarser 20 cm voxel so it stays cheap).
 */
export function buildScenery(material: MeshPhysicalMaterial): Group {
  const group = new Group();
  const rnd = mulberry(11);
  const spots: [number, number, number][] = [
    [-15, -9, 1.1],
    [-14.5, -5, 0.9],
    [-13.5, 12.5, 1.2],
    [14.5, -12, 1.0],
    [13.8, 1.5, 1.1],
    [-4, -16, 1.0],
    [7, -15.5, 0.85],
    [-22, -6, 1.4],
    [27, -3, 1.2],
    [4.4, 28, 1.1],
    [-44, 6, 1.3],
    [46, 10, 1.2],
    [-44, 40, 1.1],
    [27, 40, 1.4],
    [50, 30, 1.0],
    [-8, 42, 1.2],
  ];
  for (const [x, z, s] of spots) {
    const g = tree(rnd, s);
    const geo = meshGrid(g).opaque!;
    const mesh = new Mesh(geo, material);
    const scale = 2; // 20 cm voxels
    mesh.scale.setScalar(scale);
    mesh.position.set(x - (g.sx * VOXEL * scale) / 2, 0, z - (g.sz * VOXEL * scale) / 2);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  // Hedge along the back of the property
  const hedge = new VoxelGrid(150, 8, 5);
  for (let x = 0; x < 150; x++)
    for (let z = 0; z < 5; z++) {
      const h = 5 + Math.floor(rnd() * 3);
      for (let y = 0; y < h; y++) if (rnd() > 0.06) hedge.set(x, y, z, Mat.Leaves);
    }
  const hm = new Mesh(meshGrid(hedge).opaque!, material);
  hm.scale.setScalar(2);
  hm.position.set(-15, 0, -20);
  hm.castShadow = true;
  hm.receiveShadow = true;
  group.add(hm);
  return group;
}

function tree(rnd: () => number, s: number): VoxelGrid {
  const R = Math.round(9 * s);
  const trunkH = Math.round(14 * s);
  const size = R * 2 + 3;
  const g = new VoxelGrid(size, trunkH + R * 2 + 2, size);
  const c = Math.floor(size / 2);
  for (let y = 0; y < trunkH + R; y++) {
    g.set(c, y, c, Mat.Timber);
    g.set(c + 1, y, c, Mat.Timber);
    g.set(c, y, c + 1, Mat.Timber);
    g.set(c + 1, y, c + 1, Mat.Timber);
  }
  // A few overlapping blobs of leaves
  const blobs = 4;
  for (let b = 0; b < blobs; b++) {
    const bx = c + (rnd() - 0.5) * R * 0.8;
    const by = trunkH + R * 0.6 + (rnd() - 0.3) * R * 0.8;
    const bz = c + (rnd() - 0.5) * R * 0.8;
    const br = R * (0.6 + rnd() * 0.35);
    for (let z = 0; z < g.sz; z++)
      for (let y = 0; y < g.sy; y++)
        for (let x = 0; x < g.sx; x++) {
          const d = Math.hypot(x - bx, (y - by) * 1.15, z - bz);
          if (d < br - rnd() * 1.2) g.set(x, y, z, Mat.Leaves);
        }
  }
  return g;
}

function mulberry(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
