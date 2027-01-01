import { IconPlay, IconRefresh } from '../components/Icons';
import type { TraceEvent, TraceSession } from '../types/trace';
import type { StepSnapshot } from './traceState';

export const PLAYBACK_SPEEDS = [0.5, 1, 2, 4] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

interface ExecutionTimelineProps {
  session: TraceSession | null;
  snapshot: StepSnapshot | null;
  stepIndex: number;
  totalSteps: number;
  isPlaying: boolean;
  speed: PlaybackSpeed;
  isPreview?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onTogglePlay: () => void;
  onReset: () => void;
  onSeek: (index: number) => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
}

function eventPillClass(type: string): string {
  switch (type) {
    case 'variable_change':
      return 'pill pill--cyan';
    case 'call':
    case 'return':
      return 'pill pill--blue';
    case 'exception':
      return 'pill pill--err';
    case 'output':
    case 'complete':
      return 'pill pill--ok';
    default:
      return 'pill';
  }
}

function tickColor(ev: TraceEvent): string {
  switch (ev.type) {
    case 'call':
      return '#60a5fa';
    case 'return':
      return '#818cf8';
    case 'variable_change':
      return '#22d3ee';
    case 'output':
      return '#34d399';
    case 'exception':
      return '#f43f5e';
    default:
      return '#475569';
  }
}

export function ExecutionTimeline({
  session,
  snapshot,
  stepIndex,
  totalSteps,
  isPlaying,
  speed,
  isPreview = false,
  onPrev,
  onNext,
  onTogglePlay,
  onReset,
  onSeek,
  onChangeSpeed,
}: ExecutionTimelineProps) {
  const hasSteps = totalSteps > 0;
  const atStart = !hasSteps || stepIndex <= 0;
  const atEnd = !hasSteps || stepIndex >= totalSteps - 1;
  const sparkEvents = session?.events.slice(0, 120) ?? [];

  return (
    <section className="panel" aria-label="Execution Time Machine">
      <div className="panel-header" style={{ marginBottom: 12 }}>
        <div>
          <h2 className="panel-title">Execution Time Machine</h2>
          <p className="panel-subtitle">
            Scrub smoothly through recorded steps, click any event tick, or use
            ←/→, Space, Home/End.
          </p>
        </div>

        <div className="toolbar-group">
          {isPreview ? (
            <span className="pill pill--warn">PREVIEWING AI CHANGE</span>
          ) : null}
          {session ? (
            session.execution_mode === 'pyodide_wasm' ? (
              <span className="pill pill--ok">CPYTHON WASM · REAL</span>
            ) : session.execution_mode === 'browser_local' ? (
              <span className="pill pill--cyan">
                BROWSER TRACER · {session.language.toUpperCase()}
              </span>
            ) : session.is_simulated ? (
              <span className="pill pill--warn">SIMULATED · MOCK</span>
            ) : (
              <span className="pill pill--ok">TRUSTED FIXTURE</span>
            )
          ) : (
            <span className="pill">No trace loaded</span>
          )}
          {snapshot ? (
            <span className={eventPillClass(snapshot.event.type)}>
              {snapshot.event.type}
            </span>
          ) : null}
        </div>
      </div>

      <div className="viz-timeline-controls">
        <div className="toolbar-group">
          <button
            type="button"
            className="btn btn--sm"
            onClick={onReset}
            disabled={!hasSteps}
            title="Reset to step 1 (Home)"
          >
            <IconRefresh size={14} />
            <span>Reset</span>
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={onPrev}
            disabled={atStart}
            title="Previous step (←)"
          >
            Prev
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={onTogglePlay}
            disabled={!hasSteps || totalSteps <= 1}
            title={isPlaying ? 'Pause playback (Space)' : 'Play trace (Space)'}
          >
            <IconPlay size={14} />
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={onNext}
            disabled={atEnd}
            title="Next step (→)"
          >
            Next
          </button>

          <label htmlFor="timeline-speed" className="sr-only">
            Playback speed
          </label>
          <select
            id="timeline-speed"
            className="select-control"
            value={speed}
            disabled={!hasSteps}
            onChange={(event) => {
              const nextSpeed = Number(event.target.value) as PlaybackSpeed;
              if (PLAYBACK_SPEEDS.includes(nextSpeed)) {
                onChangeSpeed(nextSpeed);
              }
            }}
          >
            {PLAYBACK_SPEEDS.map((option) => (
              <option key={option} value={option}>
                Speed: {option}×
              </option>
            ))}
          </select>
        </div>

        <div className="viz-step-meta mono">
          <span>
            Step {hasSteps ? stepIndex + 1 : 0} / {totalSteps}
          </span>
          {snapshot?.activeLine ? (
            <span>· Line {snapshot.activeLine}</span>
          ) : null}
          {snapshot ? (
            <span>· {snapshot.event.timestamp_ms.toFixed(1)} ms</span>
          ) : null}
        </div>
      </div>

      {/* Color-coded event density sparkline bar */}
      {sparkEvents.length > 1 ? (
        <div
          className="timeline-sparkline"
          role="group"
          aria-label="Event density sparkline"
        >
          {sparkEvents.map((ev, idx) => {
            const mappedIdx = Math.round(
              (idx / Math.max(1, sparkEvents.length - 1)) * Math.max(0, totalSteps - 1),
            );
            const active =
              stepIndex === mappedIdx ||
              (totalSteps <= 120 && idx === stepIndex);
            return (
              <button
                key={`sp-${ev.seq}`}
                type="button"
                className={`spark-tick${active ? ' spark-tick--active' : ''}`}
                style={{ backgroundColor: tickColor(ev) }}
                title={`Step ${mappedIdx + 1}: ${ev.type}${ev.line ? ` (L${ev.line})` : ''}`}
                onClick={() => onSeek(mappedIdx)}
                aria-label={`Jump to ${ev.type} event at step ${mappedIdx + 1}`}
              />
            );
          })}
        </div>
      ) : null}

      <div className="viz-slider-row">
        <label htmlFor="timeline-step-slider" className="sr-only">
          Execution step slider
        </label>
        <input
          id="timeline-step-slider"
          type="range"
          min={0}
          max={Math.max(0, totalSteps - 1)}
          step={1}
          value={hasSteps ? stepIndex : 0}
          disabled={!hasSteps || totalSteps <= 1}
          onChange={(event) => onSeek(Number(event.target.value))}
          className="range-input viz-slider"
        />
      </div>
    </section>
  );
}
