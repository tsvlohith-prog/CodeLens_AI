import type { ArrayScene, StackQueueScene } from '../types';

interface ArraySvgProps {
  scene: ArrayScene;
  mode: 'cells' | 'bars';
}

export function ArraySvg({ scene, mode }: ArraySvgProps) {
  const { values } = scene;
  if (values.length === 0) {
    return (
      <div className="dsa-empty-svg subtle-text">
        Empty array — insert values to begin.
      </div>
    );
  }

  if (mode === 'bars') {
    const width = 620;
    const height = 250;
    const padX = 24;
    const baseY = 205;
    const maxBarH = 155;
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const shift = minVal < 0 ? -minVal + 1 : 0;
    const span = Math.max(1, maxVal + shift);
    const slotW = (width - padX * 2) / values.length;
    const barW = Math.max(14, Math.min(48, slotW - 8));

    return (
      <svg
        className="dsa-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Array bar chart with ${values.length} items`}
      >
        <line
          x1={padX}
          y1={baseY}
          x2={width - padX}
          y2={baseY}
          stroke="#334155"
          strokeWidth={1}
        />
        {values.map((val, idx) => {
          const h = Math.max(18, ((val + shift) / span) * maxBarH);
          const x = padX + idx * slotW + (slotW - barW) / 2;
          const y = baseY - h;

          let fill = '#1e3a5f';
          let stroke = '#3b82f6';
          if (scene.foundIndex === idx || scene.sortedIndices.includes(idx)) {
            fill = '#0f3d2e';
            stroke = '#10b981';
          } else if (scene.swappedIndices.includes(idx)) {
            fill = '#1e3a8a';
            stroke = '#60a5fa';
          } else if (scene.pivotIndex === idx) {
            fill = '#3b2458';
            stroke = '#c084fc';
          } else if (scene.compareIndices.includes(idx)) {
            fill = '#3b2a10';
            stroke = '#f59e0b';
          } else if (scene.activeIndices.includes(idx)) {
            fill = '#103442';
            stroke = '#22d3ee';
          }

          return (
            <g key={`bar-${idx}`}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={h}
                rx={5}
                fill={fill}
                stroke={stroke}
                strokeWidth={1.6}
              />
              <text
                x={x + barW / 2}
                y={y - 7}
                textAnchor="middle"
                fill="#e8eef9"
                fontSize="11.5"
                fontFamily="ui-monospace, Consolas, monospace"
                fontWeight={600}
              >
                {val}
              </text>
              <text
                x={x + barW / 2}
                y={baseY + 17}
                textAnchor="middle"
                fill="#7082a3"
                fontSize="10"
                fontFamily="ui-monospace, Consolas, monospace"
              >
                [{idx}]
              </text>
              {scene.range?.low === idx ? (
                <text
                  x={x + barW / 2}
                  y={baseY + 31}
                  textAnchor="middle"
                  fill="#fcd34d"
                  fontSize="9"
                  fontWeight={600}
                >
                  L
                </text>
              ) : null}
              {scene.range?.mid === idx ? (
                <text
                  x={x + barW / 2}
                  y={baseY + 41}
                  textAnchor="middle"
                  fill="#22d3ee"
                  fontSize="9"
                  fontWeight={600}
                >
                  M
                </text>
              ) : null}
              {scene.range?.high === idx ? (
                <text
                  x={x + barW / 2}
                  y={baseY + 31}
                  textAnchor="middle"
                  fill="#fcd34d"
                  fontSize="9"
                  fontWeight={600}
                >
                  H
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    );
  }

  // Indexed cells view (Array structure operations & Binary/Linear Search)
  const cellW = 58;
  const gap = 8;
  const width = Math.max(420, values.length * (cellW + gap) + 32);
  const height = 132;
  const startX = (width - (values.length * (cellW + gap) - gap)) / 2;

  return (
    <svg
      className="dsa-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Array slots with ${values.length} items`}
    >
      {values.map((val, idx) => {
        const x = startX + idx * (cellW + gap);
        let fill = '#0f1729';
        let stroke = '#334155';
        if (scene.foundIndex === idx) {
          fill = '#0f3d2e';
          stroke = '#10b981';
        } else if (scene.swappedIndices.includes(idx)) {
          fill = '#1e3a8a';
          stroke = '#60a5fa';
        } else if (scene.compareIndices.includes(idx)) {
          fill = '#3b2a10';
          stroke = '#f59e0b';
        } else if (scene.activeIndices.includes(idx)) {
          fill = '#103442';
          stroke = '#22d3ee';
        }
        return (
          <g key={`cell-${idx}`}>
            <rect
              x={x}
              y={34}
              width={cellW}
              height={52}
              rx={8}
              fill={fill}
              stroke={stroke}
              strokeWidth={1.6}
            />
            <text
              x={x + cellW / 2}
              y={65}
              textAnchor="middle"
              fill="#e8eef9"
              fontSize="14"
              fontFamily="ui-monospace, Consolas, monospace"
              fontWeight={600}
            >
              {val}
            </text>
            <text
              x={x + cellW / 2}
              y={104}
              textAnchor="middle"
              fill="#7082a3"
              fontSize="10.5"
              fontFamily="ui-monospace, Consolas, monospace"
            >
              [{idx}]
            </text>
            {scene.range?.low === idx ? (
              <text x={x + cellW / 2} y={24} textAnchor="middle" fill="#fcd34d" fontSize="10">
                low
              </text>
            ) : null}
            {scene.range?.mid === idx ? (
              <text x={x + cellW / 2} y={14} textAnchor="middle" fill="#22d3ee" fontSize="10">
                mid
              </text>
            ) : null}
            {scene.range?.high === idx ? (
              <text x={x + cellW / 2} y={24} textAnchor="middle" fill="#fcd34d" fontSize="10">
                high
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

export function StackQueueSvg({ scene }: { scene: StackQueueScene }) {
  if (scene.values.length === 0) {
    return (
      <div className="dsa-empty-svg subtle-text">
        Empty {scene.variant} — add a value to visualize.
      </div>
    );
  }

  if (scene.variant === 'stack') {
    const itemH = 34;
    const gap = 6;
    const height = Math.max(180, scene.values.length * (itemH + gap) + 52);
    const width = 320;
    const reversed = [...scene.values].reverse();

    return (
      <svg
        className="dsa-svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Stack with ${scene.values.length} items`}
      >
        <text
          x={width / 2}
          y={20}
          textAnchor="middle"
          fill="#22d3ee"
          fontSize="11"
          fontWeight={600}
        >
          TOP (LIFO) ↓
        </text>
        {reversed.map((val, revIdx) => {
          const origIdx = scene.values.length - 1 - revIdx;
          const isActive = scene.activeIndex === origIdx;
          const y = 32 + revIdx * (itemH + gap);
          return (
            <g key={`stk-${origIdx}`}>
              <rect
                x={92}
                y={y}
                width={136}
                height={itemH}
                rx={7}
                fill={isActive ? '#103442' : '#0f1729'}
                stroke={isActive ? '#22d3ee' : '#334155'}
                strokeWidth={isActive ? 1.8 : 1.2}
              />
              <text
                x={width / 2}
                y={y + 21}
                textAnchor="middle"
                fill="#e8eef9"
                fontSize="13.5"
                fontFamily="ui-monospace, Consolas, monospace"
                fontWeight={600}
              >
                {val}
              </text>
              {revIdx === 0 ? (
                <text x={240} y={y + 21} fill="#67e8f9" fontSize="10" fontWeight={600}>
                  ← TOP
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    );
  }

  // Queue horizontal FIFO
  const cellW = 58;
  const gap = 10;
  const width = Math.max(420, scene.values.length * (cellW + gap) + 64);
  const height = 140;
  const startX = (width - (scene.values.length * (cellW + gap) - gap)) / 2;

  return (
    <svg
      className="dsa-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={`Queue with ${scene.values.length} items`}
    >
      {scene.values.map((val, idx) => {
        const x = startX + idx * (cellW + gap);
        const isActive = scene.activeIndex === idx;
        return (
          <g key={`q-${idx}`}>
            <rect
              x={x}
              y={44}
              width={cellW}
              height={48}
              rx={8}
              fill={isActive ? '#103442' : '#0f1729'}
              stroke={isActive ? '#22d3ee' : '#334155'}
              strokeWidth={isActive ? 1.8 : 1.2}
            />
            <text
              x={x + cellW / 2}
              y={73}
              textAnchor="middle"
              fill="#e8eef9"
              fontSize="14"
              fontFamily="ui-monospace, Consolas, monospace"
              fontWeight={600}
            >
              {val}
            </text>
            {idx === 0 ? (
              <text x={x + cellW / 2} y={32} textAnchor="middle" fill="#6ee7b7" fontSize="10" fontWeight={600}>
                FRONT
              </text>
            ) : null}
            {idx === scene.values.length - 1 ? (
              <text x={x + cellW / 2} y={114} textAnchor="middle" fill="#93c5fd" fontSize="10" fontWeight={600}>
                REAR
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
