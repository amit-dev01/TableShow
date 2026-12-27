import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Float, Sparkles, Environment, MeshReflectorMaterial, Html, useGLTF } from '@react-three/drei';
import { EffectComposer, Bloom, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';
import { AVATARS, gameTheme } from './shared.js';

const FOG_HORROR = '#04050a';
const FOG_CALM = '#0a0e24';
const FOG_CLUE = '#0a1428';
const FOG_ESCAPE = '#06141a';
const AVATAR_RING = 4.55;
const TABLE_TOP = 0.94;
const RED = '#ff2d55';

function CameraRig({ scareAt = 0 }) {
  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const cam = state.camera;
    let sx = 0;
    let sy = 0;
    if (scareAt) {
      const et = (performance.now() - scareAt) / 1000;
      if (et >= 0 && et < 1.4) {
        const a = (et < 0.16 ? et / 0.16 : Math.max(0, 1 - (et - 0.16) / 1.24)) * 0.5;
        sx = (Math.random() - 0.5) * a;
        sy = (Math.random() - 0.5) * a;
      }
    }
    cam.position.x = Math.sin(t * 0.1) * 0.8 - 0.2 + sx;
    cam.position.y = 7.1 + Math.sin(t * 0.15) * 0.15 + sy;
    cam.position.z = 13.4;
    cam.lookAt(-1.15 + sx * 0.4, 1.05 + sy * 0.4, 0);
  });
  return null;
}

function Lights({ accent, horror, clue, escape }) {
  return (
    <>
      <hemisphereLight args={horror ? ['#2b356e', '#040207', 0.4] : ['#3a4aa0', '#0a0714', 0.8]} />
      <spotLight
        position={[1.5, 15, 5.5]}
        angle={horror ? 0.62 : 0.66}
        penumbra={horror ? 0.55 : 0.5}
        intensity={horror ? 340 : 520}
        color="#ffe0cc"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-bias={-0.0004}
        shadow-camera-near={4}
        shadow-camera-far={32}
      />
      <directionalLight position={[-9, 11, -12]} intensity={horror ? 0.85 : 1.5} color={horror ? '#3f57d4' : '#5a78ee'} />
      <directionalLight position={[1, 6, 14]} intensity={horror ? 1.15 : 1.9} color="#ffe9d6" />
      <pointLight position={[-8.5, 4.5, -6]} color={escape ? '#2dd4bf' : clue ? '#38bdf8' : '#2b4bff'} intensity={horror ? 24 : 38} distance={28} />
      <pointLight position={[8.5, 4.0, 5]} color={accent} intensity={horror ? 18 : 30} distance={26} />
    </>
  );
}

function Floor({ horror }) {
  return (
    <>
      <mesh rotation-x={-Math.PI / 2} position-y={0} receiveShadow>
        <circleGeometry args={[17, 80]} />
        <MeshReflectorMaterial
          blur={[380, 110]}
          resolution={512}
          mixBlur={1}
          mixStrength={22}
          roughness={0.82}
          depthScale={1.1}
          minDepthThreshold={0.45}
          maxDepthThreshold={1.4}
          color={horror ? '#06070f' : '#0b0e24'}
          metalness={horror ? 0.5 : 0.35}
          mirror={horror ? 0.22 : 0.38}
        />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={-0.03}>
        <circleGeometry args={[46, 48]} />
        <meshStandardMaterial color={horror ? '#020308' : '#05071a'} roughness={1} />
      </mesh>
    </>
  );
}

function ArchWindow({ angle, radius, horror, red }) {
  const x = Math.cos(angle) * radius;
  const z = Math.sin(angle) * radius;
  const ry = Math.atan2(-x, -z);
  const frame = horror ? '#060812' : '#0c1236';
  const glass = horror ? (red ? '#5a0b14' : '#14244f') : '#1d3676';
  return (
    <group position={[x, 0, z]} rotation-y={ry}>
      <mesh position={[0, 4.5, 0.02]}>
        <planeGeometry args={[2.5, 7.4]} />
        <meshStandardMaterial color={frame} roughness={0.95} />
      </mesh>
      <mesh position={[0, 7.45, 0.02]}>
        <circleGeometry args={[1.25, 32, 0, Math.PI]} />
        <meshStandardMaterial color={frame} roughness={0.95} />
      </mesh>
      <mesh position={[0, 4.1, 0.04]}>
        <planeGeometry args={[1.85, 4.9]} />
        <meshBasicMaterial color={glass} toneMapped={false} />
      </mesh>
      <mesh position={[0, 6.55, 0.04]}>
        <circleGeometry args={[0.925, 32, 0, Math.PI]} />
        <meshBasicMaterial color={glass} toneMapped={false} />
      </mesh>
      <mesh position={[0, 4.1, 0.06]}>
        <boxGeometry args={[0.09, 4.9, 0.04]} />
        <meshStandardMaterial color={frame} roughness={0.9} />
      </mesh>
      {[1.65, 3.25, 4.85, 6.45].map((y) => (
        <mesh key={y} position={[0, y, 0.06]}>
          <boxGeometry args={[1.85, 0.08, 0.04]} />
          <meshStandardMaterial color={frame} roughness={0.9} />
        </mesh>
      ))}
      <mesh position={[0, 8.7, 0.02]}>
        <boxGeometry args={[2.9, 0.16, 0.12]} />
        <meshStandardMaterial color={horror ? '#0d1126' : '#161d44'} roughness={0.8} metalness={0.2} />
      </mesh>
    </group>
  );
}

function Mansion({ horror }) {
  const windows = useMemo(() => {
    const count = 10;
    const out = [];
    for (let i = 0; i < count; i++) out.push((i / count) * Math.PI * 2 + Math.PI / 10);
    return out;
  }, []);
  const pillars = useMemo(() => {
    const count = 10;
    const out = [];
    for (let i = 0; i < count; i++) out.push((i / count) * Math.PI * 2 + Math.PI / 5);
    return out;
  }, []);
  return (
    <group>
      <mesh position={[0, 9, 0]}>
        <cylinderGeometry args={[16.5, 16.5, 20, 64, 1, true]} />
        <meshStandardMaterial color={horror ? '#05070f' : '#0b1030'} roughness={1} side={THREE.BackSide} />
      </mesh>
      {windows.map((a, i) => (
        <ArchWindow key={a} angle={a} radius={15.9} horror={horror} red={i === 5 || i === 8} />
      ))}
      {pillars.map((a) => (
        <mesh key={a} position={[Math.cos(a) * 15.5, 9, Math.sin(a) * 15.5]} castShadow>
          <cylinderGeometry args={[0.34, 0.4, 20, 16]} />
          <meshStandardMaterial color={horror ? '#0b0f24' : '#121a3e'} roughness={0.8} metalness={0.15} />
        </mesh>
      ))}
    </group>
  );
}

