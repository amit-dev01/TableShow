import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { sampleAtS } from './tracks.js';

// Prompt 35: ambient city traffic — slow civilian cars looping the track in the outer lanes.
// 4 instanced meshes total (body, cabin, headlights, taillights) = 4 draw calls.
export function AmbientTraffic({ track, city, enabled, quality = 'high' }) {
  const COUNT = quality === 'low' ? 3 : 5;
  const bodyRef = useRef(), cabinRef = useRef(), headRef = useRef(), tailRef = useRef();

  const cars = useMemo(() => {
    const palette = ['#d6d3d1', '#334155', '#b91c1c', '#0f766e', '#a16207', '#1d4ed8', '#e2e8f0'];
    // Keep civilian traffic near the kerbs and well ahead of the start grid
    return Array.from({ length: COUNT }, (_, i) => ({
      s: (70 + (i / COUNT) * track.length * 0.82 + (i * 37) % 40) % track.length,
      lane: i % 2 === 0 ? -5.7 : 5.7,
      speed: 8 + ((i * 7) % 4),
      color: palette[(i + (track.id === 'tokyo' ? 2 : 0)) % palette.length],
    }));
  }, [track, COUNT]);

  const tmp = useMemo(() => ({
    base: new THREE.Matrix4(), local: new THREE.Matrix4(), out: new THREE.Matrix4(),
    pos: new THREE.Vector3(), quat: new THREE.Quaternion(), scl: new THREE.Vector3(), eul: new THREE.Euler(),
  }), []);

  useEffect(() => {
    if (bodyRef.current) {
      cars.forEach((c, i) => bodyRef.current.setColorAt(i, new THREE.Color(c.color)));
      if (bodyRef.current.instanceColor) bodyRef.current.instanceColor.needsUpdate = true;
    }
  }, [cars]);

  useFrame((_, rawDt) => {
    if (!enabled) return;
    const dt = Math.min(0.05, rawDt);
    const body = bodyRef.current, cabin = cabinRef.current, head = headRef.current, tail = tailRef.current;
    if (!body || !cabin || !head || !tail) return;

    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      c.s = (c.s + c.speed * dt) % track.length;
      const p = sampleAtS(track, c.s);
      const yaw = Math.atan2(p.tx, p.tz);
      tmp.pos.set(p.x + p.rx * c.lane, 0, p.z + p.rz * c.lane);
      tmp.eul.set(0, yaw, 0);
      tmp.quat.setFromEuler(tmp.eul);
      tmp.scl.set(1, 1, 1);
      tmp.base.compose(tmp.pos, tmp.quat, tmp.scl);

      const put = (mesh, ox, oy, oz, sx, sy, sz) => {
        tmp.pos.set(ox, oy, oz);
        tmp.quat.identity();
        tmp.scl.set(sx, sy, sz);
        tmp.local.compose(tmp.pos, tmp.quat, tmp.scl);
        tmp.out.multiplyMatrices(tmp.base, tmp.local);
        mesh.setMatrixAt(i, tmp.out);
      };
      put(body, 0, 0.56, 0, 1.78, 0.55, 4.1);
      put(cabin, 0, 1.0, -0.15, 1.5, 0.46, 1.9);
      put(head, 0, 0.62, 2.07, 1.45, 0.09, 0.06);
      put(tail, 0, 0.66, -2.07, 1.5, 0.08, 0.06);
    }
    body.instanceMatrix.needsUpdate = true;
    cabin.instanceMatrix.needsUpdate = true;
    head.instanceMatrix.needsUpdate = true;
    tail.instanceMatrix.needsUpdate = true;
  });

  if (!enabled) return null;
  return (
    <group>
      <instancedMesh ref={bodyRef} args={[null, null, COUNT]} frustumCulled={false} castShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#ffffff" roughness={0.42} metalness={0.35} />
      </instancedMesh>
      <instancedMesh ref={cabinRef} args={[null, null, COUNT]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#0f172a" roughness={0.12} metalness={0.5} />
      </instancedMesh>
      <instancedMesh ref={headRef} args={[null, null, COUNT]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#fff1d0" toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={tailRef} args={[null, null, COUNT]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial color="#ff3344" toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

// Prompts 14 / 35 / 42: procedural walking crowd on the sidewalks.
// Simple readable human proportions (head / torso / swinging legs), idle sway for groups,
// umbrellas pop open in rain or snow, all animated with walk-cycle phase offsets.
// 5 instanced meshes total = 5 draw calls for the whole crowd.
export function SidewalkCrowd({ track, city, enabled, weatherOn, quality = 'high' }) {
  const COUNT = quality === 'low' ? 14 : quality === 'medium' ? 24 : 32;
  const torsoRef = useRef(), headRef = useRef(), legLRef = useRef(), legRRef = useRef(), umbRef = useRef();

  const peds = useMemo(() => {
    const clothes = ['#c8b6a6', '#334155', '#b45309', '#0e7490', '#6d28d9', '#9f1239', '#475569', '#a16207', '#e2e8f0', '#1e3a8a'];
    const skin = ['#e8b48c', '#c68863', '#8d5524', '#f1c9a5', '#6b4226'];
    const hw = track.halfWidth;
    return Array.from({ length: COUNT }, (_, i) => {
      const side = i % 2 === 0 ? 1 : -1;
      const idle = i % 5 === 4;
      return {
        s: (i / COUNT) * track.length + (i * 13) % 20,
        side,
        lat: side * (hw + 1.35 + ((i * 7) % 10) * 0.3),
        dir: idle ? 0 : (i % 4 < 2 ? 1 : -1),
        speed: 0.85 + ((i * 3) % 5) * 0.16,
        phase: (i * 1.7) % 6.28,
        freq: 4.2 + ((i * 5) % 4) * 0.5,
        scale: 0.92 + ((i * 11) % 5) * 0.035,
        yawJitter: ((i * 17) % 9 - 4) * 0.14,
        cloth: clothes[i % clothes.length],
        skin: skin[i % skin.length],
        umb: i % 3 !== 0,
        umbColor: city.accentNeon[i % city.accentNeon.length],
      };
    });
  }, [track, city, COUNT]);

  useEffect(() => {
    const set = (mesh, get) => {
      if (!mesh) return;
      peds.forEach((p, i) => mesh.setColorAt(i, new THREE.Color(get(p, i))));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };
    set(torsoRef.current, (p) => p.cloth);
    set(headRef.current, (p) => p.skin);
    set(legLRef.current, (p) => '#1e293b');
    set(legRRef.current, (p) => '#1e293b');
    set(umbRef.current, (p) => p.umbColor);
  }, [peds]);

  const tmp = useMemo(() => ({
    base: new THREE.Matrix4(), local: new THREE.Matrix4(), out: new THREE.Matrix4(),
    pos: new THREE.Vector3(), quat: new THREE.Quaternion(), scl: new THREE.Vector3(), eul: new THREE.Euler(),
  }), []);

  useFrame((state, rawDt) => {
    if (!enabled) return;
    const dt = Math.min(0.05, rawDt);
    const t = state.clock.elapsedTime;
    const torso = torsoRef.current, head = headRef.current, legL = legLRef.current, legR = legRRef.current;
    if (!torso || !head || !legL || !legR) return;
    const umb = umbRef.current;

    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      const walking = p.dir !== 0;
      if (walking) p.s = (p.s + p.dir * p.speed * dt + track.length) % track.length;
      const sp = sampleAtS(track, p.s);
      const x = sp.x + sp.rx * p.lat;
      const z = sp.z + sp.rz * p.lat;
      const walkYaw = Math.atan2(p.dir * sp.tx, p.dir * sp.tz);
      const idleYaw = Math.atan2(-p.side * sp.rx, -p.side * sp.rz) + p.yawJitter + Math.sin(t * 0.35 + p.phase) * 0.18;
      const yaw = walking ? walkYaw : idleYaw;
      const cyc = t * p.freq + p.phase;
      const swing = walking ? Math.sin(cyc) * 0.62 : 0;
      const bob = walking ? Math.abs(Math.sin(cyc)) * 0.045 : Math.sin(t * 1.1 + p.phase) * 0.015;

      tmp.pos.set(x, 0.16, z);
      tmp.eul.set(0, yaw, 0);
      tmp.quat.setFromEuler(tmp.eul);
      tmp.scl.set(p.scale, p.scale, p.scale);
      tmp.base.compose(tmp.pos, tmp.quat, tmp.scl);

      const put = (mesh, idx, ox, oy, oz, rotX, sx, sy, sz) => {
        tmp.pos.set(ox, oy + bob, oz);
        tmp.eul.set(rotX, 0, 0);
        tmp.quat.setFromEuler(tmp.eul);
        tmp.scl.set(sx, sy, sz);
        tmp.local.compose(tmp.pos, tmp.quat, tmp.scl);
        tmp.out.multiplyMatrices(tmp.base, tmp.local);
        mesh.setMatrixAt(idx, tmp.out);
      };

      put(torso, i, 0, 1.18, 0, walking ? 0.06 : 0, 0.44, 0.64, 0.27);
      put(head, i, 0, 1.64, 0.01, 0, 0.25, 0.27, 0.25);
      put(legL, i, -0.11, 0.52, 0, swing, 0.15, 0.64, 0.17);
      put(legR, i, 0.11, 0.52, 0, -swing, 0.15, 0.64, 0.17);
      if (umb) {
        const show = weatherOn && p.umb;
        put(umb, i, 0.12 * p.side, show ? 2.02 : -10, 0.02, 0.12, 1, 1, 1);
      }
    }
    torso.instanceMatrix.needsUpdate = true;
    head.instanceMatrix.needsUpdate = true;
    legL.instanceMatrix.needsUpdate = true;
    legR.instanceMatrix.needsUpdate = true;
    if (umb) umb.instanceMatrix.needsUpdate = true;
  });

  if (!enabled) return null;
  return (
    <group>
      <instancedMesh ref={torsoRef} args={[null, null, COUNT]} frustumCulled={false} castShadow>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#ffffff" roughness={0.86} />
      </instancedMesh>
      <instancedMesh ref={headRef} args={[null, null, COUNT]} frustumCulled={false}>
        <sphereGeometry args={[0.5, 8, 7]} />
        <meshStandardMaterial color="#ffffff" roughness={0.7} />
      </instancedMesh>
      <instancedMesh ref={legLRef} args={[null, null, COUNT]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#ffffff" roughness={0.88} />
      </instancedMesh>
      <instancedMesh ref={legRRef} args={[null, null, COUNT]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#ffffff" roughness={0.88} />
      </instancedMesh>
      <instancedMesh ref={umbRef} args={[null, null, COUNT]} frustumCulled={false}>
        <coneGeometry args={[0.62, 0.22, 9]} />
        <meshStandardMaterial color="#ffffff" roughness={0.5} side={THREE.DoubleSide} />
      </instancedMesh>
    </group>
  );
}

// Prompt 33: ambient dust motes, drifting leaves and embers around the camera (1 GPU draw call)
// plus a few slow steam vents rising from the sidewalk.
export function AmbientAtmosphere({ track, softTex, enabled, quality = 'high' }) {
  const { camera } = useThree();
  const dustRef = useRef();
  const ventsRef = useRef([]);
  const COUNT = quality === 'low' ? 160 : 420;

  const dustMat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
    },
    vertexShader: `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform vec3 uCamPos;
      varying vec2 vUv;
      varying float vAlpha;
      varying vec3 vTint;
      void main() {
        vec3 box = vec3(34.0, 9.0, 38.0);
        vec3 local = aSeed * box;
        local.x = mod(local.x + uTime * (0.35 + aSeed.z * 0.55), box.x);
        local.y = mod(local.y + sin(uTime * 0.7 + aSeed.z * 40.0) * 0.5 - uTime * (0.12 + aSeed.x * 0.2), box.y);
        local.z = mod(local.z + cos(uTime * 0.55 + aSeed.y * 37.0) * 0.6 + uTime * 0.18, box.z);
        vec3 worldBase = local + vec3(uCamPos.x - box.x * 0.5, 0.2, uCamPos.z - box.z * 0.5);
        vec4 mv = modelViewMatrix * vec4(worldBase, 1.0);
        float size = 0.032 + aSeed.y * 0.062;
        float ang = uTime * (0.8 + aSeed.x * 2.2) + aSeed.z * 20.0;
        mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
        mv.xy += rot * position.xy * size;
        float dist = length(mv.xyz);
        vAlpha = smoothstep(1.2, 3.0, dist) * (1.0 - smoothstep(12.0, 24.0, dist)) * (0.20 + aSeed.x * 0.24);
        if (aSeed.x > 0.72) vTint = vec3(0.95, 0.52, 0.20); // ember
        else if (aSeed.x > 0.42) vTint = vec3(0.78, 0.50, 0.22); // leaf
        else vTint = vec3(0.68, 0.76, 0.90); // dust mote
        vUv = uv;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying float vAlpha;
      varying vec3 vTint;
      void main() {
        float d = length(vUv - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.1, d) * vAlpha;
        gl_FragColor = vec4(vTint, a);
      }
    `,
  }), []);

  const dustGeo = useMemo(() => {
    const base = new THREE.PlaneGeometry(1, 1);
    const inst = new THREE.InstancedBufferGeometry();
    inst.index = base.index;
    inst.attributes.position = base.attributes.position;
    inst.attributes.uv = base.attributes.uv;
    const seeds = new Float32Array(COUNT * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    inst.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3));
    inst.instanceCount = COUNT;
    base.dispose();
    return inst;
  }, [COUNT]);

  const vents = useMemo(() => {
    const out = [];
    const step = Math.floor(track.samples.length / 7);
    for (let k = 1; k <= 6; k++) {
      const p = track.samples[(k * step) % track.samples.length];
      const side = k % 2 === 0 ? 1 : -1;
      const lat = side * (track.halfWidth + 2.6);
      out.push({ x: p.x + p.rx * lat, z: p.z + p.rz * lat, phase: k * 0.37 });
    }
    return out;
  }, [track]);

  useFrame((state) => {
    if (!enabled) return;
    const t = state.clock.elapsedTime;
    dustMat.uniforms.uTime.value = t;
    dustMat.uniforms.uCamPos.value.copy(camera.position);
    vents.forEach((v, i) => {
      const sp = ventsRef.current[i];
      if (!sp) return;
      const life = (t * 0.34 + v.phase) % 1.0;
      sp.position.set(v.x + Math.sin(t * 0.5 + v.phase) * 0.2, 0.25 + life * 3.0, v.z);
      const sc = 0.8 + life * 2.4;
      sp.scale.set(sc, sc, 1);
      sp.material.opacity = Math.sin(Math.PI * Math.min(1, life * 1.15)) * 0.16;
    });
  });

  useEffect(() => () => { dustGeo.dispose(); dustMat.dispose(); }, [dustGeo, dustMat]);

  if (!enabled) return null;
  return (
    <group>
      <mesh ref={dustRef} geometry={dustGeo} material={dustMat} frustumCulled={false} renderOrder={4} />
      {vents.map((v, i) => (
        <sprite key={i} ref={(el) => { ventsRef.current[i] = el; }} scale={[1.2, 1.2, 1]}>
          <spriteMaterial map={softTex} color="#cbd5e1" transparent opacity={0} depthWrite={false} />
        </sprite>
      ))}
    </group>
  );
}
