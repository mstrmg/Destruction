import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  NormalBlending,
  Object3D,
  Points,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three';
import { matColor, matDef } from '../voxel/materials';
import { VoxelGrid } from '../voxel/grid';

const MAX_DEBRIS = 2500;
const MAX_DUST = 1500;

/**
 * Short-lived voxel crumbs. They carry no game weight; they just bounce off the ground
 * and the standing voxels, then shrink away.
 */
export class Debris {
  readonly mesh: InstancedMesh;
  private pos = new Float32Array(MAX_DEBRIS * 3);
  private vel = new Float32Array(MAX_DEBRIS * 3);
  private rot = new Float32Array(MAX_DEBRIS * 4);
  private spin = new Float32Array(MAX_DEBRIS * 3);
  private size = new Float32Array(MAX_DEBRIS);
  private life = new Float32Array(MAX_DEBRIS);
  private next = 0;
  private m = new Matrix4();
  private q = new Quaternion();
  private dq = new Quaternion();
  private v = new Vector3();
  private s = new Vector3();
  private col = new Color();
  live = 0;

  constructor(
    parent: Object3D,
    private solidAt: (x: number, y: number, z: number) => boolean,
  ) {
    const geo = new BoxGeometry(1, 1, 1);
    const mat = new MeshStandardMaterial({ roughness: 0.85, metalness: 0.1 });
    this.mesh = new InstancedMesh(geo, mat, MAX_DEBRIS);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = MAX_DEBRIS;
    this.m.makeScale(0, 0, 0);
    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.mesh.setMatrixAt(i, this.m);
      this.mesh.setColorAt(i, this.col.set(0xffffff));
    }
    parent.add(this.mesh);
  }

  spawn(p: Vector3, mat: number, base?: Vector3, burst = 1.6): void {
    const pieces = mat === 4 ? 3 : 2; // glass shatters into more bits
    for (let k = 0; k < pieces; k++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX_DEBRIS;
      const o = i * 3;
      this.pos[o] = p.x + (Math.random() - 0.5) * 0.06;
      this.pos[o + 1] = p.y + (Math.random() - 0.5) * 0.06;
      this.pos[o + 2] = p.z + (Math.random() - 0.5) * 0.06;
      this.vel[o] = (base?.x ?? 0) + (Math.random() - 0.5) * burst;
      this.vel[o + 1] = (base?.y ?? 0) + Math.random() * burst;
      this.vel[o + 2] = (base?.z ?? 0) + (Math.random() - 0.5) * burst;
      this.spin[o] = (Math.random() - 0.5) * 12;
      this.spin[o + 1] = (Math.random() - 0.5) * 12;
      this.spin[o + 2] = (Math.random() - 0.5) * 12;
      this.rot.set([0, 0, 0, 1], i * 4);
      this.size[i] = (mat === 4 ? 0.025 : 0.035) + Math.random() * 0.04;
      this.life[i] = 1.6 + Math.random() * 1.8;
      const c = matColor(mat);
      const j = 1 + (Math.random() - 0.5) * 2 * Math.max(0.08, matDef(mat).noise);
      this.mesh.setColorAt(i, this.col.setRGB(c.r * j, c.g * j, c.b * j));
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number): void {
    let live = 0;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const o = i * 3;
      if (this.life[i] <= 0) {
        this.m.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(i, this.m);
        continue;
      }
      live++;
      this.vel[o + 1] -= 9.81 * dt;
      let nx = this.pos[o] + this.vel[o] * dt;
      let ny = this.pos[o + 1] + this.vel[o + 1] * dt;
      let nz = this.pos[o + 2] + this.vel[o + 2] * dt;
      const half = this.size[i] / 2;
      let bounced = false;
      if (ny - half < 0) {
        ny = half;
        bounced = true;
      } else if (this.solidAt(nx, ny - half, nz)) {
        // Landed on standing voxels: settle on top of the cell.
        if (!this.solidAt(this.pos[o], this.pos[o + 1] - half, this.pos[o + 2])) {
          ny = this.pos[o + 1];
          bounced = true;
        } else {
          nx = this.pos[o];
          nz = this.pos[o + 2];
          this.vel[o] *= -0.3;
          this.vel[o + 2] *= -0.3;
        }
      }
      if (bounced) {
        this.vel[o + 1] = Math.abs(this.vel[o + 1]) * 0.25;
        this.vel[o] *= 0.55;
        this.vel[o + 2] *= 0.55;
        this.spin[o] *= 0.6;
        this.spin[o + 1] *= 0.6;
        this.spin[o + 2] *= 0.6;
      }
      this.pos[o] = nx;
      this.pos[o + 1] = ny;
      this.pos[o + 2] = nz;
      this.q.fromArray(this.rot, i * 4);
      this.v.set(this.spin[o], this.spin[o + 1], this.spin[o + 2]);
      const ang = this.v.length() * dt;
      if (ang > 1e-5) {
        this.dq.setFromAxisAngle(this.v.normalize(), ang);
        this.q.premultiply(this.dq);
        this.q.toArray(this.rot, i * 4);
      }
      const sc = this.size[i] * Math.min(1, this.life[i] / 0.4);
      this.s.set(sc, sc, sc);
      this.v.set(nx, ny, nz);
      this.m.compose(this.v, this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.live = live;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Soft dust puffs that billow, drift and fade. */
export class Dust {
  readonly points: Points;
  private pos: Float32Array;
  private vel = new Float32Array(MAX_DUST * 3);
  private life = new Float32Array(MAX_DUST);
  private maxLife = new Float32Array(MAX_DUST);
  /** Air drag per particle (1/s): clouds roll out fast and slow down. */
  private drag = new Float32Array(MAX_DUST);
  private size: Float32Array;
  private alpha: Float32Array;
  private tint: Float32Array;
  private next = 0;

  constructor(parent: Object3D) {
    const geo = new BufferGeometry();
    this.pos = new Float32Array(MAX_DUST * 3);
    this.size = new Float32Array(MAX_DUST);
    this.alpha = new Float32Array(MAX_DUST);
    this.tint = new Float32Array(MAX_DUST * 3);
    geo.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    geo.setAttribute('size', new BufferAttribute(this.size, 1).setUsage(DynamicDrawUsage));
    geo.setAttribute('alpha', new BufferAttribute(this.alpha, 1).setUsage(DynamicDrawUsage));
    geo.setAttribute('tint', new BufferAttribute(this.tint, 3).setUsage(DynamicDrawUsage));
    const mat = new ShaderMaterial({
      uniforms: { map: { value: puffTexture() }, scale: { value: window.innerHeight * 0.5 } },
      vertexShader: /* glsl */ `
        attribute float size; attribute float alpha; attribute vec3 tint;
        varying float vA; varying vec3 vT;
        uniform float scale;
        void main() {
          vA = alpha; vT = tint;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map; varying float vA; varying vec3 vT;
        void main() {
          float a = texture2D(map, gl_PointCoord).a * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vT, a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
    });
    this.points = new Points(geo, mat);
    this.points.frustumCulled = false;
    parent.add(this.points);
  }

  puff(p: Vector3, tint: Color, count = 2, spread = 0.15, sizeBase = 0.5): void {
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX_DUST;
      const o = i * 3;
      this.pos[o] = p.x + (Math.random() - 0.5) * spread;
      this.pos[o + 1] = p.y + (Math.random() - 0.5) * spread;
      this.pos[o + 2] = p.z + (Math.random() - 0.5) * spread;
      this.vel[o] = (Math.random() - 0.5) * 0.6;
      this.vel[o + 1] = Math.random() * 0.35;
      this.vel[o + 2] = (Math.random() - 0.5) * 0.6;
      const life = 1.8 + Math.random() * 2.2;
      this.drag[i] = 0;
      this.life[i] = life;
      this.maxLife[i] = life;
      this.size[i] = sizeBase * (0.6 + Math.random() * 0.8);
      // Dust is the material's colour, lightened and desaturated, lit as if by the sun.
      this.tint[o] = tint.r * 0.55 + 0.32;
      this.tint[o + 1] = tint.g * 0.55 + 0.3;
      this.tint[o + 2] = tint.b * 0.55 + 0.27;
    }
  }

  /**
   * A heavy landing: a low ring of dust rolling out along the ground from `p`, thick at
   * first and slowly thinning. `strength` 0..1.
   */
  cloud(p: Vector3, tint: Color, strength: number): void {
    const count = Math.round(14 + 46 * strength);
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX_DUST;
      const o = i * 3;
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.8;
      const speed = (1.2 + Math.random() * 2.8) * (0.6 + strength);
      this.pos[o] = p.x + Math.cos(a) * r;
      this.pos[o + 1] = Math.max(0.15, p.y * 0.3) + Math.random() * 0.4;
      this.pos[o + 2] = p.z + Math.sin(a) * r;
      this.vel[o] = Math.cos(a) * speed;
      this.vel[o + 1] = 0.15 + Math.random() * 0.5;
      this.vel[o + 2] = Math.sin(a) * speed;
      this.drag[i] = 1.4;
      const life = 3 + Math.random() * 3.5;
      this.life[i] = life;
      this.maxLife[i] = life;
      this.size[i] = (0.9 + Math.random() * 1.4) * (0.7 + 0.6 * strength);
      this.tint[o] = tint.r * 0.45 + 0.36;
      this.tint[o + 1] = tint.g * 0.45 + 0.34;
      this.tint[o + 2] = tint.b * 0.45 + 0.31;
    }
  }

  update(dt: number): void {
    for (let i = 0; i < MAX_DUST; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const o = i * 3;
      if (this.drag[i] > 0) {
        const k = Math.max(0, 1 - this.drag[i] * dt);
        this.vel[o] *= k;
        this.vel[o + 1] *= k;
        this.vel[o + 2] *= k;
        this.size[i] += dt * 0.25; // billows as it spreads
      }
      this.pos[o] += this.vel[o] * dt + 0.08 * dt; // light breeze
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
      this.vel[o] *= 1 - 0.8 * dt;
      this.vel[o + 1] = this.vel[o + 1] * (1 - 0.8 * dt) + 0.02 * dt;
      this.vel[o + 2] *= 1 - 0.8 * dt;
      this.size[i] += dt * 0.35;
      const t = this.life[i] / this.maxLife[i];
      this.alpha[i] = Math.max(0, Math.min(1, (1 - t) * 6)) * t * 0.55;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.size.needsUpdate = true;
    g.attributes.alpha.needsUpdate = true;
    g.attributes.tint.needsUpdate = true;
  }
}

function puffTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

/** Helper for debris collisions against a voxel grid placed at `origin`. */
export function gridSolidTester(grid: VoxelGrid, origin: Vector3, voxel: number): (x: number, y: number, z: number) => boolean {
  return (x, y, z) => grid.get(Math.floor((x - origin.x) / voxel), Math.floor((y - origin.y) / voxel), Math.floor((z - origin.z) / voxel)) !== 0;
}

const MAX_SPARKS = 400;

/** Bright, fast, short-lived sparks (saws and torches), drawn as additive streak points. */
export class Sparks {
  readonly points: Points;
  private pos = new Float32Array(MAX_SPARKS * 3);
  private vel = new Float32Array(MAX_SPARKS * 3);
  private life = new Float32Array(MAX_SPARKS);
  private alpha = new Float32Array(MAX_SPARKS);
  private next = 0;

  constructor(parent: Object3D) {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    geo.setAttribute('alpha', new BufferAttribute(this.alpha, 1).setUsage(DynamicDrawUsage));
    const mat = new ShaderMaterial({
      uniforms: { scale: { value: window.innerHeight * 0.5 } },
      vertexShader: /* glsl */ `
        attribute float alpha; varying float vA; uniform float scale;
        void main() {
          vA = alpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = max(1.5, 0.035 * scale / -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float a = smoothstep(0.5, 0.0, length(d)) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vec3(1.0, 0.62, 0.22) * (1.5 + vA * 2.0), a);
        }`,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    this.points = new Points(geo, mat);
    this.points.frustumCulled = false;
    parent.add(this.points);
  }

  /** Spray `count` sparks from `p`, mostly along `dir` (unit), at `speed` m/s. */
  spray(p: Vector3, dir: Vector3, count: number, speed = 5): void {
    for (let k = 0; k < count; k++) {
      const i = this.next;
      this.next = (this.next + 1) % MAX_SPARKS;
      const o = i * 3;
      this.pos[o] = p.x;
      this.pos[o + 1] = p.y;
      this.pos[o + 2] = p.z;
      const s = speed * (0.4 + Math.random() * 0.8);
      this.vel[o] = (dir.x + (Math.random() - 0.5) * 0.9) * s;
      this.vel[o + 1] = (dir.y + (Math.random() - 0.5) * 0.9) * s;
      this.vel[o + 2] = (dir.z + (Math.random() - 0.5) * 0.9) * s;
      this.life[i] = 0.25 + Math.random() * 0.45;
    }
  }

  update(dt: number): void {
    for (let i = 0; i < MAX_SPARKS; i++) {
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const o = i * 3;
      this.vel[o + 1] -= 9.8 * dt;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
      if (this.pos[o + 1] < 0.02) {
        this.pos[o + 1] = 0.02;
        this.vel[o + 1] *= -0.3;
        this.vel[o] *= 0.5;
        this.vel[o + 2] *= 0.5;
      }
      this.alpha[i] = Math.min(1, this.life[i] * 4);
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.alpha.needsUpdate = true;
  }
}
