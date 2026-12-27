import { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';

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

function SideShape({ side, edgeX, baseY, idle, seed, spin, drift, scrollRef, children }) {
  const ref = useRef();
  const x0 = side * edgeX;
  useFrame((state) => {
    const g = ref.current;
    if (!g) return;
    const t = state.clock.elapsedTime;
    const s = scrollRef.current;
    g.position.x = x0 + Math.sin(t * 0.55 + seed) * 0.07;
    g.position.y = baseY + Math.sin(t * 1.35 + seed) * 0.1 + (s - 0.5) * drift;
    g.rotation.y = seed + t * idle + s * spin;
    g.rotation.x = 0.25 + Math.sin(t * 0.7 + seed) * 0.3 + s * 1.4;
    g.rotation.z = Math.sin(t * 0.5 + seed * 2) * 0.14;
  });
  return (
    <group ref={ref} position={[x0, baseY, 0]}>
      {children}
    </group>
  );
}

function Shapes() {
  const { viewport } = useThree();
  const scrollRef = useScrollRef();
  const edgeX = Math.max(1.2, viewport.width / 2 - 0.85);

  return (
    <>
      <SideShape side={-1} edgeX={edgeX} baseY={1.35} idle={0.9} seed={0.4} spin={5.5} drift={1.0} scrollRef={scrollRef}>
        <RoundedBox args={[0.74, 0.74, 0.74]} radius={0.19} smoothness={4}>
          <meshStandardMaterial color="#ff6b5b" roughness={0.3} metalness={0.05} />
        </RoundedBox>
      </SideShape>

      <SideShape side={-1} edgeX={edgeX} baseY={-1.55} idle={-0.7} seed={2.1} spin={7} drift={1.5} scrollRef={scrollRef}>
        <mesh>
          <icosahedronGeometry args={[0.47, 0]} />
          <meshStandardMaterial color="#6544e8" roughness={0.32} metalness={0.05} flatShading />
        </mesh>
      </SideShape>

      <SideShape side={1} edgeX={edgeX} baseY={1.5} idle={-0.85} seed={3.3} spin={6.5} drift={-1.2} scrollRef={scrollRef}>
        <mesh>
          <torusGeometry args={[0.32, 0.15, 20, 44]} />
          <meshStandardMaterial color="#ffc93c" roughness={0.3} metalness={0.05} />
        </mesh>
      </SideShape>

      <SideShape side={1} edgeX={edgeX} baseY={-1.4} idle={0.75} seed={5.0} spin={5} drift={-0.9} scrollRef={scrollRef}>
        <mesh>
          <sphereGeometry args={[0.38, 32, 32]} />
          <meshStandardMaterial color="#ff6b5b" roughness={0.32} metalness={0.05} />
        </mesh>
      </SideShape>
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
      <Shapes />
    </Canvas>
  );
}
