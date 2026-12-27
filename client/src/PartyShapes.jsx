import { useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { RoundedBox } from '@react-three/drei';

function Spin({ x = 0, baseY = 0, speed = 1, tilt = 0.2, phase = 0, children }) {
  const ref = useRef();
  useFrame((state, delta) => {
    const g = ref.current;
    if (!g) return;
    const t = state.clock.elapsedTime;
    g.rotation.y += delta * speed;
    g.rotation.x += delta * tilt;
    g.position.y = baseY + Math.sin(t * 1.7 + phase) * 0.11;
  });
  return (
    <group ref={ref} position={[x, baseY, 0]}>
      {children}
    </group>
  );
}

export default function PartyShapes() {
  return (
    <Canvas
      dpr={[1, 2]}
      camera={{ position: [0, 0, 3.6], fov: 38 }}
      gl={{ alpha: true, antialias: true }}
      style={{ background: 'transparent', pointerEvents: 'none' }}
    >
      <ambientLight intensity={0.85} />
      <hemisphereLight args={['#ffffff', '#ffd9d0', 0.9]} />
      <directionalLight position={[3, 4, 5]} intensity={2.1} />
      <directionalLight position={[-4, -2, 2]} intensity={0.7} color="#cfc4ff" />

      <Spin x={-1.38} speed={1.1} tilt={0.35} phase={0}>
        <RoundedBox args={[0.84, 0.84, 0.84]} radius={0.2} smoothness={4}>
          <meshStandardMaterial color="#ff6b5b" roughness={0.3} metalness={0.05} />
        </RoundedBox>
      </Spin>

      <Spin x={0} baseY={0.1} speed={-0.95} tilt={0.5} phase={1.7}>
        <mesh>
          <torusGeometry args={[0.35, 0.17, 20, 44]} />
          <meshStandardMaterial color="#ffc93c" roughness={0.3} metalness={0.05} />
        </mesh>
      </Spin>

      <Spin x={1.38} speed={0.9} tilt={0.3} phase={3.2}>
        <mesh>
          <icosahedronGeometry args={[0.56, 0]} />
          <meshStandardMaterial color="#6544e8" roughness={0.32} metalness={0.05} flatShading />
        </mesh>
      </Spin>
    </Canvas>
  );
}
