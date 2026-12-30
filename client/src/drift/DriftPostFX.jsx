import { EffectComposer, Bloom, Vignette, Noise, ChromaticAberration, HueSaturation, BrightnessContrast, ToneMapping, DepthOfField, SSAO, SMAA } from '@react-three/postprocessing';
import { Effect, BlendFunction, EffectAttribute, ToneMappingMode } from 'postprocessing';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useMemo, useRef, useEffect } from 'react';
import { DRIFT_SHARED, FOG_UNIFORMS } from './driftState.js';

// ---------- Prompt 26: adaptive exposure applied before bloom / tone mapping ----------
const EXPOSURE_FRAG = `
  uniform float uExposure;
  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    outputColor = vec4(inputColor.rgb * uExposure, inputColor.a);
  }
`;
class ExposureEffect extends Effect {
  constructor() {
    super('DriftExposureEffect', EXPOSURE_FRAG, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([['uExposure', DRIFT_SHARED.uExposure]]),
    });
  }
}

// ---------- Prompt 8 / 39: radial speed blur (screen-space, center stays sharp) ----------
const SPEED_BLUR_FRAG = `
  uniform float uStrength;
  uniform vec2 uCenter;
  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec2 dir = uv - uCenter;
    float dist = length(dir);
    float amt = uStrength * smoothstep(0.10, 0.78, dist) * 0.17;
    vec4 acc = inputColor;
    for (int i = 1; i <= 7; i++) {
      float t = float(i) / 7.0;
      vec2 suv = clamp(uCenter + dir * (1.0 + amt * t), vec2(0.001), vec2(0.999));
      acc += texture2D(inputBuffer, suv);
    }
    outputColor = acc / 8.0;
  }
`;
class SpeedBlurEffect extends Effect {
  constructor() {
    super('DriftSpeedBlurEffect', SPEED_BLUR_FRAG, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([
        ['uStrength', DRIFT_SHARED.uSpeedBlur],
        ['uCenter', new THREE.Uniform(new THREE.Vector2(0.5, 0.54))],
      ]),
    });
  }
}

// ---------- Prompt 7: true screen-space volumetric fog with depth ray-march + lamp scattering ----------
const FOG_FRAG = `
  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  uniform vec3 uCamPos;
  uniform float uNear;
  uniform float uFar;
  uniform float uTime;
  uniform vec3 uFogColor;
  uniform float uDensity;
  uniform float uIntensity;
  uniform float uFlash;
  uniform vec3 uLampPos[4];
  uniform vec3 uLampCol[4];
  uniform float uLampCount;

  void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
    // Leave sky pixels untouched so the living sky keeps its own colour and stars
    if (uIntensity < 0.01 || depth > 0.9998) { outputColor = inputColor; return; }
    // Reconstruct world-space surface point from depth
    vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec4 vp = uInvProj * ndc;
    vp /= vp.w;
    vec3 worldPos = (uCamWorld * vec4(vp.xyz, 1.0)).xyz;
    vec3 ro = uCamPos;
    vec3 rd = worldPos - ro;
    float maxDist = min(length(rd), 112.0);
    if (maxDist < 0.05) { outputColor = inputColor; return; }
    rd /= length(rd);

    const int STEPS = 12;
    float stepLen = maxDist / float(STEPS);
    // Interleaved gradient noise dither so the 12 steps never band
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec3 scatter = vec3(0.0);
    float trans = 1.0;
    for (int i = 0; i < STEPS; i++) {
      float t = (float(i) + jitter) * stepLen;
      vec3 p = ro + rd * t;
      float h = max(p.y, 0.0);
      // Exponential height fog hugging the street canyon
      float dens = uDensity * exp(-h * 0.12) * (0.55 + 0.45 * smoothstep(0.0, 1.2, p.y + 0.4));
      vec3 lit = uFogColor * 0.5;
      for (int j = 0; j < 4; j++) {
        if (float(j) >= uLampCount) break;
        vec3 dl = uLampPos[j] - p;
        float d2 = dot(dl, dl);
        float att = 1.0 / (1.0 + d2 * 0.09);
        // forward scattering toward the lamp
        float fwd = 0.45 + 0.55 * pow(max(dot(rd, normalize(dl)), 0.0), 3.0);
        lit += uLampCol[j] * att * fwd * 0.38;
      }
      lit += vec3(0.55, 0.68, 1.0) * uFlash * 2.6;
      vec3 ext = lit * dens * uIntensity;
      scatter += trans * ext * stepLen * 2.6;
      trans *= exp(-dens * stepLen * 2.6);
    }
    vec3 fog = scatter + uFogColor * (1.0 - trans) * 0.35;
    float mixAmt = clamp(1.0 - trans, 0.0, 0.42);
    outputColor = vec4(mix(inputColor.rgb, fog + inputColor.rgb * trans * 0.90, mixAmt), inputColor.a);
  }
`;
class VolumetricFogEffect extends Effect {
  constructor() {
    super('DriftVolumetricFogEffect', FOG_FRAG, {
      blendFunction: BlendFunction.SRC,
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map(Object.entries(FOG_UNIFORMS)),
    });
  }
}

