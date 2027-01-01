import { Component, Suspense, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Environment, MeshReflectorMaterial } from '@react-three/drei';
import * as THREE from 'three';
import { getTrack, sampleAtS } from './tracks.js';
import { getCityConfig } from './cities.js';
import { useContactShadowTexture, useDriftTextures, useSoftParticleTexture, useVehicleTextures } from './useDriftTextures.js';
import { BlenderCar, BlenderCityEnvironment, useDriftGlbPreload } from './DriftModels.jsx';
import { DriftParticles, DriftSkidMarks, PooledStreetLamps, WeatherSystem } from './DriftAtmosphere.jsx';
import DriftPostFX from './DriftPostFX.jsx';
import DriftSky from './DriftSky.jsx';
import { AmbientTraffic, SidewalkCrowd, AmbientAtmosphere } from './DriftLife.jsx';
import { makeDetailedStandard } from './materialPatches.js';
import { getQuality, effectiveEffects } from './effectsConfig.js';
import { DriftAudio } from './audio.js';
import { DRIFT_NET, subscribeDriftNet } from './driftNet.js';
import './drift-extra.css';

const ROAD_Y = 0;
// Stable constant array reference so drei MeshReflectorMaterial NEVER reallocates FBOs / leaks GPU textures!
const REFLECTOR_BLUR = [80, 24];

