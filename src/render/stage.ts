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
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

export type Quality = 'high' | 'low';

/** Renderer, camera, sky, sun and post-processing. */
export class Stage {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly sun: DirectionalLight;
  readonly sunDir = new Vector3();
  private composer: EffectComposer;
  private gtao: GTAOPass;
  private bloom: UnrealBloomPass;
  quality: Quality = 'high';

  constructor(container: HTMLElement) {
    const renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.72;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this.camera = new PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.03, 600);

    // Late-afternoon sun: low enough for long shadows across the lot.
    const elevation = 28;
    const azimuth = 60;
    const phi = MathUtils.degToRad(90 - elevation);
    const theta = MathUtils.degToRad(azimuth);
    this.sunDir.setFromSphericalCoords(1, phi, theta);

    const sky = new Sky();
    sky.scale.setScalar(450);
    const u = sky.material.uniforms;
    u.turbidity.value = 4;
    u.rayleigh.value = 1.4;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.82;
    u.sunPosition.value.copy(this.sunDir);
    if (u.cloudCoverage) u.cloudCoverage.value = 0.35;
    this.scene.add(sky);

    // Image-based lighting from the same sky, so metal and glass reflect it.
    const pmrem = new PMREMGenerator(renderer);
    const envScene = new Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(450);
    for (const k of Object.keys(u)) envSky.material.uniforms[k].value = u[k].value;
    // The sun's disc is direct light (with shadows); keep it out of the ambient sky light.
    if (envSky.material.uniforms.showSunDisc) envSky.material.uniforms.showSunDisc.value = 0;
    envScene.add(envSky);
    // A ground-coloured lower hemisphere stops metal from reflecting a bright sky below the horizon.
    const envGround = new Mesh(new PlaneGeometry(2000, 2000), new MeshStandardMaterial({ color: 0x4a5a35, emissive: 0x2c3320 }));
    envGround.rotation.x = -Math.PI / 2;
    envGround.position.y = -1;
    envScene.add(envGround);
    this.scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.scene.fog = new Fog(new Color(0xb9c6cf), 70, 260);

    const sun = new DirectionalLight(0xffe2bf, 3.1);
    sun.position.copy(this.sunDir).multiplyScalar(40);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    const sc = sun.shadow.camera;
    sc.left = -18;
    sc.right = 18;
    sc.top = 18;
    sc.bottom = -18;
    sc.near = 1;
    sc.far = 100;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.025;
    sun.shadow.radius = 2.5;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sun = sun;

    this.scene.add(new HemisphereLight(0xbcd3ff, 0x5a4a32, 0.35));

    this.addGround();

    // Post-processing: multisampled HDR target → ambient occlusion → gentle bloom → tone map.
    const size = renderer.getDrawingBufferSize(new Vector2());
    const rt = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtao = new GTAOPass(this.scene, this.camera, size.x, size.y);
    this.gtao.blendIntensity = 0.85;
    this.gtao.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1.5, thickness: 1, scale: 1, samples: 12 });
    this.composer.addPass(this.gtao);
    this.bloom = new UnrealBloomPass(new Vector2(size.x, size.y), 0.22, 0.35, 6.0);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    window.addEventListener('resize', () => this.resize());
  }

  private addGround(): void {
    // Large outer grass field.
    const grassTex = makeGrassTexture(512, false);
    grassTex.wrapS = grassTex.wrapT = RepeatWrapping;
    grassTex.repeat.set(60, 60);
    const outer = new Mesh(
      new PlaneGeometry(600, 600),
      new MeshStandardMaterial({ map: grassTex, roughness: 0.95, metalness: 0 }),
    );
    outer.rotation.x = -Math.PI / 2;
    outer.position.y = -0.02;
    outer.receiveShadow = true;
    this.scene.add(outer);

    // Detailed 40 m patch around the lot: worn dirt yard and a gravel driveway.
    const lotTex = makeGrassTexture(2048, true);
    const lot = new Mesh(
      new PlaneGeometry(40, 40),
      new MeshStandardMaterial({ map: lotTex, roughness: 0.93, metalness: 0 }),
    );
    lot.rotation.x = -Math.PI / 2;
    lot.position.y = 0;
    lot.receiveShadow = true;
    this.scene.add(lot);
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.gtao.enabled = q === 'high';
    this.bloom.enabled = q === 'high';
    this.renderer.setPixelRatio(q === 'high' ? Math.min(window.devicePixelRatio, 1.5) : 1);
    this.sun.shadow.mapSize.set(q === 'high' ? 4096 : 2048, q === 'high' ? 4096 : 2048);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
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

  render(): void {
    this.composer.render();
  }
}

/**
 * Procedural ground texture. When `lot` is true the centre gets a dirt yard (the 24 m
 * demolition lot) and a gravel pad where the car is parked.
 */
function makeGrassTexture(size: number, lot: boolean): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const d = img.data;
  const rnd = mulberry(lot ? 7 : 3);
  // Low-frequency value noise for patchiness.
  const cells = 24;
  const lowN: number[] = [];
  for (let i = 0; i < (cells + 1) * (cells + 1); i++) lowN.push(rnd());
  const low = (u: number, v: number) => {
    const x = u * cells,
      y = v * cells;
    const xi = Math.floor(x),
      yi = Math.floor(y);
    const fx = x - xi,
      fy = y - yi;
    const at = (a: number, b: number) => lowN[(b % (cells + 1)) * (cells + 1) + (a % (cells + 1))];
    const sx = fx * fx * (3 - 2 * fx),
      sy = fy * fy * (3 - 2 * fy);
    return (at(xi, yi) * (1 - sx) + at(xi + 1, yi) * sx) * (1 - sy) + (at(xi, yi + 1) * (1 - sx) + at(xi + 1, yi + 1) * sx) * sy;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size;
      const n = low(u, v);
      const fine = rnd();
      // Grass colour
      let r = 70 + n * 30 + fine * 22;
      let gg = 96 + n * 34 + fine * 26;
      let b = 44 + n * 10 + fine * 12;
      if (lot) {
        // World metres from the patch centre (patch is 40 m wide).
        const wx = (u - 0.5) * 40;
        const wz = (v - 0.5) * 40;
        // Dirt yard: rounded rectangle, ragged edge.
        const edge = Math.max(Math.abs(wx) - 9.5, Math.abs(wz) - 8.5) + (n - 0.5) * 2.2;
        const dirt = MathUtils.clamp(0.5 - edge * 0.8, 0, 1);
        const dr = 112 + n * 26 + fine * 30,
          dg = 94 + n * 20 + fine * 24,
          db = 70 + n * 14 + fine * 18;
        r = r * (1 - dirt) + dr * dirt;
        gg = gg * (1 - dirt) + dg * dirt;
        b = b * (1 - dirt) + db * dirt;
        // Gravel driveway under the car, running off the lot.
        const inDrive = wx > -3 && wx < 2.8 && wz > 1.0 && wz < 19;
        if (inDrive) {
          const grit = fine > 0.6 ? 1.25 : fine < 0.15 ? 0.7 : 1;
          const gv = (128 + n * 20) * grit;
          r = gv;
          gg = gv * 0.97;
          b = gv * 0.92;
        }
      }
      const o = (y * size + x) * 4;
      d[o] = r;
      d[o + 1] = gg;
      d[o + 2] = b;
      d[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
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
