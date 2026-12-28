import { edgeKey, type GraphScene } from '../types';

export function GraphSvg({ scene }: { scene: GraphScene }) {
  const { graph } = scene;
  if (graph.nodes.length === 0) {
    return (
      <div className="dsa-empty-svg subtle-text">
        Empty graph — add a node to begin.
      </div>
    );
  }

  const width = 560;
  const height = 280;
  const cx = width / 2;
  const cy = height / 2;
  const rx = 185;
  const ry = 102;
  const nodeRadius = 21;

  const coords = new Map<string, { x: number; y: number }>();
  graph.nodes.forEach((node, idx) => {
    const angle = (2 * Math.PI * idx) / graph.nodes.length - Math.PI / 2;
    coords.set(node.id, {
      x: cx + rx * Math.cos(angle),
      y: cy + ry * Math.sin(angle),
    });
  });

  return (
    <div className="dsa-tree-bundle">
      <svg
        className="dsa-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${graph.directed ? 'Directed' : 'Undirected'} graph with ${graph.nodes.length} nodes`}
      >
        <defs>
          <marker
            id="dsa-edge-arrow"
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
          >
            <path d="M0,0 L7,3.5 L0,7 Z" fill="#64748b" />
          </marker>
          <marker
            id="dsa-edge-arrow-active"
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
          >
            <path d="M0,0 L7,3.5 L0,7 Z" fill="#22d3ee" />
          </marker>
          <marker
            id="dsa-edge-arrow-path"
            markerWidth="7"
            markerHeight="7"
            refX="6"
            refY="3.5"
            orient="auto"
          >
            <path d="M0,0 L7,3.5 L0,7 Z" fill="#10b981" />
          </marker>
        </defs>

        {graph.edges.map((edge, idx) => {
          const from = coords.get(edge.from);
          const to = coords.get(edge.to);
          if (!from || !to) {
            return null;
          }
          const dx = to.x - from.x;
          const dy = to.y - from.y;
          const len = Math.max(1, Math.hypot(dx, dy));
          const x1 = from.x + (dx / len) * nodeRadius;
          const y1 = from.y + (dy / len) * nodeRadius;
          const x2 = to.x - (dx / len) * (nodeRadius + (graph.directed ? 4 : 0));
          const y2 = to.y - (dy / len) * (nodeRadius + (graph.directed ? 4 : 0));

          const k = edgeKey(edge.from, edge.to, graph.directed);
          const isPath = scene.pathEdgeKeys.includes(k);
          const isActive = scene.activeEdgeKeys.includes(k);

          const stroke = isPath
            ? '#10b981'
            : isActive
              ? '#22d3ee'
              : '#475569';
          const markerEnd = graph.directed
            ? isPath
              ? 'url(#dsa-edge-arrow-path)'
              : isActive
                ? 'url(#dsa-edge-arrow-active)'
                : 'url(#dsa-edge-arrow)'
            : undefined;

          const midX = (from.x + to.x) / 2;
          const midY = (from.y + to.y) / 2;

          return (
            <g key={`edge-${idx}-${k}`}>
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={stroke}
                strokeWidth={isPath ? 2.6 : isActive ? 2.2 : 1.4}
                markerEnd={markerEnd}
              />
              <rect
                x={midX - 11}
                y={midY - 9}
                width={22}
                height={17}
                rx={4}
                fill="#080d18"
                stroke={stroke}
                strokeWidth={0.8}
              />
              <text
                x={midX}
                y={midY + 3.5}
                textAnchor="middle"
                fill={isPath ? '#6ee7b7' : isActive ? '#67e8f9' : '#cbd5e1'}
                fontSize="10"
                fontFamily="ui-monospace, Consolas, monospace"
                fontWeight={600}
              >
                {edge.weight}
              </text>
            </g>
          );
        })}

        {graph.nodes.map((node) => {
          const pos = coords.get(node.id);
          if (!pos) {
            return null;
          }
          const isActive = scene.activeNodeIds.includes(node.id);
          const isVisited = scene.visitedNodeIds.includes(node.id);
          const isFrontier = scene.frontierIds.includes(node.id);
          const dist = scene.distances?.[node.id];

          let fill = '#0f1729';
          let stroke = '#3b82f6';
          if (isActive) {
            fill = '#103442';
            stroke = '#22d3ee';
          } else if (isVisited) {
            fill = '#0f3d2e';
            stroke = '#10b981';
          } else if (isFrontier) {
            fill = '#3b2a10';
            stroke = '#f59e0b';
          }

          return (
            <g key={node.id}>
              <circle
                cx={pos.x}
                cy={pos.y}
                r={nodeRadius}
                fill={fill}
                stroke={stroke}
                strokeWidth={1.8}
              />
              <text
                x={pos.x}
                y={pos.y + 4.5}
                textAnchor="middle"
                fill="#e8eef9"
                fontSize="13"
                fontFamily="ui-monospace, Consolas, monospace"
                fontWeight={700}
              >
                {node.label}
              </text>
              {dist !== undefined ? (
                <text
                  x={pos.x}
                  y={pos.y + nodeRadius + 13}
                  textAnchor="middle"
                  fill={dist === null ? '#7082a3' : '#67e8f9'}
                  fontSize="9.5"
                  fontFamily="ui-monospace, Consolas, monospace"
                  fontWeight={600}
                >
                  d={dist === null ? '∞' : dist}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>

      {scene.structureLabel ? (
        <div className="dsa-heap-strip mono" style={{ fontSize: '0.8rem' }}>
          {scene.structureLabel}
        </div>
      ) : null}

      {scene.distances ? (
        <div className="dsa-heap-strip" aria-label="Shortest path distances">
          <span className="subtle-text mono">Distances:</span>
          {graph.nodes.map((node) => {
            const d = scene.distances?.[node.id];
            return (
              <span className="viz-chip mono" key={`dist-${node.id}`}>
                <span className="viz-chip-idx">{node.id}</span>
                <span>{d === null || d === undefined ? '∞' : d}</span>
              </span>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
