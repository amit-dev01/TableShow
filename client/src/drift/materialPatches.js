// Prompts 15, 16, 18: roughness breakup, dirt / wear / age, and texture-repeat hiding.
// Patches a MeshStandardMaterial with world-space macro noise and a second, differently
// scaled texture lookup so tiled PBR maps never read as a repeating grid.
// Hardened against NaN / negative RGB / zero-scale precision issues in HalfFloatType HDR pipelines.
import * as THREE from 'three';

const NOISE_GLSL = `
float dSafeCh(float x, float hi){ return (x >= 0.0 && x <= hi) ? x : ((x > hi) ? hi : 0.0); }
vec3 dSafeRGB(vec3 c, float hi){ return vec3(dSafeCh(c.r, hi), dSafeCh(c.g, hi), dSafeCh(c.b, hi)); }
float dHash21(vec2 p){
  p = clamp(p, vec2(-2048.0), vec2(2048.0));
  p = fract(p * vec2(123.34, 345.45));
  p += dot(p, p + 34.345);
  return fract(clamp(p.x * p.y, -4096.0, 4096.0));
}
float dNoise2(vec2 p){
  p = clamp(p, vec2(-2048.0), vec2(2048.0));
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return clamp(mix(mix(dHash21(i), dHash21(i + vec2(1.0, 0.0)), f.x),
                   mix(dHash21(i + vec2(0.0, 1.0)), dHash21(i + vec2(1.0, 1.0)), f.x), f.y), 0.0, 1.0);
}
`;

export function applySurfaceDetail(material, {
  grime = 0.55,
  rough = 0.65,
  scale = 0.085,
  antiTile = 0.3,
} = {}) {
  if (!material || material.userData.__surfaceDetail) return material;
  const safeScale = Number.isFinite(scale) && scale > 0.001 ? scale : 0.085;
  material.userData.__surfaceDetail = true;
  material.userData.detailUniforms = {
    uDetailGrime: { value: THREE.MathUtils.clamp(Number.isFinite(grime) ? grime : 0, 0, 1) },
    uDetailRough: { value: THREE.MathUtils.clamp(Number.isFinite(rough) ? rough : 0, 0, 1) },
    uDetailScale: { value: safeScale },
    uDetailAntiTile: { value: THREE.MathUtils.clamp(Number.isFinite(antiTile) ? antiTile : 0, 0, 1) },
  };

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, material.userData.detailUniforms);
    shader.vertexShader = 'varying vec3 vDetailW;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec3 dWp = (modelMatrix * vec4(transformed, 1.0)).xyz;
      #ifdef USE_INSTANCING
        dWp = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      #endif
      vDetailW = clamp(dWp, vec3(-2000.0), vec3(2000.0));`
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
          sampledDiffuseColor.rgb = dSafeRGB(sampledDiffuseColor.rgb, 16.0);
          float dSc = max(dSafeCh(uDetailScale, 16.0), 0.001);
          float dAnti = clamp(dSafeCh(uDetailAntiTile, 1.0), 0.0, 1.0);
          vec2 dW = clamp(vDetailW.xz * dSc, vec2(-2048.0), vec2(2048.0));
          float dMacro = clamp(dNoise2(dW) * 0.62 + dNoise2(dW * 3.1 + 7.0) * 0.38, 0.0, 1.0);
          // Prompt 18: break tiling with a second, rotated / offset lookup blended by macro noise
          vec2 dUv2 = mat2(0.80, -0.60, 0.60, 0.80) * vMapUv * 0.37 + vec2(0.41, 0.17);
          vec4 dFar = texture2D( map, dUv2 );
          dFar.rgb = dSafeRGB(dFar.rgb, 16.0);
          sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, dFar.rgb * 1.05, dAnti * smoothstep(0.32, 0.74, dMacro));
          // Prompt 15: macro value breakup so large walls never read flat
          sampledDiffuseColor.rgb = dSafeRGB(sampledDiffuseColor.rgb * mix(0.74, 1.22, dMacro), 16.0);
          diffuseColor.rgb = dSafeRGB(diffuseColor.rgb, 16.0) * sampledDiffuseColor.rgb;
        #endif
        // Prompt 16: grime and wear rising from the street, plus large rain stains
        float dGrimeU = clamp(dSafeCh(uDetailGrime, 1.0), 0.0, 1.0);
        float dStain = clamp(dNoise2(vDetailW.xz * 0.055 + vec2(3.7, 1.9)) * 0.55 + dNoise2(vec2(vDetailW.x + vDetailW.z, vDetailW.y) * 0.19) * 0.45, 0.0, 1.0);
        float dBase = mix(0.66, 1.0, smoothstep(0.0, 2.4, max(vDetailW.y, 0.0)));
        diffuseColor.rgb = dSafeRGB(diffuseColor.rgb * mix(1.0, dBase * mix(0.84, 1.04, dStain), dGrimeU), 16.0);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float dRSc = max(dSafeCh(uDetailScale, 16.0), 0.001);
        float dRoughU = clamp(dSafeCh(uDetailRough, 1.0), 0.0, 1.0);
        float dRoughN = clamp(dNoise2(vDetailW.xz * dRSc * 1.9 + 5.3) * 0.58 + dNoise2(vDetailW.xz * dRSc * 7.0 + vDetailW.y * 0.3) * 0.42, 0.0, 1.0);
        float dBaseR = (roughnessFactor >= 0.0 && roughnessFactor <= 4.0) ? roughnessFactor : 0.65;
        roughnessFactor = clamp(dBaseR * mix(0.72, 1.28, dRoughN) + (dRoughN - 0.5) * 0.16 * dRoughU, 0.05, 1.0);`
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
