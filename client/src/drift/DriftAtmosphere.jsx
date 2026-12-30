import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { DRIFT_SHARED, buildLampPositions } from './driftState.js';

// Pool of 8 real PointLights + soft Gaussian halo Sprites snapped to the exact lamp bulb tips (Prompt 6).
export function PooledStreetLamps({ track, city, carsRef, softTex, enabled }) {
  const lights = useRef([]);
  const halos = useRef([]);
  const lampList = useMemo(() => buildLampPositions(track, city), [track, city]);

  const sortedScratch = useMemo(() => lampList.map((pos, idx) => ({ pos, idx, d2: 0 })), [lampList]);
  const camFocus = useMemo(() => new THREE.Vector3(), []);

  useFrame(({ camera }) => {
    if (!enabled) return;
    const cars = carsRef.current;
    const hero = cars && cars[0] && cars[0].current;
    if (hero) camFocus.set(hero.x, 2, hero.z);
    else camFocus.copy(camera.position);

    for (let i = 0; i < sortedScratch.length; i++) {
      sortedScratch[i].d2 = sortedScratch[i].pos.distanceToSquared(camFocus);
    }
    sortedScratch.sort((a, b) => a.d2 - b.d2);

    for (let i = 0; i < 8; i++) {
      const l = lights.current[i];
      const h = halos.current[i];
      const entry = sortedScratch[i];
      if (!l || !entry) continue;
      l.position.copy(entry.pos);
      const dist = Math.sqrt(entry.d2);
      const fade = THREE.MathUtils.clamp(1.0 - (dist - 14) / 58, 0.0, 1.0);
      l.intensity = 95 * fade;
      if (h) {
        h.position.copy(entry.pos);
        h.visible = fade > 0.05;
        h.material.opacity = 0.42 * fade;
      }
    }
  });

  if (!enabled) return null;
  return (
    <group>
      {Array.from({ length: 8 }, (_, i) => (
        <group key={i}>
          <pointLight
            ref={(el) => { lights.current[i] = el; }}
            color={city.lampColor}
            intensity={85}
            distance={34}
            decay={2}
          />
          <sprite ref={(el) => { halos.current[i] = el; }} scale={[8.5, 8.5, 1]} visible={false}>
            <spriteMaterial
              map={softTex}
              color={city.lampColor}
              transparent
              opacity={0.38}
              blending={THREE.AdditiveBlending}
              depthWrite={false}
              toneMapped={false}
            />
          </sprite>
        </group>
      ))}
    </group>
  );
}

