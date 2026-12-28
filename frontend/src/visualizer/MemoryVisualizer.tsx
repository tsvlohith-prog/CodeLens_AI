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

function estimateNodeHeight(variable: VariableSnapshot): number {
  const parsed = parseCollectionPreview(variable.value);
  if (parsed.kind === 'dict' && parsed.entries.length > 0) {
    return 30 + Math.min(parsed.entries.length, 4) * 20;
  }
  if (
    (parsed.kind === 'list' ||
      parsed.kind === 'tuple' ||
      parsed.kind === 'set') &&
    parsed.items.length > 0
  ) {
    return 54;
  }
  return 44;
}

export function MemoryVisualizer({ snapshot }: MemoryVisualizerProps) {
  if (!snapshot) {
    return (
      <EmptyState
        compact
        badge="Snapshot View"
        title="Memory & reference view awaits trace data"
        description="Load a fixture such as Lists & Dictionaries or Recursive Factorial to inspect variable-to-value snapshot diagrams."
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
        title="No frame snapshots to visualize"
        description="Reference-level object IDs are not emitted by Phase 3 traces, and no active stack frame exists at this step. Step backward to inspect active variables."
      />
    );
  }

  const allVariables = Object.values(topFrame.locals);
  if (allVariables.length === 0) {
    return (
      <EmptyState
        compact
        badge={`Frame: ${topFrame.functionName}`}
        title="No variable or collection snapshots yet"
        description="Advance past an assignment statement to view variable-to-value SVG cards. Note: Phase 3 traces do not include object IDs or physical memory addresses."
      />
    );
  }

  const visibleVars = allVariables.slice(0, MAX_RENDERED_VARS);
  const hiddenCount = Math.max(0, allVariables.length - visibleVars.length);
  const rowGap = 14;
  const topPad = 14;

  const layouts: Array<{
    variable: VariableSnapshot;
    y: number;
    height: number;
  }> = [];
  let cursorY = topPad;
  for (const variable of visibleVars) {
    const height = estimateNodeHeight(variable);
    layouts.push({ variable, y: cursorY, height });
    cursorY += height + rowGap;
  }
  const svgHeight = Math.max(120, cursorY + 4);
  const svgWidth = 460;

  return (
    <div className="viz-scroll-area">
      <div className="viz-memory-note">
        Derived from trace value snapshots only —{' '}
        <strong>no physical memory addresses or invented object IDs</strong>.
        Equal values are shown separately because Phase 3 traces do not include
        object identity pointers.
      </div>

      <div className="viz-svg-wrap">
        <svg
          className="viz-memory-svg"
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          role="img"
          aria-label={`Value snapshots for frame ${topFrame.functionName}`}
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
          </defs>

          {layouts.map(({ variable, y, height }) => {
            const parsed = parseCollectionPreview(variable.value);
            const isChanged =
              snapshot.changedVariable?.frameId === topFrame.frameId &&
              snapshot.changedVariable.name === variable.name;
            const midY = y + height / 2;
            const strokeColor = isChanged ? '#22d3ee' : '#334155';
            const valueFill =
              parsed.kind === 'redacted'
                ? '#2d1c16'
                : parsed.kind === 'cycle'
                  ? '#2e1622'
                  : '#0c1528';

            return (
              <g key={`${topFrame.frameId}-${variable.name}`}>
                {/* Variable slot */}
                <rect
                  x={10}
                  y={midY - 18}
                  width={126}
                  height={36}
                  rx={8}
                  fill={isChanged ? '#132a42' : '#111b30'}
                  stroke={strokeColor}
                  strokeWidth={isChanged ? 1.6 : 1}
                />
                <text
                  x={20}
                  y={midY - 2}
                  fill="#e8eef9"
                  fontSize="11.5"
                  fontFamily="ui-monospace, Consolas, monospace"
                  fontWeight={600}
                >
                  {truncateLabel(variable.name, 14)}
                </text>
                <text
                  x={20}
                  y={midY + 11}
                  fill="#7e92b5"
                  fontSize="9.5"
                  fontFamily="ui-monospace, Consolas, monospace"
                >
                  {truncateLabel(variable.value.type, 16)}
                </text>

                {/* Connector arrow */}
                <line
                  x1={136}
                  y1={midY}
                  x2={186}
                  y2={midY}
                  stroke={isChanged ? '#22d3ee' : '#475569'}
                  strokeWidth={1.3}
                  strokeDasharray="4 3"
                  markerEnd="url(#cl-mem-arrow)"
                />
                <text
                  x={161}
                  y={midY - 6}
                  textAnchor="middle"
                  fill="#7082a3"
                  fontSize="8"
                  fontFamily="system-ui, sans-serif"
                >
                  snapshot
                </text>

                {/* Value box */}
                <rect
                  x={192}
                  y={y}
                  width={256}
                  height={height}
                  rx={8}
                  fill={valueFill}
                  stroke={
                    parsed.kind === 'redacted'
                      ? '#d97706'
                      : parsed.kind === 'cycle'
                        ? '#f43f5e'
                        : strokeColor
                  }
                  strokeWidth={isChanged ? 1.5 : 1}
                />

                {parsed.kind === 'redacted' ? (
                  <text
                    x={204}
                    y={midY + 4}
                    fill="#fcd34d"
                    fontSize="11"
                    fontFamily="ui-monospace, Consolas, monospace"
                    fontWeight={600}
                  >
                    [REDACTED]
                  </text>
                ) : parsed.kind === 'cycle' ? (
                  <>
                    <text
                      x={204}
                      y={y + 18}
                      fill="#fda4af"
                      fontSize="10"
                      fontFamily="system-ui, sans-serif"
                      fontWeight={600}
                    >
                      Circular reference detected
                    </text>
                    <text
                      x={204}
                      y={y + 33}
                      fill="#e2e8f0"
                      fontSize="10.5"
                      fontFamily="ui-monospace, Consolas, monospace"
                    >
                      {truncateLabel(parsed.raw, 32)}
                    </text>
                  </>
                ) : (parsed.kind === 'list' ||
                    parsed.kind === 'tuple' ||
                    parsed.kind === 'set') &&
                  parsed.items.length > 0 ? (
                  <>
                    <text
                      x={204}
                      y={y + 15}
                      fill="#93c5fd"
                      fontSize="9.5"
                      fontFamily="ui-monospace, Consolas, monospace"
                    >
                      {parsed.kind} ({parsed.items.length}
                      {variable.value.truncated ? '+' : ''} items)
                    </text>
                    {parsed.items.slice(0, 5).map((item, idx) => {
                      const cellX = 204 + idx * 47;
                      return (
                        <g key={`${variable.name}-cell-${idx}`}>
                          <rect
                            x={cellX}
                            y={y + 21}
                            width={43}
                            height={24}
                            rx={5}
                            fill="#16233d"
                            stroke="#2e4063"
                            strokeWidth={0.9}
                          />
                          <text
                            x={cellX + 21.5}
                            y={y + 36}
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
                      x={204}
                      y={y + 16}
                      fill="#67e8f9"
                      fontSize="9.5"
                      fontFamily="ui-monospace, Consolas, monospace"
                    >
                      dict ({parsed.entries.length} keys)
                    </text>
                    {parsed.entries.slice(0, 4).map((entry, idx) => (
                      <text
                        key={`${variable.name}-kv-${idx}`}
                        x={204}
                        y={y + 33 + idx * 19}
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
                    x={204}
                    y={midY + 4}
                    fill={parsed.kind === 'object' ? '#94a3b8' : '#e8eef9'}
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
          Showing first {MAX_RENDERED_VARS} variables ({hiddenCount} more in the
          Variables tab).
        </p>
      ) : null}
    </div>
  );
}
