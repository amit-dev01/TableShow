// Shared uniforms between R3F scene components and post-processing Effects.
// One source of truth for speed blur, auto exposure, lightning flash and volumetric fog.
import * as THREE from 'three';
const { Uniform } = THREE;

export const DRIFT_SHARED = {
  uSpeedBlur: new Uniform(0), // 0..1 radial speed blur (Prompt 8 / 39)
  uExposure: new Uniform(1), // adaptive exposure multiplier (Prompt 26)
  uFlash: new Uniform(0), // lightning flash intensity 0..1 (Prompt 29)
  uStorm: new Uniform(0.65), // storm strength 0..1 (Prompt 29)
  uSnow: new Uniform(0), // 0 = rain, 1 = snow (Prompt 30)
};

export const FOG_UNIFORMS = {
  uInvProj: new Uniform(new THREE.Matrix4()),
  uCamWorld: new Uniform(new THREE.Matrix4()),
  uCamPos: new Uniform(new THREE.Vector3()),
  uNear: new Uniform(0.2),
  uFar: new Uniform(520),
  uTime: new Uniform(0),
  uFogColor: new Uniform(new THREE.Color('#12192d')),
  uDensity: new Uniform(0.015),
  uIntensity: new Uniform(1),
  uFlash: DRIFT_SHARED.uFlash,
  uLampPos: new Uniform([0, 1, 2, 3].map(() => new THREE.Vector3(0, -100, 0))),
  uLampCol: new Uniform([0, 1, 2, 3].map(() => new THREE.Color(0, 0, 0))),
  uLampCount: new Uniform(0),
};

// Nearest lamp bulb points around the camera, shared by pooled lights, fog and sky.
export function buildLampPositions(track, city) {
  const out = [];
  const count = Math.floor(track.length / city.lampSpacing);
  const armReach = city.id === 'london' ? 0.0 : city.id === 'tokyo' ? 2.12 : 1.55;
  for (let i = 0; i < count; i++) {
    const p = track.samples[Math.floor((i * city.lampSpacing / track.length) * track.samples.length) % track.samples.length];
    for (const side of [-1, 1]) {
      const lat = side * (track.halfWidth + 1.35);
      const lx = p.x + p.rx * lat - side * p.rx * armReach;
      const lz = p.z + p.rz * lat - side * p.rz * armReach;
      const ly = city.id === 'london' ? 5.72 : city.id === 'tokyo' ? 7.22 : 6.04;
      out.push(new THREE.Vector3(lx, ly, lz));
    }
  }
  return out;
}

export function lerpUniform(uniform, target, alpha) {
  if (typeof uniform.value === 'number') {
    uniform.value += (target - uniform.value) * alpha;
  } else if (uniform.value && uniform.value.lerp) {
    uniform.value.lerp(target, alpha);
  }
}