// Updates all shared post uniforms once per frame (nearest lamps for fog, speed for blur, flash).
export function FXDriver({ effects, city, carsRef, lampList, cameraRef }) {
  const { camera } = useThree();
  const sorted = useMemo(() => ({ arr: [] }), []);
  useFrame((state, rawDt) => {
    const dt = Math.min(0.05, rawDt);
    const cam = (cameraRef && cameraRef.current) || camera;
    cam.updateMatrixWorld();
    const u = FOG_UNIFORMS;
    u.uInvProj.value.copy(cam.projectionMatrixInverse);
    u.uCamWorld.value.copy(cam.matrixWorld);
    u.uCamPos.value.copy(cam.position);
    u.uNear.value = cam.near;
    u.uFar.value = cam.far;
    u.uTime.value = state.clock.elapsedTime;
    const reduced = effects.reducedMotion;
    const flash = reduced ? 0 : DRIFT_SHARED.uFlash.value;
    u.uFogColor.value.set(city.fogColor);
    u.uDensity.value = effects.volumetricFog
      ? effects.fogDensity * (0.55 + (effects.storm ? (effects.stormIntensity ?? 0.65) * 0.35 : 0) + flash * 0.5)
      : 0;
    u.uIntensity.value = effects.volumetricFog && !effects.silhouetteMode ? 1.0 : 0;

    // Pick the 4 nearest street lamp bulbs for volumetric scattering
    if (lampList && lampList.length) {
      if (sorted.arr.length !== lampList.length) sorted.arr = lampList.map((p, i) => ({ p, i, d: 0 }));
      const cp = u.uCamPos.value;
      for (let i = 0; i < sorted.arr.length; i++) {
        sorted.arr[i].d = sorted.arr[i].p.distanceToSquared(cp);
      }
      sorted.arr.sort((a, b) => a.d - b.d);
      const n = Math.min(4, sorted.arr.length);
      u.uLampCount.value = effects.nightLights ? n : 0;
      for (let j = 0; j < 4; j++) {
        if (j < n) {
          u.uLampPos.value[j].copy(sorted.arr[j].p);
          u.uLampCol.value[j].set(city.lampColor);
          const d = Math.sqrt(sorted.arr[j].d);
          const fade = THREE.MathUtils.clamp(1 - (d - 14) / 60, 0, 1);
          u.uLampCol.value[j].multiplyScalar(fade);
        } else {
          u.uLampPos.value[j].set(0, -100, 0);
          u.uLampCol.value[j].setRGB(0, 0, 0);
        }
      }
    } else {
      u.uLampCount.value = 0;
    }

    // Speed blur strength from hero car speed and boost
    const cars = carsRef && carsRef.current ? carsRef.current : [];
    const hero = (cars[0] && cars[0].current) || null;
    let sb = 0;
    if (effects.motionBlur && !effects.silhouetteMode && !reduced && hero) {
      const sp = hero.sp || 0;
      sb = THREE.MathUtils.clamp((sp - 15) / 30, 0, 1) * 0.92;
      if ((hero.bt || 0) > 0) sb = Math.min(1, sb + 0.15);
    }
    DRIFT_SHARED.uSpeedBlur.value += (sb - DRIFT_SHARED.uSpeedBlur.value) * Math.min(1, dt * 5);
    void rawDt;
  });
  return null;
}

