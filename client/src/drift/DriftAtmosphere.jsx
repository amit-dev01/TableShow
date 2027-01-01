import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { DRIFT_SHARED, FOG_UNIFORMS, buildLampPositions } from './driftState.js';

// Pool of 8 real PointLights + soft Gaussian halo Sprites snapped to the exact lamp bulb tips (PDF pp. 6 & 9).
// Intensity capped (~55 at decay=2, distance=28) so specular on clearcoat car paint never overflows HalfFloat HDR.
export function PooledStreetLamps({ track, city, carsRef, softTex, enabled, quality = 'high' }) {
  const LAMP_COUNT = quality === 'low' ? 3 : quality === 'medium' ? 5 : 8;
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

    for (let i = 0; i < LAMP_COUNT; i++) {
      const l = lights.current[i];
      const h = halos.current[i];
      const entry = sortedScratch[i];
      if (!l || !entry) continue;
      l.position.copy(entry.pos);
      const dist = Math.sqrt(Math.max(0, entry.d2));
      const fade = THREE.MathUtils.clamp(1.0 - (dist - 12) / 52, 0.0, 1.0);
      // Extra minimum clearance guard so near-bulb clearcoat paint never clips
      const safeClear = THREE.MathUtils.clamp((dist - 1.8) / 2.2, 0.35, 1.0);
      l.intensity = 55 * fade * safeClear;
      if (h) {
        h.position.copy(entry.pos);
        h.visible = fade > 0.04;
        h.material.opacity = 0.34 * fade;
      }
    }
  });

  if (!enabled) return null;
  return (
    <group>
      {Array.from({ length: LAMP_COUNT }, (_, i) => (
        <group key={i}>
          <pointLight
            ref={(el) => { lights.current[i] = el; }}
            color={city.lampColor}
            intensity={55}
            distance={28}
            decay={2}
          />
          <sprite ref={(el) => { halos.current[i] = el; }} scale={[7.0, 7.0, 1]} visible={false}>
            <spriteMaterial
              map={softTex}
              color={city.lampColor}
              transparent
              opacity={0.34}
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
// PDF pp. 7, 9, 29, 30: GPU weather system.
// - Rain: ultra-thin silky streaks (0.0055m wide, 0.32–0.55m long), bright near streetlamps
//   and camera headlight cone, faint in dark gaps, faded closer than 1.6m to camera.
// - Ground splashes: subtle translucent splash-crown droplets/sparks (0.06–0.10m tall,
//   0.16s flash right at road contact, opacity ~0.18) — ZERO stamped hollow white rings!
// - Snow: drifting billboard flakes with sway (replaces rain when Snow is ON).
// - Lightning: multi-pulse flash driving sky, fog, scene light and thunder audio.
// ---------------------------------------------------------------------------------------
export function WeatherSystem({ enabled, city, audioRef, effects, quality = 'high' }) {
  const { camera } = useThree();
  const rainMesh = useRef();
  const snowMesh = useRef();
  const splashMesh = useRef();
  const flashLight = useRef();
  const camFwd = useMemo(() => new THREE.Vector3(0, 0, -1), []);
  const strike = useRef({ next: 4 + Math.random() * 4, age: 10 });

  const qFactor = quality === 'low' ? 0.5 : quality === 'medium' ? 0.75 : 1.0;
  const RAIN_COUNT = Math.max(350, Math.floor(2800 * qFactor));
  const SNOW_COUNT = Math.max(260, Math.floor(1400 * qFactor));
  const SPLASH_COUNT = Math.max(80, Math.floor(240 * qFactor));

  const rainMat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      uBaseColor: { value: new THREE.Color('#c8dcf8') },
      uLampPos: FOG_UNIFORMS.uLampPos,
      uLampCol: FOG_UNIFORMS.uLampCol,
      uLampCount: FOG_UNIFORMS.uLampCount,
      uTilt: { value: 0.11 },
      uStorm: DRIFT_SHARED.uStorm,
      uFlash: DRIFT_SHARED.uFlash,
    },
    vertexShader: `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform vec3 uCamPos;
      uniform vec3 uCamFwd;
      uniform vec3 uBaseColor;
      uniform vec3 uLampPos[4];
      uniform vec3 uLampCol[4];
      uniform float uLampCount;
      uniform float uTilt;
      uniform float uStorm;
      varying float vAlpha;
      varying float vV;
      varying vec3 vTint;
      void main() {
        vec3 box = vec3(32.0, 18.0, 42.0);
        float speed = (13.8 + aSeed.z * 4.4) * (1.0 + uStorm * 0.42);
        vec3 local = aSeed * box;
        local.y = mod(local.y - uTime * speed, box.y) - 1.0;
        local.x += local.y * uTilt;
        vec3 worldBase = local + vec3(uCamPos.x - box.x * 0.5, 0.0, uCamPos.z - box.z * 0.5);
        // Ultra-thin silky streaks: 0.0055m wide, 0.32–0.55m long
        float streakLen = 0.32 + aSeed.y * 0.19 + clamp(uStorm, 0.0, 1.0) * 0.04;
        vec3 p = position * vec3(0.0055, streakLen, 0.0055);
        p.x -= p.y * uTilt;
        vec3 worldPos = worldBase + p;
        vec4 mv = modelViewMatrix * vec4(worldPos, 1.0);
        float dist = length(mv.xyz);

        // Faint baseline in dark gaps; brighten near streetlamps & headlight cone
        vec3 litCol = uBaseColor * 0.14;
        float litAmt = 0.12;
        for (int j = 0; j < 4; j++) {
          if (float(j) >= uLampCount) break;
          vec3 dl = worldBase - uLampPos[j];
          float d2 = dot(dl, dl);
          float att = 1.0 / (1.0 + d2 * 0.065);
          litCol += uLampCol[j] * att * 1.15;
          litAmt += att * 0.95;
        }
        // Forward headlight cone brightness right ahead of camera/taxi
        vec3 toDrop = worldBase - uCamPos;
        float tdLen = length(toDrop);
        if (tdLen > 1.5 && tdLen < 28.0) {
          vec3 tdDir = toDrop / tdLen;
          float cone = smoothstep(0.68, 0.96, dot(tdDir, uCamFwd));
          float range = (1.0 - smoothstep(12.0, 28.0, tdLen)) * smoothstep(2.0, 6.5, tdLen);
          float headAmt = cone * range * 0.85;
          litCol += vec3(1.0, 0.90, 0.72) * headAmt;
          litAmt += headAmt;
        }
        // Fallback so rain remains subtly readable when FXDriver isn't mounted (e.g. split-screen)
        if (uLampCount < 0.5) {
          float fall = 0.18 + 0.44 * exp(-dist * 0.075);
          litCol += uBaseColor * fall * 0.5;
          litAmt += fall * 0.5;
        }

        vTint = clamp(litCol / max(litAmt, 0.08), vec3(0.0), vec3(2.2));
        float nearFade = smoothstep(1.6, 3.2, dist);
        float farFade = 1.0 - smoothstep(17.0, 38.0, dist);
        float stormBoost = 0.95 + clamp(uStorm, 0.0, 1.0) * 0.22;
        vAlpha = clamp(nearFade * farFade * litAmt * 0.40 * stormBoost, 0.0, 0.62);
        vV = uv.y;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uFlash;
      varying float vAlpha;
      varying float vV;
      varying vec3 vTint;
      void main() {
        float tip = smoothstep(0.0, 0.28, vV) * smoothstep(1.0, 0.62, vV);
        float flash = clamp(uFlash, 0.0, 1.5);
        vec3 col = clamp(vTint + vec3(0.45, 0.58, 0.85) * flash, vec3(0.0), vec3(2.5));
        float a = clamp(vAlpha * tip * (1.0 + flash * 1.1), 0.0, 0.78);
        if (a < 0.004) discard;
        gl_FragColor = vec4(col, a);
      }
    `,
  }), []);

  // Tiny GPU splash-crown droplets/sparks right at road contact (0.06–0.10m tall, 0.16s flash, opacity ~0.18)
  const splashMat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uBaseColor: { value: new THREE.Color('#dce9ff') },
      uLampPos: FOG_UNIFORMS.uLampPos,
      uLampCol: FOG_UNIFORMS.uLampCol,
      uLampCount: FOG_UNIFORMS.uLampCount,
      uFlash: DRIFT_SHARED.uFlash,
    },
    vertexShader: `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform vec3 uCamPos;
      uniform vec3 uBaseColor;
      uniform vec3 uLampPos[4];
      uniform vec3 uLampCol[4];
      uniform float uLampCount;
      varying vec2 vUv;
      varying float vLife;
      varying float vAlpha;
      varying vec3 vTint;
      void main() {
        vec2 box = vec2(26.0, 32.0);
        // Each slot flashes for 0.16s inside a ~0.58s staggered cycle so impacts sparkle sparsely
        float period = 0.46 + aSeed.z * 0.34;
        float tLocal = mod(uTime + aSeed.z * 7.3, period);
        float life = tLocal / 0.16;
        float alive = step(life, 1.0);

        float cell = mod(floor((uTime + aSeed.z * 7.3) / period), 256.0);
        float rx = fract(sin(cell * 12.9898 + aSeed.x * 78.233) * 43758.5453);
        float rz = fract(sin(cell * 39.3468 + aSeed.y * 41.123) * 24634.6345);
        vec3 base = vec3(
          uCamPos.x + (rx - 0.5) * box.x,
          0.02,
          uCamPos.z + (rz - 0.5) * box.y
        );

        float h = (0.06 + aSeed.y * 0.04) * (0.45 + 0.55 * sin(clamp(life, 0.0, 1.0) * 3.14159));
        float w = 0.032 + aSeed.x * 0.024 + life * 0.018;

        // Cylindrical billboard: face camera horizontally, stay vertical in world Y
        vec3 toCam = uCamPos - base;
        float horizLen = sqrt(max(toCam.x * toCam.x + toCam.z * toCam.z, 1e-4));
        vec3 right = vec3(toCam.z / horizLen, 0.0, -toCam.x / horizLen);
        vec3 worldPos = base + right * (position.x * w) + vec3(0.0, (position.y + 0.5) * h, 0.0);

        vec4 mv = modelViewMatrix * vec4(worldPos, 1.0);
        float dist = length(mv.xyz);

        vec3 tint = uBaseColor * 0.25;
        float lit = 0.35;
        for (int j = 0; j < 4; j++) {
          if (float(j) >= uLampCount) break;
          vec3 dl = base - uLampPos[j];
          float att = 1.0 / (1.0 + dot(dl, dl) * 0.06);
          tint += uLampCol[j] * att * 0.9;
          lit += att * 0.85;
        }
        vTint = clamp(tint / max(lit, 0.2), vec3(0.0), vec3(2.0));
        float fadeDist = smoothstep(1.8, 3.6, dist) * (1.0 - smoothstep(14.0, 26.0, dist));
        float fadeLife = sin(clamp(life, 0.0, 1.0) * 3.14159);
        vAlpha = alive * fadeDist * fadeLife * clamp(0.16 + lit * 0.08, 0.0, 0.24);
        vLife = clamp(life, 0.0, 1.0);
        vUv = uv;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform float uFlash;
      varying vec2 vUv;
      varying float vLife;
      varying float vAlpha;
      varying vec3 vTint;
      void main() {
        // Three tiny diverging micro-droplet sparks forming a delicate crown — zero hollow rings!
        float x = (vUv.x - 0.5) * 2.0;
        float y = vUv.y;
        float spread = 0.16 + vLife * 0.38;
        float rise = 0.18 + vLife * 0.52;
        float dCenter = length(vec2(x * 1.4, (y - rise * 0.85) * 1.6));
        float dLeft = length(vec2((x + spread) * 1.65, (y - rise * 0.65) * 1.8));
        float dRight = length(vec2((x - spread) * 1.65, (y - rise * 0.65) * 1.8));
        float dBase = length(vec2(x * 1.05, (y - 0.12) * 3.4));
        float drops = smoothstep(0.32, 0.04, dCenter)
          + smoothstep(0.28, 0.04, dLeft) * 0.85
          + smoothstep(0.28, 0.04, dRight) * 0.85
          + smoothstep(0.65, 0.0, dBase) * 0.45;
        float a = clamp(drops * vAlpha * (1.0 + clamp(uFlash, 0.0, 1.0) * 0.6), 0.0, 0.24);
        if (a < 0.004) discard;
        gl_FragColor = vec4(vTint, a);
      }
    `,
  }), []);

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

  const { rainGeo, snowGeo, splashGeo } = useMemo(() => {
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
    const splash = mkInst(SPLASH_COUNT);
    base.dispose();

    return { rainGeo: rain, snowGeo: snow, splashGeo: splash };
  }, [RAIN_COUNT, SNOW_COUNT, SPLASH_COUNT]);

  const rainOn = enabled && !effects.snow;
  const snowOn = enabled && effects.snow;

  useEffect(() => {
    rainGeo.instanceCount = RAIN_COUNT;
    snowGeo.instanceCount = SNOW_COUNT;
    splashGeo.instanceCount = SPLASH_COUNT;
  }, [rainGeo, snowGeo, splashGeo, RAIN_COUNT, SNOW_COUNT, SPLASH_COUNT]);

  useFrame((state, rawDt) => {
    if (!enabled) return;
    const dt = Math.min(0.05, rawDt);
    const t = state.clock.elapsedTime;
    const stormAmt = effects.storm ? (effects.stormIntensity ?? 0.65) : 0;
    DRIFT_SHARED.uStorm.value = THREE.MathUtils.clamp(Number.isFinite(stormAmt) ? stormAmt : 0, 0, 1);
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
        flash = Math.max(0, Math.exp(-s.age * 9.0) * (0.65 + 0.35 * Math.sin(s.age * 130.0)) + Math.exp(-s.age * 26.0));
      }
    }
    DRIFT_SHARED.uFlash.value = Number.isFinite(flash) ? THREE.MathUtils.clamp(flash, 0, 1.5) : 0;
    if (flashLight.current) flashLight.current.intensity = DRIFT_SHARED.uFlash.value * 6.5;

    if (rainOn) {
      camera.getWorldDirection(camFwd);
      rainMat.uniforms.uTime.value = t;
      rainMat.uniforms.uCamPos.value.copy(camera.position);
      rainMat.uniforms.uCamFwd.value.copy(camFwd);
      rainMat.uniforms.uTilt.value = 0.09 + DRIFT_SHARED.uStorm.value * 0.14;
      splashMat.uniforms.uTime.value = t;
      splashMat.uniforms.uCamPos.value.copy(camera.position);
    }
    if (snowOn) {
      snowMat.uniforms.uTime.value = t;
      snowMat.uniforms.uCamPos.value.copy(camera.position);
    }
  });

  useEffect(() => () => {
    rainGeo.dispose();
    snowGeo.dispose();
    splashGeo.dispose();
  }, [rainGeo, snowGeo, splashGeo]);
  useEffect(() => () => { rainMat.dispose(); }, [rainMat]);
  useEffect(() => () => { snowMat.dispose(); }, [snowMat]);
  useEffect(() => () => { splashMat.dispose(); }, [splashMat]);

  if (!enabled) return null;
  return (
    <group>
      {rainOn && <mesh ref={rainMesh} geometry={rainGeo} material={rainMat} frustumCulled={false} />}
      {rainOn && <mesh ref={splashMesh} geometry={splashGeo} material={splashMat} frustumCulled={false} />}
      {snowOn && <mesh ref={snowMesh} geometry={snowGeo} material={snowMat} frustumCulled={false} />}
      <directionalLight ref={flashLight} position={[40, 80, -50]} intensity={0} color="#cfe0ff" />
    </group>
  );
}

