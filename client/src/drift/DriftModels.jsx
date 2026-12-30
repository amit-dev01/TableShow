import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as THREE from 'three';
import { sampleAtS } from './tracks.js';
import { makeDetailedStandard } from './materialPatches.js';

// Preload all Blender 5.3 drift assets once.
useGLTF.preload('/models/drift/drift-car.glb');
useGLTF.preload('/models/drift/street-props.glb');
useGLTF.preload('/models/drift/building-kolkata.glb');
useGLTF.preload('/models/drift/building-tokyo.glb');
useGLTF.preload('/models/drift/building-london.glb');

// Merge all meshes sharing a material name inside a GLTF hierarchy into one BufferGeometry per material.
// Slashes 2,400+ draw calls down to ~6 draw calls for the entire city (Prompt 48!).
function mergeByMaterial(rootObj) {
  rootObj.updateMatrixWorld(true);
  const invRoot = rootObj.matrixWorld.clone().invert();
  const buckets = new Map();

  rootObj.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry || !obj.material) return;
    const matName = obj.material.name || 'Default';
    const g = obj.geometry.clone();
    // Transform into root local space
    const rel = invRoot.clone().multiply(obj.matrixWorld);
    g.applyMatrix4(rel);
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    // Generate crisp real-world box-projected UVs (1m texel density, zero stretched UVs — Prompt 2!)
    const posAttr = nonIdx.attributes.position;
    const normAttr = nonIdx.attributes.normal;
    const uvScale = matName.startsWith('WindowGlow') ? 0.55 : 0.28;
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
    // Strip mismatched extra attributes before merging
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
      merged.computeBoundingSphere();
      out.push({ matName, geometry: merged, material: entry.material });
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

