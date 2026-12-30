import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { sampleAtS } from './tracks.js';
import { mergeByMaterial } from './DriftModels.jsx';

// Prompt 35: ambient city traffic using sculpted drift-coupe.glb merged into instanced parts (~12 draw calls total, zero boxes!).
export function AmbientTraffic({ track, city, enabled, quality = 'high' }) {
  const { scene: coupeRaw } = useGLTF('/models/drift/drift-coupe.glb');
  const COUNT = quality === 'low' ? 3 : 5;
  const partRefs = useRef([]);

  const { parts, mats } = useMemo(() => {
    const merged = mergeByMaterial(coupeRaw, { preserveUV: true });
    const created = [];
    const mapped = merged.map((p) => {
      const n = p.matName;
      let mat = null;
      if (n.startsWith('CarPaint')) {
        mat = new THREE.MeshPhysicalMaterial({ color: '#ffffff', metalness: 0.0, roughness: 0.30, clearcoat: 0.85, clearcoatRoughness: 0.1 });
      } else if (n.startsWith('CarGlass')) {
        mat = new THREE.MeshStandardMaterial({ color: '#0c1420', roughness: 0.08, metalness: 0.3 });
      } else if (n.startsWith('HeadlightBulb')) {
        mat = new THREE.MeshBasicMaterial({ color: '#fff1d0', toneMapped: false });
      } else if (n.startsWith('TaillightBulb')) {
        mat = new THREE.MeshBasicMaterial({ color: '#ff2b3c', toneMapped: false });
      } else if (n.startsWith('CarTyre')) {
        mat = new THREE.MeshStandardMaterial({ color: '#0a0a0b', roughness: 0.92 });
      } else if (n.startsWith('CarRim') || n.startsWith('CarChrome') || n.startsWith('CarExhaust')) {
        mat = new THREE.MeshStandardMaterial({ color: '#c8cdd6', metalness: 0.9, roughness: 0.25 });
      } else {
        mat = new THREE.MeshStandardMaterial({ color: '#181c24', roughness: 0.7 });
      }
      created.push(mat);
      return { matName: n, geometry: p.geometry, material: mat };
    });
    return { parts: mapped, mats: created };
  }, [coupeRaw]);

  useEffect(() => () => {
    parts.forEach((p) => p.geometry.dispose());
    mats.forEach((m) => m.dispose());
  }, [parts, mats]);

  const cars = useMemo(() => {
    const palette = ['#cbd5e1', '#334155', '#a62632', '#0f766e', '#b45309', '#1d4ed8', '#e2e8f0'];
    return Array.from({ length: COUNT }, (_, i) => ({
      s: (70 + (i / COUNT) * track.length * 0.82 + (i * 37) % 40) % track.length,
      lane: i % 2 === 0 ? -5.7 : 5.7,
      speed: 8 + ((i * 7) % 4),
      color: palette[(i + (track.id === 'tokyo' ? 2 : 0)) % palette.length],
    }));
  }, [track, COUNT]);

  const tmp = useMemo(() => ({
    mat: new THREE.Matrix4(),
    pos: new THREE.Vector3(), quat: new THREE.Quaternion(), scl: new THREE.Vector3(1, 1, 1), eul: new THREE.Euler(),
  }), []);

  useEffect(() => {
    for (let p = 0; p < parts.length; p++) {
      if (!parts[p].matName.startsWith('CarPaint')) continue;
      const mesh = partRefs.current[p];
      if (!mesh) continue;
      cars.forEach((c, i) => mesh.setColorAt(i, new THREE.Color(c.color)));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }, [parts, cars]);

  useFrame((_, rawDt) => {
    if (!enabled) return;
    const dt = Math.min(0.05, rawDt);
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      c.s = (c.s + c.speed * dt) % track.length;
      const sp = sampleAtS(track, c.s);
      const yaw = Math.atan2(sp.tx, sp.tz);
      tmp.pos.set(sp.x + sp.rx * c.lane, 0, sp.z + sp.rz * c.lane);
      tmp.eul.set(0, yaw, 0);
      tmp.quat.setFromEuler(tmp.eul);
      tmp.mat.compose(tmp.pos, tmp.quat, tmp.scl);
      for (let p = 0; p < parts.length; p++) {
        const m = partRefs.current[p];
        if (m) m.setMatrixAt(i, tmp.mat);
      }
    }
    for (let p = 0; p < parts.length; p++) {
      const m = partRefs.current[p];
      if (m) m.instanceMatrix.needsUpdate = true;
    }
  });

  if (!enabled) return null;
  return (
    <group>
      {parts.map((part, p) => (
        <instancedMesh
          key={part.matName}
          ref={(el) => { partRefs.current[p] = el; }}
          args={[part.geometry, undefined, COUNT]}
          material={part.material}
          frustumCulled={false}
          castShadow={part.matName.startsWith('CarPaint')}
        />
      ))}
    </group>
  );
}