function Candle({ angle, radius, seed }) {
  const flame = useRef();
  useFrame((s) => {
    if (!flame.current) return;
    const t = s.clock.elapsedTime * 6 + seed * 3.7;
    flame.current.scale.set(1 + Math.sin(t * 2.1) * 0.14, 1.15 + Math.sin(t * 3.3) * 0.22, 1);
    flame.current.position.x = Math.sin(t * 1.7) * 0.006;
  });
  return (
    <group position={[Math.cos(angle) * radius, TABLE_TOP, Math.sin(angle) * radius]}>
      <mesh position-y={0.025} castShadow>
        <cylinderGeometry args={[0.15, 0.19, 0.05, 20]} />
        <meshStandardMaterial color="#c9a24b" metalness={1} roughness={0.28} />
      </mesh>
      <mesh position-y={0.21} castShadow>
        <cylinderGeometry args={[0.06, 0.075, 0.34, 16]} />
        <meshStandardMaterial color="#f4e6c8" roughness={0.55} />
      </mesh>
      <mesh ref={flame} position-y={0.45}>
        <sphereGeometry args={[0.06, 14, 14]} />
        <meshBasicMaterial color="#ffae5c" toneMapped={false} />
      </mesh>
    </group>
  );
}

// Magic crystal ball on a small gold stand in the middle of the table.
function CrystalBall({ accent }) {
  const core = useRef();
  const glow = useRef();
  const sats = useRef();
  const bright = useMemo(
    () => '#' + new THREE.Color(accent).lerp(new THREE.Color('#ffffff'), 0.22).getHexString(),
    [accent]
  );
  const satsPos = useMemo(
    () => [0, 1, 2, 3, 4].map((i) => {
      const a = (i / 5) * Math.PI * 2;
      return [Math.cos(a) * 0.44, Math.sin(a * 2 + i) * 0.2, Math.sin(a) * 0.44];
    }),
    []
  );
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    if (core.current) {
      const p = 1 + Math.sin(t * 2.2) * 0.1;
      core.current.scale.set(p, p, p);
      core.current.rotation.y = t * 0.6;
    }
    if (glow.current) {
      glow.current.material.opacity = 0.15 + Math.sin(t * 2.2) * 0.05;
    }
    if (sats.current) sats.current.rotation.y = t * 0.9;
  });
  const gold = { color: '#e3b45a', metalness: 1, roughness: 0.26, emissive: '#ff9d2e', emissiveIntensity: 0.12 };
  return (
    <group>
      {/* gold stand */}
      <mesh position={[0, -0.8, 0]} castShadow>
        <cylinderGeometry args={[0.56, 0.64, 0.12, 44]} />
        <meshStandardMaterial {...gold} />
      </mesh>
      <mesh position={[0, -0.68, 0]} castShadow>
        <cylinderGeometry args={[0.36, 0.54, 0.14, 44]} />
        <meshStandardMaterial {...gold} />
      </mesh>
      <mesh position={[0, -0.58, 0]} rotation-x={Math.PI / 2}>
        <torusGeometry args={[0.38, 0.052, 12, 52]} />
        <meshStandardMaterial {...gold} />
      </mesh>
      {/* inner light */}
      <mesh ref={core}>
        <icosahedronGeometry args={[0.21, 1]} />
        <meshBasicMaterial color={bright} toneMapped={false} />
      </mesh>
      <mesh ref={glow}>
        <sphereGeometry args={[0.44, 32, 24]} />
        <meshBasicMaterial color={accent} transparent opacity={0.18} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      {/* tiny lights that circle inside the ball */}
      <group ref={sats}>
        {satsPos.map((pos, i) => (
          <mesh key={i} position={pos}>
            <sphereGeometry args={[0.04, 12, 10]} />
            <meshBasicMaterial color="#ffffff" toneMapped={false} />
          </mesh>
        ))}
      </group>
      {/* glass ball */}
      <mesh castShadow>
        <sphereGeometry args={[0.7, 56, 40]} />
        <meshPhysicalMaterial
          color="#b8dcff"
          roughness={0.02}
          metalness={0}
          clearcoat={1}
          clearcoatRoughness={0.02}
          transparent
          opacity={0.26}
          depthWrite={false}
          envMapIntensity={1.8}
        />
      </mesh>
      {/* rim light of the glass */}
      <mesh scale={[1.015, 1.015, 1.015]}>
        <sphereGeometry args={[0.7, 40, 28]} />
        <meshBasicMaterial color="#9fd4ff" transparent opacity={0.1} side={THREE.BackSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      {/* glass glints */}
      <mesh position={[-0.3, 0.4, 0.44]} scale={[1, 0.6, 0.4]}>
        <sphereGeometry args={[0.1, 16, 12]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.8} toneMapped={false} />
      </mesh>
      <mesh position={[-0.42, 0.24, 0.42]} scale={[1, 0.6, 0.4]}>
        <sphereGeometry args={[0.04, 12, 10]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.6} toneMapped={false} />
      </mesh>
      <Sparkles count={14} scale={[1.7, 1.7, 1.7]} size={2} speed={0.3} opacity={0.6} color={accent} />
    </group>
  );
}

