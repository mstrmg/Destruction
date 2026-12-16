import { MeshPhysicalMaterial } from 'three';
import { VOXEL } from '../voxel/grid';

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
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec3 pbr;\nattribute vec4 vox;\nvarying vec3 vPbr;\nvarying vec4 vVox;\nvarying vec3 vCell;',
      )
      .replace(
        '#include <begin_vertex>',
        // Cell coordinate inside the grid, nudged half a voxel inward from the face.
        '#include <begin_vertex>\nvPbr = pbr;\nvVox = vox;\nvCell = position / VOXEL - normal * 0.5;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vPbr;
varying vec4 vVox;
varying vec3 vCell;
// Same integer hash as hash3() in grid.ts.
float voxHash(ivec3 p) {
  uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u + uint(p.z) * 2147483647u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h ^= h >> 16u;
  return float(h) / 4294967296.0;
}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if (vVox.w != 0.0) {
  ivec3 w = ivec3(floor(vCell + 0.0001)) + ivec3(vVox.xyz);
  float amt = abs(vVox.w);
  float j = (voxHash(w) - 0.5) * 2.0 * amt;
  if (vVox.w < 0.0) j = j * 0.5 + (voxHash(ivec3(w.y >> 1, (w.x + w.z) >> 4, 7)) - 0.5) * 0.18;
  diffuseColor.rgb *= 1.0 + j;
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vPbr.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vPbr.y;')
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat = vPbr.z;\n#endif',
      );
    shader.vertexShader = `#define VOXEL ${VOXEL.toFixed(4)}\n` + shader.vertexShader;
  };
  mat.customProgramCacheKey = () => 'voxel-pbr-v2';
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
