// Prompts 15, 16, 18: roughness breakup, dirt / wear / age, and texture-repeat hiding.
// Patches a MeshStandardMaterial with world-space macro noise and a second, differently
// scaled texture lookup so tiled PBR maps never read as a repeating grid.
import * as THREE from 'three';

const NOISE_GLSL = `
float dHash21(vec2 p){ p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float dNoise2(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dHash21(i), dHash21(i + vec2(1.0, 0.0)), f.x),
             mix(dHash21(i + vec2(0.0, 1.0)), dHash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
`;

export function applySurfaceDetail(material, {
  grime = 0.55,
  rough = 0.65,
  scale = 0.085,
  antiTile = 0.3,
} = {}) {
  if (!material || material.userData.__surfaceDetail) return material;
  material.userData.__surfaceDetail = true;
  material.userData.detailUniforms = {
    uDetailGrime: { value: grime },
    uDetailRough: { value: rough },
    uDetailScale: { value: scale },
    uDetailAntiTile: { value: antiTile },
  };

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, material.userData.detailUniforms);
    shader.vertexShader = 'varying vec3 vDetailW;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vDetailW = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #ifdef USE_INSTANCING
        vDetailW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #endif`
    );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        `varying vec3 vDetailW;
        uniform float uDetailGrime;
        uniform float uDetailRough;
        uniform float uDetailScale;
        uniform float uDetailAntiTile;
        ${NOISE_GLSL}
        void main() {`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv );
          vec2 dW = vDetailW.xz * uDetailScale;
          float dMacro = dNoise2(dW) * 0.62 + dNoise2(dW * 3.1 + 7.0) * 0.38;
          // Prompt 18: break tiling with a second, rotated / offset lookup blended by macro noise
          vec2 dUv2 = mat2(0.80, -0.60, 0.60, 0.80) * vMapUv * 0.37 + vec2(0.41, 0.17);
          vec4 dFar = texture2D( map, dUv2 );
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, dFar.rgb * 1.05, uDetailAntiTile * smoothstep(0.32, 0.74, dMacro));
          // Prompt 15: macro value breakup so large walls never read flat
          sampledDiffuseColor.rgb *= mix(0.72, 1.24, dMacro);
          diffuseColor.rgb *= sampledDiffuseColor.rgb;
        #endif
        // Prompt 16: grime and wear rising from the street, plus large rain stains
        float dStain = dNoise2(vDetailW.xz * 0.055 + vec2(3.7, 1.9)) * 0.55 + dNoise2(vec2(vDetailW.x + vDetailW.z, vDetailW.y) * 0.19) * 0.45;
        float dBase = mix(0.64, 1.0, smoothstep(0.0, 2.4, vDetailW.y));
        diffuseColor.rgb *= mix(1.0, dBase * mix(0.82, 1.04, dStain), uDetailGrime);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float dRoughN = dNoise2(vDetailW.xz * uDetailScale * 1.9 + 5.3) * 0.58 + dNoise2(vDetailW.xz * uDetailScale * 7.0 + vDetailW.y * 0.3) * 0.42;
        roughnessFactor = clamp(roughnessFactor * mix(0.70, 1.30, dRoughN) + (dRoughN - 0.5) * 0.16 * uDetailRough, 0.05, 1.0);`
      );
  };
  material.needsUpdate = true;
  return material;
}

export function setSurfaceDetail(material, on) {
  if (!material || !material.userData || !material.userData.detailUniforms) return;
  material.userData.detailUniforms.uDetailGrime.value = on ? 0.55 : 0;
  material.userData.detailUniforms.uDetailRough.value = on ? 0.65 : 0;
  material.userData.detailUniforms.uDetailAntiTile.value = on ? 0.3 : 0;
}

export function makeDetailedStandard(params, detail) {
  const m = new THREE.MeshStandardMaterial(params);
  applySurfaceDetail(m, detail);
  return m;
}