// Meters scene luminance by rendering a tiny 24x24 snapshot every ~0.45s.
// Feeds DriftPostFX's ExposureEffect for Prompt 26 auto exposure.
export function AutoExposureMeter({ enabled, direct }) {
  const { gl, scene, camera, size } = useThree();
  const rtRef = useRef(null);
  const bufRef = useRef(null);
  const lastRef = useRef(0);
  useMemo(() => {
    if (typeof document === 'undefined') return;
    rtRef.current = new THREE.WebGLRenderTarget(24, 24, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      type: THREE.UnsignedByteType,
    });
    bufRef.current = new Uint8Array(24 * 24 * 4);
  }, []);
  useEffect(() => () => { if (rtRef.current) rtRef.current.dispose(); }, []);

  useFrame((state, rawDt) => {
    const dt = Math.min(0.05, rawDt);
    if (!enabled) {
      DRIFT_SHARED.uExposure.value += (1 - DRIFT_SHARED.uExposure.value) * Math.min(1, dt * 5);
      if (direct) gl.toneMappingExposure = DRIFT_SHARED.uExposure.value;
      return;
    }
    const t = state.clock.elapsedTime;
    const rt = rtRef.current;
    if (rt && t - lastRef.current > 0.45) {
      lastRef.current = t;
      const prevRT = gl.getRenderTarget();
      const prevAuto = gl.shadowMap.autoUpdate;
      gl.shadowMap.autoUpdate = false;
      try {
        gl.setRenderTarget(rt);
        gl.clear();
        gl.render(scene, camera);
        gl.readRenderTargetPixels(rt, 0, 0, 24, 24, bufRef.current);
      } catch (e) {
        // ignore readback errors on context loss
      }
      gl.shadowMap.autoUpdate = prevAuto;
      gl.setRenderTarget(prevRT);
      gl.setViewport(0, 0, size.width, size.height);
      let sum = 0;
      const buf = bufRef.current;
      for (let i = 0; i < buf.length; i += 4) {
        const l = (0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2]) / 255;
        sum += Math.log(Math.max(l, 0.012));
      }
      const avg = Math.exp(sum / (buf.length / 4));
      const target = THREE.MathUtils.clamp(0.21 / Math.max(avg, 0.03), 0.76, 1.32);
      state.__aeTarget = target;
    }
    const target = state.__aeTarget || 1;
    DRIFT_SHARED.uExposure.value += (target - DRIFT_SHARED.uExposure.value) * Math.min(1, dt * 1.8);
    if (direct) gl.toneMappingExposure = DRIFT_SHARED.uExposure.value;
  }, 2);
  return null;
}

// Prompt 9 linear HDR post-process stack:
// exposure -> speed blur -> SSAO -> DoF -> bloom -> volumetric fog -> film grade -> tone map -> SMAA.
export default function DriftPostFX({ effects, city, carsRef, lampList, cameraRef }) {
  const caOffset = useMemo(() => new THREE.Vector2(0.0008, 0.0006), []);
  const q = effects.quality || 'high';
  const useDof = effects.depthOfField && effects.motionBlur && !effects.silhouetteMode && q !== 'low';
  const useSsao = effects.ssao && !effects.silhouetteMode && q !== 'low';
  const exposure = useMemo(() => new ExposureEffect(), []);
  const speedBlur = useMemo(() => new SpeedBlurEffect(), []);
  const fog = useMemo(() => new VolumetricFogEffect(), []);
  useEffect(() => () => { exposure.dispose(); speedBlur.dispose(); fog.dispose(); }, [exposure, speedBlur, fog]);

  const active = effects.bloom || effects.filmGrade || effects.volumetricFog || effects.motionBlur
    || effects.autoExposure || useDof || useSsao || effects.smaa;
  if (!active) {
    return <AutoExposureMeter enabled={effects.autoExposure && !effects.silhouetteMode} direct />;
  }

  return (
    <>
      <FXDriver effects={effects} city={city} carsRef={carsRef} lampList={lampList} cameraRef={cameraRef} />
      <AutoExposureMeter enabled={effects.autoExposure && !effects.silhouetteMode} />
      <EffectComposer multisampling={0} frameBufferType={THREE.HalfFloatType} enableNormalPass={useSsao}>
        <primitive object={exposure} />
        <primitive object={speedBlur} />
        {useSsao && (
          <SSAO
            blendFunction={BlendFunction.MULTIPLY}
            samples={16}
            rings={3}
            radius={14}
            intensity={1.25}
            bias={0.45}
            luminanceInfluence={0.75}
            distanceThreshold={1}
            distanceFalloff={0.15}
            rangeThreshold={0.5}
            rangeFalloff={0.12}
            resolutionScale={0.5}
          />
        )}
        {useDof && (
          <DepthOfField
            worldFocusDistance={9.5}
            worldFocusRange={26}
            bokehScale={1.15}
          />
        )}
        {effects.bloom && (
          <Bloom
            mipmapBlur
            luminanceThreshold={0.72}
            intensity={0.48}
            radius={0.74}
          />
        )}
        {effects.volumetricFog && <primitive object={fog} />}
        {effects.filmGrade && (
          <HueSaturation saturation={(city.grade.saturation || 1.12) - 1.0} hue={0} />
        )}
        {effects.filmGrade && (
          <BrightnessContrast brightness={0.01} contrast={0.08} />
        )}
        {effects.filmGrade && (
          <Vignette offset={0.28} darkness={0.42} />
        )}
        {effects.filmGrade && (
          <Noise opacity={0.026} />
        )}
        {effects.filmGrade && (
          <ChromaticAberration offset={caOffset} radialModulation modulationOffset={0.2} />
        )}
        <ToneMapping mode={effects.toneMapping === 'agx' ? ToneMappingMode.AGX : ToneMappingMode.ACES_FILMIC} />
        {effects.smaa && <SMAA />}
      </EffectComposer>
    </>
  );
}
