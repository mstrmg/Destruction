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
      .replace('#include <common>', '#include <common>\nattribute vec3 pbr;\nvarying vec3 vPbr;\nvarying vec3 vVox;\nvarying vec3 vVoxN;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvPbr = pbr;\nvVox = position / ${VOXEL.toFixed(4)};\nvVoxN = normal;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPbr;\nvarying vec3 vVox;\nvarying vec3 vVoxN;')
      // Bevelled blocks: darken a thin band at each voxel's edges so single voxels read as bricks.
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 an = abs(vVoxN);
          vec2 uv = an.x > 0.5 ? vVox.yz : an.y > 0.5 ? vVox.xz : vVox.xy;
          vec2 f = fract(uv);
          vec2 e = min(f, 1.0 - f);
          float d = min(e.x, e.y);
          float w = fwidth(uv.x) + fwidth(uv.y);
          float edge = smoothstep(0.0, max(0.07, w * 0.8), d);
          // Fade the bevel out with distance so far walls don't turn to grids.
          float fade = clamp(1.0 - w * 1.6, 0.0, 1.0);
          diffuseColor.rgb *= mix(1.0 - 0.22 * fade, 1.0, edge);
        }`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vPbr.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vPbr.y;')
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat = vPbr.z;\n#endif',
      );
  };
  mat.customProgramCacheKey = () => 'voxel-pbr-v2';
  return mat;
}

export function createGlassMaterial(): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.04,
    metalness: 0,
    transparent: true,
    opacity: 0.28,
    envMapIntensity: 1.6,
    specularIntensity: 1,
    depthWrite: false,
  });
}
