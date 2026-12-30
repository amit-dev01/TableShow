import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { DRIFT_SHARED } from './driftState.js';

// Prompt 28: living sky dome — gradient atmosphere, twinkling stars, moon / low sun,
// two layers of drifting procedural clouds, horizon city glow and lightning illumination.
// Prompt 27: day / night cycle smoothly blends between night -> golden -> dusk -> overcast.

const PRESETS = {
  night: {
    top: '#03060f', horizon: '#131d36', ground: '#070b14', sunColor: '#dbe7ff',
    sunDir: [-0.38, 0.42, -0.82], sunSize: 0.65, stars: 1.0, clouds: 0.42,
    cloudLit: '#2b3b58', cloudDark: '#050912', glow: 0.5, cloudSpeed: 1.0,
  },
  golden: {
    top: '#234a85', horizon: '#ffb56d', ground: '#2a1c18', sunColor: '#ffd08a',
    sunDir: [0.64, 0.15, -0.75], sunSize: 3.2, stars: 0.0, clouds: 0.55,
    cloudLit: '#ffd9ac', cloudDark: '#5a4660', glow: 0.28, cloudSpeed: 1.4,
  },
  dusk: {
    top: '#121333', horizon: '#b9577d', ground: '#140d1c', sunColor: '#ff9d72',
    sunDir: [0.72, 0.05, -0.69], sunSize: 2.4, stars: 0.42, clouds: 0.5,
    cloudLit: '#cd6f8f', cloudDark: '#22183a', glow: 0.55, cloudSpeed: 1.2,
  },
  overcast: {
    top: '#36414f', horizon: '#7c8998', ground: '#1a2028', sunColor: '#cfd9e8',
    sunDir: [0.3, 0.6, -0.74], sunSize: 0.2, stars: 0.0, clouds: 0.92,
    cloudLit: '#9aa6b5', cloudDark: '#343d4a', glow: 0.18, cloudSpeed: 2.0,
  },
};

const ORDER = ['night', 'golden', 'dusk', 'overcast'];

