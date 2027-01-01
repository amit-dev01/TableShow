import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as THREE from 'three';
import { sampleAtS } from './tracks.js';
import { makeDetailedStandard } from './materialPatches.js';

// Preload all Blender 5.3 + CC0 drift assets once.
useGLTF.preload('/models/drift/drift-car.glb');
useGLTF.preload('/models/drift/drift-coupe.glb');
useGLTF.preload('/models/drift/street-props.glb');
useGLTF.preload('/models/drift/building-kolkata.glb');
useGLTF.preload('/models/drift/building-tokyo.glb');
useGLTF.preload('/models/drift/building-london.glb');
useGLTF.preload('/models/drift/cc0/street_lamp_01.glb');
useGLTF.preload('/models/drift/cc0/metal_trash_can.glb');
useGLTF.preload('/models/drift/cc0/fire_hydrant.glb');
useGLTF.preload('/models/drift/cc0/barrel_03.glb');
useGLTF.preload('/models/drift/cc0/cardboard_box_01.glb');

const DRIFT_CITY_IDS = ['kolkata', 'tokyo', 'london'];

// Every GLB that the drift scene mounts. DriftStage waits for all of them before it mounts
// the Canvas, so a slow connection cannot restart the heavy city build halfway.
export function driftGlbUrls(cityId = 'kolkata') {
  const cid = DRIFT_CITY_IDS.includes(cityId) ? cityId : 'kolkata';
  return [
    '/models/drift/street-props.glb',
    `/models/drift/building-${cid}.glb`,
    '/models/drift/cc0/street_lamp_01.glb',
    '/models/drift/cc0/metal_trash_can.glb',
    '/models/drift/cc0/fire_hydrant.glb',
    '/models/drift/cc0/barrel_03.glb',
    '/models/drift/cc0/cardboard_box_01.glb',
    '/models/drift/drift-car.glb',
    '/models/drift/drift-coupe.glb',
  ];
}

// Suspends the calling component until every drift GLB is cached.
export function useDriftGlbPreload(cityId = 'kolkata') {
  const urls = driftGlbUrls(cityId);
  for (const url of urls) useGLTF(url);
  return urls.length;
}

// Merge all meshes sharing a material name inside a GLTF hierarchy into one BufferGeometry per material.
// Preserves baked GLTF UVs (striped awnings, license plates, CC0 textures); generates box-projected UVs only if missing.
export function mergeByMaterial(rootObj, opts = {}) {
  const { filterNode, groundAndCenterXZ = false, preserveUV = true } = opts;
  rootObj.updateMatrixWorld(true);
  const invRoot = rootObj.matrixWorld.clone().invert();
  const buckets = new Map();

  rootObj.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry || !obj.material) return;
    if (filterNode && !filterNode(obj)) return;
    const matName = obj.material.name || 'Default';
    const g = obj.geometry.clone();
    const rel = invRoot.clone().multiply(obj.matrixWorld);
    g.applyMatrix4(rel);
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    if (!preserveUV || !nonIdx.attributes.uv) {
      const posAttr = nonIdx.attributes.position;
      const normAttr = nonIdx.attributes.normal;
      const uvScale = matName.startsWith('WindowGlow') ? 0.55 : 0.5;
      const uvData = new Float32Array(posAttr.count * 2);
      for (let i = 0; i < posAttr.count; i++) {
        const px = posAttr.getX(i), py = posAttr.getY(i), pz = posAttr.getZ(i);
        const nx = Math.abs(normAttr.getX(i)), ny = Math.abs(normAttr.getY(i)), nz = Math.abs(normAttr.getZ(i));
        if (nx >= ny && nx >= nz) {
          uvData[i * 2] = pz * uvScale;
          uvData[i * 2 + 1] = py * uvScale;
        } else if (ny >= nx && ny >= nz) {
          uvData[i * 2] = px * uvScale;
          uvData[i * 2 + 1] = pz * uvScale;
        } else {
          uvData[i * 2] = px * uvScale;
          uvData[i * 2 + 1] = py * uvScale;
        }
      }
      nonIdx.setAttribute('uv', new THREE.BufferAttribute(uvData, 2));
    }
    for (const key of Object.keys(nonIdx.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') nonIdx.deleteAttribute(key);
    }
    if (!buckets.has(matName)) buckets.set(matName, { material: obj.material, geos: [] });
    buckets.get(matName).geos.push(nonIdx);
    if (nonIdx !== g) g.dispose();
  });

  const out = [];
  for (const [matName, entry] of buckets.entries()) {
    const merged = mergeGeometries(entry.geos, false);
    entry.geos.forEach((g) => g.dispose());
    if (merged) {
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      out.push({ matName, geometry: merged, material: entry.material });
    }
  }

  if (groundAndCenterXZ && out.length) {
    const box = new THREE.Box3();
    for (const p of out) {
      if (p.geometry.boundingBox) box.union(p.geometry.boundingBox);
    }
    const cx = (box.min.x + box.max.x) * 0.5;
    const cz = (box.min.z + box.max.z) * 0.5;
    const minY = box.min.y;
    for (const p of out) {
      p.geometry.translate(-cx, -minY, -cz);
      p.geometry.computeBoundingBox();
      p.geometry.computeBoundingSphere();
    }
  }

  return out;
}

// Custom GLSL soft volumetric headlight beam with Fresnel + axial fade (zero hard polygon edges — Prompt 7!).
function createHeadlightBeamMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color('#ffe2b0') },
      uOpacity: { value: 0.16 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mv.xyz;
        vNormalW = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewPos;
      void main() {
        // vUv.y = 1 near headlight tip, 0 at far open mouth
        float axial = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.84, vUv.y);
        vec3 vd = normalize(vViewPos);
        float edge = pow(abs(dot(normalize(vNormalW), vd)), 1.9);
        float a = axial * edge * uOpacity;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
}

// Preserves instanceMatrix and instanceColor untouched while rendering flat silhouette colors.
function makeSilhouetteMaterial(hex) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(hex) } },
    vertexShader: `
      void main() {
        vec4 mvPos = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          mvPos = instanceMatrix * mvPos;
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      void main() {
        gl_FragColor = vec4(uColor, 1.0);
        #include <colorspace_fragment>
      }
    `,
    toneMapped: false,
  });
}

