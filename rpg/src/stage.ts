import {
  ACESFilmicToneMapping,
  CanvasTexture,
  Color,
  DirectionalLight,
  Fog,
  HalfFloatType,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { Water } from 'three/addons/objects/Water.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SEA } from './world';

export type Quality = 'high' | 'low';

const SHADOW_EXTENT = { high: 34, low: 24 };

/** One end of the island's mood: gloom (no beacons lit) or clear (all three lit). */
interface Mood {
  elevation: number;
  azimuth: number;
  sun: Color;
  sunI: number;
  turbidity: number;
  rayleigh: number;
  mie: number;
  fog: Color;
  fogNear: number;
  fogFar: number;
  hemiSky: Color;
  hemiGround: Color;
  hemiI: number;
  env: number;
  exposure: number;
  water: Color;
}

const GLOOM: Mood = {
  elevation: 5,
  azimuth: 200,
  sun: new Color(0xff9a6a),
  sunI: 2.1,
  turbidity: 6,
  rayleigh: 3.0,
  mie: 0.007,
  fog: new Color(0x4a3a5e),
  fogNear: 18,
  fogFar: 115,
  hemiSky: new Color(0x8070b8),
  hemiGround: new Color(0x2a2030),
  hemiI: 1.35,
  env: 1.0,
  exposure: 1.05,
  water: new Color(0x10202e),
};

const CLEAR: Mood = {
  elevation: 34,
  azimuth: 150,
  sun: new Color(0xffe6c4),
  sunI: 3.0,
  turbidity: 3.5,
  rayleigh: 1.3,
  mie: 0.004,
  fog: new Color(0xb4c8d6),
  fogNear: 45,
  fogFar: 230,
  hemiSky: new Color(0xbcd3ff),
  hemiGround: new Color(0x5a4a32),
  hemiI: 0.3,
  env: 0.85,
  exposure: 0.66,
  water: new Color(0x1a4a5a),
};

/** Renderer, camera, sky, sun, sea and post-processing. */
export class Stage {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly sun: DirectionalLight;
  readonly sunDir = new Vector3();
  private sky: Sky;
  private hemi: HemisphereLight;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private water: Water | null = null;
  private simpleWater: Mesh;
  private pmrem: PMREMGenerator;
  private envTex: Texture | null = null;
  private fog: Fog;
  quality: Quality = 'high';
  /** 0 = deep gloom, 1 = clear sky. */
  private mood = -1;

  constructor(container: HTMLElement) {
    const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;
    this.pmrem = new PMREMGenerator(renderer);

    this.camera = new PerspectiveCamera(74, window.innerWidth / window.innerHeight, 0.05, 700);

    const sky = new Sky();
    sky.scale.setScalar(500);
    patchSky(sky);
    this.scene.add(sky);
    this.sky = sky;

    this.fog = new Fog(0xffffff, 50, 200);
    this.scene.fog = this.fog;

    const sun = new DirectionalLight(0xffffff, 3);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -SHADOW_EXTENT.high;
    sc.right = sc.top = SHADOW_EXTENT.high;
    sc.near = 1;
    sc.far = 200;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun, sun.target);
    this.sun = sun;

    this.hemi = new HemisphereLight(0xffffff, 0x000000, 0.3);
    this.scene.add(this.hemi);

    // The sea: a cheap shiny plane on phones, real planar reflections on high.
    const waterNormals = makeWaterNormals();
    this.simpleWater = new Mesh(
      new PlaneGeometry(900, 900),
      new MeshStandardMaterial({ color: 0x1a4a5a, roughness: 0.06, metalness: 0.1, normalMap: waterNormals, transparent: true, opacity: 0.9 }),
    );
    (this.simpleWater.material as MeshStandardMaterial).normalMap!.repeat.set(90, 90);
    this.simpleWater.rotation.x = -Math.PI / 2;
    this.simpleWater.position.y = SEA;
    this.scene.add(this.simpleWater);
    this.water = new Water(new PlaneGeometry(900, 900), {
      textureWidth: 512,
      textureHeight: 512,
      waterNormals,
      sunDirection: this.sunDir,
      sunColor: 0xffffff,
      waterColor: 0x1a4a5a,
      distortionScale: 2.2,
      fog: true,
    });
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.y = SEA;
    this.water.material.uniforms.size.value = 4;
    this.scene.add(this.water);

    // Post: multisampled HDR target → gentle bloom on lanterns, flames and crystals → tone map.
    const size = renderer.getDrawingBufferSize(new Vector2());
    const rt = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(size.x / 2, size.y / 2), 0.5, 0.5, 1.6);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.setMood(0);
    window.addEventListener('resize', () => this.resize());
  }

  /** Blend the sky, sun and fog between gloom (0) and clear (1). */
  setMood(t: number): void {
    t = MathUtils.clamp(t, 0, 1);
    if (Math.abs(t - this.mood) < 1e-4) return;
    const envStep = Math.round(t * 8) !== Math.round(this.mood * 8) || this.mood < 0;
    this.mood = t;
    const L = (a: number, b: number) => a + (b - a) * t;
    const elevation = L(GLOOM.elevation, CLEAR.elevation);
    const azimuth = L(GLOOM.azimuth, CLEAR.azimuth);
    this.sunDir.setFromSphericalCoords(1, MathUtils.degToRad(90 - elevation), MathUtils.degToRad(azimuth));
    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir);
    u.turbidity.value = L(GLOOM.turbidity, CLEAR.turbidity);
    u.rayleigh.value = L(GLOOM.rayleigh, CLEAR.rayleigh);
    u.mieCoefficient.value = L(GLOOM.mie, CLEAR.mie);
    this.sun.color.copy(GLOOM.sun).lerp(CLEAR.sun, t);
    this.sun.intensity = L(GLOOM.sunI, CLEAR.sunI);
    this.fog.color.copy(GLOOM.fog).lerp(CLEAR.fog, t);
    this.fog.near = L(GLOOM.fogNear, CLEAR.fogNear);
    this.fog.far = L(GLOOM.fogFar, CLEAR.fogFar);
    this.hemi.color.copy(GLOOM.hemiSky).lerp(CLEAR.hemiSky, t);
    this.hemi.groundColor.copy(GLOOM.hemiGround).lerp(CLEAR.hemiGround, t);
    this.hemi.intensity = L(GLOOM.hemiI, CLEAR.hemiI);
    this.renderer.toneMappingExposure = L(GLOOM.exposure, CLEAR.exposure);
    const wc = GLOOM.water.clone().lerp(CLEAR.water, t);
    (this.simpleWater.material as MeshStandardMaterial).color.copy(wc);
    if (this.water) {
      this.water.material.uniforms.waterColor.value.copy(wc);
      this.water.material.uniforms.sunColor.value.copy(this.sun.color).multiplyScalar(0.6 + t * 0.4);
    }
    this.scene.environmentIntensity = L(GLOOM.env, CLEAR.env);
    u.skyTint.value.copy(this.fog.color);
    u.tintAmt.value = L(0.92, 0.4);
    u.dim.value = L(0.3, 1);
    if (u.cloudCoverage) u.cloudCoverage.value = L(0.8, 0.32);
    if (u.cloudDensity) u.cloudDensity.value = L(0.8, 0.45);
    // Gloom tints the sky itself violet near the horizon via the fog colour on the sky dome.
    if (envStep) this.rebuildEnv();
  }

  /** Image-based light from the current sky, so metal and crystals reflect it. */
  private rebuildEnv(): void {
    const envScene = new Scene();
    const s = new Sky();
    s.scale.setScalar(450);
    patchSky(s);
    const u = this.sky.material.uniforms;
    for (const k of Object.keys(u)) {
      const v = u[k].value;
      s.material.uniforms[k].value = v?.clone ? v.clone() : v;
    }
    if (s.material.uniforms.showSunDisc) s.material.uniforms.showSunDisc.value = 0;
    envScene.add(s);
    const ground = new Mesh(new PlaneGeometry(2000, 2000), new MeshStandardMaterial({ color: 0x3a4a2a, emissive: 0x1c2214 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -1;
    envScene.add(ground);
    const rt = this.pmrem.fromScene(envScene, 0.02);
    this.envTex?.dispose();
    this.envTex = rt.texture;
    this.scene.environment = rt.texture;
    s.geometry.dispose();
    s.material.dispose();
    ground.geometry.dispose();
  }

  private lightRight = new Vector3();
  private lightUp = new Vector3();
  private focus = new Vector3();

  /** Keep the shadow box on the player, snapped to texels so edges don't crawl. */
  followShadow(p: Vector3): void {
    const ext = SHADOW_EXTENT[this.quality];
    const texel = (2 * ext) / this.sun.shadow.mapSize.x;
    const dir = this.sunDir;
    this.lightRight.set(0, 1, 0).cross(dir).normalize();
    this.lightUp.copy(dir).cross(this.lightRight).normalize();
    const r = Math.round(p.dot(this.lightRight) / texel) * texel;
    const up = Math.round(p.dot(this.lightUp) / texel) * texel;
    const f = p.dot(dir);
    const c = this.focus.copy(this.lightRight).multiplyScalar(r).addScaledVector(this.lightUp, up).addScaledVector(dir, f);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(dir, 90);
    this.sun.target.updateMatrixWorld();
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const hi = q === 'high';
    this.bloom.enabled = true;
    this.bloom.strength = hi ? 0.45 : 0.3;
    this.renderer.setPixelRatio(hi ? Math.min(window.devicePixelRatio, 1.5) : Math.min(window.devicePixelRatio, 1));
    const m = hi ? 2048 : 1024;
    this.sun.shadow.mapSize.set(m, m);
    const sc = this.sun.shadow.camera;
    const ext = SHADOW_EXTENT[q];
    sc.left = sc.bottom = -ext;
    sc.right = sc.top = ext;
    sc.updateProjectionMatrix();
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    if (this.water) this.water.visible = hi;
    this.simpleWater.visible = !hi;
    this.resize();
  }

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    const size = this.renderer.getDrawingBufferSize(new Vector2());
    this.composer.setPixelRatio(1);
    this.composer.setSize(size.x, size.y);
  }

  update(dt: number, time: number): void {
    if (this.water?.visible) this.water.material.uniforms.time.value = time * 0.6;
    const nm = (this.simpleWater.material as MeshStandardMaterial).normalMap!;
    nm.offset.x += dt * 0.004;
    nm.offset.y += dt * 0.0025;
  }

  render(): void {
    this.composer.render();
  }
}

/**
 * Sky tweaks: cap the sun disc so bloom doesn't wash the view out, and let the horizon fade
 * into the fog colour (and the whole dome dim) so the gloom reads as one murky dusk.
 */
function patchSky(sky: Sky): void {
  const m = sky.material;
  m.uniforms.skyTint = { value: new Color(0x4a3a5e) };
  m.uniforms.tintAmt = { value: 0.9 };
  m.uniforms.dim = { value: 0.3 };
  m.fragmentShader = m.fragmentShader
    .replace('uniform float showSunDisc;', 'uniform float showSunDisc;\nuniform vec3 skyTint;\nuniform float tintAmt;\nuniform float dim;')
    .replace(
      'vec3 sundiscColor = ( 760.0 * sundisc ) * min( vSunE * Fex, 80.0 );',
      'vec3 sundiscColor = min( ( 760.0 * sundisc ) * min( vSunE * Fex, 80.0 ), vec3( 20.0 ) );',
    )
    .replace('vec3 texColor = ( Lin + L0 ) * 0.04 + sundiscColor', 'vec3 texColor = min( ( Lin + L0 ) * 0.04, vec3( 2.5 ) ) + sundiscColor')
    .replace(
      'gl_FragColor = vec4( texColor, 1.0 );',
      'float hz = 1.0 - smoothstep( -0.04, 0.32, direction.y );\n\t\t\tvec3 skyC = mix( texColor * dim, skyTint, hz * tintAmt );\n\t\t\tgl_FragColor = vec4( skyC, 1.0 );',
    );
  m.uniforms.mieDirectionalG.value = 0.82;
}

/** A tiling ripple normal map drawn from a few overlapping waves. */
function makeWaterNormals(): CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const img = g.createImageData(S, S);
  const waves: [number, number, number, number][] = [];
  for (let n = 0; n < 9; n++) {
    const kx = Math.round(Math.cos(n * 2.4) * (2 + n));
    const ky = Math.round(Math.sin(n * 2.4) * (2 + n));
    waves.push([kx, ky, 1 / (1 + n * 0.6), n * 1.7]);
  }
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let dx = 0;
      let dy = 0;
      for (const [kx, ky, a, ph] of waves) {
        const p = ((kx * x + ky * y) / S) * Math.PI * 2 + ph;
        const d = Math.cos(p) * a;
        dx += d * kx;
        dy += d * ky;
      }
      const nx = -dx * 0.05;
      const ny = -dy * 0.05;
      const l = Math.hypot(nx, ny, 1);
      const o = (y * S + x) * 4;
      img.data[o] = ((nx / l) * 0.5 + 0.5) * 255;
      img.data[o + 1] = ((ny / l) * 0.5 + 0.5) * 255;
      img.data[o + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}