// Hero Blender drift car with clearcoat paint (Prompt 20), Fresnel glass (Prompt 19),
// subtle taillight wash, soft Fresnel headlight cones (Prompt 7), contact AO (Prompt 23), and rim light (Prompt 25).
export function BlenderCar({ carRef, initial, effects, city, contactTex, isHero }) {
  const { scene: rawScene } = useGLTF('/models/drift/drift-car.glb');
  const root = useRef();
  const targetObj = useMemo(() => new THREE.Object3D(), []);
  const flameL = useRef();
  const flameR = useRef();
  const headSpotL = useRef();
  const headSpotR = useRef();
  const beamMat = useMemo(() => createHeadlightBeamMaterial(), []);
  useEffect(() => () => beamMat.dispose(), [beamMat]);

  const { clone, parts } = useMemo(() => {
    const c = rawScene.clone(true);
    const found = {
      chassis: null,
      taxi: null,
      wFL: null, wFR: null, wRL: null, wRR: null,
      paintMats: [], headMats: [], tailMats: [],
      origMats: new Map(),
    };

    c.traverse((obj) => {
      if (obj.name === 'Chassis') found.chassis = obj;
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
        if (name.startsWith('CarPaint')) {
          const pm = new THREE.MeshPhysicalMaterial({
            color: new THREE.Color(initial.c),
            metalness: 0.0,
            roughness: 0.36,
            clearcoat: 0.94,
            clearcoatRoughness: 0.08,
          });
          obj.material = pm;
          found.paintMats.push(pm);
          found.origMats.set(obj, pm);
        } else if (name.startsWith('CarGlass')) {
          const gm = new THREE.MeshPhysicalMaterial({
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
          });
          obj.material = gm;
          found.origMats.set(obj, gm);
        } else if (name.startsWith('HeadlightBulb')) {
          const hm = new THREE.MeshStandardMaterial({
            color: '#fff6e0',
            emissive: '#ffe2b0',
            emissiveIntensity: 3.2,
            roughness: 0.1,
            toneMapped: false,
          });
          obj.material = hm;
          found.headMats.push(hm);
          found.origMats.set(obj, hm);
        } else if (name.startsWith('TaillightBulb')) {
          const tm = new THREE.MeshStandardMaterial({
            color: '#ff2b38',
            emissive: '#e61c2e',
            emissiveIntensity: 2.3,
            roughness: 0.18,
            toneMapped: false,
          });
          obj.material = tm;
          found.tailMats.push(tm);
          found.origMats.set(obj, tm);
        } else if (name.startsWith('CarRim')) {
          const rm = new THREE.MeshStandardMaterial({ color: '#c8cdd6', metalness: 1.0, roughness: 0.22 });
          obj.material = rm;
          found.origMats.set(obj, rm);
        } else if (name.startsWith('CarChrome')) {
          const cm = new THREE.MeshStandardMaterial({ color: '#dde3ec', metalness: 1.0, roughness: 0.16 });
          obj.material = cm;
          found.origMats.set(obj, cm);
        } else if (name.startsWith('CarTyre')) {
          const tym = new THREE.MeshStandardMaterial({ color: '#0a0a0b', metalness: 0.0, roughness: 0.92 });
          obj.material = tym;
          found.origMats.set(obj, tym);
        } else if (name.startsWith('TaxiSign')) {
          const txm = new THREE.MeshStandardMaterial({
            color: '#fff0cc',
            emissive: '#ffbc60',
            emissiveIntensity: 2.0,
            roughness: 0.2,
            toneMapped: false,
          });
          obj.material = txm;
          found.origMats.set(obj, txm);
        } else {
          found.origMats.set(obj, obj.material);
        }
      }
    });
    if (found.taxi) found.taxi.visible = city.id === 'kolkata' && isHero;
    return { clone: c, parts: found };
  }, [rawScene, initial.c, city.id, isHero]);

  useEffect(() => {
    if (parts.taxi) parts.taxi.visible = city.id === 'kolkata' && isHero;
  }, [city.id, isHero, parts]);

  const silMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#080808' }), []);
  useEffect(() => () => silMat.dispose(), [silMat]);

  useEffect(() => {
    parts.origMats.forEach((orig, mesh) => {
      mesh.material = effects.silhouetteMode ? silMat : orig;
      mesh.castShadow = !effects.silhouetteMode && effects.shadows;
    });
    parts.paintMats.forEach((m) => {
      m.clearcoat = effects.pbrTextures ? 0.94 : 0.0;
      m.roughness = effects.pbrTextures ? 0.34 : 0.45;
      m.needsUpdate = true;
    });
    parts.headMats.forEach((m) => { m.emissiveIntensity = effects.nightLights ? 3.5 : 1.2; });
    parts.tailMats.forEach((m) => { m.emissiveIntensity = effects.nightLights ? 2.4 : 1.0; });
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
    const k = Math.min(1, dt * 16);
    root.current.position.x += (c.x - root.current.position.x) * k;
    root.current.position.z += (c.z - root.current.position.z) * k;
    let dy = c.y - root.current.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    root.current.rotation.y += dy * k;

    if (parts.chassis) {
      parts.chassis.rotation.x += ((c.bp || 0) - parts.chassis.rotation.x) * k;
      parts.chassis.rotation.z += ((c.br || 0) - parts.chassis.rotation.z) * k;
    }
    const steer = c.sa || 0, spin = c.ws || 0;
    if (parts.wFL) { parts.wFL.rotation.y = steer; parts.wFL.rotation.x = spin; }
    if (parts.wFR) { parts.wFR.rotation.y = steer; parts.wFR.rotation.x = spin; }
    if (parts.wRL) parts.wRL.rotation.x = spin;
    if (parts.wRR) parts.wRR.rotation.x = spin;

    const boostOn = (c.bt || 0) > 0 && !effects.silhouetteMode;
    const flick = 0.8 + Math.sin(state.clock.elapsedTime * 55) * 0.25;
    if (flameL.current) { flameL.current.visible = boostOn; if (boostOn) flameL.current.scale.set(1, 1, 1.4 * flick); }
    if (flameR.current) { flameR.current.visible = boostOn; if (boostOn) flameR.current.scale.set(1, 1, 1.4 * flick); }
  });

  const nightOn = effects.nightLights && !effects.silhouetteMode;

  return (
    <group ref={root} position={[initial.x, 0, initial.z]} rotation-y={initial.y}>
      <primitive object={clone} />

      {/* Contact AO soft ground shadow (Prompt 23) */}
      {effects.contactAo && !effects.silhouetteMode && (
        <mesh position={[0, 0.028, 0]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[2.55, 5.0]} />
          <meshBasicMaterial map={contactTex} transparent opacity={0.82} depthWrite={false} polygonOffset polygonOffsetFactor={-2} />
        </mesh>
      )}

      {/* Boost exhaust flames */}
      <mesh ref={flameL} position={[-0.52, 0.24, -2.55]} rotation-x={-Math.PI / 2} visible={false}>
        <coneGeometry args={[0.10, 0.85, 10]} />
        <meshBasicMaterial color="#5ad1ff" transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh ref={flameR} position={[0.52, 0.24, -2.55]} rotation-x={-Math.PI / 2} visible={false}>
        <coneGeometry args={[0.10, 0.85, 10]} />
        <meshBasicMaterial color="#5ad1ff" transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>

      {/* Headlight SpotLights + gentle red taillight wash on wet road (Prompt 6) */}
      {nightOn && isHero && (
        <>
          <spotLight ref={headSpotL} position={[-0.66, 0.62, 2.25]} color="#FFE2B8" intensity={110} distance={52} decay={2} angle={0.44} penumbra={0.85} />
          <spotLight ref={headSpotR} position={[0.66, 0.62, 2.25]} color="#FFE2B8" intensity={110} distance={52} decay={2} angle={0.44} penumbra={0.85} />
          <pointLight position={[0, 0.36, -3.55]} color="#ff2035" intensity={3.2} distance={8.5} decay={2} />
        </>
      )}

      {/* Smooth Fresnel-faded volumetric headlight cones pointing straight forward (+Z) */}
      {effects.volumetricFog && nightOn && (
        <>
          {[-0.66, 0.66].map((sx, idx) => (
            <mesh key={idx} position={[sx, 0.56, 7.6]} rotation-x={-Math.PI / 2 - 0.04} material={beamMat}>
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
function InstancedAsset({ parts, matrices, colors, castShadow = false, receiveShadow = true, matOverride, sil, silMat }) {
  const meshRefs = useRef([]);
  useEffect(() => {
    for (let p = 0; p < parts.length; p++) {
      const m = meshRefs.current[p];
      if (!m) continue;
      const tintThis = colors && parts[p].matName.startsWith('Wall');
      for (let i = 0; i < matrices.length; i++) {
        m.setMatrixAt(i, matrices[i]);
        if (tintThis) m.setColorAt(i, colors[i]);
      }
      m.instanceMatrix.needsUpdate = true;
      if (tintThis && m.instanceColor) m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
    }
  }, [parts, matrices, colors]);

  if (!matrices.length) return null;
  return (
    <group>
      {parts.map((part, p) => {
        const useMat = sil ? silMat : (matOverride ? matOverride(part) : part.material);
        return (
          <instancedMesh
            key={part.matName}
            ref={(el) => { meshRefs.current[p] = el; }}
            args={[part.geometry, useMat, matrices.length]}
            castShadow={castShadow && !sil}
            receiveShadow={receiveShadow && !sil}
            frustumCulled={false}
          />
        );
      })}
    </group>
  );
}

// Builds full instanced city streets from merged Blender facade kits, regional lamps,
// correctly road-facing shopfronts/windows/signs, tram rails, sagging catenary wires, and decals!
export function BlenderCityEnvironment({ track, city, effects, textures }) {
  const { scene: propsRaw } = useGLTF('/models/drift/street-props.glb');
  const { scene: bldRaw } = useGLTF(`/models/drift/building-${city.id}.glb`);
  const hw = track.halfWidth;
  const sil = effects.silhouetteMode;
  const silMat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#111111' }), []);
  useEffect(() => () => silMat.dispose(), [silMat]);

  // Merge building GLB by material once per city (~6 draw calls total for 120+ buildings!)
  const bldParts = useMemo(() => mergeByMaterial(bldRaw), [bldRaw]);

  // Merge regional lamp, stall, cone, bollard from street-props.glb
  const propSets = useMemo(() => {
    const out = {};
    propsRaw.children.forEach((child) => {
      out[child.name] = mergeByMaterial(child);
    });
    return out;
  }, [propsRaw]);

  // Build dynamic PBR-aware material map for building parts (with lit shopfront interior textures!)
  const detail = { grime: 0.6, rough: 0.65, scale: 0.09, antiTile: effects.roughnessBreakup ? 0.3 : 0 };
  const detailOff = { grime: 0, rough: 0, scale: 0.09, antiTile: 0 };
  const bldMatOverride = useMemo(() => {
    const d = effects.roughnessBreakup ? detail : detailOff;
    const wallMat = makeDetailedStandard({
      color: '#ffffff',
      map: effects.pbrTextures ? textures.wall.map : null,
      normalMap: effects.pbrTextures ? textures.wall.normalMap : null,
      roughnessMap: effects.pbrTextures ? textures.wall.roughnessMap : null,
      roughness: 0.84,
      metalness: 0.0,
    }, d);
    const trimMat = makeDetailedStandard({
      color: city.trimColor,
      roughness: 0.72,
      metalness: 0.05,
    }, { ...d, scale: 0.14 });
    const winGlowMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: effects.pbrTextures ? textures.interior : null,
      emissive: new THREE.Color(city.windowGlow),
      emissiveMap: effects.pbrTextures ? textures.interior : null,
      emissiveIntensity: effects.nightLights ? 2.4 : 0.45,
      roughness: 0.12,
      toneMapped: false,
    });
    const darkWinMat = new THREE.MeshStandardMaterial({
      color: '#101824',
      roughness: 0.08,
      metalness: 0.3,
    });
    const shutterMat = makeDetailedStandard({
      color: '#3c414a',
      metalness: 0.75,
      roughness: 0.42,
    }, { ...d, scale: 0.17 });
    const awningMat = makeDetailedStandard({
      color: city.id === 'kolkata' ? '#7a281d' : city.id === 'tokyo' ? '#12466e' : '#1a4236',
      roughness: 0.82,
    }, { ...d, scale: 0.2 });
    return (part) => {
      if (part.matName.startsWith('Wall')) return wallMat;
      if (part.matName.startsWith('Trim')) return trimMat;
      if (part.matName.startsWith('WindowGlow')) return winGlowMat;
      if (part.matName.startsWith('WindowDark')) return darkWinMat;
      if (part.matName.startsWith('Shutter')) return shutterMat;
      if (part.matName.startsWith('Awning')) return awningMat;
      return part.material;
    };
  }, [effects.pbrTextures, effects.nightLights, effects.roughnessBreakup, textures.wall, textures.interior, city]);
  // eslint-disable-next-line react-hooks/exhaustive-deps

  const { bldMats, bldColors, lampMats, stallMats, coneMats, bollardMats, signs, wires } = useMemo(() => {
    const seed = city.id === 'kolkata' ? 11 : city.id === 'tokyo' ? 29 : 47;
    const rand = (k) => {
      const x = Math.sin(k * 12.9898 + seed * 78.233) * 43758.5453;
      return x - Math.floor(x);
    };
    const dummy = new THREE.Object3D();

    // Buildings: local +Z facade -> point straight toward road center (-side * rx, -side * rz)!
    const bArr = [];
    const bCol = [];
    const sgArr = [];
    const bStep = 10.6;
    const bCount = Math.floor(track.length / bStep);
    for (let i = 0; i < bCount; i++) {
      const p = sampleAtS(track, i * bStep + 3.0);
      for (const side of [-1, 1]) {
        const lat = side * (hw + 8.9 + rand(i * 3 + side) * 0.6);
        const toRoadYaw = Math.atan2(-side * p.rx, -side * p.rz);
        dummy.position.set(p.x + p.rx * lat, 0, p.z + p.rz * lat);
        dummy.rotation.set(0, toRoadYaw, 0);
        dummy.scale.set(1.06 + rand(i * 11 + side) * 0.14, 0.88 + rand(i * 7 + side) * 0.56, 1.0);
        dummy.updateMatrix();
        bArr.push(dummy.matrix.clone());
        // Rich per-building hue tint (like PDF's terracotta, ochre, teal, cream, slate!)
        const cHex = city.buildingPalette[Math.floor(rand(i * 19 + side * 7) * city.buildingPalette.length)];
        bCol.push(new THREE.Color(cHex).lerp(new THREE.Color('#ffffff'), 0.35));

        // Glowing shop signs mounted perpendicular so racers read them approaching down the avenue!
        if (rand(i * 29 + side * 13) > 0.42) {
          const sLat = side * (hw + 4.3);
          const faceTrack = Math.atan2(-p.tx, -p.tz);
          sgArr.push({
            pos: [p.x + p.rx * sLat, 3.6 + rand(i * 31 + side) * 1.4, p.z + p.rz * sLat],
            rot: faceTrack,
            texIdx: (i + (side > 0 ? 1 : 0)) % 4,
            w: 3.1 + rand(i * 37 + side) * 1.1,
          });
        }
      }
    }

    // Streetlamps: local -X arm reaches over road -> rotate so local -X aligns with (-side * rx, -side * rz)
    const lArr = [];
    const lampWorldBulbs = [];
    const lCount = Math.floor(track.length / city.lampSpacing);
    for (let i = 0; i < lCount; i++) {
      const p = sampleAtS(track, i * city.lampSpacing);
      for (const side of [-1, 1]) {
        const lat = side * (hw + 1.35);
        const toRoadX = -side * p.rx;
        const toRoadZ = -side * p.rz;
        // For local -X = (-1, 0, 0) rotated around Y by theta -> (-cos(theta), 0, sin(theta))
        const lampYaw = Math.atan2(toRoadZ, -toRoadX);
        const lx = p.x + p.rx * lat;
        const lz = p.z + p.rz * lat;
        dummy.position.set(lx, 0, lz);
        dummy.rotation.set(0, lampYaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        lArr.push(dummy.matrix.clone());
        lampWorldBulbs.push([lx, city.lampHeight + 0.1, lz]);
      }
    }

    // Sagging catenary overhead wires across the street between lamp pairs (Prompt 36)
    const wList = [];
    for (let i = 0; i < lampWorldBulbs.length - 1; i += 2) {
      const a = lampWorldBulbs[i];
      const b = lampWorldBulbs[i + 1];
      if (!a || !b) continue;
      const pts = [];
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        pts.push(new THREE.Vector3(
          a[0] + (b[0] - a[0]) * t,
          a[1] - Math.sin(t * Math.PI) * 1.1,
          a[2] + (b[2] - a[2]) * t
        ));
      }
      wList.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 8, 0.032, 4, false));
    }

    // Storytelling clutter clusters: tea stalls, bollards, apex cones (Prompt 34)
    const stArr = [], cArr = [], boArr = [];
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

    // Merge all catenary wire tubes into ONE geometry -> 1 draw call!
    const wireMerged = wList.length ? mergeGeometries(wList, false) : null;
    wList.forEach((g) => g.dispose());

    return {
      bldMats: bArr,
      bldColors: bCol,
      lampMats: lArr,
      stallMats: stArr,
      coneMats: cArr,
      bollardMats: boArr,
      signs: sgArr,
      wires: wireMerged,
    };
  }, [track, city, hw]);

  useEffect(() => () => { if (wires) wires.dispose(); }, [wires]);

  // Embedded Kolkata tram rails merged into 1 draw call!
  const tramGeo = useMemo(() => {
    if (!city.hasTramRails) return null;
    const geos = [];
    for (const off of [-2.4, -0.9, 0.9, 2.4]) {
      const pts = track.samples.map((p) => new THREE.Vector3(p.x + p.rx * off, 0.018, p.z + p.rz * off));
      geos.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), track.samples.length, 0.048, 4, true));
    }
    const merged = mergeGeometries(geos, false);
    geos.forEach((g) => g.dispose());
    return merged;
  }, [track, city.hasTramRails]);
  useEffect(() => () => { if (tramGeo) tramGeo.dispose(); }, [tramGeo]);

  // Decal atlas quads merged into ONE mesh / ONE draw call (Prompt 17 + 48)
  const decalGeo = useMemo(() => {
    if (!effects.decals) return null;
    const geos = [];
    const dummy = new THREE.Object3D();
    for (let i = 0; i < track.samples.length; i += 12) {
      const p = track.samples[i];
      const yaw = Math.atan2(p.tx, p.tz);
      const q = i % 4;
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
          <meshStandardMaterial color="#8f98a6" metalness={1.0} roughness={0.22} />
        </mesh>
      )}

      {/* Road decals — merged into a single draw call (Prompt 17) */}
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

      {/* Instanced Blender modular buildings (~6 draw calls total!) */}
      <InstancedAsset parts={bldParts} matrices={bldMats} colors={bldColors} matOverride={bldMatOverride} sil={sil} silMat={silMat} />

      {/* Regional glowing shop signs facing oncoming racers */}
      {effects.setDressing && !sil && signs.map((sg, i) => (
        <mesh key={i} position={sg.pos} rotation-y={sg.rot}>
          <planeGeometry args={[sg.w, sg.w * 0.25]} />
          <meshStandardMaterial
            map={textures.signs[sg.texIdx]}
            emissiveMap={textures.signs[sg.texIdx]}
            emissive="#ffffff"
            emissiveIntensity={effects.nightLights ? 1.45 : 0.3}
            roughness={0.35}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>
      ))}

      {/* Instanced regional Blender streetlamps */}
      {propSets[lampKey] && (
        <InstancedAsset parts={propSets[lampKey]} matrices={lampMats} sil={sil} silMat={silMat} />
      )}

      {/* Merged sagging catenary wires (1 draw call!) */}
      {effects.wires && !sil && wires && (
        <mesh geometry={wires}>
          <meshBasicMaterial color="#0b0e14" />
        </mesh>
      )}

      {/* Instanced storytelling clutter (tea stalls, corner cones, bollards) */}
      {effects.setDressing && !sil && (
        <>
          {propSets.StreetStall && <InstancedAsset parts={propSets.StreetStall} matrices={stallMats} />}
          {propSets.Cone && <InstancedAsset parts={propSets.Cone} matrices={coneMats} />}
          {propSets.Bollard && <InstancedAsset parts={propSets.Bollard} matrices={bollardMats} />}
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
