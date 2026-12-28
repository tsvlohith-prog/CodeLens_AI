import type { BinaryTreeNode, BinaryTreeScene, BTreeNodeData, BTreeScene } from '../types';

interface PositionedBinaryNode {
  node: BinaryTreeNode;
  x: number;
  y: number;
}

interface BinaryEdge {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

export function BinaryTreeSvg({ scene }: { scene: BinaryTreeScene }) {
  if (!scene.root) {
    return (
      <div className="dsa-empty-svg subtle-text">
        Empty {scene.variant.toUpperCase()} — insert a value to begin.
      </div>
    );
  }

  const width = 640;
  const levelH = 66;
  const positions: PositionedBinaryNode[] = [];
  const edges: BinaryEdge[] = [];
  let maxDepth = 0;

  const walk = (
    node: BinaryTreeNode,
    depth: number,
    minX: number,
    maxX: number,
  ): { x: number; y: number } => {
    maxDepth = Math.max(maxDepth, depth);
    const x = (minX + maxX) / 2;
    const y = 34 + depth * levelH;
    positions.push({ node, x, y });
    if (node.left) {
      const child = walk(node.left, depth + 1, minX, x);
      edges.push({ fromX: x, fromY: y, toX: child.x, toY: child.y });
    }
    if (node.right) {
      const child = walk(node.right, depth + 1, x, maxX);
      edges.push({ fromX: x, fromY: y, toX: child.x, toY: child.y });
    }
    return { x, y };
  };

  walk(scene.root, 0, 24, width - 24);
  const treeHeight = Math.max(180, (maxDepth + 1) * levelH + 26);

  return (
    <div className="dsa-tree-bundle">
      <svg
        className="dsa-svg"
        viewBox={`0 0 ${width} ${treeHeight}`}
        role="img"
        aria-label={`${scene.variant} visualization`}
      >
        {edges.map((edge, idx) => (
          <line
            key={`e-${idx}`}
            x1={edge.fromX}
            y1={edge.fromY}
            x2={edge.toX}
            y2={edge.toY}
            stroke="#334155"
            strokeWidth={1.6}
          />
        ))}
        {positions.map(({ node, x, y }) => {
          const isFound = scene.foundId === node.id;
          const isRotate = scene.rotateIds.includes(node.id);
          const isCompare = scene.compareIds.includes(node.id);
          const isActive = scene.activeIds.includes(node.id);

          let fill = '#0f1729';
          let stroke = '#3b82f6';
          if (isFound) {
            fill = '#0f3d2e';
            stroke = '#10b981';
          } else if (isRotate) {
            fill = '#3b2458';
            stroke = '#c084fc';
          } else if (isCompare) {
            fill = '#3b2a10';
            stroke = '#f59e0b';
          } else if (isActive) {
            fill = '#103442';
            stroke = '#22d3ee';
          }

          return (
            <g key={node.id}>
              <circle
                cx={x}
                cy={y}
                r={19}
                fill={fill}
                stroke={stroke}
                strokeWidth={1.8}
              />
              <text
                x={x}
                y={y + 4.5}
                textAnchor="middle"
                fill="#e8eef9"
                fontSize="12"
                fontFamily="ui-monospace, Consolas, monospace"
                fontWeight={600}
              >
                {node.value}
              </text>
              {scene.variant === 'avl' && node.balance !== undefined ? (
                <text
                  x={x + 21}
                  y={y - 12}
                  fill={Math.abs(node.balance) > 1 ? '#fda4af' : '#67e8f9'}
                  fontSize="9.5"
                  fontFamily="ui-monospace, Consolas, monospace"
                  fontWeight={600}
                >
                  bf:{node.balance > 0 ? `+${node.balance}` : node.balance}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>

      {scene.heapArray ? (
        <div className="dsa-heap-strip" aria-label="Heap backing array">
          <span className="subtle-text mono">Array:</span>
          {scene.heapArray.map((val, idx) => (
            <span className="viz-chip mono" key={`h-${idx}`}>
              <span className="viz-chip-idx">{idx}</span>
              <span>{val}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

interface PositionedBNode {
  node: BTreeNodeData;
  x: number;
  y: number;
  width: number;
}

export function BTreeSvg({ scene }: { scene: BTreeScene }) {
  if (!scene.root) {
    return (
      <div className="dsa-empty-svg subtle-text">
        Empty B-Tree (t={scene.minDegree}) — insert keys to begin.
      </div>
    );
  }

  const levelH = 74;
  const levels: BTreeNodeData[][] = [];
  const collectLevels = (node: BTreeNodeData, depth: number): void => {
    if (!levels[depth]) {
      levels[depth] = [];
    }
    levels[depth].push(node);
    for (const child of node.children) {
      collectLevels(child, depth + 1);
    }
  };
  collectLevels(scene.root, 0);

  const canvasW = 680;
  const nodeMap = new Map<string, PositionedBNode>();
  levels.forEach((nodes, depth) => {
    const slotW = canvasW / nodes.length;
    nodes.forEach((node, idx) => {
      const boxW = Math.max(44, node.keys.length * 32 + 12);
      nodeMap.set(node.id, {
        node,
        x: slotW * idx + slotW / 2,
        y: 36 + depth * levelH,
        width: boxW,
      });
    });
  });

  const edges: BinaryEdge[] = [];
  for (const pos of nodeMap.values()) {
    pos.node.children.forEach((child) => {
      const childPos = nodeMap.get(child.id);
      if (childPos) {
        edges.push({
          fromX: pos.x,
          fromY: pos.y + 18,
          toX: childPos.x,
          toY: childPos.y - 18,
        });
      }
    });
  }

  const canvasH = Math.max(170, levels.length * levelH + 34);

  return (
    <svg
      className="dsa-svg"
      viewBox={`0 0 ${canvasW} ${canvasH}`}
      role="img"
      aria-label="B-Tree visualization"
    >
      {edges.map((edge, idx) => (
        <line
          key={`be-${idx}`}
          x1={edge.fromX}
          y1={edge.fromY}
          x2={edge.toX}
          y2={edge.toY}
          stroke="#475569"
          strokeWidth={1.4}
        />
      ))}
      {[...nodeMap.values()].map(({ node, x, y, width }) => {
        const isActive = scene.activeIds.includes(node.id);
        return (
          <g key={node.id}>
            <rect
              x={x - width / 2}
              y={y - 18}
              width={width}
              height={36}
              rx={7}
              fill={isActive ? '#103442' : '#0f1729'}
              stroke={isActive ? '#22d3ee' : '#3b82f6'}
              strokeWidth={isActive ? 1.8 : 1.3}
            />
            {node.keys.map((key, kIdx) => {
              const cellX = x - width / 2 + 6 + kIdx * 32;
              const isFound = scene.foundKey === key;
              const isHighlight = scene.highlightKeys.includes(key);
              return (
                <g key={`${node.id}-k-${key}`}>
                  {kIdx > 0 ? (
                    <line
                      x1={cellX}
                      y1={y - 18}
                      x2={cellX}
                      y2={y + 18}
                      stroke="#24304a"
                      strokeWidth={1}
                    />
                  ) : null}
                  {isFound || isHighlight ? (
                    <rect
                      x={cellX + 2}
                      y={y - 14}
                      width={28}
                      height={28}
                      rx={4}
                      fill={isFound ? '#0f3d2e' : '#1e3a8a'}
                    />
                  ) : null}
                  <text
                    x={cellX + 16}
                    y={y + 4.5}
                    textAnchor="middle"
                    fill="#e8eef9"
                    fontSize="12"
                    fontFamily="ui-monospace, Consolas, monospace"
                    fontWeight={600}
                  >
                    {key}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}
