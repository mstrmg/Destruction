import { MeshPhysicalMaterial } from 'three';

/**
 * One physically based material for every opaque voxel. Roughness, metalness and
 * clearcoat come from a per-vertex `pbr` attribute, so painted car panels, chrome,
 * timber and concrete all share a single draw call per chunk.
 */
export function createVoxelMaterial(): MeshPhysicalMaterial {
  const mat = new MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 1,
    metalness: 1,
    clearcoat: 1, // enables the clearcoat code path; the per-vertex value scales it
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.0,
  });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 pbr;\nvarying vec3 vPbr;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = pbr;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPbr;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vPbr.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vPbr.y;')
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat = vPbr.z;\n#endif',
      );
  };
  mat.customProgramCacheKey = () => 'voxel-pbr-v1';
  return mat;
}

export function createGlassMaterial(): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    vertexColors: true,
    color: 0x8fa6b0,
    roughness: 0.02,
    metalness: 0,
    transparent: true,
    opacity: 0.42,
    envMapIntensity: 2.6,
    specularIntensity: 1,
    depthWrite: false,
  });
}
