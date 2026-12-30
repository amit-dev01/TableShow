import { EffectComposer, Bloom, Vignette, Noise, ChromaticAberration, HueSaturation, BrightnessContrast, ToneMapping, DepthOfField, SSAO, SMAA } from '@react-three/postprocessing';
import { Effect, BlendFunction, EffectAttribute, ToneMappingMode } from 'postprocessing';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useMemo, useRef, useEffect } from 'react';
import { DRIFT_SHARED, FOG_UNIFORMS } from './driftState.js';

// Shared IEEE-754 finite-non-negative clamp factory for HalfFloatType HDR buffers.
// Unique prefix per Effect guarantees zero GLSL redefinition errors when postprocessing merges passes.
function makeSafeGLSL(p) {
  return `
    float ${p}SafeCh(float x, float hi) {
      return (x >= 0.0 && x <= hi) ? x : ((x > hi) ? hi : 0.0);
    }
    vec3 ${p}SafeRGB(vec3 c) {
      return vec3(${p}SafeCh(c.r, 12.0), ${p}SafeCh(c.g, 12.0), ${p}SafeCh(c.b, 12.0));
    }
    vec3 ${p}SafeRGBHi(vec3 c, float hi) {
      return vec3(${p}SafeCh(c.r, hi), ${p}SafeCh(c.g, hi), ${p}SafeCh(c.b, hi));
    }
  `;
}

// ---------- Prompt 26: adaptive exposure + input sanitization before SSAO / DoF / Bloom ----------
const EXPOSURE_FRAG = `
  uniform float uExposure;
  ${makeSafeGLSL('exp')}
  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    float expV = (uExposure >= 0.4 && uExposure <= 2.5) ? uExposure : 1.0;
    vec3 base = expSafeRGB(inputColor.rgb);
    outputColor = vec4(expSafeRGB(base * expV), clamp(expSafeCh(inputColor.a, 1.0), 0.0, 1.0));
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

// ---------- Firewall pass right before mipmapBlur Bloom so zero NaN/Inf can smear ----------
const SANITIZE_FRAG = `
  ${makeSafeGLSL('san')}
  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    outputColor = vec4(sanSafeRGB(inputColor.rgb), clamp(sanSafeCh(inputColor.a, 1.0), 0.0, 1.0));
  }
`;
class SanitizeEffect extends Effect {
  constructor() {
    super('DriftSanitizeEffect', SANITIZE_FRAG, {
      blendFunction: BlendFunction.SRC,
    });
  }
}

// ---------- Prompt 8 / 39: radial speed blur (screen-space, center stays sharp) ----------
const SPEED_BLUR_FRAG = `
  uniform float uStrength;
  uniform vec2 uCenter;
  ${makeSafeGLSL('sb')}
  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    float s = sbSafeCh(uStrength, 1.0);
    float a = clamp(sbSafeCh(inputColor.a, 1.0), 0.0, 1.0);
    vec3 base = sbSafeRGB(inputColor.rgb);
    if (s < 0.002) {
      outputColor = vec4(base, a);
      return;
    }
    vec2 dir = uv - uCenter;
    float dist = length(dir);
    float amt = s * smoothstep(0.10, 0.78, dist) * 0.16;
    vec3 acc = base;
    for (int i = 1; i <= 7; i++) {
      float t = float(i) / 7.0;
      vec2 suv = clamp(uCenter + dir * (1.0 + amt * t), vec2(0.001), vec2(0.999));
      acc += sbSafeRGB(texture2D(inputBuffer, suv).rgb);
    }
    outputColor = vec4(sbSafeRGB(acc * 0.125), a);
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

