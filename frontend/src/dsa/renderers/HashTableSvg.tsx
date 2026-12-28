import type { HashTableScene } from '../types';

export function HashTableSvg({ scene }: { scene: HashTableScene }) {
  const rowH = 44;
  const topPad = 38;
  const width = 620;
  const height = topPad + scene.bucketCount * rowH + 14;

  return (
    <svg
      className="dsa-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Hash table with separate chaining"
    >
      <text
        x={18}
        y={22}
        fill="#67e8f9"
        fontSize="11.5"
        fontFamily="ui-monospace, Consolas, monospace"
      >
        {scene.formulaText
          ? `Hash: ${scene.formulaText}`
          : `Buckets: 0..${scene.bucketCount - 1} (separate chaining)`}
      </text>

      {scene.buckets.map((chain, bucketIdx) => {
        const y = topPad + bucketIdx * rowH;
        const isActive = scene.activeBucket === bucketIdx;
        const isCollision = scene.collisionBucket === bucketIdx;
        const stroke = isCollision
          ? '#f59e0b'
          : isActive
            ? '#22d3ee'
            : '#334155';

        return (
          <g key={`bkt-${bucketIdx}`}>
            <rect
              x={16}
              y={y}
              width={66}
              height={32}
              rx={6}
              fill={isCollision ? '#3b2a10' : isActive ? '#103442' : '#0f1729'}
              stroke={stroke}
              strokeWidth={isActive || isCollision ? 1.8 : 1.1}
            />
            <text
              x={49}
              y={y + 20}
              textAnchor="middle"
              fill="#e8eef9"
              fontSize="12"
              fontFamily="ui-monospace, Consolas, monospace"
              fontWeight={600}
            >
              [{bucketIdx}]
            </text>

            {chain.length === 0 ? (
              <text
                x={102}
                y={y + 20}
                fill="#475569"
                fontSize="11"
                fontFamily="ui-monospace, Consolas, monospace"
              >
                — empty
              </text>
            ) : (
              chain.slice(0, 5).map((entry, eIdx) => {
                const ex = 104 + eIdx * 100;
                const isKeyActive =
                  isActive && scene.activeKey === entry.key;
                const label = `${entry.key}:${entry.value}`;
                const shown =
                  label.length > 11 ? `${label.slice(0, 10)}…` : label;

                return (
                  <g key={`${bucketIdx}-${entry.key}`}>
                    <line
                      x1={eIdx === 0 ? 82 : ex - 16}
                      y1={y + 16}
                      x2={ex - 2}
                      y2={y + 16}
                      stroke={isCollision ? '#f59e0b' : '#475569'}
                      strokeWidth={1.3}
                    />
                    <rect
                      x={ex}
                      y={y}
                      width={84}
                      height={32}
                      rx={6}
                      fill={isKeyActive ? '#1e3a8a' : '#141f36'}
                      stroke={isKeyActive ? '#60a5fa' : stroke}
                      strokeWidth={1.3}
                    />
                    <text
                      x={ex + 42}
                      y={y + 20}
                      textAnchor="middle"
                      fill="#e8eef9"
                      fontSize="10.5"
                      fontFamily="ui-monospace, Consolas, monospace"
                    >
                      {shown}
                    </text>
                  </g>
                );
              })
            )}
            {chain.length > 5 ? (
              <text
                x={602}
                y={y + 20}
                textAnchor="end"
                fill="#93a4c3"
                fontSize="10"
              >
                +{chain.length - 5}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
