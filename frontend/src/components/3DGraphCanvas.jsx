import { Canvas, useFrame } from "@react-three/fiber";
import { Html, Line, OrbitControls } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { CanvasErrorBoundary } from "./ErrorBoundary.jsx";
import DependencyGraph2D from "./DependencyGraph2D.jsx";

const SEMANTIC_COLORS = {
  modified: "#4C8BF5",
  error: "#E05D63",
  issue: "#D99B43",
  investigating: "#8B7CF6",
  validated: "#3FB984",
  unchanged: "#737B88",
};

function nodeColor(node) {
  if (node.syntax_errors || node.status === "error") return SEMANTIC_COLORS.error;
  if (node.status === "modified") return SEMANTIC_COLORS.modified;
  if (node.status === "culprit" || node.status === "affected" || node.status === "issue") return SEMANTIC_COLORS.issue;
  if (node.status === "investigating") return SEMANTIC_COLORS.investigating;
  if (node.status === "validated" || node.status === "healthy") return SEMANTIC_COLORS.validated;
  return SEMANTIC_COLORS.unchanged;
}

function nodePosition(index) {
  const angle = index * 2.399963229728653;
  const ring = 1.1 + Math.sqrt(index + 1) * 0.92;
  return [Math.cos(angle) * ring, Math.sin(index * 0.73) * 0.9, Math.sin(angle) * ring];
}

function Planet({ node, index, selected, dimmed, onSelect }) {
  const [hovered, setHovered] = useState(false);
  const position = useMemo(() => nodePosition(index), [index]);
  const radius = 0.16 + Math.min(node.weight || node.loc || 20, 100) * 0.0028;
  const color = nodeColor(node);
  const opacity = dimmed ? 0.13 : 1;

  return (
    <group
      position={position}
      onClick={(event) => { event.stopPropagation(); onSelect?.(node); }}
      onPointerOver={(event) => { event.stopPropagation(); setHovered(true); document.body.style.cursor = "pointer"; }}
      onPointerOut={() => { setHovered(false); document.body.style.cursor = "auto"; }}
    >
      <mesh>
        <sphereGeometry args={[selected ? radius * 1.18 : radius, 24, 24]} />
        <meshStandardMaterial color={color} roughness={0.72} metalness={0.12} transparent opacity={opacity} />
      </mesh>
      {selected && (
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[radius * 1.7, 0.008, 8, 32]} />
          <meshBasicMaterial color="#F3F5F8" transparent opacity={0.72} />
        </mesh>
      )}
      {hovered && (
        <Html center distanceFactor={10} style={{ pointerEvents: "none" }}>
          <div className="whitespace-nowrap rounded border border-white/10 bg-[#202630] px-2 py-1 text-[10px] text-[#F3F5F8] shadow-xl">
            <span className="font-mono">{node.path || node.name}</span>
            <span className="ml-2 text-[#A2AAB6]">{node.symbols ?? node.impact ?? 0}{node.symbols !== undefined ? " symbols" : "% impact"}</span>
          </div>
        </Html>
      )}
    </group>
  );
}

function CameraFocus({ controls, position }) {
  useFrame(({ camera: activeCamera }, delta) => {
    if (!position || !controls.current) return;
    const target = new THREE.Vector3(...position);
    const destination = target.clone().add(new THREE.Vector3(3.2, 2.4, 4.2));
    const amount = 1 - Math.exp(-delta * 2.5);
    activeCamera.position.lerp(destination, amount);
    controls.current.target.lerp(target, amount);
    controls.current.update();
  });
  return null;
}

function DependencyPulse({ start, end, index, active }) {
  const marker = useRef(null);
  const [startPoint, endPoint] = useMemo(
    () => [new THREE.Vector3(...start), new THREE.Vector3(...end)],
    [start, end],
  );
  useFrame(({ clock }) => {
    if (!marker.current || !active) return;
    const progress = (clock.elapsedTime * 0.32 + index * 0.17) % 1;
    marker.current.position.lerpVectors(startPoint, endPoint, progress);
  });
  if (!active) return null;
  return (
    <mesh ref={marker}>
      <sphereGeometry args={[0.035, 8, 8]} />
      <meshBasicMaterial color={SEMANTIC_COLORS.modified} />
    </mesh>
  );
}