// When asXYPlane=true, stores local vertices as (wx, -wz, wy) with normal (0, 0, 1) so mounting the
// mesh with rotation-x={-Math.PI/2} aligns MeshReflectorMaterial's local +Z mirror plane exactly to Y=0!
function makeRibbonGeometry(track, leftOffset, rightOffset, y = 0, uvWidth = 10, uvRepeatLen = 8, asXYPlane = false) {
  const segs = track.samples;
  const n = segs.length;
  const positions = new Float32Array((n + 1) * 2 * 3);
  const normals = new Float32Array((n + 1) * 2 * 3);
  const uvs = new Float32Array((n + 1) * 2 * 2);
  const indices = new Uint32Array(n * 6);

  for (let i = 0; i <= n; i++) {
    const p = segs[i % n];
    const sVal = i === n ? track.length : p.s;
    const lx = p.x + p.rx * leftOffset;
    const lz = p.z + p.rz * leftOffset;
    const rx = p.x + p.rx * rightOffset;
    const rz = p.z + p.rz * rightOffset;

    const vi = i * 6;
    if (asXYPlane) {
      positions[vi] = lx; positions[vi + 1] = -lz; positions[vi + 2] = y;
      positions[vi + 3] = rx; positions[vi + 4] = -rz; positions[vi + 5] = y;
      normals[vi] = 0; normals[vi + 1] = 0; normals[vi + 2] = 1;
      normals[vi + 3] = 0; normals[vi + 4] = 0; normals[vi + 5] = 1;
    } else {
      positions[vi] = lx; positions[vi + 1] = y; positions[vi + 2] = lz;
      positions[vi + 3] = rx; positions[vi + 4] = y; positions[vi + 5] = rz;
      normals[vi] = 0; normals[vi + 1] = 1; normals[vi + 2] = 0;
      normals[vi + 3] = 0; normals[vi + 4] = 1; normals[vi + 5] = 0;
    }

    const ui = i * 4;
    const v = sVal / uvRepeatLen;
    const uRight = (rightOffset - leftOffset) / uvWidth;
    uvs[ui] = 0; uvs[ui + 1] = v;
    uvs[ui + 2] = uRight; uvs[ui + 3] = v;

    if (i < n) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      const ii = i * 6;
      // Front-facing +Y (or local +Z when asXYPlane=true, rotated -PI/2 around X to world +Y)
      indices[ii] = a; indices[ii + 1] = b; indices[ii + 2] = c;
      indices[ii + 3] = b; indices[ii + 4] = d; indices[ii + 5] = c;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('uv2', new THREE.BufferAttribute(uvs.slice(), 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

function makeWallGeometry(track, offset, height = 0.72, thickness = 0.55) {
  const segs = track.samples;
  const n = segs.length;
  const halfT = thickness * 0.5;
  const verts = [], norms = [], uvs = [], idx = [];
  let cursor = 0;

  const pushStrip = (offA, yA, offB, yB, nxSign, ny) => {
    const start = cursor;
    for (let i = 0; i <= n; i++) {
      const p = segs[i % n];
      const sVal = i === n ? track.length : p.s;
      verts.push(p.x + p.rx * offA, yA, p.z + p.rz * offA);
      verts.push(p.x + p.rx * offB, yB, p.z + p.rz * offB);
      norms.push(p.rx * nxSign, ny, p.rz * nxSign);
      norms.push(p.rx * nxSign, ny, p.rz * nxSign);
      uvs.push(sVal / 4, 0, sVal / 4, 1);
      if (i < n) {
        const a = start + i * 2, b = a + 1, c = a + 2, d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
      cursor += 2;
    }
  };

  pushStrip(offset - halfT, 0, offset - halfT, height, -1, 0);
  pushStrip(offset - halfT, height, offset + halfT, height, 0, 1);
  pushStrip(offset + halfT, height, offset + halfT, 0, 1, 0);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norms, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

// Road surface, sidewalks, curbs, dashed stripes, and start/finish gantry.
// Automatically upgrades from flat graybox -> full PBR maps -> wet puddle Fresnel reflections!
function TrackSurface({ track, city, effects, textures }) {
  const hw = track.halfWidth;
  const roadGeo = useMemo(() => makeRibbonGeometry(track, -hw, hw, ROAD_Y, 8.5, 8.5, true), [track, hw]);
  const leftWalkGeo = useMemo(() => makeRibbonGeometry(track, -(hw + 5.8), -hw, 0.16, 4.0, 4.0), [track, hw]);
  const rightWalkGeo = useMemo(() => makeRibbonGeometry(track, hw, hw + 5.8, 0.16, 4.0, 4.0), [track, hw]);
  const WALL_H = 0.95;
  const leftWallGeo = useMemo(() => makeWallGeometry(track, -(hw + 0.3), WALL_H, 0.55), [track, hw]);
  const rightWallGeo = useMemo(() => makeWallGeometry(track, hw + 0.3, WALL_H, 0.55), [track, hw]);
  const leftRailGeo = useMemo(() => makeRibbonGeometry(track, -(hw + 0.3) - 0.08, -(hw + 0.3) + 0.08, WALL_H + 0.02, 1, 1), [track, hw]);
  const rightRailGeo = useMemo(() => makeRibbonGeometry(track, (hw + 0.3) - 0.08, (hw + 0.3) + 0.08, WALL_H + 0.02, 1, 1), [track, hw]);
  const stripeRef = useRef();
  const kerbRef = useRef();

  // Alternating red/white racing kerbs along both road edges (1 draw call).
  const kerbMatrices = useMemo(() => {
    const arr = [];
    const dummy = new THREE.Object3D();
    const count = Math.max(8, Math.round(track.length / 3.6));
    const segLen = track.length / count;
    for (let i = 0; i < count; i++) {
      const p = sampleAtS(track, i * segLen);
      const yaw = Math.atan2(p.tx, p.tz);
      for (const side of [-1, 1]) {
        const lat = side * (hw - 0.28);
        dummy.position.set(p.x + p.rx * lat, 0.04, p.z + p.rz * lat);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(0.54, 0.08, segLen - 0.06);
        dummy.updateMatrix();
        arr.push(dummy.matrix.clone());
      }
    }
    return arr;
  }, [track, hw]);

  useEffect(() => {
    const kerbs = kerbRef.current;
    if (!kerbs) return;
    const red = new THREE.Color('#d9263a');
    const white = new THREE.Color('#eef2f8');
    for (let i = 0; i < kerbMatrices.length; i++) {
      kerbs.setMatrixAt(i, kerbMatrices[i]);
      kerbs.setColorAt(i, Math.floor(i / 2) % 2 === 0 ? red : white);
    }
    kerbs.instanceMatrix.needsUpdate = true;
    if (kerbs.instanceColor) kerbs.instanceColor.needsUpdate = true;
  }, [kerbMatrices]);

  const stripeMatrices = useMemo(() => {
    const arr = [];
    const dummy = new THREE.Object3D();
    const count = Math.floor(track.length / 8);
    for (let i = 0; i < count; i++) {
      const p = sampleAtS(track, i * 8);
      dummy.position.set(p.x, 0.025, p.z);
      dummy.rotation.set(0, Math.atan2(p.tx, p.tz), 0);
      dummy.scale.set(0.22, 0.02, 3.6);
      dummy.updateMatrix();
      arr.push(dummy.matrix.clone());
    }
    return arr;
  }, [track]);

  useEffect(() => {
    if (!stripeRef.current) return;
    stripeMatrices.forEach((m, i) => stripeRef.current.setMatrixAt(i, m));
    stripeRef.current.instanceMatrix.needsUpdate = true;
  }, [stripeMatrices]);

  useEffect(() => () => {
    roadGeo.dispose();
    leftWalkGeo.dispose();
    rightWalkGeo.dispose();
    leftWallGeo.dispose();
    rightWallGeo.dispose();
    leftRailGeo.dispose();
    rightRailGeo.dispose();
  }, [roadGeo, leftWalkGeo, rightWalkGeo, leftWallGeo, rightWallGeo, leftRailGeo, rightRailGeo]);

  const sil = effects.silhouetteMode;
  const pbr = effects.pbrTextures && !sil;
  const wet = effects.wetRoad && !sil;
  // Full mirror reflection doubles scene rendering cost, so only the High preset uses it.
  const useReflector = wet && effects.quality === 'high';
  const roadColor = sil ? '#9a9a9a' : wet ? '#5a5e66' : pbr ? '#e0e0e0' : city.roadBase;
  const roadRough = wet ? 0.40 : city.roadRoughness;
  const normalScale = useMemo(() => new THREE.Vector2(wet ? 0.45 : 1.0, wet ? 0.45 : 1.0), [wet]);

  // Prompts 15 / 16 / 18: detailed sidewalk & barrier materials (roughness breakup, grime, anti-tile)
  const detailMat = useMemo(() => makeDetailedStandard({
    color: pbr ? '#d8d2ca' : city.sidewalk,
    roughness: wet ? 0.52 : 0.88,
    map: pbr ? textures.sidewalk.map : null,
    normalMap: pbr ? textures.sidewalk.normalMap : null,
    roughnessMap: pbr ? textures.sidewalk.roughnessMap : null,
  }, effects.roughnessBreakup ? { grime: 0.5, rough: 0.75, scale: 0.16, antiTile: 0.32 } : { grime: 0, rough: 0, scale: 0.16, antiTile: 0 }),
  [pbr, wet, city.sidewalk, textures, effects.roughnessBreakup]);
  const barrierMat = useMemo(() => makeDetailedStandard({
    color: city.curbB,
    roughness: wet ? 0.52 : 0.85,
  }, effects.roughnessBreakup ? { grime: 0.65, rough: 0.55, scale: 0.2, antiTile: 0 } : { grime: 0, rough: 0, scale: 0.2, antiTile: 0 }),
  [wet, city.curbB, effects.roughnessBreakup]);
  useEffect(() => () => { detailMat.dispose(); barrierMat.dispose(); }, [detailMat, barrierMat]);

  return (
    <group>
      {/* Distant city ground skirt */}
      <mesh rotation-x={-Math.PI / 2} position-y={-0.14} receiveShadow={!sil}>
        <planeGeometry args={[1000, 1000]} />
        {sil ? (
          <meshBasicMaterial color="#9a9a9a" toneMapped={false} />
        ) : (
          <meshStandardMaterial color="#0b0e16" roughness={1} />
        )}
      </mesh>

      {/* Road ribbon rotated -PI/2 on X so MeshReflectorMaterial's local +Z mirror plane is horizontal Y=0! */}
      <mesh geometry={roadGeo} rotation-x={-Math.PI / 2} receiveShadow={!sil}>
        {useReflector ? (
          <MeshReflectorMaterial
            blur={REFLECTOR_BLUR}
            resolution={256}
            mixBlur={0.9}
            mixStrength={4.8}
            depthScale={0.25}
            minDepthThreshold={0.12}
            maxDepthThreshold={2.2}
            mirror={0.92}
            color={roadColor}
            roughness={roadRough}
            metalness={0.0}
            map={pbr ? textures.road.map : null}
            normalMap={pbr ? textures.road.normalMap : null}
            normalScale={pbr ? normalScale : undefined}
            roughnessMap={textures.puddleMask}
            aoMap={pbr ? textures.road.aoMap : null}
            aoMapIntensity={0.45}
          />
        ) : wet ? (
          <meshStandardMaterial
            color={roadColor}
            roughness={0.20}
            metalness={0.35}
            envMapIntensity={1.7}
            map={pbr ? textures.road.map : null}
            normalMap={pbr ? textures.road.normalMap : null}
            normalScale={pbr ? normalScale : undefined}
            roughnessMap={pbr ? textures.road.roughnessMap : null}
          />
        ) : sil ? (
          <meshBasicMaterial color="#9a9a9a" toneMapped={false} />
        ) : (
          <meshStandardMaterial
            color={roadColor}
            roughness={roadRough}
            metalness={0}
            map={pbr ? textures.road.map : null}
            normalMap={pbr ? textures.road.normalMap : null}
            normalScale={pbr ? normalScale : undefined}
            roughnessMap={pbr ? textures.road.roughnessMap : null}
            aoMap={pbr ? textures.road.aoMap : null}
            aoMapIntensity={0.7}
          />
        )}
      </mesh>

      {/* Sidewalks */}
      <mesh geometry={leftWalkGeo} receiveShadow={!sil}>
        {sil ? <meshBasicMaterial color="#b8b8b8" toneMapped={false} /> : <primitive object={detailMat} attach="material" />}
      </mesh>
      <mesh geometry={rightWalkGeo} receiveShadow={!sil}>
        {sil ? <meshBasicMaterial color="#b8b8b8" toneMapped={false} /> : <primitive object={detailMat} attach="material" />}
      </mesh>

      {/* Barriers + glowing neon top rail */}
      <mesh geometry={leftWallGeo} castShadow={!sil} receiveShadow={!sil}>
        {sil ? <meshBasicMaterial color="#101010" toneMapped={false} /> : <primitive object={barrierMat} attach="material" />}
      </mesh>
      <mesh geometry={rightWallGeo} castShadow={!sil} receiveShadow={!sil}>
        {sil ? <meshBasicMaterial color="#101010" toneMapped={false} /> : <primitive object={barrierMat} attach="material" />}
      </mesh>
      {!sil && (
        <>
          <mesh geometry={leftRailGeo}>
            <meshBasicMaterial color={city.accentNeon[0]} toneMapped={false} />
          </mesh>
          <mesh geometry={rightRailGeo}>
            <meshBasicMaterial color={city.accentNeon[0]} toneMapped={false} />
          </mesh>
        </>
      )}

      {/* Red / white racing kerbs on both road edges */}
      <instancedMesh ref={kerbRef} args={[null, null, kerbMatrices.length]} visible={!sil} receiveShadow={!sil}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#ffffff" roughness={0.5} />
      </instancedMesh>

      {/* Center dashed line */}
      <instancedMesh ref={stripeRef} args={[null, null, stripeMatrices.length]} visible={!sil}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#d8d4c8" roughness={wet ? 0.35 : 0.7} />
      </instancedMesh>

      {/* Start/Finish gantry */}
      <StartGantry track={track} city={city} sil={sil} nightOn={effects.nightLights} />
    </group>
  );
}

// Placeholder graybox buildings + poles used ONLY when blenderModels toggle is OFF (Phase 0 comparison!).
function GrayboxEnvironment({ track, city, effects }) {
  const hw = track.halfWidth;
  const sil = effects.silhouetteMode;
  const { buildingMatrices, buildingColors, lamps } = useMemo(() => {
    const bMat = [], bCol = [], lArr = [];
    const dummy = new THREE.Object3D();
    const bStep = 14;
    const bCount = Math.floor(track.length / bStep);
    const seed = track.id === 'kolkata' ? 11 : track.id === 'tokyo' ? 29 : 47;
    const rand = (k) => {
      const x = Math.sin(k * 12.9898 + seed * 78.233) * 43758.5453;
      return x - Math.floor(x);
    };
    for (let i = 0; i < bCount; i++) {
      const p = sampleAtS(track, i * bStep + 4);
      const yaw = Math.atan2(p.tx, p.tz);
      for (const side of [-1, 1]) {
        const w = 10.5 + rand(i * 7 + side) * 2.5;
        const d = 10 + rand(i * 13 + side * 3) * 8;
        const h = track.id === 'tokyo' ? 14 + rand(i * 19 + side) * 26 : 9 + rand(i * 19 + side) * 14;
        const lat = side * (hw + 6.5 + d * 0.5);
        dummy.position.set(p.x + p.rx * lat, h * 0.5, p.z + p.rz * lat);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(d, h, w);
        dummy.updateMatrix();
        bMat.push(dummy.matrix.clone());
        bCol.push(new THREE.Color(city.buildingPalette[Math.floor(rand(i * 23 + side * 5) * city.buildingPalette.length)]));
      }
    }
    const lCount = Math.floor(track.length / city.lampSpacing);
    for (let i = 0; i < lCount; i++) {
      const p = sampleAtS(track, i * city.lampSpacing);
      const yaw = Math.atan2(p.tx, p.tz);
      for (const side of [-1, 1]) {
        const lat = side * (hw + 1.4);
        lArr.push({ pos: [p.x + p.rx * lat, city.lampHeight, p.z + p.rz * lat], side, yaw });
      }
    }
    return { buildingMatrices: bMat, buildingColors: bCol, lamps: lArr };
  }, [track, city, hw]);

  const buildRef = useRef();
  useEffect(() => {
    if (!buildRef.current) return;
    buildingMatrices.forEach((m, i) => {
      buildRef.current.setMatrixAt(i, m);
      buildRef.current.setColorAt(i, buildingColors[i]);
    });
    buildRef.current.instanceMatrix.needsUpdate = true;
    if (buildRef.current.instanceColor) buildRef.current.instanceColor.needsUpdate = true;
  }, [buildingMatrices, buildingColors]);

  return (
    <group>
      <instancedMesh ref={buildRef} args={[null, null, buildingMatrices.length]} castShadow={!sil} receiveShadow={!sil}>
        <boxGeometry args={[1, 1, 1]} />
        {sil ? <meshBasicMaterial color="#101010" toneMapped={false} /> : <meshStandardMaterial color="#ffffff" roughness={0.86} />}
      </instancedMesh>
      {lamps.map((l, i) => (
        <group key={i} position={[l.pos[0], 0, l.pos[2]]} rotation-y={l.yaw}>
          <mesh position-y={city.lampHeight * 0.5} castShadow={!sil}>
            <cylinderGeometry args={[0.09, 0.14, city.lampHeight, 8]} />
            {sil ? <meshBasicMaterial color="#101010" toneMapped={false} /> : <meshStandardMaterial color="#2a2e38" roughness={0.6} metalness={0.8} />}
          </mesh>
          <mesh position={[-l.side * 0.9, city.lampHeight, 0]}>
            <boxGeometry args={[1.8, 0.14, 0.24]} />
            {sil ? <meshBasicMaterial color="#101010" toneMapped={false} /> : <meshStandardMaterial color="#2a2e38" roughness={0.6} metalness={0.8} />}
          </mesh>
          <mesh position={[-l.side * 1.65, city.lampHeight - 0.1, 0]}>
            <boxGeometry args={[0.45, 0.12, 0.28]} />
            <meshBasicMaterial color={sil ? '#101010' : city.lampColor} toneMapped={false} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function StartGantry({ track, city, sil, nightOn }) {
  const start = sampleAtS(track, 0);
  const yaw = Math.atan2(start.tx, start.tz);
  const hw = track.halfWidth + 1.0;
  return (
    <group position={[start.x, 0, start.z]} rotation-y={yaw}>
      <mesh position={[-hw, 3.6, 0]} castShadow={!sil}>
        <boxGeometry args={[0.8, 7.2, 0.8]} />
        {sil ? <meshBasicMaterial color="#101010" toneMapped={false} /> : <meshStandardMaterial color="#252932" roughness={0.5} metalness={0.65} />}
      </mesh>
      <mesh position={[hw, 3.6, 0]} castShadow={!sil}>
        <boxGeometry args={[0.8, 7.2, 0.8]} />
        {sil ? <meshBasicMaterial color="#101010" toneMapped={false} /> : <meshStandardMaterial color="#252932" roughness={0.5} metalness={0.65} />}
      </mesh>
      <mesh position={[0, 6.7, 0]} castShadow={!sil}>
        <boxGeometry args={[hw * 2 + 1.2, 1.4, 0.7]} />
        {sil ? <meshBasicMaterial color="#101010" toneMapped={false} /> : <meshStandardMaterial color="#181c24" roughness={0.45} metalness={0.5} />}
      </mesh>
      <mesh position={[0, 6.7, 0.37]}>
        <planeGeometry args={[hw * 1.65, 0.82]} />
        {sil ? (
          <meshBasicMaterial color="#101010" toneMapped={false} />
        ) : (
          <meshStandardMaterial
            color={city.accentNeon[0]}
            emissive={city.accentNeon[0]}
            emissiveIntensity={nightOn ? 2.4 : 0.4}
            toneMapped={false}
          />
        )}
      </mesh>
      <mesh position={[0, 6.7, -0.37]} rotation-y={Math.PI}>
        <planeGeometry args={[hw * 1.65, 0.82]} />
        {sil ? (
          <meshBasicMaterial color="#101010" toneMapped={false} />
        ) : (
          <meshStandardMaterial
            color={city.accentNeon[0]}
            emissive={city.accentNeon[0]}
            emissiveIntensity={nightOn ? 2.4 : 0.4}
            toneMapped={false}
          />
        )}
      </mesh>
      {!sil && Array.from({ length: 12 }, (_, i) => (
        <mesh key={i} position={[-track.halfWidth + 0.7 + i * ((track.halfWidth * 2) / 12), 0.03, 0]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[(track.halfWidth * 2) / 12 - 0.06, 1.4]} />
          <meshStandardMaterial color={i % 2 === 0 ? '#f1f5f9' : '#0f172a'} roughness={0.7} />
        </mesh>
      ))}
    </group>
  );
}

// Placeholder graybox car used ONLY when blenderModels toggle is OFF (Phase 0).
function GrayboxCar({ carRef, initial, effects }) {
  const root = useRef();
  const body = useRef();
  const fl = useRef(), fr = useRef(), rl = useRef(), rr = useRef();
  const sil = effects.silhouetteMode;

  useFrame((_, rawDt) => {
    const dt = Math.min(0.05, rawDt);
    const c = carRef.current;
    if (!c || !root.current) return;
    const k = Math.min(1, dt * 16);
    root.current.position.x = c.x;
    root.current.position.z = c.z;
    root.current.rotation.y = c.y || 0;
    if (body.current) {
      body.current.rotation.x += ((c.bp || 0) - body.current.rotation.x) * k;
      body.current.rotation.z += ((c.br || 0) - body.current.rotation.z) * k;
    }
    const steer = c.sa || 0, spin = c.ws || 0;
    if (fl.current) { fl.current.rotation.y = steer; fl.current.children[0].rotation.x = spin; }
    if (fr.current) { fr.current.rotation.y = steer; fr.current.children[0].rotation.x = spin; }
    if (rl.current) rl.current.children[0].rotation.x = spin;
    if (rr.current) rr.current.children[0].rotation.x = spin;
  });

  const bm = sil ? '#040404' : initial.c;
  return (
    <group ref={root} position={[initial.x, 0, initial.z]} rotation-y={initial.y}>
      <group ref={body}>
        <mesh position={[0, 0.56, 0]} castShadow={!sil} receiveShadow={!sil}><boxGeometry args={[1.9, 0.62, 4.25]} />{sil ? <meshBasicMaterial color={bm} toneMapped={false} /> : <meshStandardMaterial color={bm} roughness={0.45} />}</mesh>
        <mesh position={[0, 1.08, -0.2]} castShadow={!sil} receiveShadow={!sil}><boxGeometry args={[1.56, 0.48, 2.05]} />{sil ? <meshBasicMaterial color="#040404" toneMapped={false} /> : <meshStandardMaterial color="#141923" roughness={0.2} />}</mesh>
        <mesh position={[0, 1.06, -1.96]} castShadow={!sil}><boxGeometry args={[1.76, 0.08, 0.34]} />{sil ? <meshBasicMaterial color="#040404" toneMapped={false} /> : <meshStandardMaterial color="#11151d" roughness={0.4} />}</mesh>
        <mesh position={[-0.64, 0.62, 2.135]}><boxGeometry args={[0.38, 0.16, 0.04]} /><meshBasicMaterial color={sil ? '#040404' : '#ffe8c4'} toneMapped={false} /></mesh>
        <mesh position={[0.64, 0.62, 2.135]}><boxGeometry args={[0.38, 0.16, 0.04]} /><meshBasicMaterial color={sil ? '#040404' : '#ffe8c4'} toneMapped={false} /></mesh>
        <mesh position={[-0.64, 0.62, -2.135]}><boxGeometry args={[0.42, 0.16, 0.04]} /><meshBasicMaterial color={sil ? '#040404' : '#ff2d46'} toneMapped={false} /></mesh>
        <mesh position={[0.64, 0.62, -2.135]}><boxGeometry args={[0.42, 0.16, 0.04]} /><meshBasicMaterial color={sil ? '#040404' : '#ff2d46'} toneMapped={false} /></mesh>
      </group>
      {[
        { ref: fl, p: [-0.94, 0.36, 1.32] },
        { ref: fr, p: [0.94, 0.36, 1.32] },
        { ref: rl, p: [-0.94, 0.36, -1.32] },
        { ref: rr, p: [0.94, 0.36, -1.32] },
      ].map((w, i) => (
        <group key={i} ref={w.ref} position={w.p}>
          <mesh rotation-z={Math.PI / 2} castShadow={!sil}><cylinderGeometry args={[0.36, 0.36, 0.28, 16]} />{sil ? <meshBasicMaterial color="#040404" toneMapped={false} /> : <meshStandardMaterial color="#0a0a0b" roughness={0.92} />}</mesh>
        </group>
      ))}
    </group>
  );
}

// Camera rig + trauma shake (Prompt 40) + FOV kick (Prompt 39) + 2P split-screen + metrics + debug hook.
function CameraAndPerf({ carsRef, effects, onMetrics, cityId, setCity, setEffects, useComposer, audioRef }) {
  const { gl, scene, camera, size } = useThree();
  const cam2 = useMemo(() => new THREE.PerspectiveCamera(56, 1, 0.2, 520), []);
  const smoothPos = useRef(new THREE.Vector3(2, 4, 8));
  const smoothLook = useRef(new THREE.Vector3(0, 1.1, -18));
  const camYaw = useRef(0);
  const smoothPos2 = useRef(new THREE.Vector3(-2, 4, 8));
  const smoothLook2 = useRef(new THREE.Vector3(0, 1.1, -18));
  const camYaw2 = useRef(0);
  const snapRef = useRef(true);
  const snapRef2 = useRef(true);
  const trauma = useRef(0);
  const lastHit = useRef(0);
  const fixedCam = useRef(null);
  const perfRef = useRef({ frames: 0, accMs: 0, lastPush: performance.now(), lastFrame: performance.now() });

  // Snap chase camera straight behind hero car on mount and whenever the city changes.
  useEffect(() => {
    snapRef.current = true;
    snapRef2.current = true;
  }, [cityId]);

  // Accumulate renderer stats across all composer passes for the whole frame
  useEffect(() => {
    gl.info.autoReset = false;
    return () => { gl.info.autoReset = true; };
  }, [gl]);
  useFrame(() => { gl.info.reset(); }, -1);

  useEffect(() => {
    window.__DRIFT_DEBUG__ = {
      setCamera: (pos, look, fov) => {
        if (!pos) { fixedCam.current = null; return; }
        fixedCam.current = { pos, look: look || [0, 1.2, 0], fov: fov || 50 };
      },
      getMetrics: () => ({
        calls: gl.info.render.calls,
        tris: gl.info.render.triangles,
        geoms: gl.info.memory.geometries,
        textures: gl.info.memory.textures,
      }),
      setEffect: (k, v) => setEffects((p) => ({ ...p, [k]: v })),
      setEffects: (obj) => setEffects((p) => ({ ...p, ...obj })),
      setCity: (c) => setCity && setCity(c),
      getCars: () => carsRef.current.map((r) => r.current),
      getView: () => ({
        x: camera.position.x, y: camera.position.y, z: camera.position.z,
        fov: camera.fov, lookX: smoothLook.current.x, lookZ: smoothLook.current.z,
      }),
    };
    return () => { delete window.__DRIFT_DEBUG__; };
  }, [gl, carsRef, setEffects, setCity]);

  const updateChaseCam = (cam, targetCar, posVec, lookVec, yawState, dt, w, h, packMode, shakeAmt, snapFlag) => {
    // Use the same dead-reckoned pose as the car model so car and camera stay in one frame.
    const age = DRIFT_NET.at ? Math.min(0.05, Math.max(0, (performance.now() - DRIFT_NET.at) / 1000)) : 0;
    const cx = targetCar.x + (targetCar.vx || 0) * age;
    const cz = targetCar.z + (targetCar.vz || 0) * age;
    const yaw = (targetCar.y || 0) + (targetCar.om || 0) * age;
    const reduced = effects.reducedMotion;
    // Fixed arcade framing: same distance, height, look-ahead and FOV at every speed.
    // The camera is locked to the car, so the car and track never shrink or drift out of frame.
    const dist = packMode ? 11.2 : 7.6;
    const height = packMode ? 4.4 : 2.85;
    const lookAhead = packMode ? 5.5 : 4.2;

    // Smooth only the camera yaw around the car; position stays at a fixed offset.
    if (snapFlag && snapFlag.current) {
      yawState.current = yaw;
      snapFlag.current = false;
    } else {
      let dy = yaw - yawState.current;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      yawState.current += dy * (1 - Math.exp(-10 * dt));
    }
    const cy = yawState.current;
    const cfx = Math.sin(cy);
    const cfz = Math.cos(cy);
    posVec.set(cx - cfx * dist, height, cz - cfz * dist);
    lookVec.set(cx + cfx * lookAhead, 1.15, cz + cfz * lookAhead);
    cam.fov = 55;

    cam.aspect = Math.max(0.2, w / Math.max(1, h));
    cam.updateProjectionMatrix();

    cam.position.copy(posVec);
    if (shakeAmt > 0.001 && !reduced) {
      const t = performance.now() * 0.04;
      cam.position.x += (Math.sin(t * 2.3) + Math.sin(t * 5.7) * 0.5) * shakeAmt * 0.15;
      cam.position.y += (Math.cos(t * 3.1) + Math.sin(t * 7.3) * 0.4) * shakeAmt * 0.12;
    }
    cam.lookAt(lookVec);
    if (shakeAmt > 0.001 && !reduced) {
      cam.rotation.z += Math.sin(performance.now() * 0.05) * shakeAmt * 0.025;
    }
  };

  useFrame((_, rawDt) => {
    const dt = Math.min(0.05, rawDt);
    const now = performance.now();
    const frameMs = now - perfRef.current.lastFrame;
    perfRef.current.lastFrame = now;
    perfRef.current.frames += 1;
    perfRef.current.accMs += frameMs;

    const refList = carsRef.current || [];
    const humans = [];
    let firstCar = null;
    let leader = null;
    for (let i = 0; i < refList.length; i++) {
      const c = refList[i] && refList[i].current;
      if (!c) continue;
      if (!firstCar) firstCar = c;
      if (!c.ai) humans.push(c);
      if (c.rk === 1) leader = c;
    }
    const hero = humans[0] || firstCar || null;
    if (hero && hero.ha && hero.ha !== lastHit.current) {
      if (lastHit.current > 0 && effects.cameraShake) {
        trauma.current = Math.min(1, trauma.current + (hero.hs || 0.35));
      }
      lastHit.current = hero.ha;
    }
    // Raised kerb rumble micro-shake driven directly by physics surface state.
    if (hero && hero.sf === 2 && (hero.sp || 0) > 8 && effects.cameraShake) {
      trauma.current = Math.min(0.42, Math.max(trauma.current, 0.22 * Math.min(1, hero.sp / 30)));
    }
    trauma.current = Math.max(0, trauma.current - dt * 1.2); // Prompt 40 decay
    const shakeAmt = effects.cameraShake && !effects.reducedMotion ? trauma.current * trauma.current * (effects.shakeScale || 1) : 0;

    if (audioRef.current) {
      audioRef.current.update(hero, effects.rain, effects.audio, {
        storm: effects.rain && effects.storm ? (effects.stormIntensity ?? 0.65) : 0,
        snow: effects.snow,
      });
    }

    const w = size.width;
    const h = size.height;
    const isSplit = !fixedCam.current && humans.length === 2;

    if (fixedCam.current) {
      const fc = fixedCam.current;
      camera.fov = fc.fov;
      camera.aspect = Math.max(0.2, w / Math.max(1, h));
      camera.updateProjectionMatrix();
      camera.position.set(fc.pos[0], fc.pos[1], fc.pos[2]);
      camera.lookAt(fc.look[0], fc.look[1], fc.look[2]);
      if (!useComposer) {
        gl.setScissorTest(false);
        gl.setViewport(0, 0, w, h);
        gl.render(scene, camera);
      }
    } else if (isSplit) {
      const half = Math.floor(w / 2);
      gl.setScissorTest(true);
      updateChaseCam(camera, humans[0], smoothPos.current, smoothLook.current, camYaw, dt, half, h, false, shakeAmt, snapRef);
      gl.setViewport(0, 0, half, h);
      gl.setScissor(0, 0, half, h);
      gl.render(scene, camera);
      updateChaseCam(cam2, humans[1], smoothPos2.current, smoothLook2.current, camYaw2, dt, w - half, h, false, shakeAmt, snapRef2);
      gl.setViewport(half, 0, w - half, h);
      gl.setScissor(half, 0, w - half, h);
      gl.render(scene, cam2);
      gl.setScissorTest(false);
    } else {
      const target = humans.length === 1 ? humans[0] : (leader || firstCar);
      if (target) {
        updateChaseCam(camera, target, smoothPos.current, smoothLook.current, camYaw, dt, w, h, humans.length > 2, shakeAmt, snapRef);
      }
      if (!useComposer) {
        gl.setScissorTest(false);
        gl.setViewport(0, 0, w, h);
        gl.render(scene, camera);
      }
    }

    if (now - perfRef.current.lastPush > 500 && perfRef.current.frames > 0) {
      const avgMs = perfRef.current.accMs / perfRef.current.frames;
      onMetrics({
        fps: Math.round(1000 / Math.max(1, avgMs)),
        ms: avgMs,
        calls: gl.info.render.calls,
        tris: gl.info.render.triangles,
        cityId,
        quality: effects.quality,
      });
      perfRef.current.frames = 0;
      perfRef.current.accMs = 0;
      perfRef.current.lastPush = now;
    }
  }, useComposer ? 0 : 1);

  return null;
}

// Debug-only frame grabber: reads the canvas right after a rendered frame (avoids compositor waits in headless captures).
function SnapHelper() {
  const { gl } = useThree();
  useFrame(() => {
    if (typeof window !== 'undefined' && window.__DRIFT_SNAP__) {
      window.__DRIFT_SNAP__ = false;
      try {
        window.__DRIFT_LAST_SNAP__ = gl.domElement.toDataURL('image/jpeg', 0.86);
      } catch (e) {
        window.__DRIFT_LAST_SNAP__ = 'ERR ' + (e && e.message);
      }
    }
  }, 3);
  return null;
}

// Prompt 22: shadow frustum follows the hero car, keeping near shadows crisp along the whole lap.
function FollowShadowLight({ carsRef, preset, sunColor, sunIntensity, shadows, shadowSize }) {
  const lightRef = useRef();
  const targetRef = useRef();
  useEffect(() => {
    if (lightRef.current && targetRef.current) lightRef.current.target = targetRef.current;
  }, []);
  useFrame(() => {
    const light = lightRef.current, target = targetRef.current;
    if (!light || !target) return;
    const cars = carsRef.current || [];
    const hero = (cars[0] && cars[0].current) || null;
    const hx = hero ? hero.x : 0;
    const hz = hero ? hero.z : 0;
    const off = preset === 'golden' ? [52, 24, -40] : preset === 'dusk' ? [44, 34, -30] : [38, 62, 28];
    light.position.set(hx + off[0], off[1], hz + off[2]);
    target.position.set(hx, 0, hz);
    target.updateMatrixWorld();
  });
  return (
    <>
      <directionalLight
        ref={lightRef}
        intensity={sunIntensity}
        color={sunColor}
        castShadow={shadows}
        shadow-mapSize-width={shadowSize}
        shadow-mapSize-height={shadowSize}
        shadow-bias={-0.0004}
        shadow-normalBias={0.05}
        shadow-camera-left={-62}
        shadow-camera-right={62}
        shadow-camera-top={62}
        shadow-camera-bottom={-62}
        shadow-camera-near={1}
        shadow-camera-far={240}
      />
      <object3D ref={targetRef} />
    </>
  );
}

class EnvErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(prevProps) {
    if (prevProps.files !== this.props.files && this.state.failed) {
      this.setState({ failed: false });
    }
  }
  render() {
    if (this.state.failed) {
      return (
        <Suspense fallback={null}>
          <Environment files={this.props.fallback} environmentIntensity={this.props.environmentIntensity} />
        </Suspense>
      );
    }
    return this.props.children;
  }
}

function DriftScene({ cityId, carDefs, carsListRef, carRefMap, effects, setEffects, onMetrics, onCityChange, isSplit, audioRef }) {
  const track = useMemo(() => getTrack(cityId), [cityId]);
  const city = useMemo(() => getCityConfig(cityId), [cityId]);
  const textures = useDriftTextures(cityId);
  const vehicleTextures = useVehicleTextures();
  const contactTex = useContactShadowTexture();
  const softTex = useSoftParticleTexture();
  const quality = getQuality(effects);
  const lampList = useMemo(() => {
    const out = [];
    const count = Math.floor(track.length / city.lampSpacing);
    // Exact bulb tip offsets from blender-city street-props.glb (Three.js Y-up local coords)
    const armReach = city.id === 'london' ? 0.0 : city.id === 'tokyo' ? 2.12 : 1.55;
    const ly = city.id === 'london' ? 5.72 : city.id === 'tokyo' ? 7.22 : 6.04;
    for (let i = 0; i < count; i++) {
      const p = sampleAtS(track, i * city.lampSpacing);
      for (const side of [-1, 1]) {
        const lat = side * (track.halfWidth + 1.35);
        out.push(new THREE.Vector3(
          p.x + p.rx * lat - side * p.rx * armReach,
          ly,
          p.z + p.rz * lat - side * p.rz * armReach
        ));
      }
    }
    return out;
  }, [track, city]);

  // Prompt 27: optional automatic day/night cycle rotates the time preset
  const [cycleIdx, setCycleIdx] = useState(0);
  useEffect(() => {
    if (!effects.dayNightCycle) return undefined;
    const id = setInterval(() => setCycleIdx((i) => (i + 1) % 4), 24000);
    return () => clearInterval(id);
  }, [effects.dayNightCycle]);
  const preset = effects.dayNightCycle ? ['night', 'golden', 'dusk', 'overcast'][cycleIdx] : (effects.timePreset || 'night');
  const bg = effects.silhouetteMode
    ? '#ffffff'
    : preset === 'golden'
    ? '#c47b4a'
    : preset === 'dusk'
    ? '#2b2244'
    : preset === 'overcast'
    ? '#5a6674'
    : effects.nightLights
    ? city.fogColor
    : '#64748b';

  const sunColor = preset === 'golden' ? '#FFB060' : preset === 'dusk' ? '#FF8A5C' : effects.nightLights ? '#a6c2ff' : '#fff4e5';
  const sunIntensity = effects.nightLights && preset === 'night'
    ? 0.58
    : preset === 'golden'
    ? 2.8
    : preset === 'overcast'
    ? 0.9
    : 1.5;
  const envInt = effects.nightLights && preset === 'night'
    ? 0.44
    : preset === 'golden'
    ? 0.6
    : preset === 'overcast'
    ? 0.68
    : 0.48;
  const hdrFile = preset === 'golden'
    ? '/env/golden.hdr'
    : preset === 'overcast'
    ? '/env/overcast.hdr'
    : cityId === 'tokyo'
    ? '/env/tokyo_night.hdr'
    : '/env/kolkata_night.hdr';

  const fx = useMemo(() => effectiveEffects(effects), [effects]);
  const useComposer = !isSplit && !fx.silhouetteMode && (
    fx.bloom || fx.filmGrade || fx.volumetricFog || fx.motionBlur
    || fx.autoExposure || fx.depthOfField || fx.ssao || fx.smaa
  );
  const sil = effects.silhouetteMode;

  return (
    <>
      <color attach="background" args={[bg]} />
      {!sil && (
        effects.volumetricFog ? (
          <fogExp2 attach="fog" args={[bg, preset === 'golden' ? 0.0058 : effects.fogDensity * 0.30]} />
        ) : (
          <fog attach="fog" args={[bg, 90, 340]} />
        )
      )}

      {/* Prompt 28: living sky dome with stars, moon/sun, drifting clouds and city glow */}
      {effects.livingSky && !sil && (
        <DriftSky
          city={city}
          preset={preset}
          cycle={effects.dayNightCycle}
          storm={effects.storm}
          snow={effects.snow}
          reducedMotion={effects.reducedMotion}
        />
      )}

      {!sil && (
        <>
          <hemisphereLight
            args={[
              preset === 'golden' ? '#A9C8FF' : '#4a689e',
              preset === 'golden' ? '#9A7040' : '#2d1f18',
              effects.nightLights && preset === 'night' ? 0.62 : 0.9,
            ]}
          />
          <FollowShadowLight
            carsRef={carsListRef}
            preset={preset}
            sunColor={sunColor}
            sunIntensity={sunIntensity}
            shadows={effects.shadows}
            shadowSize={quality.shadowMap}
          />
        </>
      )}

      {effects.hdri && !sil && (
        <EnvErrorBoundary files={hdrFile} fallback="/env/night.hdr" environmentIntensity={envInt}>
          <Suspense fallback={null}>
            <Environment files={hdrFile} environmentIntensity={envInt} />
          </Suspense>
        </EnvErrorBoundary>
      )}

      <TrackSurface track={track} city={city} effects={effects} textures={textures} />

      <Suspense fallback={null}>
        {effects.blenderModels ? (
          <BlenderCityEnvironment track={track} city={city} effects={effects} textures={textures} />
        ) : (
          <GrayboxEnvironment track={track} city={city} effects={effects} />
        )}

        {carDefs.map((c) => {
          let ref = carRefMap.current.get(c.id);
          if (!ref) {
            ref = { current: { ...c.initial } };
            carRefMap.current.set(c.id, ref);
          }
          const heroId = (carDefs.find((car) => !car.ai) || carDefs[0] || {}).id;
          return effects.blenderModels ? (
            <BlenderCar
              key={c.id}
              carRef={ref}
              initial={c.initial}
              effects={fx}
              city={city}
              contactTex={contactTex}
              vehicleTextures={vehicleTextures}
              isHero={c.id === heroId || !c.ai}
              isTaxi={city.id === 'kolkata' && c.id === heroId}
            />
          ) : (
            <GrayboxCar key={c.id} carRef={ref} initial={c.initial} effects={effects} />
          );
        })}
      </Suspense>

      <PooledStreetLamps track={track} city={city} carsRef={carsListRef} softTex={softTex} enabled={effects.nightLights && !sil} quality={effects.quality} />
      <WeatherSystem
        enabled={effects.rain && !sil}
        city={city}
        audioRef={audioRef}
        effects={effects}
        quality={effects.quality}
      />
      <DriftParticles carsRef={carsListRef} softTex={softTex} enabled={effects.smokeSpray && !sil} />
      <DriftSkidMarks carsRef={carsListRef} enabled={effects.smokeSpray && !sil} />

      {/* Prompts 33 / 35 / 42: crowds, ambient traffic, dust, leaves and steam */}
      {effects.ambientLife && !sil && (
        <Suspense fallback={null}>
          <SidewalkCrowd
            track={track}
            city={city}
            enabled
            weatherOn={effects.rain || effects.snow}
            quality={effects.quality}
          />
          <AmbientTraffic track={track} city={city} enabled quality={effects.quality} />
          <AmbientAtmosphere track={track} softTex={softTex} enabled quality={effects.quality} />
        </Suspense>
      )}

      <CameraAndPerf
        key={useComposer ? 'composer' : 'direct'}
        carsRef={carsListRef}
        effects={effects}
        onMetrics={onMetrics}
        cityId={cityId}
        setCity={onCityChange}
        setEffects={setEffects}
        useComposer={useComposer}
        audioRef={audioRef}
      />

      {useComposer && (
        <DriftPostFX effects={fx} city={city} carsRef={carsListRef} lampList={lampList} />
      )}
    </>
  );
}

const DriftSceneMemo = memo(DriftScene);

function DriftLoadingCurtain({ cityName, done }) {
  return (
    <div className={'drift-loading' + (done ? ' is-done' : '')} aria-hidden={done}>
      <div className="drift-loading-card">
        <div className="drift-loading-kicker">TABLE SHOW ARCADE · WEBGL</div>
        <div className="drift-loading-logo">NIGHTLINE<span>DRIFT</span></div>
        <div className="drift-loading-city">{cityName.toUpperCase()} AFTER DARK</div>
        <div className="drift-loading-bar"><i /></div>
        <div className="drift-loading-tip">WASD / Arrows steer · Space drift · Shift boost</div>
        <div className="drift-loading-meta">PBR · HDR · VOLUMETRIC FOG · SSAO · DOF · SMAA</div>
      </div>
    </div>
  );
}

// Wait for every GLB before the Canvas mounts. When models arrive one by one on a slow
// connection, mounting mid-way made the city build restart over and over and never finish.
function DriftStageGate(props) {
  useDriftGlbPreload(props.cityId || 'kolkata');
  return <DriftStageReady {...props} />;
}

export default function DriftStage(props) {
  const cityId = props.cityId || 'kolkata';
  return (
    <Suspense fallback={<DriftLoadingCurtain cityName={getCityConfig(cityId).name} done={false} />}>
      <DriftStageGate {...props} />
    </Suspense>
  );
}

function DriftStageReady({
  cityId = 'kolkata',
  snapshot,
  initialCars = [],
  effects,
  setEffects,
  onMetrics,
  onCityChange,
}) {
  const cars = initialCars && initialCars.length ? initialCars : ((snapshot && snapshot.cars) || []);
  const carRefMap = useRef(new Map());
  const carsListRef = useRef([]);
  const audioRef = useRef(null);
  const onCityChangeRef = useRef(onCityChange);
  onCityChangeRef.current = onCityChange;
  const stableOnCityChange = useCallback((nextCity) => {
    if (onCityChangeRef.current) onCityChangeRef.current(nextCity);
  }, []);
  const carKey = cars.map((c) => `${c.id}:${c.ai ? 1 : 0}:${c.c || ''}`).join('|');
  const carDefs = useMemo(
    () => cars.map((c) => ({ id: c.id, ai: c.ai ? 1 : 0, c: c.c, initial: c })),
    [carKey, cityId],
  );

  useEffect(() => {
    const a = new DriftAudio();
    audioRef.current = a;
    const boot = () => a.start();
    window.addEventListener('pointerdown', boot, { once: true });
    window.addEventListener('keydown', boot, { once: true });
    return () => {
      window.removeEventListener('pointerdown', boot);
      window.removeEventListener('keydown', boot);
      a.dispose();
    };
  }, []);

  // Car snapshots arrive at 60 Hz from the server and go straight into the scene refs.
  useEffect(() => {
    const nextList = [];
    for (const c of cars) {
      let ref = carRefMap.current.get(c.id);
      if (!ref) {
        ref = { current: { ...c } };
        carRefMap.current.set(c.id, ref);
      }
      nextList.push(ref);
    }
    if (nextList.length) carsListRef.current = nextList;
    const apply = (snap) => {
      if (!snap || !snap.cars) return;
      const list = [];
      for (const c of snap.cars) {
        let ref = carRefMap.current.get(c.id);
        if (!ref) {
          ref = { current: { ...c } };
          carRefMap.current.set(c.id, ref);
        } else {
          ref.current = c;
        }
        list.push(ref);
      }
      if (list.length) carsListRef.current = list;
    };
    return subscribeDriftNet(apply);
  }, [carKey]);

  const humans = cars.filter((c) => !c.ai);
  const isSplit = humans.length === 2;
  const hero = humans[0] || cars[0] || null;
  const q = getQuality(effects);
  const stageFx = useMemo(() => effectiveEffects(effects), [effects]);
  const speedRatio = effects.motionBlur && !effects.reducedMotion && hero
    ? Math.max(0, Math.min(1, ((hero.sp || 0) - 18) / 30))
    : 0;

  // Prompt 50: branded loading curtain while the WebGL scene, shaders and textures warm up.
  const [loaded, setLoaded] = useState(false);
  const hasCars = cars.length > 0;
  useEffect(() => {
    if (!hasCars || loaded) return undefined;
    const t = setTimeout(() => setLoaded(true), 1500);
    return () => clearTimeout(t);
  }, [hasCars, loaded]);
  const cityName = getCityConfig(cityId).name;

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      <Canvas
        shadows={effects.shadows}
        dpr={q.dpr}
        camera={{ fov: 55, position: [2, 4, 8], near: 0.2, far: 520 }}
        gl={{
          antialias: !stageFx.smaa,
          powerPreference: 'high-performance',
          toneMapping: effects.toneMapping === 'agx' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping,
          toneMappingExposure: effects.toneMapping === 'agx' ? 1.05 : 1.0,
        }}
      >
        <DriftSceneMemo
          cityId={cityId}
          carDefs={carDefs}
          carsListRef={carsListRef}
          carRefMap={carRefMap}
          effects={effects}
          setEffects={setEffects}
          onMetrics={onMetrics}
          onCityChange={stableOnCityChange}
          isSplit={isSplit}
          audioRef={audioRef}
        />
        <SnapHelper />
      </Canvas>
      {/* Subtle radial speed streak vignette scaling with speed (Prompts 8 & 39; keeps center car sharp!) */}
      {speedRatio > 0.05 && !effects.silhouetteMode && (
        <div
          className="drift-speed-blur"
          style={{ opacity: speedRatio * 0.65 }}
        />
      )}
      <DriftLoadingCurtain cityName={cityName} done={loaded} />
    </div>
  );
}
