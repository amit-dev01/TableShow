import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { sampleAtS } from './tracks.js';

// Pool of 8 real PointLights + soft Gaussian halo Sprites snapped to the exact lamp bulb tips (Prompt 6).
export function PooledStreetLamps({ track, city, carsRef, softTex, enabled }) {
  const lights = useRef([]);
  const halos = useRef([]);

  const lampList = useMemo(() => {
    const out = [];
    const count = Math.floor(track.length / city.lampSpacing);
    const armReach = city.id === 'london' ? 0.0 : city.id === 'tokyo' ? 1.85 : 1.58;
    for (let i = 0; i < count; i++) {
      const p = sampleAtS(track, i * city.lampSpacing);
      for (const side of [-1, 1]) {
        const lat = side * (track.halfWidth + 1.35);
        const lx = p.x + p.rx * lat - side * p.rx * armReach;
        const lz = p.z + p.rz * lat - side * p.rz * armReach;
        const ly = city.id === 'london' ? 6.24 : city.id === 'tokyo' ? 7.25 : 6.72;
        out.push(new THREE.Vector3(lx, ly, lz));
      }
    }
    return out;
  }, [track, city]);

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

// Fine, soft-tapered GPU rain streaks + delicate circular road ripples (Prompt 4).
// Avoids thick white lines and chunky polygons!
export function RainSystem({ enabled, city }) {
  const { camera } = useThree();
  const rainMesh = useRef();
  const splashMesh = useRef();
  const RAIN_COUNT = 3200;
  const SPLASH_COUNT = 420;

  const rainMat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uColor: { value: new THREE.Color(city.lampColor).lerp(new THREE.Color('#b6d4ff'), 0.72) },
      uTilt: { value: 0.11 },
    },
    vertexShader: `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform vec3 uCamPos;
      uniform float uTilt;
      varying float vAlpha;
      varying float vV;
      void main() {
        vec3 box = vec3(32.0, 18.0, 42.0);
        float speed = 13.5 + aSeed.z * 4.5;
        vec3 local = aSeed * box;
        local.y = mod(local.y - uTime * speed, box.y) - 1.0;
        local.x += local.y * uTilt;
        vec3 worldBase = local + vec3(uCamPos.x - box.x * 0.5, 0.0, uCamPos.z - box.z * 0.5);
        // Ultra-thin streak width (0.008m) so rain reads silky and cinematic!
        vec3 p = position * vec3(0.0085, 0.36 + aSeed.y * 0.28, 0.0085);
        p.x -= p.y * uTilt;
        vec4 mv = modelViewMatrix * vec4(worldBase + p, 1.0);
        float dist = length(mv.xyz);
        // Fade closer than 1.8m and soften far distance (Prompt 4)
        float lightFade = 0.28 + 0.72 * exp(-dist * 0.065);
        vAlpha = smoothstep(1.8, 4.5, dist) * (1.0 - smoothstep(18.0, 40.0, dist)) * 0.26 * lightFade;
        vV = uv.y;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      varying float vAlpha;
      varying float vV;
      void main() {
        // Taper streak ends smoothly to 0
        float tip = smoothstep(0.0, 0.35, vV) * smoothstep(1.0, 0.65, vV);
        gl_FragColor = vec4(uColor, vAlpha * tip);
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
    const t = new THREE.CanvasTexture(c);
    return t;
  }, []);

  const { rainGeo, splashData } = useMemo(() => {
    const base = new THREE.PlaneGeometry(1, 1);
    const inst = new THREE.InstancedBufferGeometry();
    inst.index = base.index;
    inst.attributes.position = base.attributes.position;
    inst.attributes.uv = base.attributes.uv;
    const seeds = new Float32Array(RAIN_COUNT * 3);
    for (let i = 0; i < RAIN_COUNT * 3; i++) seeds[i] = Math.random();
    inst.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
    inst.instanceCount = RAIN_COUNT;

    const sd = Array.from({ length: SPLASH_COUNT }, () => ({
      ox: (Math.random() - 0.5) * 28,
      oz: (Math.random() - 0.5) * 34,
      phase: Math.random(),
    }));
    base.dispose();
    return { rainGeo: inst, splashData: sd };
  }, []);

  const dummy = useMemo(() => new THREE.Object3D(), []);
  useFrame((state) => {
    if (!enabled) return;
    const t = state.clock.elapsedTime;
    rainMat.uniforms.uTime.value = t;
    rainMat.uniforms.uCamPos.value.copy(camera.position);

    if (splashMesh.current) {
      for (let i = 0; i < SPLASH_COUNT; i++) {
        const s = splashData[i];
        const life = (t * 6.0 + s.phase) % 1.0; // ~0.16s ripple life
        const sc = 0.08 + life * 0.24;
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
    rainMat.dispose();
    rippleTex.dispose();
  }, [rainGeo, rainMat, rippleTex]);

  if (!enabled) return null;
  return (
    <group>
      <mesh ref={rainMesh} geometry={rainGeo} material={rainMat} frustumCulled={false} />
      <instancedMesh ref={splashMesh} args={[null, null, SPLASH_COUNT]} frustumCulled={false}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={rippleTex} transparent opacity={0.28} blending={THREE.AdditiveBlending} depthWrite={false} />
      </instancedMesh>
    </group>
  );
}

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