function Table({ accent, mood }) {
  const flick = useRef(null);
  const base = useMemo(
    () => [
      new THREE.Vector2(0.01, 0),
      new THREE.Vector2(1.45, 0),
      new THREE.Vector2(1.52, 0.08),
      new THREE.Vector2(1.05, 0.17),
      new THREE.Vector2(0.62, 0.34),
      new THREE.Vector2(0.5, 0.6),
      new THREE.Vector2(0.74, 0.76),
      new THREE.Vector2(1.4, 0.83),
      new THREE.Vector2(1.55, 0.9),
    ],
    []
  );
  const candles = useMemo(() => [0, 1, 2, 3, 4, 5].map((i) => (i / 6) * Math.PI * 2 + 0.5), []);

  useFrame((s) => {
    if (!flick.current) return;
    const t = s.clock.elapsedTime;
    const dip = Math.pow(Math.max(0, Math.sin(t * 1.37)), 40);
    flick.current.intensity = 8.5 + Math.sin(t * 8.7) * 1.7 + Math.sin(t * 21.3) * 1.1 - dip * 5.5;
    flick.current.position.x = Math.sin(t * 2.3) * 0.12;
    flick.current.position.z = Math.cos(t * 1.9) * 0.12;
  });

  return (
    <group>
      <mesh castShadow receiveShadow>
        <latheGeometry args={[base, 56]} />
        <meshPhysicalMaterial color="#22132c" roughness={0.32} metalness={0.55} clearcoat={0.6} clearcoatRoughness={0.25} />
      </mesh>
      <mesh position={[0, 0.85, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[3.25, 3.12, 0.18, 72]} />
        <meshPhysicalMaterial color="#2a1830" roughness={0.46} metalness={0.5} clearcoat={0.25} clearcoatRoughness={0.4} />
      </mesh>
      <mesh position={[0, 0.94, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[3.06, 3.1, 128]} />
        <meshBasicMaterial color={accent} toneMapped={false} />
      </mesh>
      <mesh position={[0, 0.945, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[2.92, 2.95, 128]} />
        <meshBasicMaterial color="#c9a24b" toneMapped={false} transparent opacity={0.7} />
      </mesh>
      <mesh position={[0, 0.945, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[1.72, 1.76, 128]} />
        <meshBasicMaterial color="#c9a24b" transparent opacity={0.55} />
      </mesh>
      <mesh position={[0, 0.94, 0]} rotation-x={-Math.PI / 2}>
        <torusGeometry args={[3.23, 0.055, 12, 128]} />
        <meshStandardMaterial color="#c9a24b" metalness={1} roughness={0.24} />
      </mesh>
      <mesh position={[0, 0.08, 0]} rotation-x={Math.PI / 2}>
        <torusGeometry args={[1.86, 0.03, 10, 96]} />
        <meshBasicMaterial color={accent} toneMapped={false} transparent opacity={0.8} />
      </mesh>
      <pointLight ref={flick} position={[0, 1.9, 0]} color="#ffb066" intensity={10} distance={8} />
      {candles.map((a, i) => (
        <Candle key={a} angle={a} radius={2.72} seed={i} />
      ))}
      <group position={[0, 1.72, 0]}>
        <Float speed={1.6} rotationIntensity={0.12} floatIntensity={0.35}>
          <CrystalBall accent={accent} />
        </Float>
      </group>
      <pointLight position={[0, 3.6, 0.2]} color={accent} intensity={16} distance={12} />
    </group>
  );
}

// Cold red light far behind the table. It breathes and sometimes flares.
function DangerLight() {
  const l = useRef();
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    const breathe = 0.5 + 0.5 * Math.sin(t * 0.8);
    const flick = 0.78 + 0.22 * Math.sin(t * 7.3) * Math.sin(t * 3.1 + 1.7);
    const flare = Math.pow(Math.max(0, Math.sin(t * 0.29)), 30);
    if (l.current) l.current.intensity = (34 + breathe * 26 + flare * 260) * flick;
  });
  return <pointLight ref={l} position={[0, 6.5, -12.5]} color="#ff1b2d" intensity={40} distance={30} />;
}

// Low cold mist that drifts across the floor.
function Mist() {
  const grp = useRef();
  const tex = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const g = c.getContext('2d');
    const r = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    r.addColorStop(0, 'rgba(110,115,200,0.5)');
    r.addColorStop(0.55, 'rgba(60,65,150,0.16)');
    r.addColorStop(1, 'rgba(30,35,100,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }, []);
  useFrame((s, dt) => {
    if (grp.current) grp.current.rotation.y += dt * 0.03;
  });
  const puffs = [
    [0, 0.055, 0, 17, 0.32],
    [5.5, 0.05, -4, 12, 0.22],
    [-6.5, 0.05, 3.5, 12, 0.2],
  ];
  return (
    <group ref={grp}>
      {puffs.map(([x, y, z, sc, o], i) => (
        <mesh key={i} position={[x, y, z]} rotation-x={-Math.PI / 2} scale={[sc, sc, 1]}>
          <planeGeometry args={[1, 1]} />
          <meshBasicMaterial map={tex} transparent opacity={o} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} fog={false} />
        </mesh>
      ))}
    </group>
  );
}

// Something in the far dark. Two red eyes open for a while, blink, then fade.
function Watcher() {
  const g = useRef();
  const light = useRef();
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    const c = ((t % 14) + 14) % 14;
    let k = 0;
    if (c > 4 && c < 11.5) {
      const up = Math.min(1, (c - 4) / 1.6);
      const down = Math.min(1, (11.5 - c) / 2.0);
      k = Math.min(up, down);
      if ((c > 7.55 && c < 7.8) || (c > 7.98 && c < 8.12)) k *= 0.04;
    }
    if (g.current) {
      g.current.visible = k > 0.01;
      g.current.scale.y = Math.max(0.04, k);
      g.current.scale.x = 1;
      g.current.scale.z = 1;
    }
    if (light.current) light.current.intensity = k * 42;
  });
  return (
    <group>
      <group ref={g} position={[5.1, 2.6, -12]} visible={false}>
        <mesh position={[0, -1.3, -0.1]}>
          <capsuleGeometry args={[0.62, 2.5, 10, 20]} />
          <meshStandardMaterial color="#12060d" emissive="#2a0710" emissiveIntensity={0.45} roughness={0.9} />
        </mesh>
        <mesh position={[0, -0.55, -0.05]} scale={[1.4, 0.55, 0.7]}>
          <sphereGeometry args={[0.7, 20, 14]} />
          <meshStandardMaterial color="#12060d" emissive="#2a0710" emissiveIntensity={0.45} roughness={0.9} />
        </mesh>
        {[-1, 1].map((s) => (
          <group key={s} position={[s * 0.31, 0, 0]} rotation-z={-s * 0.22}>
            <mesh scale={[1, 0.44, 0.3]}>
              <sphereGeometry args={[0.24, 18, 12]} />
              <meshBasicMaterial color="#ff2036" toneMapped={false} fog={false} />
            </mesh>
            <mesh scale={[1, 0.8, 0.3]} position={[0, 0, -0.02]}>
              <sphereGeometry args={[0.28, 16, 12]} />
              <meshBasicMaterial color="#ff1024" transparent opacity={0.3} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} fog={false} />
            </mesh>
          </group>
        ))}
      </group>
      <pointLight ref={light} position={[5.1, 2.5, -11.8]} color="#ff1f33" intensity={0} distance={14} />
    </group>
  );
}

