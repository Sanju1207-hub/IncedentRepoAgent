import { useMemo } from "react";

const COLORS = {
  modified: "#4C8BF5",
  error: "#E05D63",
  issue: "#D99B43",
  investigating: "#8B7CF6",
  validated: "#3FB984",
  unchanged: "#737B88",
};

function colorFor(node) {
  if (node.syntax_errors || node.status === "error") return COLORS.error;
  if (node.status === "modified") return COLORS.modified;
  if (["culprit", "affected", "issue"].includes(node.status)) return COLORS.issue;
  if (node.status === "investigating") return COLORS.investigating;
  if (["validated", "healthy"].includes(node.status)) return COLORS.validated;
  return COLORS.unchanged;
}

function displayName(node) {
  return node.path || node.name || node.id;
}

export default function DependencyGraph2D({
  nodes = [],
  edges = [],
  selected,
  onSelect,
  relatedIds = [],
}) {
  const layout = useMemo(() => {
    const columns = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));
    const cellWidth = 210;
    const cellHeight = 82;
    const positions = new Map(nodes.map((node, index) => [
      node.id,
      {
        x: 24 + (index % columns) * cellWidth,
        y: 28 + Math.floor(index / columns) * cellHeight,
      },
    ]));
    return {
      columns,
      positions,
      width: Math.max(720, columns * cellWidth + 32),
      height: Math.max(280, Math.ceil(nodes.length / columns) * cellHeight + 44),
    };
  }, [nodes]);
  const related = new Set(relatedIds);

  return (
    <div className="h-full min-h-40 overflow-auto rounded-lg bg-[#111318]">
      <svg
        role="group"
        aria-label="Interactive two-dimensional dependency graph"
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        className="min-h-full min-w-full"
        preserveAspectRatio="xMinYMin meet"
      >
        <g aria-hidden="true">
          {edges.map((edge, index) => {
            const source = layout.positions.get(edge.source);
            const target = layout.positions.get(edge.target);
            if (!source || !target) return null;
            const emphasized = !selected || related.has(edge.source) || related.has(edge.target);
            return (
              <line
                key={`${edge.source}-${edge.target}-${index}`}
                x1={source.x + 82}
                y1={source.y + 22}
                x2={target.x + 82}
                y2={target.y + 22}
                stroke={edge.status === "added" ? COLORS.validated : edge.status === "removed" ? COLORS.error : "#414956"}
                strokeWidth={emphasized ? 1.5 : 1}
                opacity={emphasized ? 0.72 : 0.16}
              />
            );
          })}
        </g>
        {nodes.map((node) => {
          const point = layout.positions.get(node.id);
          const isSelected = selected?.id === node.id;
          const dimmed = Boolean(selected && related.size > 0 && !isSelected && !related.has(node.id));
          const color = colorFor(node);
          return (
            <g
              key={node.id}
              role="button"
              tabIndex={0}
              aria-label={`Select ${displayName(node)}`}
              onClick={() => onSelect?.(node)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect?.(node);
                }
              }}
              style={{ cursor: "pointer", opacity: dimmed ? 0.2 : 1 }}
            >
              <rect
                x={point.x}
                y={point.y}
                width="164"
                height="44"
                rx="6"
                fill="#181B22"
                stroke={isSelected ? "#D5DCE7" : "#2A303C"}
                strokeWidth={isSelected ? 1.5 : 1}
              />
              <circle cx={point.x + 12} cy={point.y + 14} r="4" fill={color} />
              <text x={point.x + 22} y={point.y + 17} fill="#E5E9EF" fontSize="10" fontFamily="ui-monospace, monospace">
                {displayName(node).length > 23 ? `${displayName(node).slice(0, 20)}…` : displayName(node)}
              </text>
              <text x={point.x + 10} y={point.y + 34} fill="#8C95A3" fontSize="8" fontFamily="ui-monospace, monospace">
                {node.loc ?? node.weight ?? 0} LOC · {node.dependency_count ?? 0} imports
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