// Backwards-compatible alias (older debug captures import RainSystem by name).
export const RainSystem = WeatherSystem;

// Single-draw-call soft particle system (one THREE.Points mesh) for drift smoke, spray,
// and bright wall/car impact sparks + flash.
export function DriftParticles({ carsRef, softTex, enabled }) {
  const MAX = 320;
  const { size, gl } = useThree();
  const cursor = useRef(0);
  const lastHitSeen = useRef(new Map());
  const emitAcc = useRef(new Map());

  const { geometry, material, pool, position, color, pointSize, alpha } = useMemo(() => {
    const pool = Array.from({ length: MAX }, () => ({
      active: false, x: 0, y: -100, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 0.5,
      grow: 2.0, drag: 0, gravity: 0, r: 1, g: 1, b: 1, a: 0.2,
    }));
    const position = new Float32Array(MAX * 3);
    const color = new Float32Array(MAX * 3);
    const pointSize = new Float32Array(MAX);
    const alpha = new Float32Array(MAX);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(color, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(pointSize, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uMap: { value: softTex }, uScale: { value: 600 } },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uScale / max(-mv.z, 0.6), 1.0, 256.0);
          gl_Position = projectionMatrix * mv;
          vColor = aColor;
          vAlpha = aAlpha;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec4 t = texture2D(uMap, gl_PointCoord);
          float a = t.a * vAlpha;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vColor, a);
        }
      `,
    });
    return { geometry: geo, material: mat, pool, position, color, pointSize, alpha };
  }, [softTex]);

  useEffect(() => () => {
    geometry.dispose();
    material.dispose();
  }, [geometry, material]);

  const spawn = (x, y, z, vx, vy, vz, life, psize, grow, drag, gravity, r, g, b, a) => {
    const p = pool[cursor.current];
    cursor.current = (cursor.current + 1) % MAX;
    p.active = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.age = 0; p.life = life; p.size = psize; p.grow = grow; p.drag = drag; p.gravity = gravity;
    p.r = r; p.g = g; p.b = b; p.a = a;
  };

  useFrame((state, rawDt) => {
    if (!enabled) return;
    const dt = Math.min(0.05, rawDt);
    const cam = state.camera;
    material.uniforms.uScale.value = (size.height * gl.getPixelRatio()) / (2 * Math.tan((cam.fov * Math.PI) / 360));
    const list = carsRef.current || [];

    for (let i = 0; i < list.length; i++) {
      const c = list[i] && list[i].current;
      if (!c) continue;
      const fx = Math.sin(c.y || 0), fz = Math.cos(c.y || 0);
      const rx = -fz, rz = fx;
      const slipAbs = Math.abs(c.sl || 0);
      const heavySlide = c.dr || slipAbs > 0.16;
      const puddleSpray = c.sf === 1 && (c.sp || 0) > 12;
      // Time-based emission rate (particles per second) so smoke does not depend on frame rate.
      const rate = heavySlide ? 36 : puddleSpray ? 22 : (c.sp || 0) > 22 ? 8 : 0;
      if (rate > 0) {
        let acc = (emitAcc.current.get(c.id) || 0) + rate * dt;
        while (acc >= 1) {
          acc -= 1;
          const side = Math.random() < 0.5 ? -0.82 : 0.82;
          const sz = heavySlide ? 0.55 + Math.min(0.7, slipAbs * 1.3) : 0.45;
          spawn(
            c.x - fx * 1.38 + rx * side, 0.24, c.z - fz * 1.38 + rz * side,
            (Math.random() - 0.5) * 1.6, 0.5 + Math.random() * 1.0, (Math.random() - 0.5) * 1.6,
            heavySlide ? 0.95 : 0.5, sz, 2.2, 1.2, 0, 0.62, 0.70, 0.88, heavySlide ? 0.17 : 0.12
          );
        }
        emitAcc.current.set(c.id, acc);
      }

      const prevHit = lastHitSeen.current.get(c.id) || 0;
      if (c.ha && c.ha !== prevHit) {
        lastHitSeen.current.set(c.id, c.ha);
        const sx = Number.isFinite(c.hpx) ? c.hpx : c.x;
        const sz = Number.isFinite(c.hpz) ? c.hpz : c.z;
        const strength = Math.min(1, Math.max(0.25, c.hs || 0.35));
        // Bright impact flash at the contact point.
        spawn(sx, 0.55, sz, 0, 0.3, 0, 0.14, 1.7 + strength * 1.3, 0.5, 0, 0, 1.0, 0.86, 0.6, 0.95);
        // Hot sparks that fly out and fall under gravity.
        const count = Math.round(16 + strength * 18);
        for (let k = 0; k < count; k++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 5 + Math.random() * 13;
          spawn(
            sx + (Math.random() - 0.5) * 0.3, 0.45 + Math.random() * 0.25, sz + (Math.random() - 0.5) * 0.3,
            Math.cos(ang) * spd, 1.5 + Math.random() * 6.5, Math.sin(ang) * spd,
            0.38 + Math.random() * 0.34, 0.17 + Math.random() * 0.08, 0.2, 0.6, 16,
            1.0, 0.66 + Math.random() * 0.22, 0.28, 0.95
          );
        }
        // Short grey dust puffs around the scrape.
        for (let k = 0; k < 4; k++) {
          spawn(
            sx + (Math.random() - 0.5) * 0.5, 0.35, sz + (Math.random() - 0.5) * 0.5,
            (Math.random() - 0.5) * 2.2, 0.35 + Math.random() * 0.5, (Math.random() - 0.5) * 2.2,
            0.65 + Math.random() * 0.25, 0.55, 2.4, 1.5, 0,
            0.55, 0.58, 0.68, 0.3
          );
        }
      }
    }

    for (let i = 0; i < MAX; i++) {
      const p = pool[i];
      const o = i * 3;
      if (!p.active) {
        position[o] = 0; position[o + 1] = -100; position[o + 2] = 0;
        alpha[i] = 0; pointSize[i] = 0;
        continue;
      }
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        position[o + 1] = -100;
        alpha[i] = 0; pointSize[i] = 0;
        continue;
      }
      const k = Math.min(1, p.age / Math.max(p.life, 0.01));
      if (p.gravity) p.vy -= p.gravity * dt;
      if (p.drag) {
        const d = Math.max(0, 1 - p.drag * dt);
        p.vx *= d; p.vy *= d; p.vz *= d;
      }
      p.x += p.vx * dt;
      p.y = Math.max(0.06, p.y + p.vy * dt);
      p.z += p.vz * dt;
      position[o] = p.x; position[o + 1] = p.y; position[o + 2] = p.z;
      color[o] = p.r; color[o + 1] = p.g; color[o + 2] = p.b;
      pointSize[i] = p.size * (1 + k * p.grow);
      alpha[i] = p.a * (1 - k) * Math.min(1, k * 14);
    }

    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.aColor.needsUpdate = true;
    geometry.attributes.aSize.needsUpdate = true;
    geometry.attributes.aAlpha.needsUpdate = true;
  });

  if (!enabled) return null;
  return <points geometry={geometry} material={material} frustumCulled={false} />;
}

// Persistent instanced dual rear-tire skid marks driven by real Pacejka slipAngle > 0.18 rad.
export function DriftSkidMarks({ carsRef, enabled }) {
  const MAX = 260;
  const meshRef = useRef();
  const cursor = useRef(0);
  const ages = useMemo(() => new Float32Array(MAX).fill(99), []);
  const posX = useMemo(() => new Float32Array(MAX), []);
  const posZ = useMemo(() => new Float32Array(MAX), []);
  const yaws = useMemo(() => new Float32Array(MAX), []);
  const lastSpawn = useRef(new Map());
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const LIFE = 11.0;

  useFrame((_, rawDt) => {
    const m = meshRef.current;
    if (!enabled || !m) return;
    const dt = Math.min(0.05, rawDt);
    const list = carsRef.current || [];

    for (let i = 0; i < list.length; i++) {
      const c = list[i] && list[i].current;
      if (!c) continue;
      const slipAbs = Math.abs(c.sl || 0);
      if (slipAbs > 0.18 && (c.sp || 0) > 8) {
        const fx = Math.sin(c.y || 0), fz = Math.cos(c.y || 0);
        const rx = -fz, rz = fx;
        const bx = c.x - fx * 1.24;
        const bz = c.z - fz * 1.24;
        const prev = lastSpawn.current.get(c.id);
        if (!prev || Math.hypot(bx - prev.x, bz - prev.z) > 0.72) {
          lastSpawn.current.set(c.id, { x: bx, z: bz });
          const vYaw = Math.atan2(c.vx || fx, c.vz || fz);
          for (const side of [-0.79, 0.79]) {
            const idx = cursor.current;
            cursor.current = (cursor.current + 1) % MAX;
            posX[idx] = bx + rx * side;
            posZ[idx] = bz + rz * side;
            yaws[idx] = vYaw;
            ages[idx] = 0;
          }
        }
      }
    }

    for (let i = 0; i < MAX; i++) {
      ages[i] += dt;
      if (ages[i] >= LIFE) {
        dummy.scale.set(0, 0, 0);
        dummy.position.set(0, -10, 0);
      } else {
        const fade = Math.max(0.05, 1 - ages[i] / LIFE);
        dummy.position.set(posX[i], 0.018, posZ[i]);
        dummy.rotation.set(-Math.PI / 2, 0, yaws[i]);
        dummy.scale.set(0.24 * fade, 0.88, 1);
      }
      dummy.updateMatrix();
      m.setMatrixAt(i, dummy.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  });

  if (!enabled) return null;
  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, MAX]} frustumCulled={false}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial color="#0b0d12" transparent opacity={0.44} depthWrite={false} polygonOffset polygonOffsetFactor={-1} />
    </instancedMesh>
  );
}