// Heavy iron chains hang from the dark ceiling and sway.
function Chains() {
  const grp = useRef();
  const chains = useMemo(
    () => [
      [-9.0, 24, -6.5],
      [9.0, 21, -7.5],
      [-11.2, 25, 1.0],
      [11.0, 22, 2.5],
      [-6.4, 24, -9.8],
      [6.8, 20, -9.4],
    ],
    []
  );
  useFrame((s) => {
    if (!grp.current) return;
    const t = s.clock.elapsedTime;
    grp.current.children.forEach((c, i) => {
      c.rotation.z = Math.sin(t * 0.55 + i * 1.7) * 0.085;
      c.rotation.x = Math.cos(t * 0.47 + i * 2.3) * 0.06;
    });
  });
  return (
    <group ref={grp}>
      {chains.map(([x, links, z], i) => (
        <group key={i} position={[x, 15.4, z]}>
          {Array.from({ length: links }).map((_, k) => (
            <mesh key={k} position={[0, -0.3 - k * 0.5, 0]} rotation-y={k % 2 ? Math.PI / 2 : 0}>
              <torusGeometry args={[0.21, 0.065, 8, 14]} />
              <meshStandardMaterial color="#2a2d3c" metalness={0.95} roughness={0.4} />
            </mesh>
          ))}
          <mesh position={[0, -0.3 - links * 0.5 - 0.16, 0]} rotation-z={0.6}>
            <torusGeometry args={[0.26, 0.06, 8, 16, Math.PI * 1.45]} />
            <meshStandardMaterial color="#22242f" metalness={0.95} roughness={0.4} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

// Pale claws crawl out of the floor around the table.
function ClawHand({ angle, radius, phase }) {
  const g = useRef();
  const fingers = useRef([]);
  const x = Math.cos(angle) * radius;
  const z = Math.sin(angle) * radius;
  const ry = Math.atan2(-x, -z);
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    const k = Math.pow(Math.max(0, Math.sin(t * 0.42 + phase)), 3);
    if (!g.current) return;
    g.current.visible = k > 0.02;
    g.current.position.y = -0.9 + k * 2.1;
    g.current.rotation.z = Math.sin(t * 1.4 + phase) * 0.14;
    g.current.rotation.y = ry + Math.sin(t * 0.8 + phase) * 0.3;
    fingers.current.forEach((f, i) => {
      if (f) f.rotation.x = 0.25 + Math.sin(t * 3.1 + i * 1.3 + phase) * 0.28;
    });
  });
  return (
    <group ref={g} position={[x, -0.9, z]} rotation-y={ry} visible={false} scale={1.45}>
      <mesh position={[0, 0.5, 0]} scale={[0.85, 1.1, 0.5]}>
        <sphereGeometry args={[0.42, 20, 16]} />
        <meshStandardMaterial color="#2a1a22" roughness={0.75} emissive="#3a0a12" emissiveIntensity={0.4} />
      </mesh>
      <mesh position={[0, 0.05, 0]}>
        <cylinderGeometry args={[0.26, 0.34, 0.9, 14]} />
        <meshStandardMaterial color="#1d1118" roughness={0.85} emissive="#2a0710" emissiveIntensity={0.3} />
      </mesh>
      {[-1.5, -0.5, 0.5, 1.5].map((fx, i) => (
        <group key={i} position={[fx * 0.2, 0.95, 0.02]} rotation-z={-fx * 0.16}>
          <mesh ref={(el) => (fingers.current[i] = el)} position={[0, 0.34, 0]}>
            <capsuleGeometry args={[0.075, 0.5, 6, 12]} />
            <meshStandardMaterial color="#33212a" roughness={0.7} emissive="#420c16" emissiveIntensity={0.45} />
          </mesh>
          <mesh position={[0, 0.68, 0.02]}>
            <coneGeometry args={[0.06, 0.22, 10]} />
            <meshBasicMaterial color="#d9c9b6" toneMapped={false} />
          </mesh>
        </group>
      ))}
      <group position={[0.42, 0.44, 0.08]} rotation-z={-0.85}>
        <mesh position={[0, 0.22, 0]}>
          <capsuleGeometry args={[0.07, 0.32, 6, 12]} />
          <meshStandardMaterial color="#33212a" roughness={0.7} emissive="#420c16" emissiveIntensity={0.45} />
        </mesh>
      </group>
    </group>
  );
}

function CrawlingHands() {
  const hands = useMemo(
    () => [
      [0.55, 7.4, 3.2],
      [1.18, 8.6, 0.4],
      [2.05, 9.2, 2.1],
      [2.59, 7.4, 1.6],
      [3.35, 8.8, 1.2],
      [4.05, 9.4, 3.4],
      [4.8, 8.7, 0.9],
      [5.5, 9.1, 2.6],
    ],
    []
  );
  return (
    <>
      {hands.map(([a, r, p], i) => (
        <ClawHand key={i} angle={a} radius={r} phase={p} />
      ))}
    </>
  );
}

// Sudden cold lightning in the far dark.
function Lightning() {
  const l = useRef();
  useFrame((s) => {
    if (!l.current) return;
    const t = s.clock.elapsedTime;
    const c = t % 10.7;
    let k = 0;
    if (c > 4.4 && c < 4.7) k = Math.pow(Math.sin(((c - 4.4) / 0.3) * Math.PI), 2);
    else if (c > 4.9 && c < 5.12) k = Math.pow(Math.sin(((c - 4.9) / 0.22) * Math.PI), 2) * 0.7;
    l.current.intensity = k * 150;
  });
  return <pointLight ref={l} position={[-9, 11, -7]} color="#b9ccff" intensity={0} distance={50} />;
}

useGLTF.preload('/models/candelabra.glb');
useGLTF.preload('/models/spellbook.glb');
useGLTF.preload('/models/monster.glb');

// Free CC0 props and one creature, placed in the dark corners only.
function HorrorModels() {
  const { scene: cScene } = useGLTF('/models/candelabra.glb');
  const { scene: sScene } = useGLTF('/models/spellbook.glb');
  const { scene: mScene } = useGLTF('/models/monster.glb');
  const c = useMemo(() => {
    const cl = cScene.clone(true);
    cl.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    return cl;
  }, [cScene]);
  const s = useMemo(() => {
    const cl = sScene.clone(true);
    cl.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    return cl;
  }, [sScene]);
  const m = useMemo(() => {
    const cl = mScene.clone(true);
    cl.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    return cl;
  }, [mScene]);
  return (
    <>
      <primitive object={c} position={[-7.2, 0, -8.5]} rotation={[0, 0.8, 0]} scale={0.85} />
      <primitive object={s} position={[6.8, 0.05, -9.2]} rotation={[0, -0.7, 0]} scale={0.35} />
      <primitive object={m} position={[-10.5, 0, -13.5]} rotation={[0, 0.9, 0]} scale={1.0} />
    </>
  );
}

// The face that lunges at the screen.
function Jumpscare({ born }) {
  const g = useRef();
  const light = useRef();
  const dir = useMemo(() => new THREE.Vector3(), []);
  useFrame((s) => {
    if (!g.current) return;
    g.current.visible = false;
    if (light.current) light.current.intensity = 0;
    if (!born) return;
    const et = (performance.now() - born) / 1000;
    if (et < 0 || et > 1.25) return;
    const cam = s.camera;
    cam.getWorldDirection(dir);
    const p = Math.min(1, et / 0.24);
    const e = 1 - Math.pow(1 - p, 4);
    const d = 9.6 - e * 5.0;
    const jit = et > 0.22 ? 0.11 : 0.03;
    g.current.visible = true;
    g.current.position.copy(cam.position).addScaledVector(dir, d);
    g.current.position.x += (Math.random() - 0.5) * jit;
    g.current.position.y += (Math.random() - 0.5) * jit;
    g.current.quaternion.copy(cam.quaternion);
    const grow = 1 + (et > 0.22 ? 0.2 : 0) + (et > 0.95 ? (et - 0.95) * 2.4 : 0);
    g.current.scale.setScalar(Math.max(0.001, e * grow));
    if (light.current) light.current.intensity = e * 14;
  });
  return (
    <>
    <group ref={g} visible={false}>
      <mesh position={[0, 0, -0.42]} scale={[1.22, 1.36, 0.5]}>
        <sphereGeometry args={[1.14, 32, 24]} />
        <meshBasicMaterial color="#04010a" toneMapped={false} />
      </mesh>
      <mesh scale={[0.95, 1.18, 0.72]}>
        <sphereGeometry args={[1, 48, 36]} />
        <meshStandardMaterial color="#c9beb2" roughness={0.62} emissive="#5a1114" emissiveIntensity={0.4} />
      </mesh>
      {[-1, 1].map((s) => (
        <group key={s} position={[s * 0.37, 0.2, 0.6]}>
          <mesh scale={[1, 1.35, 0.45]}>
            <sphereGeometry args={[0.25, 24, 18]} />
            <meshBasicMaterial color="#050105" toneMapped={false} />
          </mesh>
          <mesh position={[s * -0.04, 0, 0.17]}>
            <sphereGeometry args={[0.085, 16, 12]} />
            <meshBasicMaterial color="#ff2a1a" toneMapped={false} />
          </mesh>
          <mesh position={[s * -0.04, 0, 0.14]}>
            <sphereGeometry args={[0.17, 16, 12]} />
            <meshBasicMaterial color="#ff1a12" transparent opacity={0.45} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        </group>
      ))}
      <group position={[0, -0.54, 0.54]}>
        <mesh scale={[0.58, 0.95, 0.4]}>
          <sphereGeometry args={[0.5, 28, 20]} />
          <meshBasicMaterial color="#050105" toneMapped={false} />
        </mesh>
        {[-2, -1, 0, 1, 2].map((i) => (
          <mesh key={'u' + i} position={[i * 0.15, 0.25 - Math.abs(i) * 0.035, 0.17]} rotation-x={Math.PI}>
            <coneGeometry args={[0.065, 0.22, 6]} />
            <meshBasicMaterial color="#f3ead8" toneMapped={false} />
          </mesh>
        ))}
        {[-2, -1, 0, 1, 2].map((i) => (
          <mesh key={'l' + i} position={[i * 0.13, -0.31 + Math.abs(i) * 0.035, 0.17]}>
            <coneGeometry args={[0.06, 0.2, 6]} />
            <meshBasicMaterial color="#e5d9c4" toneMapped={false} />
          </mesh>
        ))}
      </group>
    </group>
    <pointLight ref={light} position={[-0.5, 5.4, 8.8]} color="#ff3a2a" intensity={0} distance={9} />
    </>
  );
}

function seatAngle(index, total) {
  const n = Math.max(total, 1);
  return (index / n) * Math.PI * 2 + Math.PI / 2 + Math.PI / n;
}

function PulseRings({ color }) {
  const r1 = useRef();
  const r2 = useRef();
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    for (const [ref, off] of [
      [r1, 0],
      [r2, 0.5],
    ]) {
      if (!ref.current) continue;
      const p = (t * 0.8 + off) % 1;
      const sc = 0.9 + p * 1.3;
      ref.current.scale.set(sc, sc, 1);
      ref.current.material.opacity = 0.6 * (1 - p);
    }
  });
  return (
    <>
      {[r1, r2].map((ref, i) => (
        <mesh key={i} ref={ref} rotation-x={-Math.PI / 2} position-y={0.04}>
          <ringGeometry args={[0.72, 0.8, 48]} />
          <meshBasicMaterial color={color} transparent opacity={0.5} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </>
  );
}

// One vote flies from a player into the crystal ball in the middle of the table.
function VoteArc({ from, color, born }) {
  const orb = useRef();
  const glow = useRef();
  const tube = useRef();
  const curve = useMemo(() => {
    const a = new THREE.Vector3(from[0], 1.5, from[1]);
    const b = new THREE.Vector3(0, 1.7, 0);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y = 3.3 + a.distanceTo(b) * 0.16;
    return new THREE.QuadraticBezierCurve3(a, mid, b);
  }, [from[0], from[1]]);
  const geo = useMemo(() => new THREE.TubeGeometry(curve, 36, 0.04, 6, false), [curve]);
  useFrame(() => {
    const p = Math.min(1, (performance.now() - born) / 900);
    if (orb.current) orb.current.position.copy(curve.getPoint(p));
    if (glow.current) glow.current.position.copy(curve.getPoint(p));
    if (tube.current) tube.current.material.opacity = 0.7 * (1 - p * p);
  });
  return (
    <group>
      <mesh ref={tube} geometry={geo}>
        <meshBasicMaterial color={color} transparent opacity={0.7} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      <mesh ref={orb}>
        <sphereGeometry args={[0.17, 16, 12]} />
        <meshBasicMaterial color="#ffffff" toneMapped={false} />
      </mesh>
      <mesh ref={glow}>
        <sphereGeometry args={[0.28, 16, 12]} />
        <meshBasicMaterial color={color} transparent opacity={0.4} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
    </group>
  );
}

// Vote beads collect and circle the crystal ball.
function VoteBeads({ beads }) {
  const g = useRef();
  useFrame((s, dt) => {
    if (g.current) g.current.rotation.y += dt * 0.5;
  });
  return (
    <group ref={g}>
      {beads.map((b, i) => {
        const a = (i / 14) * Math.PI * 2;
        return (
          <group key={b.id} position={[Math.cos(a) * 1.28, 1.34, Math.sin(a) * 1.28]}>
            <mesh>
              <sphereGeometry args={[0.1, 16, 12]} />
              <meshBasicMaterial color={b.color} toneMapped={false} />
            </mesh>
            <mesh>
              <sphereGeometry args={[0.22, 16, 12]} />
              <meshBasicMaterial color={b.color} transparent opacity={0.3} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

// Red beam, flash, shock ring and shards for the eviction in the middle.
function EvictFx({ born }) {
  const beam = useRef();
  const ring = useRef();
  const flash = useRef();
  const pts = useRef();
  const COUNT = 72;
  const dirs = useMemo(() => {
    const out = [];
    for (let i = 0; i < COUNT; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = (Math.random() - 0.35) * Math.PI;
      const sp = 2.2 + Math.random() * 4.4;
      out.push([Math.cos(a) * Math.cos(b) * sp, Math.sin(b) * sp + 2.0, Math.sin(a) * Math.cos(b) * sp]);
    }
    return out;
  }, []);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3));
    return g;
  }, []);
  useFrame(() => {
    const et = (performance.now() - born) / 1000;
    if (beam.current) {
      beam.current.material.opacity = et < 1 ? 0.16 : et < 2 ? 0.26 : Math.max(0, 0.6 - (et - 2) * 1.5);
      const s = et < 1 ? 0.55 + et * 0.45 : 1;
      beam.current.scale.set(s, 1, s);
    }
    if (ring.current) {
      const p = Math.min(1, Math.max(0, (et - 1.95) / 0.85));
      const sc = 0.4 + p * 5.6;
      ring.current.scale.set(sc, sc, 1);
      ring.current.material.opacity = p > 0 && p < 1 ? 0.9 * (1 - p) : 0;
    }
    if (flash.current) {
      flash.current.intensity = et > 1.9 && et < 2.8 ? 28 * Math.max(0, 1 - Math.abs(et - 2.05) / 0.45) : 0;
    }
    if (pts.current) {
      const dt2 = et - 2.0;
      const alive = dt2 >= 0 && dt2 < 1.4;
      pts.current.visible = alive;
      if (alive) {
        const arr = pts.current.geometry.attributes.position.array;
        for (let i = 0; i < COUNT; i++) {
          arr[i * 3] = dirs[i][0] * dt2;
          arr[i * 3 + 1] = 3.2 + dirs[i][1] * dt2 - 4.5 * dt2 * dt2;
          arr[i * 3 + 2] = dirs[i][2] * dt2;
        }
        pts.current.geometry.attributes.position.needsUpdate = true;
        pts.current.material.opacity = Math.max(0, 1 - dt2 / 1.4);
      }
    }
  });
  return (
    <group>
      <mesh ref={beam} position={[0, 5.6, 0]}>
        <cylinderGeometry args={[0.55, 0.95, 6.4, 32, 1, true]} />
        <meshBasicMaterial color={RED} transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      <mesh ref={ring} position={[0, 0.98, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.55, 0.75, 64]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      <pointLight ref={flash} position={[0, 3.7, 0]} color="#ffd0d8" intensity={0} distance={22} />
      <points ref={pts} geometry={geo} visible={false}>
        <pointsMaterial color="#ffd9e0" size={0.16} transparent opacity={1} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} sizeAttenuation />
      </points>
    </group>
  );
}

const AVATAR_STYLE = {
  Fox: { ears: 'cone', earColor: '#ff7a2f' },
  Panda: { ears: 'round', earColor: '#2b2f45' },
  Tiger: { ears: 'round', earColor: '#fbbf24' },
  Frog: { ears: 'none', bigEyes: true },
  Cat: { ears: 'cone', earColor: '#f472b6' },
  Owl: { ears: 'tuft', earColor: '#a78bfa' },
  Bear: { ears: 'round', earColor: '#c08457' },
  Bunny: { ears: 'long', earColor: '#38bdf8' },
};

function Ears({ kind, color }) {
  const sides = [-1, 1];
  if (kind === 'cone' || kind === 'tuft') {
    const r = kind === 'tuft' ? 0.11 : 0.18;
    const h = kind === 'tuft' ? 0.32 : 0.44;
    const x = kind === 'tuft' ? 0.28 : 0.27;
    const tilt = kind === 'tuft' ? 0.45 : 0.26;
    return sides.map((s) => (
      <group key={s} position={[s * x, 1.86, 0.02]} rotation-z={-s * tilt}>
        <mesh castShadow>
          <coneGeometry args={[r, h, 18]} />
          <meshPhysicalMaterial color={color} roughness={0.45} clearcoat={0.6} />
        </mesh>
        {kind === 'cone' && (
          <mesh position={[0, -0.045, 0.125]} scale={[0.6, 0.66, 0.32]}>
            <coneGeometry args={[r, h, 14]} />
            <meshStandardMaterial color="#fff1dd" roughness={0.7} />
          </mesh>
        )}
      </group>
    ));
  }
  if (kind === 'round') {
    return sides.map((s) => (
      <mesh key={s} position={[s * 0.33, 1.84, 0]} castShadow>
        <sphereGeometry args={[0.18, 22, 18]} />
        <meshPhysicalMaterial color={color} roughness={0.45} clearcoat={0.6} />
      </mesh>
    ));
  }
  if (kind === 'long') {
    return sides.map((s) => (
      <group key={s} position={[s * 0.19, 2.16, 0]} rotation-z={-s * 0.14}>
        <mesh castShadow>
          <capsuleGeometry args={[0.085, 0.42, 8, 16]} />
          <meshPhysicalMaterial color={color} roughness={0.45} clearcoat={0.6} />
        </mesh>
        <mesh position={[0, 0, 0.06]} scale={[0.55, 0.72, 0.3]}>
          <capsuleGeometry args={[0.085, 0.4, 8, 12]} />
          <meshStandardMaterial color="#ffe4ee" roughness={0.7} />
        </mesh>
      </group>
    ));
  }
  return null;
}

function Avatar({ player, index, total, active, celebrate, accent, evicted, evictAt, labelHidden }) {
  const g = useRef();
  const ring = useRef();
  const spin = useRef(0);
  const body = AVATARS[player.avatar % AVATARS.length];
  const style = AVATAR_STYLE[body.name] || {};
  const col = body.color;
  const off = !player.connected;
  const softCol = useMemo(
    () => '#' + new THREE.Color(col).lerp(new THREE.Color('#ffffff'), 0.55).getHexString(),
    [col]
  );
  const darkCol = useMemo(
    () => '#' + new THREE.Color(col).lerp(new THREE.Color('#1a1230'), 0.2).getHexString(),
    [col]
  );
  const angle = seatAngle(index, total);
  const tx = Math.cos(angle) * AVATAR_RING;
  const tz = Math.sin(angle) * AVATAR_RING;
  const rotY = Math.atan2(-tx, -tz);

  useFrame((state, dt) => {
    if (!g.current) return;
    const t = state.clock.elapsedTime;
    const k = Math.min(1, dt * 5);
    const lean = active ? 0.45 : 0;
    let fx = tx - Math.cos(angle) * lean;
    let fz = tz - Math.sin(angle) * lean;
    let kk = k;

    let y = Math.sin(t * 1.7 + index * 1.3) * 0.035;
    let tilt = active ? 0.14 : 0;
    let squash = 1;
    let scale = 1;
    let spinMode = false;
    let hide = false;

    let last = null;
    for (let i = celebrate.length - 1; i >= 0; i--) {
      if (celebrate[i].id === player.id) {
        last = celebrate[i];
        break;
      }
    }
    if (last) {
      const dtc = performance.now() - last.t;
      if (dtc < 750) {
        const s = Math.sin((dtc / 750) * Math.PI);
        y += s * 0.85;
        tilt += s * 0.3;
        squash = 1 + s * 0.08;
      }
    }

    if (evictAt) {
      const et = Math.max(0, (performance.now() - evictAt) / 1000);
      const m = Math.min(1, et / 1.0);
      const e = 1 - Math.pow(1 - m, 3);
      fx *= 1 - e;
      fz *= 1 - e;
      kk = Math.min(1, dt * 8);
      spinMode = true;
      spin.current += dt * (2.5 + e * 7);
      if (et < 1.0) {
        y = 3.2 * e + Math.sin(t * 6) * 0.04;
        tilt = -0.1 + Math.sin(t * 9) * 0.08;
        scale = 1 - 0.15 * e;
      } else if (et < 2.0) {
        y = 3.2 + Math.sin(t * 22) * 0.05;
        tilt = -0.1 + Math.sin(t * 20) * 0.12;
        scale = 0.85 + (et - 1.0) * 0.06 + Math.sin(t * 34) * 0.05;
        squash = 1 + Math.sin(t * 26) * 0.06;
      } else if (et < 2.12) {
        y = 3.2;
        scale = Math.max(0.001, 0.91 * (1 - (et - 2.0) / 0.12));
      } else {
        y = 3.2;
        scale = 0.0001;
        hide = true;
      }
    }

    g.current.visible = !hide;
    g.current.position.x += (fx - g.current.position.x) * kk;
    g.current.position.z += (fz - g.current.position.z) * kk;
    g.current.position.y += (y - g.current.position.y) * Math.min(1, dt * 14);
    if (spinMode) g.current.rotation.y = spin.current;
    else g.current.rotation.y += (rotY - g.current.rotation.y) * k;
    g.current.rotation.x += (tilt - g.current.rotation.x) * k;
    g.current.scale.set(scale / squash, scale * squash, scale / squash);

    if (ring.current) {
      const s = evictAt ? 0.0001 : active ? 1 + Math.sin(t * 5) * 0.06 : 0.0001;
      ring.current.scale.x += (s - ring.current.scale.x) * k;
      ring.current.scale.y += (s - ring.current.scale.y) * k;
      ring.current.rotation.z += dt * 0.8;
      ring.current.material.color.set(active ? accent : body.color);
    }
  });

  return (
    <group ref={g} position={[tx, 0, tz]} rotation-y={rotY}>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position-y={0.025} scale={[0.001, 0.001, 0.001]}>
        <ringGeometry args={[0.7, 0.9, 48]} />
        <meshBasicMaterial color={accent} transparent opacity={0.95} side={THREE.DoubleSide} toneMapped={false} />
      </mesh>
      {active && <pointLight position={[0, 2.7, 0.7]} color={accent} intensity={10} distance={6} />}
      {active && (
        <>
          <mesh position={[0, 5.2, 0]}>
            <cylinderGeometry args={[0.5, 1.05, 9, 28, 1, true]} />
            <meshBasicMaterial
              color={accent}
              transparent
              opacity={0.085}
              side={THREE.DoubleSide}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>
          <PulseRings color={accent} />
        </>
      )}

      {/* feet */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.23, 0.1, 0.16]} scale={[1, 0.55, 1.35]} castShadow>
          <sphereGeometry args={[0.16, 18, 14]} />
          <meshPhysicalMaterial color={darkCol} roughness={0.5} clearcoat={0.4} />
        </mesh>
      ))}

      {/* body */}
      <mesh position={[0, 0.74, 0]} castShadow>
        <capsuleGeometry args={[0.44, 0.5, 10, 28]} />
        <meshPhysicalMaterial
          color={col}
          roughness={0.38}
          clearcoat={1}
          clearcoatRoughness={0.2}
          emissive={col}
          emissiveIntensity={off ? 0 : 0.12}
         
        />
      </mesh>

      {/* belly */}
      <mesh position={[0, 0.68, 0.25]} scale={[0.84, 1, 0.56]}>
        <sphereGeometry args={[0.34, 26, 20]} />
        <meshPhysicalMaterial color={softCol} roughness={0.5} clearcoat={0.5} />
      </mesh>

      {/* arms */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.45, 0.74, 0.08]} rotation-z={s * 0.42} castShadow>
          <capsuleGeometry args={[0.115, 0.22, 8, 16]} />
          <meshPhysicalMaterial color={col} roughness={0.4} clearcoat={0.8} emissive={col} emissiveIntensity={off ? 0 : 0.1} />
        </mesh>
      ))}

      {/* tail */}
      <mesh position={[0, 0.5, -0.4]} castShadow>
        <sphereGeometry args={[0.17, 18, 14]} />
        <meshPhysicalMaterial color={style.earColor || col} roughness={0.45} clearcoat={0.6} />
      </mesh>

      {/* ears */}
      <Ears kind={style.ears} color={style.earColor || col} />

      {/* head */}
      <mesh position={[0, 1.5, 0]} scale={[1, 0.95, 0.96]} castShadow>
        <sphereGeometry args={[0.46, 36, 30]} />
        <meshPhysicalMaterial
          color={col}
          roughness={0.38}
          clearcoat={1}
          clearcoatRoughness={0.18}
          emissive={col}
          emissiveIntensity={off ? 0 : 0.12}
         
        />
      </mesh>

      {/* muzzle + nose */}
      <mesh position={[0, 1.39, 0.35]} scale={[1.35, 0.85, 0.75]}>
        <sphereGeometry args={[0.2, 24, 20]} />
        <meshPhysicalMaterial color="#fff1dd" roughness={0.55} clearcoat={0.3} />
      </mesh>
      <mesh position={[0, 1.45, 0.5]}>
        <sphereGeometry args={[0.06, 16, 14]} />
        <meshPhysicalMaterial color="#3a2230" roughness={0.3} clearcoat={0.8} />
      </mesh>

      {/* eyes */}
      {style.bigEyes
        ? [-1, 1].map((s) => (
            <group key={s} position={[s * 0.23, 1.92, 0.12]}>
              <mesh castShadow>
                <sphereGeometry args={[0.17, 24, 20]} />
                <meshPhysicalMaterial color="#ffffff" roughness={0.25} clearcoat={0.8} />
              </mesh>
              <mesh position={[0, 0.02, 0.12]}>
                <sphereGeometry args={[0.075, 18, 16]} />
                <meshStandardMaterial color="#101426" roughness={0.2} />
              </mesh>
              <mesh position={[0.03, 0.05, 0.17]}>
                <sphereGeometry args={[0.02, 10, 10]} />
                <meshBasicMaterial color="#ffffff" />
              </mesh>
            </group>
          ))
        : [-1, 1].map((s) => (
            <group key={s} position={[s * 0.16, 1.6, 0.35]}>
              <mesh>
                <sphereGeometry args={[0.105, 24, 20]} />
                <meshPhysicalMaterial color="#ffffff" roughness={0.2} clearcoat={0.9} />
              </mesh>
              <mesh position={[0, 0, 0.068]}>
                <sphereGeometry args={[0.058, 18, 16]} />
                <meshStandardMaterial color="#101426" roughness={0.2} />
              </mesh>
              <mesh position={[0.024, 0.026, 0.105]}>
                <sphereGeometry args={[0.018, 10, 10]} />
                <meshBasicMaterial color="#ffffff" />
              </mesh>
            </group>
          ))}

      {!labelHidden && (
        <Html position={[0, 2.55, 0]} center zIndexRange={[3, 0]} style={{ pointerEvents: 'none' }}>
          <div className={'tag3d' + (active ? ' on' : '') + (evicted ? ' out' : '') + (off ? ' off' : '')} style={{ '--c': body.color }}>
            {player.name}
          </div>
        </Html>
      )}
    </group>
  );
}