// Prompts 14 / 35 / 42: articulated sidewalk crowd with natural limb pivots.
// Shoulder-pivoted swinging arms, hip-pivoted legs, coats, heads + hair caps,
// and dark translucent umbrellas with subtle sway in rain or snow.
// 9 instanced meshes total for the whole crowd.
export function SidewalkCrowd({ track, city, enabled, weatherOn, quality = 'high' }) {
  const COUNT = quality === 'low' ? 14 : quality === 'medium' ? 24 : 32;
  const torsoRef = useRef(), shoulderRef = useRef(), headRef = useRef(), hairRef = useRef();
  const armLRef = useRef(), armRRef = useRef(), legLRef = useRef(), legRRef = useRef();
  const umbRef = useRef(), shaftRef = useRef();

  // Joint-pivoted geometries so arms swing from shoulders and legs swing from hips.
  const geos = useMemo(() => {
    const coat = new THREE.CylinderGeometry(0.18, 0.23, 0.68, 8);
    const shoulders = new THREE.CapsuleGeometry(0.13, 0.22, 4, 8);
    shoulders.rotateZ(Math.PI / 2);
    const arm = new THREE.CylinderGeometry(0.048, 0.038, 0.56, 6);
    arm.translate(0, -0.26, 0);
    const leg = new THREE.CylinderGeometry(0.068, 0.052, 0.80, 6);
    leg.translate(0, -0.40, 0);
    const head = new THREE.SphereGeometry(0.115, 10, 8);
    const hair = new THREE.SphereGeometry(0.122, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.56);
    // Curved translucent umbrella canopy (dome segment instead of sharp cone)
    const umb = new THREE.SphereGeometry(0.58, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.36);
    umb.scale(1, 0.58, 1);
    const shaft = new THREE.CylinderGeometry(0.012, 0.012, 0.86, 5);
    return { coat, shoulders, arm, leg, head, hair, umb, shaft };
  }, []);

  useEffect(() => () => {
    Object.values(geos).forEach((g) => g.dispose());
  }, [geos]);

  const peds = useMemo(() => {
    const coats = ['#2b3440', '#3d332d', '#4a2e2a', '#2d3f3c', '#3c3b48', '#524438', '#1f2937', '#5b3b2c', '#334155', '#4c3845'];
    const trousers = ['#181d26', '#1e2028', '#23201e', '#1a2430'];
    const skin = ['#d9a279', '#b87d56', '#8d5524', '#c99068', '#6b4226'];
    const hairCol = ['#121010', '#1d1612', '#261e1a', '#0e0e10'];
    const umbCols = ['#141922', '#1d222d', '#241e22', '#182428'];
    const hw = track.halfWidth;
    return Array.from({ length: COUNT }, (_, i) => {
      const side = i % 2 === 0 ? 1 : -1;
      const idle = i % 5 === 4;
      return {
        s: (i / COUNT) * track.length + (i * 13) % 20,
        side,
        lat: side * (hw + 1.55 + ((i * 7) % 10) * 0.28),
        dir: idle ? 0 : (i % 4 < 2 ? 1 : -1),
        speed: 0.85 + ((i * 3) % 5) * 0.16,
        phase: (i * 1.7) % 6.28,
        freq: 4.2 + ((i * 5) % 4) * 0.5,
        scale: 0.92 + ((i * 11) % 5) * 0.032,
        yawJitter: ((i * 17) % 9 - 4) * 0.14,
        cloth: coats[i % coats.length],
        trouser: trousers[i % trousers.length],
        skin: skin[i % skin.length],
        hair: hairCol[i % hairCol.length],
        umb: i % 3 !== 0,
        umbColor: umbCols[i % umbCols.length],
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
    set(shoulderRef.current, (p) => p.cloth);
    set(armLRef.current, (p) => p.cloth);
    set(armRRef.current, (p) => p.cloth);
    set(headRef.current, (p) => p.skin);
    set(hairRef.current, (p) => p.hair);
    set(legLRef.current, (p) => p.trouser);
    set(legRRef.current, (p) => p.trouser);
    set(umbRef.current, (p) => p.umbColor);
    set(shaftRef.current, () => '#1f2329');
  }, [peds]);

  const tmp = useMemo(() => ({
    base: new THREE.Matrix4(), local: new THREE.Matrix4(), out: new THREE.Matrix4(),
    pos: new THREE.Vector3(), quat: new THREE.Quaternion(), scl: new THREE.Vector3(), eul: new THREE.Euler(),
  }), []);

  useFrame((state, rawDt) => {
    if (!enabled) return;
    const dt = Math.min(0.05, rawDt);
    const t = state.clock.elapsedTime;
    const torso = torsoRef.current, shoulder = shoulderRef.current;
    const head = headRef.current, hair = hairRef.current;
    const armL = armLRef.current, armR = armRRef.current;
    const legL = legLRef.current, legR = legRRef.current;
    if (!torso || !shoulder || !head || !hair || !armL || !armR || !legL || !legR) return;
    const umb = umbRef.current, shaft = shaftRef.current;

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
      const legSwing = walking ? Math.sin(cyc) * 0.48 : 0;
      const armSwing = walking ? Math.sin(cyc) * 0.40 : 0;
      const bob = walking ? Math.abs(Math.sin(cyc)) * 0.032 : Math.sin(t * 1.1 + p.phase) * 0.01;
      const umbOpen = weatherOn && p.umb;
      const umbSwayX = 0.10 + Math.sin(t * 1.4 + p.phase) * 0.04;
      const umbSwayZ = -0.06 + Math.cos(t * 1.1 + p.phase) * 0.035;

      tmp.pos.set(x, 0.16, z);
      tmp.eul.set(0, yaw, 0);
      tmp.quat.setFromEuler(tmp.eul);
      tmp.scl.set(p.scale, p.scale, p.scale);
      tmp.base.compose(tmp.pos, tmp.quat, tmp.scl);

      const put = (mesh, ox, oy, oz, rotX, rotZ, sx = 1, sy = 1, sz = 1) => {
        tmp.pos.set(ox, oy + bob, oz);
        tmp.eul.set(rotX, 0, rotZ);
        tmp.quat.setFromEuler(tmp.eul);
        tmp.scl.set(sx, sy, sz);
        tmp.local.compose(tmp.pos, tmp.quat, tmp.scl);
        tmp.out.multiplyMatrices(tmp.base, tmp.local);
        mesh.setMatrixAt(i, tmp.out);
      };

      put(torso, 0, 1.09, 0, walking ? 0.05 : 0, 0, 1, 1, 0.72);
      put(shoulder, 0, 1.38, 0.01, walking ? 0.05 : 0, 0, 1, 0.85, 0.9);
      put(head, 0, 1.60, 0.02, 0, 0);
      put(hair, 0, 1.615, 0.015, -0.15, 0);
      // Right arm bends forward to hold umbrella upright when raining
      put(armL, -0.225, 1.36, 0.0, -armSwing, 0.06);
      put(armR, 0.225, 1.36, 0.0, umbOpen ? -1.35 : armSwing, umbOpen ? -0.10 : -0.06);
      put(legL, -0.095, 0.80, 0, legSwing, 0);
      put(legR, 0.095, 0.80, 0, -legSwing, 0);
      if (umb && shaft) {
        if (umbOpen) {
          put(umb, 0.16, 1.78, 0.22, umbSwayX, umbSwayZ);
          put(shaft, 0.19, 1.66, 0.26, umbSwayX, umbSwayZ);
        } else {
          put(umb, 0, -15, 0, 0, 0, 0.01, 0.01, 0.01);
          put(shaft, 0, -15, 0, 0, 0, 0.01, 0.01, 0.01);
        }
      }
    }
    torso.instanceMatrix.needsUpdate = true;
    shoulder.instanceMatrix.needsUpdate = true;
    head.instanceMatrix.needsUpdate = true;
    hair.instanceMatrix.needsUpdate = true;
    armL.instanceMatrix.needsUpdate = true;
    armR.instanceMatrix.needsUpdate = true;
    legL.instanceMatrix.needsUpdate = true;
    legR.instanceMatrix.needsUpdate = true;
    if (umb) umb.instanceMatrix.needsUpdate = true;
    if (shaft) shaft.instanceMatrix.needsUpdate = true;
  });

  if (!enabled) return null;
  return (
    <group>
      <instancedMesh ref={torsoRef} args={[geos.coat, undefined, COUNT]} frustumCulled={false} castShadow>
        <meshStandardMaterial color="#ffffff" roughness={0.86} />
      </instancedMesh>
      <instancedMesh ref={shoulderRef} args={[geos.shoulders, undefined, COUNT]} frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={0.86} />
      </instancedMesh>
      <instancedMesh ref={headRef} args={[geos.head, undefined, COUNT]} frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={0.68} />
      </instancedMesh>
      <instancedMesh ref={hairRef} args={[geos.hair, undefined, COUNT]} frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={0.92} />
      </instancedMesh>
      <instancedMesh ref={armLRef} args={[geos.arm, undefined, COUNT]} frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={0.86} />
      </instancedMesh>
      <instancedMesh ref={armRRef} args={[geos.arm, undefined, COUNT]} frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={0.86} />
      </instancedMesh>
      <instancedMesh ref={legLRef} args={[geos.leg, undefined, COUNT]} frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={legRRef} args={[geos.leg, undefined, COUNT]} frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={0.9} />
      </instancedMesh>
      <instancedMesh ref={umbRef} args={[geos.umb, undefined, COUNT]} frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={0.42} transparent opacity={0.86} side={THREE.DoubleSide} />
      </instancedMesh>
      <instancedMesh ref={shaftRef} args={[geos.shaft, undefined, COUNT]} frustumCulled={false}>
        <meshStandardMaterial color="#ffffff" roughness={0.4} metalness={0.6} />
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
