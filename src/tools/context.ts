import { PerspectiveCamera, Scene, Vector3 } from 'three';
import type { Physics, RAPIER } from '../sim/physics';
import type { Destruction, Cause } from '../sim/destruction';
import type { Player } from '../player/player';
import type { Audio } from '../fx/audio';
import type { Debris, Dust } from '../fx/particles';
import type { Hud } from '../ui/hud';

/** What tools can reach in the game. */
export interface ToolContext {
  physics: Physics;
  sites: Destruction[];
  scene: Scene;
  camera: PerspectiveCamera;
  player: Player;
  audio: Audio;
  dust: Dust;
  debris: Debris;
  hud: Hud;
  /** Overlay element tool sprites draw into. */
  overlay: HTMLElement;
  /** Add camera shake (0..1). */
  shake(amount: number): void;
  /** Damage every site's standing voxels within a sphere. Returns voxels broken. */
  damageSphere(p: Vector3, radius: number, amount: number, cause: Cause): number;
  /** Ray from the camera, ignoring the player (and the given collider). */
  aim(reach: number, exclude?: RAPIER.Collider): { point: Vector3; normal: Vector3; collider: RAPIER.Collider; dir: Vector3 } | null;
}

export type Rating = 'good' | 'ok' | 'poor';

export interface Tool {
  readonly id: string;
  /** Shown on the tool bar. */
  readonly label: string;
  /** Text on the touch action button. */
  readonly action: string;
  /** Second touch button (e.g. detonate), if any. */
  readonly action2?: string;
  /** Keyboard / mouse hint line while active. */
  readonly hint: string;
  /** Damage multiplier from upgrades and wear (1 = new, stock). */
  power: number;
  select(): void;
  deselect(): void;
  /** Called every frame whether active or not. */
  update(dt: number, active: boolean): void;
  /** Called every fixed physics step. */
  fixedUpdate?(dt: number): void;
  press(): void;
  release(): void;
  secondary?(): void;
  /** Charge ring on the crosshair, 0..1. */
  charge?(): number;
  /** How well this tool works on a material (for the aim readout); null = not applicable. */
  rating?(mat: number): Rating | null;
  /** Status line for the HUD (e.g. "Charges 3/12"). */
  status?(): string;
}