// Big glowing floating letter tiles orbit the table for the One-Word Clue game.
function ClueDecor() {
  const grp = useRef();
  const tiles = useMemo(
    () =>
      Array.from({ length: 18 }, (_, i) => {
        const a = (i / 18) * Math.PI * 2;
        const r = 7.0;
        return [Math.cos(a) * r, 6.5 + Math.sin(i * 1.3) * 0.8, Math.sin(a) * r, i];
      }),
    []
  );
  useFrame((s, dt) => {
    if (grp.current) grp.current.rotation.y += dt * 0.22;
  });
  return (
    <group ref={grp}>
      {tiles.map(([x, y, z, i]) => (
        <Float key={i} speed={1.6} floatIntensity={0.7} rotationIntensity={0.9}>
          <mesh position={[x, y, z]} rotation={[0.3, i * 0.6, 0.2]}>
            <boxGeometry args={[1.5, 1.5, 0.25]} />
            <meshStandardMaterial color={i % 2 ? '#38bdf8' : '#e0f2fe'} emissive="#38bdf8" emissiveIntensity={2.0} roughness={0.2} metalness={0.0} />
          </mesh>
        </Float>
      ))}
      <mesh position={[0, 6.5, 0]} rotation-x={Math.PI / 2}>
        <torusGeometry args={[7.0, 0.2, 8, 64]} />
        <meshBasicMaterial color="#38bdf8" toneMapped={false} transparent opacity={0.8} />
      </mesh>
      <mesh position={[0, 8.0, 0]}>
        <boxGeometry args={[2.0, 2.0, 2.0]} />
        <meshStandardMaterial color="#e0f2fe" emissive="#38bdf8" emissiveIntensity={3.0} />
      </mesh>
      <Sparkles count={200} scale={[22, 9, 22]} position={[0, 3, 0]} size={3.0} speed={0.6} opacity={0.9} color="#38bdf8" />
      <pointLight position={[0, 4, 0]} color="#38bdf8" intensity={80} distance={30} />
    </group>
  );
}

