import { EmptyState } from '../components/EmptyState';
import type { TraceSession } from '../types/trace';
import type { StepSnapshot } from './traceState';

interface ConsolePanelProps {
  session: TraceSession | null;
  snapshot: StepSnapshot | null;
}

export function ConsolePanel({ session, snapshot }: ConsolePanelProps) {
  if (!session || !snapshot) {
    return (
      <EmptyState
        compact
        badge="No trace loaded"
        title="No output captured yet"
        description="Standard output, stderr, exceptions, and completion status will appear in exact trace order here."
      />
    );
  }

  const entries = snapshot.consoleEntries;
  const completion = snapshot.completion;

  return (
    <div className="viz-scroll-area">
      {session.warnings.length > 0 ? (
        <div className="viz-warning-box" role="note">
          {session.warnings.map((warning, idx) => (
            <div key={idx}>{warning}</div>
          ))}
        </div>
      ) : null}

      {entries.length === 0 ? (
        <EmptyState
          compact
          badge={`Step ${snapshot.stepIndex + 1}`}
          title="No output or exceptions so far"
          description="Step forward to inspect stdout, stderr, or runtime exceptions emitted during execution."
        />
      ) : (
        <div className="viz-console-log" aria-label="Execution console output">
          {entries.map((entry) => {
            if (entry.kind === 'exception') {
              return (
                <div
                  key={`exc-${entry.seq}`}
                  className="viz-console-exc"
                  role="alert"
                >
                  <div className="viz-var-head">
                    <span className="pill pill--err">
                      {entry.exceptionType ?? 'Exception'}
                    </span>
                    <span className="subtle-text mono">
                      seq {entry.seq}
                      {entry.line ? ` · line ${entry.line}` : ''}
                    </span>
                  </div>
                  <div className="mono viz-console-exc-msg">{entry.text}</div>
                </div>
              );
            }

            const isStderr = entry.stream === 'stderr';
            return (
              <div
                key={`out-${entry.seq}`}
                className={`viz-console-line${isStderr ? ' viz-console-line--stderr' : ''}`}
              >
                <span className="viz-console-tag mono">
                  {isStderr ? 'err' : 'out'}
                </span>
                <pre className="viz-console-text mono">{entry.text}</pre>
                {entry.truncated ? (
                  <span className="pill pill--warn">truncated</span>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {completion ? (
        <div
          className={[
            'viz-complete-bar',
            completion.status === 'completed'
              ? 'viz-complete-bar--ok'
              : completion.status === 'exception'
                ? 'viz-complete-bar--err'
                : 'viz-complete-bar--warn',
          ].join(' ')}
          role="status"
        >
          <span className="mono">
            Status: <strong>{completion.status}</strong> ·{' '}
            {completion.duration_ms.toFixed(2)} ms · {completion.total_events}{' '}
            events
          </span>
          {session.truncation_reasons.length > 0 ? (
            <span className="pill pill--warn">
              limits: {session.truncation_reasons.join(', ')}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
