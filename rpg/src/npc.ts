import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
import { Flame } from './fx';

export interface NpcLook {
  robe: number;
  trim: number;
  skin: number;
  hair: number;
  hat?: number;
}

const mat = (c: number, rough = 0.8, metal = 0) => new MeshStandardMaterial({ color: c, roughness: rough, metalness: metal });

/** A blocky villager who turns to face you when you come near. */
export class Npc {
  readonly obj = new Group();
  readonly pos: Vector3;
  private head: Object3D;
  private facing: number;
  private t = Math.random() * 10;

  constructor(
    readonly name: string,
    x: number,
    y: number,
    z: number,
    facing: number,
    look: NpcLook,
    prop?: 'lantern-staff' | 'pack',
    flameTex?: import('three').CanvasTexture,
  ) {
    this.pos = new Vector3(x, y, z);
    this.facing = facing;
    const robe = mat(look.robe, 0.9);
    const trim = mat(look.trim, 0.6);
    const skin = mat(look.skin, 0.7);
    const hair = mat(look.hair, 0.9);
    const add = (geo: BoxGeometry, m: MeshStandardMaterial, px: number, py: number, pz: number, parent: Object3D = this.obj) => {
      const mesh = new Mesh(geo, m);
      mesh.position.set(px, py, pz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    add(new BoxGeometry(0.62, 1.0, 0.42), robe, 0, 0.5, 0);
    add(new BoxGeometry(0.66, 0.1, 0.46), trim, 0, 0.9, 0);
    add(new BoxGeometry(0.56, 0.42, 0.36), robe, 0, 1.2, 0);
    add(new BoxGeometry(0.18, 0.62, 0.2), robe, -0.38, 1.08, 0.02);
    add(new BoxGeometry(0.18, 0.62, 0.2), robe, 0.38, 1.08, 0.02);
    add(new BoxGeometry(0.14, 0.14, 0.14), skin, -0.38, 0.72, 0.04);
    add(new BoxGeometry(0.14, 0.14, 0.14), skin, 0.38, 0.72, 0.04);
    const head = new Group();
    head.position.y = 1.42;
    this.obj.add(head);
    this.head = head;
    add(new BoxGeometry(0.4, 0.4, 0.4), skin, 0, 0.2, 0, head);
    add(new BoxGeometry(0.44, 0.14, 0.44), hair, 0, 0.42, 0, head);
    add(new BoxGeometry(0.44, 0.3, 0.1), hair, 0, 0.26, -0.18, head);
    const eye = mat(0x1a1410, 0.4);
    add(new BoxGeometry(0.06, 0.06, 0.02), eye, -0.09, 0.22, 0.205, head);
    add(new BoxGeometry(0.06, 0.06, 0.02), eye, 0.09, 0.22, 0.205, head);
    if (look.hat !== undefined) {
      const hat = mat(look.hat, 0.85);
      add(new BoxGeometry(0.62, 0.06, 0.62), hat, 0, 0.5, 0, head);
      add(new BoxGeometry(0.36, 0.24, 0.36), hat, 0, 0.64, 0, head);
    }
    if (prop === 'lantern-staff') {
      add(new BoxGeometry(0.07, 1.9, 0.07), mat(0x5b3f27), 0.5, 0.95, 0.16);
      add(new BoxGeometry(0.18, 0.22, 0.18), mat(0x3b3936, 0.35, 0.9), 0.5, 1.98, 0.16);
      if (flameTex) {
        const f = new Flame(flameTex, 0.22, 0xffb060, 6);
        f.root.position.set(0.5, 1.92, 0.16);
        f.size = f.target = 1;
        this.obj.add(f.root);
        this.flame = f;
      }
    } else if (prop === 'pack') {
      add(new BoxGeometry(0.5, 0.6, 0.3), mat(0x6a4a2e), 0, 1.15, -0.35);
      add(new BoxGeometry(0.54, 0.08, 0.34), trim, 0, 1.32, -0.35);
    }
    this.obj.position.copy(this.pos);
    this.obj.rotation.y = facing;
  }

  flame: Flame | null = null;

  update(dt: number, time: number, player: Vector3): void {
    this.t += dt;
    const dx = player.x - this.pos.x;
    const dz = player.z - this.pos.z;
    const near = dx * dx + dz * dz < 36;
    const target = near ? Math.atan2(dx, dz) : this.facing;
    let d = target - this.obj.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.obj.rotation.y += d * Math.min(1, dt * 4);
    this.head.rotation.z = Math.sin(this.t * 0.8) * 0.04;
    this.head.position.y = 1.42 + Math.sin(this.t * 1.6) * 0.01;
    this.flame?.update(dt, time);
  }
}