export default function ThreeGraphCanvas({
  nodes = [],
  edges = [],
  selected,
  onSelect,
  relatedIds,
  force2D = false,
  resetKey = 0,
}) {
  const controls = useRef(null);
  const rendererCanvas = useRef(null);
  const [rendererFailed, setRendererFailed] = useState(false);
  const positions = useMemo(
    () => Object.fromEntries(nodes.map((node, index) => [node.id, nodePosition(index)])),
    [nodes],
  );
  const selectedPosition = selected ? positions[selected.id] : null;
  const related = selectedPosition && relatedIds ? new Set(relatedIds) : null;
  const [reducedMotion, setReducedMotion] = useState(false);
  const fallback = force2D || reducedMotion || rendererFailed;
  const fallbackGraph = <DependencyGraph2D nodes={nodes} edges={edges} selected={selected} onSelect={onSelect} relatedIds={relatedIds} />;

  useEffect(() => {
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(Boolean(preference?.matches));
    update();
    preference?.addEventListener?.("change", update);
    return () => preference?.removeEventListener?.("change", update);
  }, []);

  useEffect(() => () => {
    const current = rendererCanvas.current;
    if (current) current.canvas.removeEventListener("webglcontextlost", current.onContextLost);
  }, []);

  useEffect(() => {
    if (!fallback || !rendererCanvas.current) return;
    const current = rendererCanvas.current;
    current.canvas.removeEventListener("webglcontextlost", current.onContextLost);
    rendererCanvas.current = null;
  }, [fallback]);

  useEffect(() => {
    if (!controls.current) return;
    controls.current.object.position.set(0, 5.5, 7.5);
    controls.current.target.set(0, 0, 0);
    controls.current.update();
  }, [resetKey]);

  if (fallback) return fallbackGraph;

  return (
    <CanvasErrorBoundary fallback={fallbackGraph}>
      <Canvas
        dpr={[1, 1.5]}
        camera={{ position: [0, 5.5, 7.5], fov: 42 }}
        gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }}
        fallback={fallbackGraph}
        onCreated={({ gl }) => {
          const canvas = gl.domElement;
          const onContextLost = (event) => {
            event.preventDefault();
            setRendererFailed(true);
          };
          canvas.addEventListener("webglcontextlost", onContextLost);
          rendererCanvas.current = { canvas, onContextLost };
          gl.setClearColor(new THREE.Color("#111318"));
        }}
      >
        <ambientLight intensity={1.1} />
        <directionalLight position={[4, 6, 5]} intensity={1.8} />
        {nodes.map((node, index) => (
          <Planet
            key={node.id}
            node={node}
            index={index}
            selected={selected?.id === node.id}
            dimmed={Boolean(selectedPosition && related && node.id !== selected.id && !related.has(node.id))}
            onSelect={onSelect}
          />
        ))}
        {edges.map((edge, index) => {
          const start = positions[edge.source];
          const end = positions[edge.target];
          if (!start || !end) return null;
          const emphasized = !selectedPosition || related?.has(edge.source) || related?.has(edge.target);
          return (
            <group key={`${edge.source}-${edge.target}-${index}`}>
              <Line
                points={[start, [(start[0] + end[0]) / 2, 0.7, (start[2] + end[2]) / 2], end]}
                color={edge.status === "added" ? SEMANTIC_COLORS.validated : edge.status === "removed" ? SEMANTIC_COLORS.error : emphasized ? SEMANTIC_COLORS.modified : SEMANTIC_COLORS.unchanged}
                lineWidth={emphasized ? 1 : 0.5}
                transparent
                opacity={emphasized ? 0.45 : 0.06}
              />
              <DependencyPulse start={start} end={end} index={index} active={emphasized} />
            </group>
          );
        })}
        <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} minDistance={4} maxDistance={18} />
        <CameraFocus controls={controls} position={selectedPosition} />
      </Canvas>
    </CanvasErrorBoundary>
  );
}