const VERT = `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAG = `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudDark;
  uniform vec3 uCityGlow;
  uniform float uTime;
  uniform float uStars;
  uniform float uClouds;
  uniform float uSunSize;
  uniform float uGlow;
  uniform float uCloudSpeed;
  uniform float uFlash;
  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 345.45));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }
  float hash31(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise2(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
               mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = p * 2.03 + vec2(11.3, 7.1);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float y = dir.y;
    float h = smoothstep(-0.08, 0.52, y);
    vec3 col = mix(uHorizon, uTop, pow(h, 0.72));
    col = mix(uGround, col, smoothstep(-0.28, 0.005, y));

    // Twinkling procedural stars (only in dark presets)
    if (uStars > 0.01 && y > 0.02) {
      vec3 sp = dir * 190.0;
      vec3 cell = floor(sp);
      vec3 f = fract(sp) - 0.5;
      float rnd = hash31(cell);
      float star = step(0.9925, rnd) * smoothstep(0.38, 0.02, length(f));
      float tw = 0.62 + 0.38 * sin(uTime * (1.4 + rnd * 3.2) + rnd * 40.0);
      col += vec3(0.82, 0.90, 1.0) * star * tw * uStars * smoothstep(0.02, 0.26, y);
    }

    // Moon / sun disc with soft atmospheric halo
    vec3 sd3 = normalize(uSunDir);
    float sd = max(dot(dir, sd3), 0.0);
    float disc = smoothstep(0.99955 - uSunSize * 0.00055, 0.99982, sd);
    float halo = pow(sd, 28.0) * 0.5 + pow(sd, 5.0) * 0.2;
    col += uSunColor * (disc * (2.0 + uSunSize * 1.1) + halo * (0.3 + uSunSize * 0.30));

    // Two layers of drifting clouds projected on a virtual cloud plane
    if (uClouds > 0.01 && y > -0.03) {
      vec2 cuv = dir.xz / max(y + 0.16, 0.05);
      vec2 flow = vec2(uTime * 0.009, uTime * 0.0032) * uCloudSpeed;
      float c1 = fbm(cuv * 0.42 + flow);
      float c2 = fbm(cuv * 1.25 + flow * 1.7 + vec2(5.2, 1.3));
      float mask = smoothstep(0.92 - uClouds * 0.5, 1.08 - uClouds * 0.2, c1 * 0.72 + c2 * 0.36);
      mask *= smoothstep(-0.02, 0.18, y);
      float lit = smoothstep(0.24, 0.92, c2) * (0.3 + 0.7 * sd);
      vec3 cloudCol = mix(uCloudDark, uCloudLit, lit);
      // Lightning lights clouds from inside
      cloudCol += uFlash * vec3(0.72, 0.84, 1.0) * (0.45 + 1.35 * c2);
      col = mix(col, cloudCol, mask * 0.86);
    }

    // Warm light pollution band hugging the horizon
    float band = exp(-max(y, -0.04) * 10.5) * smoothstep(-0.2, 0.0, y);
    col += uCityGlow * band * uGlow * (0.85 + 0.15 * sin(uTime * 0.65 + dir.x * 3.0));

    // Flash lights the whole sky dome a little
    col += vec3(0.5, 0.62, 0.92) * uFlash * (0.16 + 0.22 * max(y, 0.0));

    gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
  }
`;

function presetColors(preset, city) {
  const p = PRESETS[preset] || PRESETS.night;
  const isNight = preset === 'night';
  const topHex = isNight && city.skyTop ? city.skyTop : p.top;
  const horizonHex = isNight && city.skyHorizon ? city.skyHorizon : p.horizon;
  const glow = isNight
    ? new THREE.Color(city.lampColor || city.fogColor).lerp(new THREE.Color(city.fogColor), 0.58)
    : new THREE.Color(city.fogColor).lerp(new THREE.Color(city.accentNeon[0]), 0.22);
  return {
    top: new THREE.Color(topHex),
    horizon: new THREE.Color(horizonHex),
    ground: new THREE.Color(p.ground),
    sunColor: new THREE.Color(p.sunColor),
    cloudLit: new THREE.Color(p.cloudLit),
    cloudDark: new THREE.Color(p.cloudDark),
    glow,
    sunDir: new THREE.Vector3().fromArray(p.sunDir).normalize(),
    sunSize: p.sunSize,
    stars: p.stars,
    clouds: p.clouds,
    glowAmt: isNight && city.id === 'kolkata' ? 0.62 : p.glow,
    cloudSpeed: p.cloudSpeed,
  };
}

export default function DriftSky({ city, preset, cycle = false, storm = false, snow = false, reducedMotion = false }) {
  const meshRef = useRef();
  const { camera } = useThree();

  const uniforms = useMemo(() => {
    const c = presetColors(preset, city);
    return {
      uTop: { value: c.top.clone() },
      uHorizon: { value: c.horizon.clone() },
      uGround: { value: c.ground.clone() },
      uSunColor: { value: c.sunColor.clone() },
      uSunDir: { value: c.sunDir.clone() },
      uCloudLit: { value: c.cloudLit.clone() },
      uCloudDark: { value: c.cloudDark.clone() },
      uCityGlow: { value: c.glow.clone() },
      uTime: { value: 0 },
      uStars: { value: c.stars },
      uClouds: { value: c.clouds },
      uSunSize: { value: c.sunSize },
      uGlow: { value: c.glowAmt },
      uCloudSpeed: { value: c.cloudSpeed },
      uFlash: DRIFT_SHARED.uFlash,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const material = useMemo(() => new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  }), [uniforms]);

  useEffect(() => () => { material.dispose(); }, [material]);

  useFrame((state, rawDt) => {
    const dt = Math.min(0.05, rawDt);
    const t = state.clock.elapsedTime;
    uniforms.uTime.value = t;
    if (meshRef.current) meshRef.current.position.copy(camera.position);

    // Cycle mode also drifts through presets by itself (smooth sky-only crossfade).
    let targetName = preset;
    if (cycle) {
      const slot = Math.floor(t / 24) % ORDER.length;
      targetName = ORDER[slot];
    }
    const tc = presetColors(targetName, city);
    // Storm / snow darken and thicken clouds
    const cloudBoost = storm ? 0.35 : 0;
    const k = 1 - Math.exp(-dt * (cycle ? 1.1 : 3.2));
    const u = uniforms;
    u.uTop.value.lerp(tc.top, k);
    u.uHorizon.value.lerp(tc.horizon, k);
    u.uGround.value.lerp(tc.ground, k);
    u.uSunColor.value.lerp(tc.sunColor, k);
    u.uSunDir.value.lerp(tc.sunDir, k).normalize();
    u.uCloudLit.value.lerp(tc.cloudLit, k);
    u.uCloudDark.value.lerp(tc.cloudDark, k);
    u.uCityGlow.value.lerp(tc.glow, k);
    u.uSunSize.value += (tc.sunSize - u.uSunSize.value) * k;
    u.uStars.value += (tc.stars - u.uStars.value) * k;
    u.uClouds.value += (Math.min(1, tc.clouds + cloudBoost) - u.uClouds.value) * k;
    u.uGlow.value += (tc.glowAmt - u.uGlow.value) * k;
    u.uCloudSpeed.value += ((tc.cloudSpeed + (storm ? 1.6 : 0) + (snow ? 0.4 : 0)) - u.uCloudSpeed.value) * k;
    if (reducedMotion) u.uFlash.value = Math.min(u.uFlash.value, 0.12);
  });

  return (
    <mesh ref={meshRef} material={material} frustumCulled={false} renderOrder={-100}>
      <sphereGeometry args={[470, 40, 24]} />
    </mesh>
  );
}
