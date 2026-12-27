import { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';

const INK = '#1f1a4f';

function useScrollRef() {
  const ref = useRef(0);
  useEffect(() => {
    const update = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      ref.current = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);
  return ref;
}

function SideProp({ side, edgeX, baseY, idle, seed, spin, drift, swing, scrollRef, children }) {
  const ref = useRef();
  const x0 = side * edgeX;
  useFrame((state) => {
    const g = ref.current;
    if (!g) return;
    const t = state.clock.elapsedTime;
    const s = scrollRef.current;
    g.position.x = x0 + Math.sin(t * 0.55 + seed) * 0.06;
    g.position.y = baseY + Math.sin(t * 1.3 + seed) * 0.1 + (s - 0.5) * drift;
    if (swing) {
      g.rotation.y = seed + Math.sin(t * 0.9 + seed) * 0.55 + s * spin;
      g.rotation.x = Math.sin(t * 0.7 + seed) * 0.2 + s * 0.9;
      g.rotation.z = Math.sin(t * 0.5 + seed * 2) * 0.12;
    } else {
      g.rotation.y = seed + t * idle + s * spin;
      g.rotation.x = 0.2 + Math.sin(t * 0.7 + seed) * 0.3 + s * 1.4;
      g.rotation.z = Math.sin(t * 0.5 + seed * 2) * 0.12;
    }
  });
  return (
    <group ref={ref} position={[x0, baseY, 0]}>
      {children}
    </group>
  );
}

const PIPS = [
  // top: 1
  [0, 0.37, 0],
  // bottom: 6
  [-0.17, -0.37, -0.2], [0, -0.37, -0.2], [0.17, -0.37, -0.2],
  [-0.17, -0.37, 0.2], [0, -0.37, 0.2], [0.17, -0.37, 0.2],
  // front: 2
  [-0.17, 0.17, 0.37], [0.17, -0.17, 0.37],
  // back: 5
  [-0.17, 0.18, -0.37], [0.17, 0.18, -0.37], [0, 0, -0.37], [-0.17, -0.18, -0.37], [0.17, -0.18, -0.37],
  // right: 3
  [0.37, 0.18, -0.18], [0.37, 0, 0], [0.37, -0.18, 0.18],
  // left: 4
  [-0.37, 0.17, -0.17], [-0.37, 0.17, 0.17], [-0.37, -0.17, -0.17], [-0.37, -0.17, 0.17],
];

function Die() {
  return (
    <group>
      <RoundedBox args={[0.74, 0.74, 0.74]} radius={0.15} smoothness={5}>
        <meshStandardMaterial color="#ffc93c" roughness={0.32} metalness={0.03} />
      </RoundedBox>
      {PIPS.map((p, i) => (
        <mesh key={i} position={p}>
          <sphereGeometry args={[0.062, 16, 16]} />
          <meshStandardMaterial color={INK} roughness={0.45} />
        </mesh>
      ))}
    </group>
  );
}

function Padlock() {
  return (
    <group>
      <mesh position={[0, 0.24, 0]}>
        <torusGeometry args={[0.2, 0.068, 14, 36, Math.PI]} />
        <meshStandardMaterial color="#cfc4ff" roughness={0.3} metalness={0.15} />
      </mesh>
      <RoundedBox args={[0.64, 0.52, 0.28]} radius={0.1} smoothness={4} position={[0, -0.05, 0]}>
        <meshStandardMaterial color="#6544e8" roughness={0.3} metalness={0.05} />
      </RoundedBox>
      <mesh position={[0, 0.04, 0.15]}>
        <sphereGeometry args={[0.065, 16, 16]} />
        <meshStandardMaterial color={INK} roughness={0.4} />
      </mesh>
      <RoundedBox args={[0.068, 0.13, 0.03]} radius={0.03} smoothness={3} position={[0, -0.04, 0.145]}>
        <meshStandardMaterial color={INK} roughness={0.4} />
      </RoundedBox>
    </group>
  );
}

function PlayCard() {
  return (
    <group>
      <RoundedBox args={[0.62, 0.88, 0.055]} radius={0.09} smoothness={4}>
        <meshStandardMaterial color="#ffffff" roughness={0.35} metalness={0.02} />
      </RoundedBox>
      {/* front: coral diamond + two purple corners */}
      <mesh position={[0, 0, 0.04]} rotation={[0, 0, Math.PI / 4]}>
        <boxGeometry args={[0.25, 0.25, 0.025]} />
        <meshStandardMaterial color="#ff6b5b" roughness={0.35} />
      </mesh>
      <mesh position={[-0.19, 0.3, 0.035]} rotation={[0, 0, Math.PI / 4]}>
        <boxGeometry args={[0.075, 0.075, 0.02]} />
        <meshStandardMaterial color="#6544e8" roughness={0.35} />
      </mesh>
      <mesh position={[0.19, -0.3, 0.035]} rotation={[0, 0, Math.PI / 4]}>
        <boxGeometry args={[0.075, 0.075, 0.02]} />
        <meshStandardMaterial color="#6544e8" roughness={0.35} />
      </mesh>
      {/* back: same pattern, mirrored */}
      <mesh position={[0, 0, -0.04]} rotation={[0, 0, Math.PI / 4]}>
        <boxGeometry args={[0.25, 0.25, 0.025]} />
        <meshStandardMaterial color="#ff6b5b" roughness={0.35} />
      </mesh>
      <mesh position={[-0.19, 0.3, -0.035]} rotation={[0, 0, Math.PI / 4]}>
        <boxGeometry args={[0.075, 0.075, 0.02]} />
        <meshStandardMaterial color="#6544e8" roughness={0.35} />
      </mesh>
      <mesh position={[0.19, -0.3, -0.035]} rotation={[0, 0, Math.PI / 4]}>
        <boxGeometry args={[0.075, 0.075, 0.02]} />
        <meshStandardMaterial color="#6544e8" roughness={0.35} />
      </mesh>
    </group>
  );
}

function Bubble() {
  return (
    <group>
      <RoundedBox args={[0.98, 0.72, 0.3]} radius={0.33} smoothness={6}>
        <meshStandardMaterial color="#ff6b5b" roughness={0.32} metalness={0.03} />
      </RoundedBox>
      <mesh position={[-0.27, -0.44, 0]} rotation={[0, 0, 2.35]}>
        <coneGeometry args={[0.13, 0.26, 24]} />
        <meshStandardMaterial color="#ff6b5b" roughness={0.32} />
      </mesh>
      {[-0.22, 0, 0.22].map((x) => (
        <mesh key={x} position={[x, 0, 0.16]}>
          <sphereGeometry args={[0.068, 18, 18]} />
          <meshStandardMaterial color={INK} roughness={0.4} />
        </mesh>
      ))}
    </group>
  );
}

function Props() {
  const { viewport } = useThree();
  const scrollRef = useScrollRef();
  const edgeX = Math.max(1.25, viewport.width / 2 - 0.95);

  return (
    <>
      <SideProp side={-1} edgeX={edgeX} baseY={1.3} idle={0.8} seed={0.4} spin={5.2} drift={1.0} scrollRef={scrollRef}>
        <Die />
      </SideProp>

      <SideProp side={-1} edgeX={edgeX} baseY={-1.55} idle={0} seed={0.3} spin={5.5} drift={1.5} swing scrollRef={scrollRef}>
        <Padlock />
      </SideProp>

      <SideProp side={1} edgeX={edgeX} baseY={1.45} idle={0.55} seed={1.2} spin={6} drift={-1.2} scrollRef={scrollRef}>
        <PlayCard />
      </SideProp>

      <SideProp side={1} edgeX={edgeX} baseY={-1.4} idle={0} seed={-0.2} spin={6.5} drift={-0.9} swing scrollRef={scrollRef}>
        <Bubble />
      </SideProp>
    </>
  );
}

export default function PartyShapes() {
  const [wide, setWide] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1340px)').matches
  );

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1340px)');
    const onChange = () => setWide(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  if (!wide) return null;

  return (
    <Canvas
      dpr={[1, 1.5]}
      camera={{ position: [0, 0, 8], fov: 42 }}
      gl={{ alpha: true, antialias: true }}
      style={{ background: 'transparent', pointerEvents: 'none' }}
    >
      <ambientLight intensity={0.9} />
      <hemisphereLight args={['#ffffff', '#ffd9d0', 0.9]} />
      <directionalLight position={[3, 4, 5]} intensity={2.2} />
      <directionalLight position={[-4, -2, 2]} intensity={0.8} color="#cfc4ff" />
      <Props />
    </Canvas>
  );
}