// Hero Blender drift car: sculpted Ambassador Mk. IV taxi (drift-car.glb) for Kolkata hero,
// sleek GT coupe (drift-coupe.glb) for Tokyo/London/AI rivals.
export function BlenderCar({ carRef, initial, effects, city, contactTex, vehicleTextures, isHero, isTaxi }) {
  const useTaxi = Boolean(isTaxi ?? (city.id === 'kolkata' && isHero));
  const { scene: rawScene } = useGLTF(useTaxi ? '/models/drift/drift-car.glb' : '/models/drift/drift-coupe.glb');
  const root = useRef();
  const targetObj = useMemo(() => new THREE.Object3D(), []);
  const contactMatRef = useRef();
  const flameL = useRef();
  const flameR = useRef();
  const headSpotL = useRef();
  const headSpotR = useRef();
  const deadReck = useRef({ lastRef: null, lastAt: performance.now(), initialized: false });
  const pivotScratch = useMemo(() => ({ euler: new THREE.Euler(0, 0, 0, 'YXZ'), vec: new THREE.Vector3() }), []);
  const beamMat = useMemo(() => createHeadlightBeamMaterial(), []);
  useEffect(() => () => beamMat.dispose(), [beamMat]);

  const taxiSignTex = vehicleTextures ? vehicleTextures.taxiSign : null;
  const plateTex = vehicleTextures ? vehicleTextures.plateKolkata : null;

  const { clone, parts } = useMemo(() => {
    const c = rawScene.clone(true);
    const found = {
      chassis: null,
      taxi: null,
      wFL: null, wFR: null, wRL: null, wRR: null,
      paintMats: [], bakedMats: [], headMats: [], tailMats: [], tailLensMats: [],
      createdMats: [],
      origMats: new Map(),
    };
    const matCache = new Map();
    const getOrCreate = (key, factory) => {
      if (matCache.has(key)) return matCache.get(key);
      const m = factory();
      matCache.set(key, m);
      found.createdMats.push(m);
      return m;
    };

    c.traverse((obj) => {
      if (obj.name === 'Chassis') {
        found.chassis = obj;
        found.chassisBaseX = obj.position.x;
        found.chassisBaseY = obj.position.y;
        found.chassisBaseZ = obj.position.z;
      }
      if (obj.name === 'TaxiSign') found.taxi = obj;
      if (obj.name === 'Wheel_FL') found.wFL = obj;
      if (obj.name === 'Wheel_FR') found.wFR = obj;
      if (obj.name === 'Wheel_RL') found.wRL = obj;
      if (obj.name === 'Wheel_RR') found.wRR = obj;

      if (obj.isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        const m = obj.material;
        if (!m) return;
        const name = m.name || '';
        let nm = m;
        if (name.startsWith('CarPaint')) {
          nm = getOrCreate('CarPaint', () => {
            const pm = new THREE.MeshPhysicalMaterial({
              color: new THREE.Color(initial.c),
              metalness: 0.0,
              roughness: 0.30,
              clearcoat: 0.90,
              clearcoatRoughness: 0.08,
            });
            found.paintMats.push(pm);
            return pm;
          });
        } else if (name.startsWith('CarGlass')) {
          nm = getOrCreate('CarGlass', () => new THREE.MeshPhysicalMaterial({
            color: new THREE.Color('#0c1420'),
            metalness: 0.0,
            roughness: 0.05,
            ior: 1.5,
            reflectivity: 0.92,
            transparent: true,
            opacity: 0.86,
            clearcoat: 1.0,
            clearcoatRoughness: 0.03,
            depthWrite: false,
          }));
        } else if (name.startsWith('HeadlightBulb')) {
          nm = getOrCreate('HeadlightBulb', () => {
            const hm = new THREE.MeshStandardMaterial({
              color: '#fff6e0',
              emissive: '#ffe2b0',
              emissiveIntensity: 3.0,
              roughness: 0.1,
              toneMapped: false,
            });
            found.headMats.push(hm);
            return hm;
          });
        } else if (name.startsWith('HeadlightCover')) {
          nm = getOrCreate('HeadlightCover', () => new THREE.MeshPhysicalMaterial({
            color: '#eef4ff',
            transparent: true,
            opacity: 0.26,
            roughness: 0.04,
            clearcoat: 1.0,
            depthWrite: false,
          }));
        } else if (name.startsWith('TaillightBulb')) {
          nm = getOrCreate('TaillightBulb', () => {
            const tm = new THREE.MeshStandardMaterial({
              color: '#a80f1d',
              emissive: '#d61c2e',
              emissiveIntensity: 1.45,
              roughness: 0.18,
              side: m.side ?? THREE.FrontSide,
              toneMapped: true,
            });
            found.tailMats.push(tm);
            return tm;
          });
        } else if (name.startsWith('TaillightLens')) {
          nm = getOrCreate('TaillightLens', () => {
            const tl = new THREE.MeshPhysicalMaterial({
              color: new THREE.Color('#6b0a14'),
              emissive: new THREE.Color('#4d060d'),
              emissiveIntensity: 0.45,
              metalness: 0.0,
              roughness: 0.08,
              clearcoat: 1.0,
              clearcoatRoughness: 0.05,
              transparent: true,
              opacity: 0.72,
              depthWrite: false,
              side: m.side ?? THREE.FrontSide,
            });
            found.tailLensMats.push(tl);
            return tl;
          });
        } else if (name.startsWith('AmberLight')) {
          nm = getOrCreate('AmberLight', () => new THREE.MeshStandardMaterial({
            color: '#ffae38',
            emissive: '#ff8a18',
            emissiveIntensity: 1.4,
            roughness: 0.22,
            toneMapped: false,
          }));
        } else if (name.startsWith('CarCaliper')) {
          nm = getOrCreate('CarCaliper', () => new THREE.MeshStandardMaterial({
            color: '#c81e28',
            metalness: 0.2,
            roughness: 0.38,
          }));
        } else if (name.startsWith('CarRim')) {
          nm = getOrCreate('CarRim', () => new THREE.MeshStandardMaterial({
            color: '#cfd4dc',
            metalness: 0.92,
            roughness: 0.24,
          }));
        } else if (name.startsWith('CarChrome')) {
          nm = getOrCreate('CarChrome', () => new THREE.MeshStandardMaterial({
            color: '#e2e7ef',
            metalness: 0.95,
            roughness: 0.16,
            side: m.side ?? THREE.FrontSide,
          }));
        } else if (name.startsWith('CarTyre')) {
          nm = getOrCreate('CarTyre', () => new THREE.MeshStandardMaterial({
            color: '#0a0a0b',
            metalness: 0.0,
            roughness: 0.92,
          }));
        } else if (name.startsWith('CarDarkTrim')) {
          nm = getOrCreate('CarDarkTrim', () => new THREE.MeshStandardMaterial({
            color: '#16191f',
            metalness: 0.08,
            roughness: 0.72,
            side: m.side ?? THREE.FrontSide,
          }));
        } else if (name.startsWith('CarExhaust')) {
          nm = getOrCreate('CarExhaust', () => new THREE.MeshStandardMaterial({
            color: '#5b616b',
            metalness: 0.85,
            roughness: 0.34,
          }));
        } else if (name.startsWith('TaxiSignFace')) {
          nm = getOrCreate('TaxiSignFace', () => {
            const sTex = m.map || taxiSignTex;
            const esTex = m.emissiveMap || sTex;
            if (sTex && sTex.flipY) { sTex.flipY = false; sTex.needsUpdate = true; }
            if (esTex && esTex.flipY) { esTex.flipY = false; esTex.needsUpdate = true; }
            return new THREE.MeshStandardMaterial({
              color: '#fff6dc',
              map: sTex,
              emissive: '#ffca7a',
              emissiveMap: esTex,
              emissiveIntensity: 1.9,
              roughness: 0.22,
              side: m.side ?? THREE.FrontSide,
              toneMapped: false,
            });
          });
        } else if (name.startsWith('TaxiSign')) {
          nm = getOrCreate('TaxiSign', () => new THREE.MeshStandardMaterial({
            color: '#201c18',
            roughness: 0.48,
            metalness: 0.2,
            side: m.side ?? THREE.FrontSide,
          }));
        } else if (name.startsWith('PlateYellow')) {
          nm = getOrCreate('PlateYellow', () => {
            const pTex = m.map || plateTex;
            const eTex = m.emissiveMap || pTex;
            if (pTex && pTex.flipY) { pTex.flipY = false; pTex.needsUpdate = true; }
            if (eTex && eTex.flipY) { eTex.flipY = false; eTex.needsUpdate = true; }
            return new THREE.MeshStandardMaterial({
              color: useTaxi && pTex ? '#ffffff' : '#e6b828',
              map: useTaxi ? pTex : null,
              emissive: useTaxi && eTex ? '#ffffff' : '#000000',
              emissiveMap: useTaxi && eTex ? eTex : null,
              emissiveIntensity: useTaxi && eTex ? 0.18 : 0,
              roughness: 0.38,
              metalness: 0.05,
              side: m.side ?? THREE.FrontSide,
            });
          });
        } else if (m.map) {
          nm = getOrCreate(`baked:${name || m.uuid}`, () => {
            const hasEmissive = Boolean(m.emissiveMap || (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0));
            const bm = new THREE.MeshPhysicalMaterial({
              color: m.color ? m.color.clone() : new THREE.Color('#ffffff'),
              map: m.map,
              normalMap: m.normalMap || null,
              normalScale: new THREE.Vector2(0.85, 0.85),
              roughnessMap: m.roughnessMap || null,
              metalnessMap: m.metalnessMap || null,
              roughness: m.roughnessMap ? 1.0 : 0.42,
              metalness: m.metalnessMap ? 1.0 : 0.05,
              clearcoat: 0.78,
              clearcoatRoughness: 0.14,
              emissive: m.emissive ? m.emissive.clone() : new THREE.Color('#000000'),
              emissiveMap: m.emissiveMap || null,
              emissiveIntensity: hasEmissive ? (m.emissiveIntensity ?? 1.0) : 0,
              transparent: Boolean(m.transparent),
              opacity: m.opacity ?? 1.0,
              side: m.side ?? THREE.FrontSide,
            });
            found.bakedMats.push(bm);
            return bm;
          });
        }
        obj.material = nm;
        found.origMats.set(obj, nm);
      }
    });
    if (found.taxi) found.taxi.visible = useTaxi;
    return { clone: c, parts: found };
  }, [rawScene, initial.c, useTaxi, taxiSignTex, plateTex]);

  useEffect(() => () => {
    parts.createdMats.forEach((m) => m.dispose());
  }, [parts]);

  useEffect(() => {
    if (parts.taxi) parts.taxi.visible = useTaxi;
  }, [useTaxi, parts]);

  const silMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#040404', side: THREE.DoubleSide, toneMapped: false }), []);
  useEffect(() => () => silMat.dispose(), [silMat]);

  useEffect(() => {
    parts.origMats.forEach((orig, mesh) => {
      mesh.material = effects.silhouetteMode ? silMat : orig;
      mesh.castShadow = !effects.silhouetteMode && effects.shadows;
    });
    parts.paintMats.forEach((m) => {
      m.clearcoat = effects.pbrTextures ? 0.90 : 0.0;
      m.roughness = effects.pbrTextures ? 0.30 : 0.42;
      m.needsUpdate = true;
    });
    parts.bakedMats.forEach((m) => {
      m.clearcoat = effects.pbrTextures ? 0.78 : 0.0;
      m.clearcoatRoughness = 0.14;
      m.needsUpdate = true;
    });
    parts.headMats.forEach((m) => { m.emissiveIntensity = effects.nightLights ? 3.5 : 1.2; });
    parts.tailMats.forEach((m) => { m.emissiveIntensity = effects.nightLights ? 1.45 : 0.25; });
    parts.tailLensMats.forEach((m) => { m.emissiveIntensity = effects.nightLights ? 0.45 : 0.10; });
    beamMat.uniforms.uOpacity.value = isHero ? 0.14 : 0.075;
  }, [effects.silhouetteMode, effects.pbrTextures, effects.nightLights, effects.shadows, parts, silMat, beamMat, isHero]);

  useEffect(() => {
    targetObj.position.set(0, 0.28, 22);
    if (root.current) root.current.add(targetObj);
    if (headSpotL.current) headSpotL.current.target = targetObj;
    if (headSpotR.current) headSpotR.current.target = targetObj;
  }, [targetObj]);

  useFrame((state, rawDt) => {
    const dt = Math.min(0.05, rawDt);
    const c = carRef.current;
    if (!c || !root.current) return;

    // Velocity dead-reckoning between 30 Hz server snapshots (eliminates jitter on wet road).
    const nowMs = performance.now();
    const dr = deadReck.current;
    if (dr.lastRef !== c) {
      dr.lastRef = c;
      dr.lastAt = nowMs;
    }
    const ageSec = Math.min(0.05, Math.max(0, (nowMs - dr.lastAt) / 1000));
    const tx = c.x + (c.vx || 0) * ageSec;
    const tz = c.z + (c.vz || 0) * ageSec;
    const ty = (c.y || 0) + (c.om || 0) * ageSec;

    // Snapshots arrive at 60 Hz and are already dead-reckoned between packets, so place the
    // car exactly at the target: camera and car then share the same frame at every speed.
    const posErr = Math.hypot(tx - root.current.position.x, tz - root.current.position.z);
    if (!dr.initialized || posErr > 4.0) {
      dr.initialized = true;
    }
    root.current.position.x = tx;
    root.current.position.z = tz;
    root.current.rotation.y = ty;

    // Center-of-mass suspension pivot (y = 0.55m taxi / 0.50m coupe) so tires stay glued to y=0.
    const kSusp = 1 - Math.exp(-16 * dt);
    const heave = c.ch || 0;
    if (parts.chassis) {
      const fusedWheels = !parts.wFL;
      const pitchMax = fusedWheels ? 0.042 : 0.072;
      const rollMax = fusedWheels ? 0.044 : 0.072;
      const targetP = Math.max(-pitchMax, Math.min(pitchMax, c.bp || 0));
      const targetR = Math.max(-rollMax, Math.min(rollMax, c.br || 0));
      parts.chassis.rotation.x += (targetP - parts.chassis.rotation.x) * kSusp;
      parts.chassis.rotation.z += (targetR - parts.chassis.rotation.z) * kSusp;

      const pivotY = useTaxi ? 0.55 : 0.50;
      const px = parts.chassis.rotation.x;
      const rz = parts.chassis.rotation.z;
      pivotScratch.euler.set(px, 0, rz, 'XYZ');
      pivotScratch.vec.set(0, pivotY, 0).applyEuler(pivotScratch.euler);
      // Keep fused-wheel Ambassador bottom tread clear of the asphalt plane during pitch/roll.
      const treadLift = fusedWheels
        ? Math.max(0, Math.abs(Math.sin(px)) * 1.15 + Math.abs(Math.sin(rz)) * 0.65 - 0.028)
        : 0;
      parts.chassis.position.set(
        (parts.chassisBaseX || 0) - pivotScratch.vec.x,
        (parts.chassisBaseY || 0) + pivotY - pivotScratch.vec.y + heave + treadLift,
        (parts.chassisBaseZ || 0) - pivotScratch.vec.z
      );
    }

    if (contactMatRef.current) {
      contactMatRef.current.opacity = Math.max(0.56, Math.min(0.92, 0.84 - heave * 2.2));
    }

    const steer = c.sa || 0, spin = c.ws || 0;
    if (parts.wFL) { parts.wFL.rotation.y = steer; parts.wFL.rotation.x = spin; }
    if (parts.wFR) { parts.wFR.rotation.y = steer; parts.wFR.rotation.x = spin; }
    if (parts.wRL) parts.wRL.rotation.x = spin;
    if (parts.wRR) parts.wRR.rotation.x = spin;

    const boostOn = (c.bt || 0) > 0 && !effects.silhouetteMode;
    const flick = 0.8 + Math.sin(state.clock.elapsedTime * 55) * 0.25;
    if (flameL.current) { flameL.current.visible = boostOn; if (boostOn) flameL.current.scale.set(1, 1, 1.4 * flick); }
    if (flameR.current) { flameR.current.visible = boostOn && !useTaxi; if (boostOn && !useTaxi) flameR.current.scale.set(1, 1, 1.4 * flick); }
  });

  const nightOn = effects.nightLights && !effects.silhouetteMode;

  return (
    <group ref={root} position={[initial.x, 0, initial.z]} rotation-y={initial.y}>
      <primitive object={clone} />

      {/* Contact AO soft ground shadow matched tightly to the 1.92 x 4.40m footprint */}
      {effects.contactAo && !effects.silhouetteMode && (
        <mesh position={[0, 0.022, 0]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[2.32, 4.78]} />
          <meshBasicMaterial ref={contactMatRef} map={contactTex} transparent opacity={0.84} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
        </mesh>
      )}

      {/* Boost exhaust flames aligned to exact tailpipes (single +X pipe on Ambassador taxi, twin on GT coupe) */}
      <mesh ref={flameL} position={[useTaxi ? 0.483 : -0.56, useTaxi ? 0.339 : 0.235, useTaxi ? -2.52 : -2.48]} rotation-x={-Math.PI / 2} visible={false}>
        <coneGeometry args={[0.10, 0.85, 10]} />
        <meshBasicMaterial color="#5ad1ff" transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={flameR} position={[0.56, 0.235, -2.48]} rotation-x={-Math.PI / 2} visible={false}>
        <coneGeometry args={[0.10, 0.85, 10]} />
        <meshBasicMaterial color="#5ad1ff" transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>

      {/* Headlight SpotLights + gentle red taillight wash on wet road (Prompt 6) */}
      {nightOn && isHero && (
        <>
          <spotLight ref={headSpotL} position={[useTaxi ? 0.735 : -0.66, useTaxi ? 0.92 : 0.62, useTaxi ? 2.24 : 2.25]} color="#FFE2B8" intensity={110} distance={52} decay={2} angle={0.44} penumbra={0.85} />
          <spotLight ref={headSpotR} position={[useTaxi ? -0.676 : 0.66, useTaxi ? 0.92 : 0.62, useTaxi ? 2.24 : 2.25]} color="#FFE2B8" intensity={110} distance={52} decay={2} angle={0.44} penumbra={0.85} />
          <pointLight position={[0, 0.36, -3.55]} color="#ff2035" intensity={3.2} distance={8.5} decay={2} />
        </>
      )}

      {/* Smooth Fresnel-faded volumetric headlight cones pointing straight forward (+Z) */}
      {effects.volumetricFog && nightOn && (
        <>
          {(useTaxi ? [0.735, -0.676] : [-0.66, 0.66]).map((sx, idx) => (
            <mesh key={idx} position={[sx, useTaxi ? 0.86 : 0.56, 7.6]} rotation-x={-Math.PI / 2 - 0.04} material={beamMat}>
              <coneGeometry args={[1.65, 11.2, 28, 1, true]} />
            </mesh>
          ))}
        </>
      )}

      {/* Three-point hero lighting (Prompt 25): warm rim + cool fill + road bounce (Prompt 24) */}
      {effects.heroRim && isHero && !effects.silhouetteMode && (
        <>
          <pointLight position={[0, 3.8, -4.4]} color={city.id === 'tokyo' ? '#7dd3fc' : '#ffd2a0'} intensity={5.5} distance={9} decay={2} />
          <pointLight position={[2.9, 2.4, 3.2]} color="#9fc2ff" intensity={3.4} distance={9.5} decay={2} />
        </>
      )}
      {effects.bounceLight && isHero && !effects.silhouetteMode && (
        <pointLight position={[0, 0.32, 1.0]} color={city.lampColor} intensity={6.5} distance={9} decay={2} />
      )}
    </group>
  );
}

