import type { LinkedListScene } from '../types';

export function LinkedListSvg({ scene }: { scene: LinkedListScene }) {
  const { nodes, variant } = scene;
  if (nodes.length === 0) {
    return (
      <div className="dsa-empty-svg subtle-text">
        Empty list (HEAD → NULL) — insert a node to begin.
      </div>
    );
  }

  const nodeW = 72;
  const nodeH = 44;
  const gap = 36;
  const width = Math.max(460, nodes.length * (nodeW + gap) + 120);
  const height = 148;
  const startX = 36;
  const midY = 74;

  return (
    <svg
      className="dsa-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`${variant} linked list with ${nodes.length} nodes`}
    >
      <defs>
        <marker
          id="dsa-ll-arrow"
          markerWidth="7"
          markerHeight="7"
          refX="6"
          refY="3.5"
          orient="auto"
        >
          <path d="M0,0 L7,3.5 L0,7 Z" fill="#60a5fa" />
        </marker>
        <marker
          id="dsa-ll-prev"
          markerWidth="7"
          markerHeight="7"
          refX="6"
          refY="3.5"
          orient="auto"
        >
          <path d="M0,0 L7,3.5 L0,7 Z" fill="#22d3ee" />
        </marker>
      </defs>

      {nodes.map((node, idx) => {
        const x = startX + idx * (nodeW + gap);
        const isFound = scene.foundId === node.id;
        const isActive = scene.activeIds.includes(node.id);
        const stroke = isFound ? '#10b981' : isActive ? '#22d3ee' : '#334155';
        const fill = isFound ? '#0f3d2e' : isActive ? '#103442' : '#0f1729';
        const nextX = x + nodeW + gap;

        return (
          <g key={node.id}>
            {idx === 0 ? (
              <text
                x={x + nodeW / 2}
                y={36}
                textAnchor="middle"
                fill="#22d3ee"
                fontSize="10"
                fontWeight={600}
              >
                HEAD
              </text>
            ) : null}
            {idx === nodes.length - 1 ? (
              <text
                x={x + nodeW / 2}
                y={122}
                textAnchor="middle"
                fill="#93c5fd"
                fontSize="10"
                fontWeight={600}
              >
                TAIL
              </text>
            ) : null}

            <rect
              x={x}
              y={midY - nodeH / 2}
              width={nodeW}
              height={nodeH}
              rx={8}
              fill={fill}
              stroke={stroke}
              strokeWidth={isActive || isFound ? 1.8 : 1.2}
            />
            <text
              x={x + nodeW / 2}
              y={midY + 5}
              textAnchor="middle"
              fill="#e8eef9"
              fontSize="14"
              fontFamily="ui-monospace, Consolas, monospace"
              fontWeight={600}
            >
              {node.value}
            </text>

            {/* Next pointer arrow */}
            {idx < nodes.length - 1 ? (
              <>
                <line
                  x1={x + nodeW}
                  y1={variant === 'doubly' ? midY - 7 : midY}
                  x2={nextX - 2}
                  y2={variant === 'doubly' ? midY - 7 : midY}
                  stroke="#60a5fa"
                  strokeWidth={1.5}
                  markerEnd="url(#dsa-ll-arrow)"
                />
                {variant === 'doubly' ? (
                  <line
                    x1={nextX}
                    y1={midY + 8}
                    x2={x + nodeW + 2}
                    y2={midY + 8}
                    stroke="#22d3ee"
                    strokeWidth={1.5}
                    markerEnd="url(#dsa-ll-prev)"
                  />
                ) : null}
              </>
            ) : (
              <>
                <line
                  x1={x + nodeW}
                  y1={midY}
                  x2={x + nodeW + 26}
                  y2={midY}
                  stroke="#475569"
                  strokeWidth={1.4}
                  markerEnd="url(#dsa-ll-arrow)"
                />
                <text
                  x={x + nodeW + 32}
                  y={midY + 4}
                  fill="#7082a3"
                  fontSize="11"
                  fontFamily="ui-monospace, Consolas, monospace"
                >
                  NULL
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}