// ---------- Prompt 7 / PDF p.12: hardened screen-space volumetric fog + warm amber lamp cones ----------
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
  ${makeSafeGLSL('fog')}

  void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
    vec3 baseRgb = fogSafeRGB(inputColor.rgb);
    float outA = clamp(fogSafeCh(inputColor.a, 1.0), 0.0, 1.0);
    // Leave sky pixels untouched so the living sky keeps its own colour and stars
    float inten = fogSafeCh(uIntensity, 2.0);
    float densU = fogSafeCh(uDensity, 0.25);
    if (inten < 0.01 || densU < 0.0005 || !(depth >= 0.0 && depth <= 0.9998)) {
      outputColor = vec4(baseRgb, outA);
      return;
    }

    // Reconstruct world-space surface point from depth with strict vp.w guard
    vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    vec4 vp = uInvProj * ndc;
    if (!(abs(vp.w) > 1e-5)) {
      outputColor = vec4(baseRgb, outA);
      return;
    }
    vp /= vp.w;
    vec3 worldPos = (uCamWorld * vec4(vp.xyz, 1.0)).xyz;
    vec3 ro = uCamPos;
    vec3 rd = worldPos - ro;
    float rdLen = length(rd);
    if (!(rdLen > 0.05)) {
      outputColor = vec4(baseRgb, outA);
      return;
    }
    float maxDist = min(rdLen, 118.0);
    rd /= max(rdLen, 1e-4);

    vec3 fogBase = fogSafeRGBHi(uFogColor, 4.0);
    // Warm-brown monsoon haze lift blended softly with city fog tint
    vec3 monsoonHaze = mix(fogBase, vec3(0.16, 0.11, 0.085), 0.34);
    float flash = fogSafeCh(uFlash, 2.0);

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
      float dens = clamp(densU * exp(-h * 0.11) * (0.58 + 0.42 * smoothstep(0.0, 1.3, p.y + 0.35)), 0.0, 0.45);
      vec3 lit = monsoonHaze * 0.56;
      for (int j = 0; j < 4; j++) {
        if (float(j) >= uLampCount) break;
        vec3 lp = uLampPos[j];
        vec3 dl = lp - p;
        float d2 = dot(dl, dl);
        float invLen = inversesqrt(max(d2, 1e-4));
        vec3 dlDir = dl * invLen;
        float att = 1.0 / (1.0 + d2 * 0.085);
        // Avoid pow(0.0, 3.0) which is undefined in GLSL ES
        float dp = clamp(dot(rd, dlDir), 0.0, 1.0);
        float fwd = 0.42 + 0.58 * (dp * dp * dp);
        // Soft downward amber cone bias underneath streetlamp hoods
        float below = smoothstep(0.8, -3.2, p.y - lp.y);
        float cone = 0.55 + 0.45 * below;
        lit += fogSafeRGBHi(uLampCol[j], 4.0) * att * fwd * cone * 0.44;
      }
      lit += vec3(0.55, 0.68, 1.0) * flash * 2.2;
      vec3 ext = fogSafeRGBHi(lit, 8.0) * dens * inten;
      scatter += trans * ext * stepLen * 2.55;
      trans *= exp(-clamp(dens * stepLen * 2.55, 0.0, 8.0));
    }

    scatter = fogSafeRGBHi(scatter, 8.0);
    trans = clamp(fogSafeCh(trans, 1.0), 0.0, 1.0);
    vec3 fog = fogSafeRGBHi(scatter + monsoonHaze * (1.0 - trans) * 0.42, 8.0);
    float mixAmt = clamp((1.0 - trans) * 1.15, 0.0, 0.52);
    vec3 outRgb = fogSafeRGB(mix(baseRgb, fog + baseRgb * trans * 0.92, mixAmt));
    outputColor = vec4(outRgb, outA);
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