// ---------------------------------------------------------------------------------------
// Prompts 4, 29, 30: GPU weather system.
// - Rain: up to ~5,000 fine soft-tapered streaks lit near camera, storm tilts + speeds them.
// - Snow: ~2,600 drifting billboard flakes with sway (replaces rain when Snow is ON).
// - Ground splashes: circular ripples only while it rains.
// - Lightning: procedural multi-pulse flash driving sky, fog, scene light and thunder audio.
// ---------------------------------------------------------------------------------------
export function WeatherSystem({ enabled, city, audioRef, effects, quality = 'high' }) {
  const { camera } = useThree();
  const rainMesh = useRef();
  const snowMesh = useRef();
  const splashMesh = useRef();
  const flashLight = useRef();
  const strike = useRef({ next: 4 + Math.random() * 4, age: 10 });

  const qFactor = quality === 'low' ? 0.5 : quality === 'medium' ? 0.75 : 1.0;
  const RAIN_COUNT = Math.max(400, Math.floor(5200 * qFactor));
  const SNOW_COUNT = Math.max(300, Math.floor(2600 * qFactor));
  const SPLASH_COUNT = Math.max(80, Math.floor(560 * qFactor));

  const rainMat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uColor: { value: new THREE.Color(city.lampColor).lerp(new THREE.Color('#b6d4ff'), 0.72) },
      uTilt: { value: 0.11 },
      uStorm: DRIFT_SHARED.uStorm,
      uFlash: DRIFT_SHARED.uFlash,
      uAlpha: { value: 0.26 },
    },
    vertexShader: `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform vec3 uCamPos;
      uniform float uTilt;
      uniform float uStorm;
      varying float vAlpha;
      varying float vV;
      void main() {
        vec3 box = vec3(32.0, 18.0, 42.0);
        float speed = (13.5 + aSeed.z * 4.5) * (1.0 + uStorm * 0.45);
        vec3 local = aSeed * box;
        local.y = mod(local.y - uTime * speed, box.y) - 1.0;
        local.x += local.y * uTilt;
        vec3 worldBase = local + vec3(uCamPos.x - box.x * 0.5, 0.0, uCamPos.z - box.z * 0.5);
        // Ultra-thin streak width so rain reads silky and cinematic
        vec3 p = position * vec3(0.0085, 0.36 + aSeed.y * 0.28 + uStorm * 0.16, 0.0085);
        p.x -= p.y * uTilt;
        vec4 mv = modelViewMatrix * vec4(worldBase + p, 1.0);
        float dist = length(mv.xyz);
        float lightFade = 0.28 + 0.72 * exp(-dist * 0.065);
        vAlpha = smoothstep(1.8, 4.5, dist) * (1.0 - smoothstep(18.0, 40.0, dist)) * (0.26 + uStorm * 0.07) * lightFade;
        vV = uv.y;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uFlash;
      varying float vAlpha;
      varying float vV;
      void main() {
        float tip = smoothstep(0.0, 0.35, vV) * smoothstep(1.0, 0.65, vV);
        vec3 col = uColor + vec3(0.5, 0.6, 0.8) * uFlash;
        gl_FragColor = vec4(col, vAlpha * tip + uFlash * vAlpha * tip * 1.5);
      }
    `,
  }), [city.lampColor]);

  const snowMat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uTint: { value: new THREE.Color(city.lampColor).lerp(new THREE.Color('#dbeafe'), 0.7) },
      uWind: DRIFT_SHARED.uStorm,
    },
    vertexShader: `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform vec3 uCamPos;
      uniform float uWind;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        vec3 box = vec3(30.0, 14.0, 36.0);
        float speed = 1.9 + aSeed.z * 1.9;
        vec3 local = aSeed * box;
        local.y = mod(local.y - uTime * speed, box.y) - 0.5;
        local.x += sin(uTime * 0.9 + aSeed.z * 40.0) * 0.55 + uTime * (0.25 + uWind * 0.8);
        local.x = mod(local.x, box.x);
        local.z += cos(uTime * 0.7 + aSeed.y * 31.0) * 0.45;
        local.z = mod(local.z, box.z);
        vec3 worldBase = local + vec3(uCamPos.x - box.x * 0.5, 0.0, uCamPos.z - box.z * 0.5);
        vec4 mv = modelViewMatrix * vec4(worldBase, 1.0);
        float size = 0.030 + aSeed.x * 0.050;
        mv.xy += position.xy * size;
        float dist = length(mv.xyz);
        vAlpha = smoothstep(1.2, 2.8, dist) * (1.0 - smoothstep(15.0, 30.0, dist)) * 0.62;
        vUv = uv;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uTint;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.15, d) * vAlpha;
        gl_FragColor = vec4(uTint, a);
      }
    `,
  }), [city.lampColor]);

  // Smooth circular Gaussian ring canvas texture for ground splashes
  const rippleTex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 16, 32, 32, 31);
    g.addColorStop(0.0, 'rgba(200,225,255,0.0)');
    g.addColorStop(0.45, 'rgba(200,225,255,0.0)');
    g.addColorStop(0.68, 'rgba(215,235,255,0.45)');
    g.addColorStop(0.84, 'rgba(200,225,255,0.10)');
    g.addColorStop(1.0, 'rgba(200,225,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  }, []);

  const { rainGeo, snowGeo, splashData } = useMemo(() => {
    const base = new THREE.PlaneGeometry(1, 1);

    const mkInst = (count) => {
      const inst = new THREE.InstancedBufferGeometry();
      inst.index = base.index;
      inst.attributes.position = base.attributes.position;
      inst.attributes.uv = base.attributes.uv;
      const seeds = new Float32Array(count * 3);
      for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
      inst.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
      inst.instanceCount = count;
      return inst;
    };
    const rain = mkInst(RAIN_COUNT);
    const snow = mkInst(SNOW_COUNT);
    base.dispose();

    const sd = Array.from({ length: SPLASH_COUNT }, () => ({
      ox: (Math.random() - 0.5) * 28,
      oz: (Math.random() - 0.5) * 34,
      phase: Math.random(),
      speed: 5.0 + Math.random() * 2.5,
    }));
    return { rainGeo: rain, snowGeo: snow, splashData: sd };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [RAIN_COUNT, SNOW_COUNT, SPLASH_COUNT]);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  const rainOn = enabled && !effects.snow;
  const snowOn = enabled && effects.snow;

  useEffect(() => {
    rainGeo.instanceCount = RAIN_COUNT;
    snowGeo.instanceCount = SNOW_COUNT;
  }, [rainGeo, snowGeo, RAIN_COUNT, SNOW_COUNT]);

  useFrame((state, rawDt) => {
    if (!enabled) return;
    const dt = Math.min(0.05, rawDt);
    const t = state.clock.elapsedTime;
    const stormAmt = effects.storm ? effects.stormIntensity ?? 0.65 : 0;
    DRIFT_SHARED.uStorm.value = stormAmt;
    DRIFT_SHARED.uSnow.value = effects.snow ? 1 : 0;

    // --- Lightning (Prompt 29) ---
    const reduced = effects.reducedMotion;
    let flash = 0;
    if (effects.storm && effects.lightning && !reduced) {
      const s = strike.current;
      s.next -= dt;
      if (s.next <= 0) {
        s.next = 4.5 + Math.random() * 8.5 - stormAmt * 2.2;
        s.age = 0;
        if (audioRef && audioRef.current && audioRef.current.playThunder) {
          audioRef.current.playThunder(0.25 + Math.random() * 0.55, 0.75 + Math.random() * 0.25);
        }
      }
      s.age += dt;
      if (s.age < 0.75) {
        // double-pulse flicker
        flash = Math.max(0, Math.exp(-s.age * 9.0) * (0.65 + 0.35 * Math.sin(s.age * 130.0)) + Math.exp(-s.age * 26.0));
      }
    }
    DRIFT_SHARED.uFlash.value = flash;
    if (flashLight.current) flashLight.current.intensity = flash * 7.5;

    if (rainOn) {
      rainMat.uniforms.uTime.value = t;
      rainMat.uniforms.uCamPos.value.copy(camera.position);
      rainMat.uniforms.uTilt.value = 0.10 + stormAmt * 0.17;
    }
    if (snowOn) {
      snowMat.uniforms.uTime.value = t;
      snowMat.uniforms.uCamPos.value.copy(camera.position);
    }
    if (rainOn && splashMesh.current) {
      for (let i = 0; i < SPLASH_COUNT; i++) {
        const s = splashData[i];
        const life = (t * s.speed + s.phase) % 1.0;
        const sc = 0.07 + life * 0.25;
        dummy.position.set(camera.position.x + s.ox, 0.032, camera.position.z + s.oz);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(sc, sc, 1);
        dummy.updateMatrix();
        splashMesh.current.setMatrixAt(i, dummy.matrix);
      }
      splashMesh.current.instanceMatrix.needsUpdate = true;
    }
  });

  useEffect(() => () => {
    rainGeo.dispose();
    snowGeo.dispose();
    rainMat.dispose();
    snowMat.dispose();
    rippleTex.dispose();
  }, [rainGeo, snowGeo, rainMat, snowMat, rippleTex]);

  if (!enabled) return null;
  return (
    <group>
      {rainOn && <mesh ref={rainMesh} geometry={rainGeo} material={rainMat} frustumCulled={false} />}
      {snowOn && <mesh ref={snowMesh} geometry={snowGeo} material={snowMat} frustumCulled={false} />}
      {rainOn && (
        <instancedMesh ref={splashMesh} args={[null, null, SPLASH_COUNT]} frustumCulled={false}>
          <planeGeometry args={[1, 1]} />
          <meshBasicMaterial map={rippleTex} transparent opacity={0.3} blending={THREE.AdditiveBlending} depthWrite={false} />
        </instancedMesh>
      )}
      <directionalLight ref={flashLight} position={[40, 80, -50]} intensity={0} color="#cfe0ff" />
    </group>
  );
}

// Backwards-compatible alias (older debug captures import RainSystem by name).
export const RainSystem = WeatherSystem;

// Billboarded soft smoke, water spray, and spark particles (no chunky sphere balls! — Prompts 33, 44).
export function DriftParticles({ carsRef, softTex, enabled }) {
  const MAX = 160;
  const groupRef = useRef();
  const pool = useMemo(() => Array.from({ length: MAX }, () => ({
    active: false, x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 0.4, spark: false,
  })), []);
  const sprites = useRef([]);
  const cursor = useRef(0);
  const lastHitSeen = useRef(new Map());

  const spawn = (x, y, z, vx, vy, vz, life, size, spark = false) => {
    const p = pool[cursor.current];
    cursor.current = (cursor.current + 1) % MAX;
    p.active = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.age = 0; p.life = life; p.size = size;
    p.spark = spark;
  };

  useFrame((_, rawDt) => {
    if (!enabled) return;
    const dt = Math.min(0.05, rawDt);
    const list = carsRef.current || [];

    for (let i = 0; i < list.length; i++) {
      const c = list[i] && list[i].current;
      if (!c) continue;
      const fx = Math.sin(c.y || 0), fz = Math.cos(c.y || 0);
      const rx = -fz, rz = fx;
      if ((c.dr || c.sp > 18) && Math.random() < (c.dr ? 0.85 : 0.28)) {
        const side = Math.random() < 0.5 ? -0.9 : 0.9;
        spawn(
          c.x - fx * 1.45 + rx * side, 0.24, c.z - fz * 1.45 + rz * side,
          (Math.random() - 0.5) * 1.2, 0.5 + Math.random() * 0.9, (Math.random() - 0.5) * 1.2,
          c.dr ? 0.85 : 0.42, c.dr ? 1.15 : 0.55, false
        );
      }
      const prevHit = lastHitSeen.current.get(c.id) || 0;
      if (c.ha && c.ha !== prevHit) {
        lastHitSeen.current.set(c.id, c.ha);
        for (let k = 0; k < 12; k++) {
          spawn(
            c.x + (Math.random() - 0.5) * 1.2, 0.55, c.z + (Math.random() - 0.5) * 1.2,
            (Math.random() - 0.5) * 9, 2 + Math.random() * 5, (Math.random() - 0.5) * 9,
            0.45 + Math.random() * 0.25, 0.35, true
          );
        }
      }
    }

    for (let i = 0; i < MAX; i++) {
      const p = pool[i];
      const sp = sprites.current[i];
      if (!sp) continue;
      if (!p.active) { sp.visible = false; continue; }
      p.age += dt;
      if (p.age >= p.life) { p.active = false; sp.visible = false; continue; }
      const k = p.age / p.life;
      if (p.spark) p.vy -= 14 * dt;
      p.x += p.vx * dt;
      p.y = Math.max(0.08, p.y + p.vy * dt);
      p.z += p.vz * dt;
      sp.visible = true;
      sp.position.set(p.x, p.y, p.z);
      const sc = p.spark ? p.size * (1 - k * 0.7) : p.size * (0.7 + k * 2.0);
      sp.scale.set(sc, sc, 1);
      sp.material.opacity = (p.spark ? 0.85 : 0.24) * (1 - k);
      sp.material.color.set(p.spark ? '#ffd07a' : '#a8b8d0');
    }
  });

  if (!enabled) return null;
  return (
    <group ref={groupRef}>
      {Array.from({ length: MAX }, (_, i) => (
        <sprite key={i} ref={(el) => { sprites.current[i] = el; }} visible={false}>
          <spriteMaterial map={softTex} transparent opacity={0.24} blending={THREE.AdditiveBlending} depthWrite={false} />
        </sprite>
      ))}
    </group>
  );
}
