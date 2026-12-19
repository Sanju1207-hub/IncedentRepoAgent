import { Canvas } from "@react-three/fiber";
import { Line, OrbitControls } from "@react-three/drei";
import { useMemo, useState } from "react";
import * as THREE from "three";

function Planet({ node, index, selected, onSelect }) {
  const position = useMemo(() => {
    const angle = (index / 12) * Math.PI * 2;
    const ring = 2.2 + (index % 3) * 1.15;
    return [Math.cos(angle) * ring, (index % 4 - 1.5) * 0.55, Math.sin(angle) * ring];
  }, [index]);
  const color = node.status === "culprit" ? "#EF4444" : node.status === "affected" ? "#F97316" : "#71717A";
  const radius = 0.16 + node.weight * 0.0028;

  return (
    <group position={position} onClick={(event) => { event.stopPropagation(); onSelect(node); }}>
      <mesh>
        <sphereGeometry args={[selected ? radius * 1.18 : radius, 24, 24]} />
        <meshStandardMaterial color={color} roughness={0.72} metalness={0.12} />
      </mesh>
      {selected && (
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[radius * 1.7, 0.008, 8, 32]} />
          <meshBasicMaterial color="#FAFAFA" transparent opacity={0.55} />
        </mesh>
      )}
    </group>
  );
}

export default function ThreeGraphCanvas({ nodes = [], edges = [], selected, onSelect }) {
  const [fallback] = useState(() => typeof WebGLRenderingContext === "undefined");
  const positions = useMemo(() => {
    const map = {};
    nodes.forEach((node, index) => {
      const angle = (index / 12) * Math.PI * 2;
      const ring = 2.2 + (index % 3) * 1.15;
      map[node.id] = [Math.cos(angle) * ring, (index % 4 - 1.5) * 0.55, Math.sin(angle) * ring];
    });
    return map;
  }, [nodes]);

  if (fallback) {
    return (
      <div className="grid h-full place-items-center text-xs text-zinc-500">
        WebGL unavailable. Showing file impact summary.
      </div>
    );
  }

  return (
    <Canvas
      dpr={[1, 1.5]}
      camera={{ position: [0, 5.5, 7.5], fov: 42 }}
      gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }}
      onCreated={({ gl }) => gl.setClearColor(new THREE.Color("#09090B"))}
    >
      <ambientLight intensity={1.1} />
      <directionalLight position={[4, 6, 5]} intensity={1.8} />
      {nodes.map((node, index) => (
        <Planet
          key={node.id}
          node={node}
          index={index}
          selected={selected?.id === node.id}
          onSelect={onSelect}
        />
      ))}
      {edges.map((edge, index) => {
        const start = positions[edge.source];
        const end = positions[edge.target];
        if (!start || !end) return null;
        return (
          <Line
            key={`${edge.source}-${edge.target}-${index}`}
            points={[start, [(start[0] + end[0]) / 2, 0.7, (start[2] + end[2]) / 2], end]}
            color="#52525B"
            lineWidth={0.8}
            transparent
            opacity={0.38}
          />
        );
      })}
      <OrbitControls makeDefault enableDamping dampingFactor={0.08} minDistance={4} maxDistance={13} />
    </Canvas>
  );
}