// ---------- PDF p.12 monsoon-noir split-tone + soft HDR-safe S-curve ----------
const FILM_TONE_FRAG = `
  uniform vec3 uShadowTint;
  uniform vec3 uHighlightTint;
  uniform float uCurve;
  ${makeSafeGLSL('ft')}
  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec3 c = ftSafeRGB(inputColor.rgb);
    float a = clamp(ftSafeCh(inputColor.a, 1.0), 0.0, 1.0);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // Gentle S-curve applied only as a bounded gain so HDR values > 1.0 never invert
    float lc = clamp(l, 0.0, 1.0);
    float ls = lc * lc * (3.0 - 2.0 * lc);
    float gain = mix(1.0, (ls + 0.01) / (lc + 0.01), clamp(ftSafeCh(uCurve, 1.0), 0.0, 0.4));
    c *= clamp(gain, 0.85, 1.16);
    // Subtle cool shadow / warm highlight chromatic split tone (zero luminance crush in linear HDR!)
    float shMask = 1.0 - smoothstep(0.0, 0.42, l);
    float hiMask = smoothstep(0.28, 1.25, l);
    vec3 shTint = ftSafeRGBHi(uShadowTint, 2.0);
    float shAvg = (shTint.r + shTint.g + shTint.b) * 0.3333;
    vec3 hiTint = ftSafeRGBHi(uHighlightTint, 2.0);
    float hiAvg = (hiTint.r + hiTint.g + hiTint.b) * 0.3333;
    c += (shTint - shAvg) * shMask * 0.18;
    // Gentle atmospheric slate-blue lift in deep shadows so dark gaps stay rich, never dead #000
    c += shTint * (1.0 - smoothstep(0.0, 0.22, l)) * 0.16;
    c += (hiTint - hiAvg) * hiMask * 0.14;
    outputColor = vec4(ftSafeRGB(c), a);
  }
`;
class FilmToneEffect extends Effect {
  constructor() {
    super('DriftFilmToneEffect', FILM_TONE_FRAG, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map([
        ['uShadowTint', new THREE.Uniform(new THREE.Color('#0d222c'))],
        ['uHighlightTint', new THREE.Uniform(new THREE.Color('#ffdcb4'))],
        ['uCurve', new THREE.Uniform(0.16)],
      ]),
    });
  }
}

// Updates all shared post uniforms once per frame (nearest lamps for fog/rain, speed for blur, flash).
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
    const flashRaw = reduced ? 0 : DRIFT_SHARED.uFlash.value;
    const flash = Number.isFinite(flashRaw) ? THREE.MathUtils.clamp(flashRaw, 0, 2) : 0;
    const baseDensity = Number.isFinite(effects.fogDensity) ? THREE.MathUtils.clamp(effects.fogDensity, 0, 0.12) : 0.028;
    const stormAmt = Number.isFinite(effects.stormIntensity) ? THREE.MathUtils.clamp(effects.stormIntensity, 0, 1) : 0.65;

    u.uFogColor.value.set(city.fogColor || '#12192d');
    u.uDensity.value = effects.volumetricFog
      ? baseDensity * (0.58 + (effects.storm ? stormAmt * 0.34 : 0) + flash * 0.45)
      : 0;
    u.uIntensity.value = effects.volumetricFog && !effects.silhouetteMode ? 1.0 : 0;

    // Pick the 4 nearest street lamp bulbs for volumetric fog AND rain streak illumination
    if (lampList && lampList.length) {
      if (sorted.arr.length !== lampList.length) sorted.arr = lampList.map((p, i) => ({ p, i, d: 0 }));
      const cp = u.uCamPos.value;
      for (let i = 0; i < sorted.arr.length; i++) {
        sorted.arr[i].d = sorted.arr[i].p.distanceToSquared(cp);
      }
      sorted.arr.sort((a, b) => a.d - b.d);
      const n = Math.min(4, sorted.arr.length);
      u.uLampCount.value = effects.nightLights && !effects.silhouetteMode ? n : 0;
      for (let j = 0; j < 4; j++) {
        if (j < n && effects.nightLights && !effects.silhouetteMode) {
          u.uLampPos.value[j].copy(sorted.arr[j].p);
          u.uLampCol.value[j].set(city.lampColor || '#FFA055');
          const d = Math.sqrt(Math.max(0, sorted.arr[j].d));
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
      const sp = Number.isFinite(hero.sp) ? hero.sp : 0;
      sb = THREE.MathUtils.clamp((sp - 15) / 30, 0, 1) * 0.9;
      if ((hero.bt || 0) > 0) sb = Math.min(1, sb + 0.14);
    }
    const curSb = Number.isFinite(DRIFT_SHARED.uSpeedBlur.value) ? DRIFT_SHARED.uSpeedBlur.value : 0;
    DRIFT_SHARED.uSpeedBlur.value = THREE.MathUtils.clamp(curSb + (sb - curSb) * Math.min(1, dt * 5), 0, 1);
  });
  return null;
}