// A big locked door and a ticking light for the Escape Table game.
function EscapeDecor() {
  const light = useRef();
  const hand = useRef();
  const door = useRef();
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    if (light.current) {
      const flick = Math.random() < 0.05 ? 1 : 0;
      light.current.intensity = 30 + Math.sin(t * 6.3) * 8 + flick * 40;
    }
    if (hand.current) hand.current.rotation.z = -t * 0.9;
    if (door.current) door.current.position.z = -13.2 + Math.sin(t * 0.6) * 0.08;
  });
  return (
    <group>
      <mesh ref={door} position={[0, 4.6, -13.2]}>
        <boxGeometry args={[5.6, 9.6, 0.4]} />
        <meshStandardMaterial color="#1a1208" roughness={0.9} emissive="#ff6b3d" emissiveIntensity={0.8} />
      </mesh>
      <mesh position={[0, 9.0, -12.5]}>
        <torusGeometry args={[1.6, 0.25, 12, 48]} />
        <meshStandardMaterial color="#ff6b3d" emissive="#ff6b3d" emissiveIntensity={3.0} />
      </mesh>
      <mesh position={[1.9, 4.6, -12.95]}>
        <sphereGeometry args={[0.32, 20, 16]} />
        <meshStandardMaterial color="#c9a24b" metalness={1} roughness={0.3} emissive="#c9a24b" emissiveIntensity={0.6} />
      </mesh>
      <mesh position={[-1.9, 4.6, -12.95]}>
        <sphereGeometry args={[0.32, 20, 16]} />
        <meshStandardMaterial color="#c9a24b" metalness={1} roughness={0.3} emissive="#c9a24b" emissiveIntensity={0.6} />
      </mesh>
      <mesh position={[0, 7.6, -12.85]}>
        <torusGeometry args={[1.2, 0.1, 8, 32]} />
        <meshStandardMaterial color="#2a1810" roughness={0.85} emissive="#ff6b3d" emissiveIntensity={0.3} />
      </mesh>
      <group ref={hand} position={[0, 7.6, -12.7]}>
        <mesh position={[0, 0.7, 0]}>
          <boxGeometry args={[0.12, 1.5, 0.08]} />
          <meshBasicMaterial color="#ff6b3d" toneMapped={false} />
        </mesh>
      </group>
      <mesh position={[0, 2.2, -12.9]} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[0.9, 32]} />
        <meshBasicMaterial color="#ff6b3d" toneMapped={false} transparent opacity={0.35} />
      </mesh>
      <pointLight ref={light} position={[0, 5.2, -10.5]} color="#ff6b3d" intensity={30} distance={26} />
      <pointLight position={[0, 2.2, -12.9]} color="#2dd4bf" intensity={16} distance={14} />
      <Sparkles count={90} scale={[16, 6, 16]} position={[0, 3, -6]} size={1.6} speed={0.35} opacity={0.6} color="#2dd4bf" />
    </group>
  );
}

