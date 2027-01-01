import { EmptyState } from '../components/EmptyState';
import {
  parseCollectionPreview,
  type StepSnapshot,
  type VariableSnapshot,
} from './traceState';

interface MemoryVisualizerProps {
  snapshot: StepSnapshot | null;
}

const MAX_RENDERED_VARS = 10;

function truncateLabel(text: string, maxLen = 28): string {
  return text.length <= maxLen ? text : `${text.slice(0, maxLen - 1)}…`;
}

function estimateBoxHeight(variable: VariableSnapshot): number {
  const parsed = parseCollectionPreview(variable.value);
  if (parsed.kind === 'dict' && parsed.entries.length > 0) {
    return 32 + Math.min(parsed.entries.length, 4) * 19;
  }
  if (
    (parsed.kind === 'list' ||
      parsed.kind === 'tuple' ||
      parsed.kind === 'set') &&
    parsed.items.length > 0
  ) {
    return 56;
  }
  return 44;
}

export function MemoryVisualizer({ snapshot }: MemoryVisualizerProps) {
  if (!snapshot) {
    return (
      <EmptyState
        compact
        badge="Heap & Reference Ribbons"
        title="Memory graph awaits trace data"
        description="Trace a Python, JS, TS, Java, C, or C++ program to animate curved Bezier reference ribbons and shared heap aliases."
      />
    );
  }

  const topFrame =
    snapshot.frames.length > 0
      ? snapshot.frames[snapshot.frames.length - 1]
      : null;

  if (!topFrame) {
    return (
      <EmptyState
        compact
        badge="No active frame"
        title="No active stack frame"
        description="All frames have exited. Step backward on the timeline to inspect live variable references and heap objects."
      />
    );
  }

  const allVariables = Object.values(topFrame.locals);
  if (allVariables.length === 0) {
    return (
      <EmptyState
        compact
        badge={`Frame: ${topFrame.functionName}`}
        title="No variables allocated yet"
        description="Advance past an assignment statement to watch animated heap boxes and Bezier reference arrows appear."
      />
    );
  }

  const visibleVars = allVariables.slice(0, MAX_RENDERED_VARS);
  const hiddenCount = Math.max(0, allVariables.length - visibleVars.length);

  // Deduplicate heap boxes when real object_id matches (aliasing visualization!)
  interface HeapBox {
    key: string;
    objectId?: string;
    sampleVar: VariableSnapshot;
    refVars: string[];
    y: number;
    height: number;
  }
  const heapBoxes: HeapBox[] = [];
  const boxByOid = new Map<string, HeapBox>();
  const varToBox = new Map<string, HeapBox>();
  const rowGap = 14;

  for (const variable of visibleVars) {
    const oid = variable.value.object_id;
    if (oid && boxByOid.has(oid)) {
      const shared = boxByOid.get(oid)!;
      shared.refVars.push(variable.name);
      varToBox.set(variable.name, shared);
    } else {
      const box: HeapBox = {
        key: oid ?? `var-${variable.name}`,
        objectId: oid,
        sampleVar: variable,
        refVars: [variable.name],
        y: 0,
        height: estimateBoxHeight(variable),
      };
      heapBoxes.push(box);
      if (oid) boxByOid.set(oid, box);
      varToBox.set(variable.name, box);
    }
  }

  // Layout variable slots evenly on the left and heap boxes on the right
  const slotH = 40;
  const slotGap = 12;
  const topPad = 14;
  let heapY = topPad;
  for (const box of heapBoxes) {
    box.y = heapY;
    heapY += box.height + rowGap;
  }
  const varTotalH = topPad + visibleVars.length * (slotH + slotGap);
  const svgHeight = Math.max(130, Math.max(heapY, varTotalH) + 8);
  const svgWidth = 468;
  const hasRealAliases = heapBoxes.some((b) => b.refVars.length > 1);

  return (
    <div className="viz-scroll-area">
      <div className="viz-memory-note">
        {hasRealAliases ? (
          <span>
            <strong className="mono" style={{ color: '#22d3ee' }}>Shared alias detected!</strong>{' '}
            Variables with the same <span className="mono">object_id</span> point
            to one heap card via curved Bezier ribbons.
          </span>
        ) : (
          <span>
            Animated Bezier reference view derived from trace values. Mutable
            collections carry live <span className="mono">object_id</span> tags
            in Browser Tracer and CPython WASM modes.
          </span>
        )}
      </div>

      <div className="viz-svg-wrap">
        <svg
          className="viz-memory-svg"
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          role="img"
          aria-label={`Animated memory ribbon graph for ${topFrame.functionName}`}
        >
          <defs>
            <marker
              id="cl-mem-arrow"
              markerWidth="7"
              markerHeight="7"
              refX="6"
              refY="3.5"
              orient="auto"
            >
              <path d="M0,0 L7,3.5 L0,7 Z" fill="#22d3ee" />
            </marker>
            <marker
              id="cl-mem-arrow-dim"
              markerWidth="7"
              markerHeight="7"
              refX="6"
              refY="3.5"
              orient="auto"
            >
              <path d="M0,0 L7,3.5 L0,7 Z" fill="#64748b" />
            </marker>
          </defs>

          {/* Curved Bezier Reference Ribbons */}
          {visibleVars.map((variable, idx) => {
            const box = varToBox.get(variable.name)!;
            const sy = topPad + idx * (slotH + slotGap) + slotH / 2;
            const ty = box.y + box.height / 2;
            const isChanged =
              snapshot.changedVariable?.frameId === topFrame.frameId &&
              snapshot.changedVariable.name === variable.name;
            const isShared = box.refVars.length > 1;
            const active = isChanged || isShared;
            const d = `M 136 ${sy} C 166 ${sy}, 166 ${ty}, 196 ${ty}`;
            return (
              <path
                key={`edge-${variable.name}`}
                d={d}
                fill="none"
                stroke={isShared ? '#38bdf8' : isChanged ? '#22d3ee' : '#475569'}
                strokeWidth={active ? 2 : 1.3}
                strokeDasharray="6 4"
                className={active ? 'mem-ribbon-flow' : undefined}
                markerEnd={active ? 'url(#cl-mem-arrow)' : 'url(#cl-mem-arrow-dim)'}
              />
            );
          })}

          {/* Variable slots (left column) */}
          {visibleVars.map((variable, idx) => {
            const y = topPad + idx * (slotH + slotGap);
            const isChanged =
              snapshot.changedVariable?.frameId === topFrame.frameId &&
              snapshot.changedVariable.name === variable.name;
            return (
              <g key={`slot-${variable.name}`}>
                <rect
                  x={8}
                  y={y}
                  width={128}
                  height={slotH}
                  rx={9}
                  fill={isChanged ? '#132a42' : '#111b30'}
                  stroke={isChanged ? '#22d3ee' : '#334155'}
                  strokeWidth={isChanged ? 1.8 : 1}
                />
                <text
                  x={18}
                  y={y + 17}
                  fill="#e8eef9"
                  fontSize="11.5"
                  fontFamily="ui-monospace, Consolas, monospace"
                  fontWeight={600}
                >
                  {truncateLabel(variable.name, 14)}
                </text>
                <text
                  x={18}
                  y={y + 31}
                  fill="#7e92b5"
                  fontSize="9.5"
                  fontFamily="ui-monospace, Consolas, monospace"
                >
                  {truncateLabel(variable.value.type, 15)}
                </text>
              </g>
            );
          })}

          {/* Heap value boxes (right column — deduplicated for shared aliases!) */}
          {heapBoxes.map((box) => {
            const variable = box.sampleVar;
            const parsed = parseCollectionPreview(variable.value);
            const isShared = box.refVars.length > 1;
            const isChanged =
              snapshot.changedVariable?.frameId === topFrame.frameId &&
              box.refVars.includes(snapshot.changedVariable.name);
            const strokeColor = isShared
              ? '#38bdf8'
              : isChanged
                ? '#22d3ee'
                : parsed.kind === 'redacted'
                  ? '#d97706'
                  : parsed.kind === 'cycle'
                    ? '#f43f5e'
                    : '#334155';
            const fill =
              parsed.kind === 'redacted'
                ? '#2d1c16'
                : parsed.kind === 'cycle'
                  ? '#2e1622'
                  : isShared
                    ? '#0f233d'
                    : '#0c1528';

            return (
              <g key={`box-${box.key}`}>
                <rect
                  x={200}
                  y={box.y}
                  width={258}
                  height={box.height}
                  rx={10}
                  fill={fill}
                  stroke={strokeColor}
                  strokeWidth={isShared || isChanged ? 1.8 : 1}
                />
                {isShared || box.objectId ? (
                  <text
                    x={448}
                    y={box.y + 13}
                    textAnchor="end"
                    fill={isShared ? '#7dd3fc' : '#64748b'}
                    fontSize="8.5"
                    fontFamily="ui-monospace, Consolas, monospace"
                  >
                    {isShared ? `ALIAS ×${box.refVars.length} · ` : ''}
                    {box.objectId}
                  </text>
                ) : null}

                {parsed.kind === 'redacted' ? (
                  <text
                    x={212}
                    y={box.y + box.height / 2 + 4}
                    fill="#fcd34d"
                    fontSize="11"
                    fontFamily="ui-monospace, Consolas, monospace"
                    fontWeight={600}
                  >
                    [REDACTED]
                  </text>
                ) : (parsed.kind === 'list' ||
                    parsed.kind === 'tuple' ||
                    parsed.kind === 'set') &&
                  parsed.items.length > 0 ? (
                  <>
                    <text
                      x={212}
                      y={box.y + 15}
                      fill="#93c5fd"
                      fontSize="9.5"
                      fontFamily="ui-monospace, Consolas, monospace"
                    >
                      {parsed.kind} ({parsed.items.length}
                      {variable.value.truncated ? '+' : ''})
                    </text>
                    {parsed.items.slice(0, 5).map((item, cIdx) => {
                      const cx = 212 + cIdx * 47;
                      return (
                        <g key={`${box.key}-cell-${cIdx}`}>
                          <rect
                            x={cx}
                            y={box.y + 23}
                            width={43}
                            height={24}
                            rx={5}
                            fill="#16233d"
                            stroke="#2e4063"
                            strokeWidth={0.9}
                          />
                          <text
                            x={cx + 21.5}
                            y={box.y + 38}
                            textAnchor="middle"
                            fill="#e8eef9"
                            fontSize="9.5"
                            fontFamily="ui-monospace, Consolas, monospace"
                          >
                            {truncateLabel(item, 6)}
                          </text>
                        </g>
                      );
                    })}
                  </>
                ) : parsed.kind === 'dict' && parsed.entries.length > 0 ? (
                  <>
                    <text
                      x={212}
                      y={box.y + 16}
                      fill="#67e8f9"
                      fontSize="9.5"
                      fontFamily="ui-monospace, Consolas, monospace"
                    >
                      dict ({parsed.entries.length} keys)
                    </text>
                    {parsed.entries.slice(0, 4).map((entry, eIdx) => (
                      <text
                        key={`${box.key}-kv-${eIdx}`}
                        x={212}
                        y={box.y + 33 + eIdx * 19}
                        fill="#dbeafe"
                        fontSize="10"
                        fontFamily="ui-monospace, Consolas, monospace"
                      >
                        {truncateLabel(`${entry.key}: ${entry.value}`, 32)}
                      </text>
                    ))}
                  </>
                ) : (
                  <text
                    x={212}
                    y={box.y + box.height / 2 + 4}
                    fill="#e8eef9"
                    fontSize="11"
                    fontFamily="ui-monospace, Consolas, monospace"
                  >
                    {truncateLabel(parsed.raw, 30)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {hiddenCount > 0 ? (
        <p className="subtle-text">
          Showing first {MAX_RENDERED_VARS} variables ({hiddenCount} more in
          Variables tab).
        </p>
      ) : null}
    </div>
  );
}
