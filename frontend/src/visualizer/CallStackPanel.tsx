import { EmptyState } from '../components/EmptyState';
import type { StepSnapshot } from './traceState';

interface CallStackPanelProps {
  snapshot: StepSnapshot | null;
}

export function CallStackPanel({ snapshot }: CallStackPanelProps) {
  if (!snapshot) {
    return (
      <EmptyState
        compact
        badge="No trace loaded"
        title="Call Stack is empty"
        description="Load a trusted fixture (try Recursive Factorial or Nested Functions) to watch stack frames push and pop."
      />
    );
  }

  const orderedFrames = [...snapshot.frames].reverse();

  return (
    <div className="viz-scroll-area">
      {snapshot.lastReturn ? (
        <div className="viz-return-banner" role="status">
          <div className="viz-var-head">
            <span className="pill pill--ok">Returned</span>
            <span className="subtle-text mono">
              line {snapshot.lastReturn.line ?? '—'}
            </span>
          </div>
          <div className="mono viz-return-detail">
            <span>{snapshot.lastReturn.functionName}()</span>
            <span className="viz-var-arrow">→</span>
            <span className="viz-var-curr">
              {snapshot.lastReturn.returnValue.repr}
            </span>
          </div>
        </div>
      ) : null}

      {orderedFrames.length === 0 ? (
        <EmptyState
          compact
          badge={`Step ${snapshot.stepIndex + 1}`}
          title="No active stack frames"
          description={
            snapshot.completion
              ? 'All frames have returned. Step backward to inspect the call stack during execution.'
              : 'Step forward to enter the first function frame.'
          }
        />
      ) : (
        <div className="viz-stack-list" aria-label="Active call stack frames">
          {orderedFrames.map((frame, index) => {
            const isTop = index === 0;
            // Display-only filter: hide Python closure self-references (e.g., factorial: <function omitted>)
            // while keeping genuine arguments and underlying trace data intact.
            const argsEntries = Object.entries(frame.args).filter(
              ([argName, argVal]) =>
                !(
                  argName === frame.functionName &&
                  argVal.repr === '<function omitted>'
                ),
            );
            return (
              <div
                key={`${frame.frameId}-${frame.depth}`}
                className={[
                  'viz-frame-card',
                  isTop ? 'viz-frame-card--active' : '',
                  frame.hasException ? 'viz-frame-card--error' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className="viz-var-head">
                  <span className="mono viz-frame-name">
                    {frame.functionName}()
                  </span>
                  <div className="toolbar-group" style={{ gap: 5 }}>
                    <span className="pill mono">depth {frame.depth}</span>
                    {isTop ? (
                      <span className="pill pill--cyan">active</span>
                    ) : null}
                    {frame.hasException ? (
                      <span className="pill pill--err">exception</span>
                    ) : null}
                  </div>
                </div>

                <div className="subtle-text mono">
                  frame #{frame.frameId} · line {frame.currentLine ?? frame.entryLine ?? '—'}
                </div>

                {argsEntries.length > 0 ? (
                  <div className="viz-nested-chips" style={{ marginTop: 6 }}>
                    {argsEntries.map(([argName, argVal]) => (
                      <span className="viz-chip mono" key={argName}>
                        <span className="viz-chip-idx">{argName}</span>
                        <span>{argVal.repr}</span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