// Meters scene luminance by rendering a tiny 24x24 snapshot every ~0.45s.
// Feeds DriftPostFX's ExposureEffect for Prompt 26 auto exposure.
export function AutoExposureMeter({ enabled, direct }) {
  const { gl, scene, camera, size } = useThree();
  const rtRef = useRef(null);
  const bufRef = useRef(null);
  const vpScratch = useRef(new THREE.Vector4());
  const scScratch = useRef(new THREE.Vector4());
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
    const curExp = Number.isFinite(DRIFT_SHARED.uExposure.value) ? DRIFT_SHARED.uExposure.value : 1;
    if (!enabled) {
      DRIFT_SHARED.uExposure.value = THREE.MathUtils.clamp(curExp + (1 - curExp) * Math.min(1, dt * 5), 0.72, 1.38);
      if (direct) gl.toneMappingExposure = DRIFT_SHARED.uExposure.value;
      return;
    }
    const t = state.clock.elapsedTime;
    const rt = rtRef.current;
    const buf = bufRef.current;
    if (rt && buf && t - lastRef.current > 0.45) {
      lastRef.current = t;
      const prevRT = gl.getRenderTarget();
      const prevAuto = gl.shadowMap.autoUpdate;
      const prevScissorTest = gl.getScissorTest();
      gl.getViewport(vpScratch.current);
      gl.getScissor(scScratch.current);
      let readOk = false;
      gl.shadowMap.autoUpdate = false;
      try {
        gl.setScissorTest(false);
        gl.setRenderTarget(rt);
        gl.clear();
        gl.render(scene, camera);
        gl.readRenderTargetPixels(rt, 0, 0, 24, 24, buf);
        readOk = true;
      } catch (e) {
        // ignore readback errors on context loss
      } finally {
        gl.shadowMap.autoUpdate = prevAuto;
        gl.setRenderTarget(prevRT);
        gl.setViewport(vpScratch.current.x, vpScratch.current.y, vpScratch.current.z || size.width, vpScratch.current.w || size.height);
        gl.setScissor(scScratch.current.x, scScratch.current.y, scScratch.current.z || size.width, scScratch.current.w || size.height);
        gl.setScissorTest(prevScissorTest);
      }

      if (readOk) {
        let sum = 0;
        let count = 0;
        for (let i = 0; i < buf.length; i += 4) {
          const r = Number.isFinite(buf[i]) ? THREE.MathUtils.clamp(buf[i] / 255, 0, 1) : 0;
          const g = Number.isFinite(buf[i + 1]) ? THREE.MathUtils.clamp(buf[i + 1] / 255, 0, 1) : 0;
          const b = Number.isFinite(buf[i + 2]) ? THREE.MathUtils.clamp(buf[i + 2] / 255, 0, 1) : 0;
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          if (!Number.isFinite(l)) continue;
          sum += Math.log(Math.max(l, 0.012));
          count += 1;
        }
        if (count > 0) {
          const avg = Math.exp(sum / count);
          const rawTarget = Number.isFinite(avg) ? 0.22 / Math.max(avg, 0.03) : 1;
          state.__aeTarget = THREE.MathUtils.clamp(rawTarget, 0.72, 1.38);
        }
      }
    }
    const target = Number.isFinite(state.__aeTarget) ? THREE.MathUtils.clamp(state.__aeTarget, 0.72, 1.38) : 1;
    DRIFT_SHARED.uExposure.value = THREE.MathUtils.clamp(curExp + (target - curExp) * Math.min(1, dt * 1.8), 0.72, 1.38);
    if (direct) gl.toneMappingExposure = DRIFT_SHARED.uExposure.value;
  }, 2);
  return null;
}