// Instanced batch renderer for merged-by-material GLTF parts (20x fewer draw calls!).
// Material is passed via prop (NOT args) so toggling sil/matOverride never recreates the InstancedMesh
// or wipes instanceMatrix / instanceColor.
function InstancedAsset({ parts, matrices, colors, castShadow = false, receiveShadow = true, matOverride, sil, silMat }) {
  const meshRefs = useRef([]);
  useEffect(() => {
    for (let p = 0; p < parts.length; p++) {
      const m = meshRefs.current[p];
      if (!m) continue;
      const tintThis = colors && (parts[p].matName.startsWith('Wall'));
      for (let i = 0; i < matrices.length; i++) {
        m.setMatrixAt(i, matrices[i]);
        if (tintThis) m.setColorAt(i, colors[i]);
      }
      m.instanceMatrix.needsUpdate = true;
      if (tintThis && m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
    }
  }, [parts, matrices, colors]);

  if (!matrices.length || !parts || !parts.length) return null;
  return (
    <group>
      {parts.map((part, p) => {
        const useMat = sil ? silMat : (matOverride ? matOverride(part) : part.material);
        return (
          <instancedMesh
            key={`${part.matName}-${matrices.length}`}
            ref={(el) => { meshRefs.current[p] = el; }}
            args={[part.geometry, undefined, matrices.length]}
            material={useMat}
            castShadow={castShadow && !sil}
            receiveShadow={receiveShadow && !sil}
            frustumCulled={false}
          />
        );
      })}
    </group>
  );
}

// Builds full instanced city streets from 3 alternating heritage building variants, regional lamps,
// UtilityPole + catenary wires, CC0 street clutter, road-facing Bengali/Japanese/Victorian signs,
// tram rails gleaming under the taxi lane, and cycling road decals!
export function BlenderCityEnvironment({ track, city, effects, textures }) {
  const { scene: propsRaw } = useGLTF('/models/drift/street-props.glb');
  const { scene: bldRaw } = useGLTF(`/models/drift/building-${city.id}.glb`);
  const { scene: cc0LampRaw } = useGLTF('/models/drift/cc0/street_lamp_01.glb');
  const { scene: cc0TrashRaw } = useGLTF('/models/drift/cc0/metal_trash_can.glb');
  const { scene: cc0HydrantRaw } = useGLTF('/models/drift/cc0/fire_hydrant.glb');
  const { scene: cc0BarrelRaw } = useGLTF('/models/drift/cc0/barrel_03.glb');
  const { scene: cc0BoxRaw } = useGLTF('/models/drift/cc0/cardboard_box_01.glb');
  const hw = track.halfWidth;
  const sil = effects.silhouetteMode;
  const silMat = useMemo(() => makeSilhouetteMaterial('#101010'), []);
  useEffect(() => () => silMat.dispose(), [silMat]);

  // Split 3 distinct heritage building variants (Bld_Var0, Bld_Var1, Bld_Var2) and dispose on city switch
  const bldVariants = useMemo(() => {
    const vars = ['Bld_Var0', 'Bld_Var1', 'Bld_Var2']
      .map((name) => bldRaw.getObjectByName(name))
      .filter(Boolean)
      .map((node) => mergeByMaterial(node, { preserveUV: true }));
    return vars.length ? vars : [mergeByMaterial(bldRaw, { preserveUV: true })];
  }, [bldRaw]);
  useEffect(() => () => {
    bldVariants.forEach((parts) => parts.forEach((p) => p.geometry.dispose()));
  }, [bldVariants]);

  // Merge regional lamps, stall, cone, bollard, UtilityPole from street-props.glb
  const propSets = useMemo(() => {
    const out = {};
    propsRaw.children.forEach((child) => {
      out[child.name] = mergeByMaterial(child, { preserveUV: true });
    });
    return out;
  }, [propsRaw]);
  useEffect(() => () => {
    Object.values(propSets).forEach((parts) => parts.forEach((p) => p.geometry.dispose()));
  }, [propSets]);

  // Merge grounded CC0 street props (skip duplicate _rust/_aged variants on trash can & hydrant)
  const cc0Sets = useMemo(() => {
    const skipAlt = (obj) => !/(_rust|_aged)/i.test(obj.name) && !/(_rust|_aged)/i.test(obj.material?.name || '');
    return {
      lamp: mergeByMaterial(cc0LampRaw, { groundAndCenterXZ: true }),
      trash: mergeByMaterial(cc0TrashRaw, { filterNode: skipAlt, groundAndCenterXZ: true }),
      hydrant: mergeByMaterial(cc0HydrantRaw, { filterNode: skipAlt, groundAndCenterXZ: true }),
      barrel: mergeByMaterial(cc0BarrelRaw, { groundAndCenterXZ: true }),
      box: mergeByMaterial(cc0BoxRaw, { groundAndCenterXZ: true }),
    };
  }, [cc0LampRaw, cc0TrashRaw, cc0HydrantRaw, cc0BarrelRaw, cc0BoxRaw]);
  useEffect(() => () => {
    Object.values(cc0Sets).forEach((parts) => parts.forEach((p) => p.geometry.dispose()));
  }, [cc0Sets]);

  // Build PBR-aware material map for building parts — preserving packed Awning stripes & heritage Shutters!
  const bldMatBundle = useMemo(() => {
    const d = effects.roughnessBreakup
      ? { grime: 0.6, rough: 0.65, scale: 0.09, antiTile: 0.3 }
      : { grime: 0, rough: 0, scale: 0.09, antiTile: 0 };
    const wallMat = makeDetailedStandard({
      color: '#ffffff',
      map: effects.pbrTextures ? textures.wall.map : null,
      normalMap: effects.pbrTextures ? textures.wall.normalMap : null,
      roughnessMap: effects.pbrTextures ? textures.wall.roughnessMap : null,
      roughness: 0.86,
      metalness: 0.0,
    }, d);
    const wallAltMat = makeDetailedStandard({
      color: '#d8cec2',
      map: effects.pbrTextures ? textures.wall.map : null,
      normalMap: effects.pbrTextures ? textures.wall.normalMap : null,
      roughnessMap: effects.pbrTextures ? textures.wall.roughnessMap : null,
      roughness: 0.88,
      metalness: 0.0,
    }, { ...d, scale: 0.11 });
    const trimMat = makeDetailedStandard({
      color: city.trimColor,
      roughness: 0.72,
      metalness: 0.05,
    }, { ...d, scale: 0.14 });
    const roofMat = makeDetailedStandard({
      color: '#2c3037',
      roughness: 0.88,
      metalness: 0.06,
    }, { ...d, scale: 0.13 });
    const winGlowMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: effects.pbrTextures ? textures.interior : null,
      emissive: new THREE.Color(city.windowGlow),
      emissiveMap: effects.pbrTextures ? textures.interior : null,
      emissiveIntensity: effects.nightLights ? 2.1 : 0.35,
      roughness: 0.12,
      toneMapped: false,
    });
    const darkWinMat = new THREE.MeshStandardMaterial({
      color: '#101824',
      roughness: 0.08,
      metalness: 0.3,
    });
    const ironMat = new THREE.MeshStandardMaterial({ color: '#1b1f26', metalness: 0.8, roughness: 0.46 });
    const pipeMat = new THREE.MeshStandardMaterial({ color: '#2b3038', metalness: 0.45, roughness: 0.58 });
    const acMat = new THREE.MeshStandardMaterial({ color: '#9ea4aa', metalness: 0.25, roughness: 0.62 });
    const list = [wallMat, wallAltMat, trimMat, roofMat, winGlowMat, darkWinMat, ironMat, pipeMat, acMat];
    const fn = (part) => {
      const n = part.matName;
      if (n === 'WallAlt' || n.startsWith('WallAlt.')) return wallAltMat;
      if (n === 'Wall' || n.startsWith('Wall.')) return wallMat;
      if (n.startsWith('Trim')) return trimMat;
      if (n.startsWith('Roof')) return roofMat;
      if (n.startsWith('WindowGlow')) return winGlowMat;
      if (n.startsWith('WindowDark')) return darkWinMat;
      if (n.startsWith('Iron')) return ironMat;
      if (n.startsWith('Pipe')) return pipeMat;
      if (n.startsWith('AC')) return acMat;
      // Preserve packed striped PNG Awning and heritage louvered Shutter materials from Blender!
      return part.material;
    };
    return { fn, list };
  }, [effects.pbrTextures, effects.nightLights, effects.roughnessBreakup, textures.wall, textures.interior, city]);
  useEffect(() => () => { bldMatBundle.list.forEach((m) => m.dispose()); }, [bldMatBundle]);

  // Prop glass emissive override so streetlamps, tea-stall Edison bulbs & CC0 pedestrian lanterns glow cleanly
  const propMatBundle = useMemo(() => {
    const warmGlass = new THREE.MeshStandardMaterial({
      color: '#ffe4b0',
      emissive: new THREE.Color(city.id === 'london' ? '#ffbc72' : '#ffab4c'),
      emissiveIntensity: effects.nightLights ? 2.5 : 0.25,
      roughness: 0.16,
      toneMapped: false,
    });
    const coolGlass = new THREE.MeshStandardMaterial({
      color: '#e0f2ff',
      emissive: '#9fd6ff',
      emissiveIntensity: effects.nightLights ? 2.7 : 0.25,
      roughness: 0.14,
      toneMapped: false,
    });
    const fn = (part) => {
      if (part.matName.startsWith('LampGlassCool')) return coolGlass;
      if (part.matName.startsWith('LampGlass') || part.matName.startsWith('street_lamp_01_bulb')) return warmGlass;
      return part.material;
    };
    return { fn, list: [warmGlass, coolGlass] };
  }, [effects.nightLights, city.id]);
  useEffect(() => () => { propMatBundle.list.forEach((m) => m.dispose()); }, [propMatBundle]);

  // Shared geometry + 4 memoized materials for street signs (instead of 45 inline geometries/materials!)
  const signGeo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  useEffect(() => () => signGeo.dispose(), [signGeo]);
  const signMats = useMemo(() => textures.signs.map((tex) => new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: '#ffffff',
    emissiveIntensity: effects.nightLights ? 1.45 : 0.3,
    roughness: 0.35,
    side: THREE.DoubleSide,
    toneMapped: false,
  })), [textures.signs, effects.nightLights]);
  useEffect(() => () => { signMats.forEach((m) => m.dispose()); }, [signMats]);

  const {
    bldVarBatches, lampMats, poleMats, stallMats, coneMats, bollardMats,
    cc0LampMats, cc0TrashMats, cc0HydrantMats, cc0BarrelMats, cc0BoxMats,
    signs, wires,
  } = useMemo(() => {
    const seed = city.id === 'kolkata' ? 11 : city.id === 'tokyo' ? 29 : 47;
    const rand = (k) => {
      const x = Math.sin(k * 12.9898 + seed * 78.233) * 43758.5453;
      return x - Math.floor(x);
    };
    const dummy = new THREE.Object3D();

    // Buildings: alternate Bld_Var0/1/2 deterministically so adjacent buildings never repeat!
    const varCount = bldVariants.length;
    const batches = Array.from({ length: varCount }, () => ({ mats: [], cols: [] }));
    const prevBySide = { '-1': -1, '1': -1 };
    const sgArr = [];
    const bStep = effects.quality === 'low' ? 16 : 10.6;
    const bCount = Math.floor(track.length / bStep);
    for (let i = 0; i < bCount; i++) {
      const p = sampleAtS(track, i * bStep + 3.0);
      for (const side of [-1, 1]) {
        let vIdx = (i + (side > 0 ? 1 : 0) + Math.floor(rand(i * 17 + side * 9) * varCount)) % varCount;
        if (varCount > 1 && vIdx === prevBySide[side]) vIdx = (vIdx + 1) % varCount;
        prevBySide[side] = vIdx;

        const lat = side * (hw + 9.2 + rand(i * 3 + side) * 0.5);
        const toRoadYaw = Math.atan2(-side * p.rx, -side * p.rz);
        dummy.position.set(p.x + p.rx * lat, 0, p.z + p.rz * lat);
        dummy.rotation.set(0, toRoadYaw, 0);
        dummy.scale.set(1.04 + rand(i * 11 + side) * 0.1, 0.94 + rand(i * 7 + side) * 0.18, 1.0);
        dummy.updateMatrix();
        batches[vIdx].mats.push(dummy.matrix.clone());
        const cHex = city.buildingPalette[Math.floor(rand(i * 19 + side * 7) * city.buildingPalette.length)];
        batches[vIdx].cols.push(new THREE.Color(cHex).lerp(new THREE.Color('#ffffff'), 0.34));

        // Glowing shop signs mounted perpendicular so racers read them approaching down the avenue!
        if (rand(i * 29 + side * 13) > 0.44) {
          const sLat = side * (hw + 4.35);
          const faceTrack = Math.atan2(-p.tx, -p.tz);
          sgArr.push({
            pos: [p.x + p.rx * sLat, 3.6 + rand(i * 31 + side) * 1.2, p.z + p.rz * sLat],
            rot: faceTrack,
            texIdx: (i + (side > 0 ? 1 : 0)) % 4,
            w: 3.1 + rand(i * 37 + side) * 1.0,
          });
        }
      }
    }

    // Streetlamps using exact bulb offsets from blender-city street-props.glb
    const bulbReach = city.id === 'london' ? 0.0 : city.id === 'tokyo' ? 2.12 : 1.55;
    const bulbY = city.id === 'london' ? 5.72 : city.id === 'tokyo' ? 7.22 : 6.04;
    const lArr = [];
    const lampWorldBulbs = [];
    const lCount = Math.floor(track.length / city.lampSpacing);
    for (let i = 0; i < lCount; i++) {
      const p = sampleAtS(track, i * city.lampSpacing);
      for (const side of [-1, 1]) {
        const lat = side * (hw + 1.35);
        const toRoadX = -side * p.rx;
        const toRoadZ = -side * p.rz;
        const lampYaw = Math.atan2(toRoadZ, -toRoadX);
        const lx = p.x + p.rx * lat;
        const lz = p.z + p.rz * lat;
        dummy.position.set(lx, 0, lz);
        dummy.rotation.set(0, lampYaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        lArr.push(dummy.matrix.clone());
        lampWorldBulbs.push([lx - side * p.rx * bulbReach, bulbY, lz - side * p.rz * bulbReach]);
      }
    }

    // Utility poles (authentic Kolkata / Tokyo overhead power lines)
    const poArr = [];
    const polePtsL = [];
    const polePtsR = [];
    const pStep = 34;
    const pCount = Math.floor(track.length / pStep);
    for (let i = 0; i < pCount; i++) {
      const p = sampleAtS(track, i * pStep + 11);
      for (const side of [-1, 1]) {
        if (city.id === 'london' && side === 1) continue;
        const lat = side * (hw + 3.1);
        const px = p.x + p.rx * lat;
        const pz = p.z + p.rz * lat;
        const toRoadX = -side * p.rx, toRoadZ = -side * p.rz;
        dummy.position.set(px, 0.16, pz);
        dummy.rotation.set(0, Math.atan2(toRoadZ, -toRoadX), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        poArr.push(dummy.matrix.clone());
        (side < 0 ? polePtsL : polePtsR).push([px, 7.6, pz]);
      }
    }

    // Sagging catenary overhead wires (cross-street at exact lamp heights + pole-to-pole power lines)
    const wList = [];
    const pushWire = (a, b, sag) => {
      if (!a || !b) return;
      const pts = [];
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        pts.push(new THREE.Vector3(
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t - Math.sin(t * Math.PI) * sag,
          a[2] + (b[2] - a[2]) * t
        ));
      }
      wList.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.028, 4, false));
    };
    for (let i = 0; i < lampWorldBulbs.length - 1; i += 2) {
      pushWire(lampWorldBulbs[i], lampWorldBulbs[i + 1], 0.95);
    }
    if (city.id !== 'london') {
      for (const line of [polePtsL, polePtsR]) {
        for (let i = 0; i < line.length - 1; i++) {
          pushWire(line[i], line[i + 1], 0.65);
        }
      }
    }

    // Storytelling clutter clusters: tea stalls, bollards, apex cones + CC0 sidewalk props
    const stArr = [], cArr = [], boArr = [];
    const cLampArr = [], cTrashArr = [], cHydArr = [], cBarArr = [], cBoxArr = [];
    for (let i = 0; i < track.samples.length; i += 14) {
      const p = track.samples[i];
      if (i % 42 === 0) {
        const side = (i / 42) % 2 === 0 ? 1 : -1;
        const lat = side * (hw + 3.4);
        const toRoadX = -side * p.rx, toRoadZ = -side * p.rz;
        dummy.position.set(p.x + p.rx * lat, 0.16, p.z + p.rz * lat);
        dummy.rotation.set(0, Math.atan2(toRoadZ, -toRoadX), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        stArr.push(dummy.matrix.clone());
      } else if (i % 28 === 0) {
        const side = rand(i * 5) > 0.5 ? 1 : -1;
        const toRoadX = -side * p.rx, toRoadZ = -side * p.rz;
        const yaw = Math.atan2(toRoadZ, -toRoadX);
        // CC0 sidewalk lamp opposite stalls for rich multi-scale street silhouette
        if (i % 56 === 0) {
          const lat = -side * (hw + 4.0);
          dummy.position.set(p.x + p.rx * lat, 0.16, p.z + p.rz * lat);
          dummy.rotation.set(0, yaw + Math.PI, 0);
          dummy.scale.set(0.95, 0.95, 0.95);
          dummy.updateMatrix();
          cLampArr.push(dummy.matrix.clone());
        }
        // CC0 trash can / hydrant / barrel / cardboard box clusters near shopfronts
        const r = rand(i * 7 + 3);
        const lat = side * (hw + 2.55 + r * 1.1);
        dummy.position.set(p.x + p.rx * lat, 0.16, p.z + p.rz * lat);
        dummy.rotation.set(0, yaw + (r - 0.5) * 1.4, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        if (r < 0.28) cTrashArr.push(dummy.matrix.clone());
        else if (r < 0.52) cHydArr.push(dummy.matrix.clone());
        else if (r < 0.76) cBarArr.push(dummy.matrix.clone());
        else cBoxArr.push(dummy.matrix.clone());
      }
      if (Math.abs(p.curvature) > 0.015) {
        const outSide = p.curvature > 0 ? -1 : 1;
        const lat = outSide * (hw - 0.5);
        dummy.position.set(p.x + p.rx * lat, 0, p.z + p.rz * lat);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        cArr.push(dummy.matrix.clone());
      }
      if (i % 28 === 0) {
        for (const side of [-1, 1]) {
          const lat = side * (hw + 0.9);
          dummy.position.set(p.x + p.rx * lat, 0.16, p.z + p.rz * lat);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          boArr.push(dummy.matrix.clone());
        }
      }
    }

    const wireMerged = wList.length ? mergeGeometries(wList, false) : null;
    wList.forEach((g) => g.dispose());

    return {
      bldVarBatches: batches,
      lampMats: lArr,
      poleMats: poArr,
      stallMats: stArr,
      coneMats: cArr,
      bollardMats: boArr,
      cc0LampMats: cLampArr,
      cc0TrashMats: cTrashArr,
      cc0HydrantMats: cHydArr,
      cc0BarrelMats: cBarArr,
      cc0BoxMats: cBoxArr,
      signs: sgArr,
      wires: wireMerged,
    };
  }, [track, city, hw, bldVariants, effects.quality]);

  useEffect(() => () => { if (wires) wires.dispose(); }, [wires]);

  // Embedded Kolkata tram rails gleaming under the taxi lane (1 draw call!)
  const tramGeo = useMemo(() => {
    if (!city.hasTramRails) return null;
    const geos = [];
    for (const off of [-0.72, 0.72]) {
      const pts = track.samples.map((p) => new THREE.Vector3(p.x + p.rx * off, 0.018, p.z + p.rz * off));
      geos.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), track.samples.length, 0.048, 4, true));
    }
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    return merged;
  }, [track, city.hasTramRails]);
  useEffect(() => () => { if (tramGeo) tramGeo.dispose(); }, [tramGeo]);

  // Decal atlas quads merged into ONE mesh / ONE draw call (cycles all 4 quads cleanly!)
  const decalGeo = useMemo(() => {
    if (!effects.decals) return null;
    const geos = [];
    const dummy = new THREE.Object3D();
    for (let i = 0; i < track.samples.length; i += 12) {
      const p = track.samples[i];
      const yaw = Math.atan2(p.tx, p.tz);
      const q = Math.floor(i / 12) % 4;
      const lat = q === 0 ? -3.0 : q === 1 ? 3.2 : q === 2 ? 0.0 : -1.4;
      const size = q === 1 ? 4.2 : 2.8;
      const g = new THREE.PlaneGeometry(size, size);
      const uv = g.attributes.uv;
      const ox = (q % 2) * 0.5;
      const oy = q < 2 ? 0.5 : 0.0;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, ox + uv.getX(k) * 0.5, oy + uv.getY(k) * 0.5);
      dummy.position.set(p.x + p.rx * lat, 0.022, p.z + p.rz * lat);
      dummy.rotation.set(-Math.PI / 2, 0, yaw + (q === 0 ? 0.4 : 0));
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      g.applyMatrix4(dummy.matrix);
      geos.push(g);
    }
    const merged = geos.length ? mergeGeometries(geos, false) : null;
    geos.forEach((g) => g.dispose());
    if (merged) merged.computeBoundingSphere();
    return merged;
  }, [track, effects.decals]);
  useEffect(() => () => { if (decalGeo) decalGeo.dispose(); }, [decalGeo]);

  const lampKey = city.id === 'tokyo' ? 'Lamp_Tokyo' : city.id === 'london' ? 'Lamp_London' : 'Lamp_Kolkata';

  return (
    <group>
      {/* Kolkata embedded metallic tram rails (1 draw call!) */}
      {tramGeo && !sil && (
        <mesh geometry={tramGeo}>
          <meshStandardMaterial color="#9da6b5" metalness={0.95} roughness={0.20} />
        </mesh>
      )}

      {/* Road decals — merged into a single draw call (all 4 atlas quadrants!) */}
      {decalGeo && !sil && (
        <mesh geometry={decalGeo} renderOrder={1}>
          <meshStandardMaterial
            map={textures.decalAtlas}
            transparent
            opacity={0.62}
            roughness={0.55}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-1}
          />
        </mesh>
      )}

      {/* Instanced 3-variant Blender heritage buildings (alternating non-repeating silhouettes!) */}
      {bldVariants.map((parts, vIdx) => (
        <InstancedAsset
          key={vIdx}
          parts={parts}
          matrices={bldVarBatches[vIdx].mats}
          colors={bldVarBatches[vIdx].cols}
          matOverride={bldMatBundle.fn}
          sil={sil}
          silMat={silMat}
        />
      ))}

      {/* Regional glowing shop signs facing oncoming racers (shared geometry + 4 materials) */}
      {effects.setDressing && !sil && signs.map((sg, i) => (
        <mesh
          key={i}
          geometry={signGeo}
          material={signMats[sg.texIdx]}
          position={sg.pos}
          rotation-y={sg.rot}
          scale={[sg.w, sg.w * 0.25, 1]}
        />
      ))}

      {/* Instanced regional Blender streetlamps */}
      {propSets[lampKey] && (
        <InstancedAsset parts={propSets[lampKey]} matrices={lampMats} matOverride={propMatBundle.fn} sil={sil} silMat={silMat} />
      )}

      {/* Instanced UtilityPoles */}
      {propSets.UtilityPole && (
        <InstancedAsset parts={propSets.UtilityPole} matrices={poleMats} sil={sil} silMat={silMat} />
      )}

      {/* Merged sagging catenary wires (1 draw call!) */}
      {effects.wires && !sil && wires && (
        <mesh geometry={wires}>
          <meshBasicMaterial color="#0b0e14" />
        </mesh>
      )}

      {/* Instanced storytelling clutter (tea stalls, corner cones, bollards + CC0 Poly Haven street props!) */}
      {effects.setDressing && !sil && (
        <>
          {propSets.StreetStall && <InstancedAsset parts={propSets.StreetStall} matrices={stallMats} matOverride={propMatBundle.fn} />}
          {propSets.Cone && <InstancedAsset parts={propSets.Cone} matrices={coneMats} />}
          {propSets.Bollard && <InstancedAsset parts={propSets.Bollard} matrices={bollardMats} />}
          <InstancedAsset parts={cc0Sets.lamp} matrices={cc0LampMats} matOverride={propMatBundle.fn} />
          <InstancedAsset parts={cc0Sets.trash} matrices={cc0TrashMats} />
          <InstancedAsset parts={cc0Sets.hydrant} matrices={cc0HydrantMats} />
          <InstancedAsset parts={cc0Sets.barrel} matrices={cc0BarrelMats} />
          <InstancedAsset parts={cc0Sets.box} matrices={cc0BoxMats} />
        </>
      )}
    </group>
  );
}

function DecalQuad({ atlas, pos, rot, size, quad }) {
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(size, size);
    const uv = g.attributes.uv;
    const ox = (quad % 2) * 0.5;
    const oy = quad < 2 ? 0.5 : 0.0;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, ox + uv.getX(i) * 0.5, oy + uv.getY(i) * 0.5);
    return g;
  }, [size, quad]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo} position={pos} rotation={[-Math.PI / 2, 0, rot]}>
      <meshStandardMaterial
        map={atlas}
        transparent
        opacity={0.62}
        roughness={quad === 0 ? 0.14 : 0.86}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-1}
      />
    </mesh>
  );
}
