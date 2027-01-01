import { EmptyState } from '../components/EmptyState';
import { IconShield } from '../components/Icons';
import {
  parseCollectionPreview,
  type StepSnapshot,
  type VariableSnapshot,
} from './traceState';

interface VariableInspectorProps {
  snapshot: StepSnapshot | null;
  highlightedVariable?: string | null;
}

function VariableRow({
  variable,
  isJustChanged,
  isFocused,
}: {
  variable: VariableSnapshot;
  isJustChanged: boolean;
  isFocused: boolean;
}) {
  const parsed = parseCollectionPreview(variable.value);
  const badgeClass =
    variable.changeKind === 'created'
      ? 'pill pill--cyan'
      : variable.changeKind === 'updated'
        ? 'pill pill--warn'
        : 'pill';

  const changeLabel =
    variable.changeKind === 'created'
      ? 'new'
      : variable.changeKind === 'updated'
        ? 'updated'
        : 'arg';

  return (
    <div
      className={`viz-var-row${isJustChanged ? ' viz-var-row--changed' : ''}${isFocused ? ' viz-var-row--focused' : ''}`}
    >
      <div className="viz-var-head">
        <div className="viz-var-name-group">
          <span className="mono viz-var-name">{variable.name}</span>
          <span className="pill">{variable.value.type}</span>
          {variable.value.redacted ? (
            <span className="pill pill--warn" title="Sensitive value redacted">
              <IconShield size={11} />
              <span>redacted</span>
            </span>
          ) : null}
          {variable.value.truncated ? (
            <span className="pill" title="Value representation truncated by backend limit">
              truncated
            </span>
          ) : null}
        </div>
        <span className={badgeClass}>{changeLabel}</span>
      </div>

      <div className="viz-var-values">
        {variable.previousValue ? (
          <div className="viz-var-diff mono">
            <span className="viz-var-prev" title="Previous value">
              {variable.previousValue.repr}
            </span>
            <span className="viz-var-arrow" aria-hidden="true">
              →
            </span>
            <span className="viz-var-curr" title="Current value">
              {variable.value.repr}
            </span>
          </div>
        ) : (
          <div className="viz-var-curr mono">{variable.value.repr}</div>
        )}

        {parsed.kind === 'dict' && parsed.entries.length > 0 ? (
          <div className="viz-nested-grid">
            {parsed.entries.map((entry, idx) => (
              <div className="viz-nested-item mono" key={`${entry.key}-${idx}`}>
                <span className="viz-nested-key">{entry.key}</span>
                <span className="viz-nested-val">{entry.value}</span>
              </div>
            ))}
          </div>
        ) : null}

        {(parsed.kind === 'list' ||
          parsed.kind === 'tuple' ||
          parsed.kind === 'set') &&
        parsed.items.length > 0 ? (
          <div className="viz-nested-chips">
            {parsed.items.map((item, idx) => (
              <span className="viz-chip mono" key={`${idx}-${item}`}>
                {parsed.kind === 'list' || parsed.kind === 'tuple' ? (
                  <span className="viz-chip-idx">{idx}</span>
                ) : null}
                <span>{item}</span>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function VariableInspector({
  snapshot,
  highlightedVariable = null,
}: VariableInspectorProps) {
  if (!snapshot) {
    return (
      <EmptyState
        compact
        badge="No trace loaded"
        title="Variable Inspector awaits trace data"
        description="Load a trusted fixture or simulated mock scenario to inspect variable creation, updates, types, and values."
      />
    );
  }

  const orderedFrames = [...snapshot.frames].reverse();
  const hasAnyVars = orderedFrames.some(
    (frame) => Object.keys(frame.locals).length > 0,
  );

  if (orderedFrames.length === 0 || !hasAnyVars) {
    return (
      <EmptyState
        compact
        badge={`Step ${snapshot.stepIndex + 1}`}
        title={
          snapshot.completion
            ? 'Execution finished — all frames exited'
            : 'No local variables yet at this step'
        }
        description={
          snapshot.completion
            ? 'Step backward on the timeline to inspect variables while stack frames were still active.'
            : 'Advance to the next step to observe variable assignments and mutations.'
        }
      />
    );
  }

  return (
    <div className="viz-scroll-area">
      {orderedFrames.map((frame, idx) => {
        const variables = Object.values(frame.locals);
        if (variables.length === 0) {
          return null;
        }
        const isActive = idx === 0;
        return (
          <div className="viz-scope-group" key={`${frame.frameId}-${frame.depth}`}>
            <div className="viz-scope-header">
              <span className="mono viz-scope-title">
                {frame.functionName}
              </span>
              <span className={isActive ? 'pill pill--cyan' : 'pill'}>
                {isActive ? 'Active' : `Depth ${frame.depth}`}
              </span>
            </div>
            <div className="viz-var-list">
              {variables.map((variable) => {
                const isJustChanged =
                  snapshot.changedVariable?.frameId === frame.frameId &&
                  snapshot.changedVariable.name === variable.name;
                const isFocused =
                  Boolean(highlightedVariable) &&
                  variable.name.toLowerCase() ===
                    highlightedVariable!.toLowerCase();
                return (
                  <VariableRow
                    key={`${frame.frameId}-${variable.name}`}
                    variable={variable}
                    isJustChanged={isJustChanged}
                    isFocused={isFocused}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
