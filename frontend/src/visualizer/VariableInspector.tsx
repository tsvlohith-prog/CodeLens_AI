import { useState, type FormEvent } from 'react';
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
  onEditVariable?: (variableName: string, newValueExpr: string) => void;
}

function VariableRow({
  variable,
  isJustChanged,
  isFocused,
  onEditVariable,
}: {
  variable: VariableSnapshot;
  isJustChanged: boolean;
  isFocused: boolean;
  onEditVariable?: (variableName: string, newValueExpr: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(variable.value.repr);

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

  const handleApply = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onEditVariable?.(variable.name, draft.trim());
    setEditing(false);
  };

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
        <div className="toolbar-group" style={{ gap: 5 }}>
          <span className={badgeClass}>{changeLabel}</span>
          {onEditVariable && !variable.value.redacted ? (
            <button
              type="button"
              className="chip-btn"
              onClick={() => {
                setDraft(variable.value.repr);
                setEditing((v) => !v);
              }}
              title="Change this variable at the current step and re-trace all following lines"
            >
              {editing ? 'Cancel' : 'Edit'}
            </button>
          ) : null}
        </div>
      </div>

      {editing ? (
        <form className="var-edit-row" onSubmit={handleApply}>
          <input
            type="text"
            className="input-control mono"
            style={{ flex: 1, padding: '4px 8px', fontSize: '0.78rem' }}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditing(false);
            }}
            placeholder="e.g. 99, 'hi', [1,2,3], true"
            aria-label={`New value for ${variable.name}`}
            autoFocus
          />
          <button type="submit" className="btn btn--primary btn--sm">
            Apply &amp; Re-trace
          </button>
        </form>
      ) : null}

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
  onEditVariable,
}: VariableInspectorProps) {
  if (!snapshot) {
    return (
      <EmptyState
        compact
        badge="No trace loaded"
        title="Variable Inspector awaits trace data"
        description="Trace any custom program to inspect variables and edit any value mid-execution to re-trace all following lines."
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
            ? 'Step backward on the timeline to inspect or mutate variables while stack frames were still active.'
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
                    onEditVariable={onEditVariable}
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