export default function Stage({ players, mood, activeId, celebrate, votes = [], evictedId = null, voteRound = '', scareAt = 0 }) {
  const accent = gameTheme[mood] || gameTheme.lobby;
  const horror = mood === 'impostor';
  const clue = mood === 'clue';
  const escape = mood === 'escape';
  const [, setTick] = useState(0);
  const [beads, setBeads] = useState([]);
  const [evictAt, setEvictAt] = useState(0);
  const [evictGone, setEvictGone] = useState(false);
  const [evictScare, setEvictScare] = useState(0);
  const [flash, setFlash] = useState(false);
  const scare = Math.max(scareAt || 0, evictScare);

  useEffect(() => {
    if (!votes.length) return;
    const id = setTimeout(() => setTick((n) => n + 1), 1400);
    return () => clearTimeout(id);
  }, [votes]);

  useEffect(() => {
    setBeads([]);
  }, [voteRound, mood]);

  useEffect(() => {
    if (!votes.length) return;
    setBeads((prev) => {
      const have = new Set(prev.map((b) => b.id));
      const add = votes.filter((v) => !have.has(v.id)).map((v) => ({ id: v.id, color: v.color || accent }));
      return add.length ? [...prev, ...add].slice(0, 14) : prev;
    });
  }, [votes, accent]);

  useEffect(() => {
    if (!evictedId) {
      setEvictAt(0);
      setEvictGone(false);
      setEvictScare(0);
      return;
    }
    setEvictAt(performance.now());
    setEvictGone(false);
    const id = setTimeout(() => setEvictGone(true), 2200);
    const id2 = horror ? setTimeout(() => setEvictScare(performance.now()), 1950) : null;
    return () => {
      clearTimeout(id);
      if (id2) clearTimeout(id2);
    };
  }, [evictedId, voteRound, mood]);

  useEffect(() => {
    if (!scare) return;
    setFlash(true);
    const id = setTimeout(() => setFlash(false), 700);
    return () => clearTimeout(id);
  }, [scare]);

  const FOG = horror ? FOG_HORROR : clue ? FOG_CLUE : escape ? FOG_ESCAPE : FOG_CALM;
  const nowMs = performance.now();
  const liveVotes = votes.filter((v) => nowMs - v.t < 1200);

  return (
    <>
    <Canvas
      shadows
      dpr={[1, 1.6]}
      camera={{ fov: 44, position: [-0.2, 7.1, 13.4], near: 0.1, far: 90 }}
      gl={{ antialias: true, powerPreference: 'high-performance' }}
    >
      <color attach="background" args={[FOG]} />
      <fog attach="fog" args={horror ? [FOG, 15, 31] : escape ? [FOG, 14, 30] : [FOG, 20, 44]} />
      <CameraRig scareAt={scare} />
      <Lights accent={accent} horror={horror} clue={clue} escape={escape} />
      <Suspense fallback={null}>
        <Environment files="/env/night.hdr" environmentIntensity={horror ? 0.6 : 1.0} />
      </Suspense>
      <Mansion horror={horror} />
      <Floor horror={horror} />
      {horror && (
        <>
          <Mist />
          <DangerLight />
          <Watcher />
          <Chains />
          <CrawlingHands />
          <Suspense fallback={null}>
            <HorrorModels />
          </Suspense>
          <pointLight position={[-12.6, 4.2, -4.1]} color="#ff1b2d" intensity={60} distance={24} />
          <pointLight position={[7.9, 4.2, -10.9]} color="#ff1b2d" intensity={60} distance={24} />
          <Lightning />
          <Jumpscare born={scare} />
        </>
      )}
      {clue && <ClueDecor />}
      {escape && <EscapeDecor />}
      <Table accent={accent} mood={mood} />
      {players.map((p, i) => (
        <Avatar
          key={p.id}
          player={p}
          index={i}
          total={players.length}
          active={p.id === activeId}
          celebrate={celebrate}
          accent={accent}
          evicted={p.id === evictedId}
          evictAt={p.id === evictedId ? evictAt : 0}
          labelHidden={p.id === evictedId && evictGone}
        />
      ))}
      {liveVotes.map((v) => {
        const fi = players.findIndex((p) => p.id === v.voter);
        if (fi < 0) return null;
        const a = seatAngle(fi, players.length);
        return (
          <VoteArc
            key={v.id}
            from={[Math.cos(a) * AVATAR_RING, Math.sin(a) * AVATAR_RING]}
            color={v.color || accent}
            born={v.t}
          />
        );
      })}
      <VoteBeads beads={beads} />
      {evictAt > 0 && <EvictFx born={evictAt} />}
      <Sparkles count={80} scale={[22, 8, 22]} position={[0, 4, 0]} size={1.5} speed={0.1} opacity={0.22} color="#9db1ff" />
      <Sparkles count={22} scale={[10, 4, 10]} position={[0, 2.4, 0]} size={1.1} speed={0.45} opacity={0.32} color="#ff8a4a" />
      <EffectComposer multisampling={4}>
        <Bloom mipmapBlur intensity={horror ? 0.5 : 0.42} luminanceThreshold={0.8} luminanceSmoothing={0.2} radius={0.7} />
        <Vignette offset={0.2} darkness={horror ? 0.9 : 0.45} />
      </EffectComposer>
    </Canvas>
    {flash && <div className="scare-flash" />}
    </>
  );
}
