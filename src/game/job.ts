import { Tag } from '../voxel/materials';

export interface JobSpec {
  title: string;
  fee: number;
  supplies: number;
  timeLimit: number; // seconds
}

export const SHED_JOB: JobSpec = {
  title: 'Old garden shed',
  fee: 1200,
  supplies: 40,
  timeLimit: 300,
};

export interface DamageLine {
  label: string;
  voxels: number;
  cost: number;
}

export interface JobResult {
  demolished: number; // 0..1
  demolishPoints: number;
  carePoints: number;
  timePoints: number;
  total: number;
  letter: string;
  elapsed: number;
  fee: number;
  supplies: number;
  damage: DamageLine[];
  damageTotal: number;
  profit: number;
}

/** Tracks protected damage as it happens, then grades the job. */
export class JobTracker {
  fenceVoxels = 0;
  fenceCost = 0;
  carVoxels = 0;
  carCost = 0;

  constructor(readonly spec: JobSpec) {}

  charge(tag: number, cost: number): void {
    if (tag === Tag.Fence) {
      this.fenceVoxels++;
      this.fenceCost += cost;
    } else if (tag === Tag.Car) {
      this.carVoxels++;
      this.carCost += cost;
    }
  }

  get damageTotal(): number {
    return this.fenceCost + this.carCost;
  }

  grade(demolished: number, elapsed: number): JobResult {
    const s = this.spec;
    const demolishPoints = Math.round(Math.min(50, (50 * demolished) / 0.95));
    const carePoints = Math.max(0, 40 - Math.floor(this.damageTotal / 20));
    const timePoints = elapsed <= s.timeLimit ? 10 : 0;
    const total = demolishPoints + carePoints + timePoints;
    const damage: DamageLine[] = [];
    if (this.fenceVoxels) damage.push({ label: 'Fence repairs', voxels: this.fenceVoxels, cost: this.fenceCost });
    if (this.carVoxels) damage.push({ label: 'Car repairs', voxels: this.carVoxels, cost: this.carCost });
    return {
      demolished,
      demolishPoints,
      carePoints,
      timePoints,
      total,
      letter: letterFor(total),
      elapsed,
      fee: s.fee,
      supplies: s.supplies,
      damage,
      damageTotal: this.damageTotal,
      profit: s.fee - s.supplies - this.damageTotal,
    };
  }
}

export function letterFor(total: number): string {
  if (total >= 95) return 'S';
  if (total >= 85) return 'A';
  if (total >= 70) return 'B';
  if (total >= 55) return 'C';
  if (total >= 40) return 'D';
  return 'F';
}