// PDF p.12 linear HDR monsoon-noir post-process stack:
// exposure/sanitize -> speed blur -> SSAO -> DoF -> sanitize -> bloom -> volumetric fog -> film grade/split-tone -> vignette/grain/CA -> tone map -> SMAA.
export default function DriftPostFX({ effects, city, carsRef, lampList, cameraRef }) {
  const caOffset = useMemo(() => new THREE.Vector2(0.0006, 0.00045), []);
  const q = effects.quality || 'high';
  const useDof = effects.depthOfField && effects.motionBlur && !effects.silhouetteMode && q !== 'low';
  const useSsao = effects.ssao && !effects.silhouetteMode && q !== 'low';
  const exposure = useMemo(() => new ExposureEffect(), []);
  const speedBlur = useMemo(() => new SpeedBlurEffect(), []);
  const sanitize = useMemo(() => new SanitizeEffect(), []);
  const fog = useMemo(() => new VolumetricFogEffect(), []);
  const filmTone = useMemo(() => new FilmToneEffect(), []);

  useEffect(() => {
    const sh = (city.grade && city.grade.shadows) || '#0d222c';
    const hi = (city.grade && city.grade.highlights) || '#ffdcb4';
    filmTone.uniforms.get('uShadowTint').value.set(sh);
    filmTone.uniforms.get('uHighlightTint').value.set(hi);
  }, [city, filmTone]);

  useEffect(() => () => {
    exposure.dispose();
    speedBlur.dispose();
    sanitize.dispose();
    fog.dispose();
    filmTone.dispose();
  }, [exposure, speedBlur, sanitize, fog, filmTone]);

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
            samples={12}
            rings={4}
            radius={0.12}
            bias={0.035}
            intensity={0.75}
            luminanceInfluence={0.82}
            worldDistanceThreshold={65}
            worldDistanceFalloff={22}
            worldProximityThreshold={1.0}
            worldProximityFalloff={0.45}
            minRadiusScale={0.25}
            fade={0.01}
            resolutionScale={0.5}
          />
        )}
        {useDof && (
          <DepthOfField
            worldFocusDistance={9.5}
            worldFocusRange={22}
            bokehScale={1.0}
          />
        )}
        <primitive object={sanitize} />
        {effects.bloom && (
          <Bloom
            mipmapBlur
            luminanceThreshold={0.85}
            intensity={0.32}
            radius={0.68}
          />
        )}
        {effects.volumetricFog && <primitive object={fog} />}
        {effects.filmGrade && (
          <HueSaturation saturation={(city.grade.saturation || 1.12) - 1.0} hue={0} />
        )}
        {effects.filmGrade && (
          <BrightnessContrast brightness={0.01} contrast={0.06} />
        )}
        {effects.filmGrade && <primitive object={filmTone} />}
        {effects.filmGrade && (
          <Vignette offset={0.32} darkness={0.38} />
        )}
        {effects.filmGrade && (
          <Noise opacity={0.022} />
        )}
        {effects.filmGrade && (
          <ChromaticAberration offset={caOffset} radialModulation modulationOffset={0.22} />
        )}
        <ToneMapping mode={effects.toneMapping === 'agx' ? ToneMappingMode.AGX : ToneMappingMode.ACES_FILMIC} />
        {effects.smaa && <SMAA />}
      </EffectComposer>
    </>
  );
}
