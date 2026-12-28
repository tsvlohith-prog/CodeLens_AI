import { IconPlay, IconRefresh } from '../components/Icons';
import { DSA_SPEEDS, type DsaPlaybackSpeed, type DsaStep } from './types';

interface DsaTimelineProps {
  operation: string;
  step: DsaStep | null;
  stepIndex: number;
  totalSteps: number;
  isPlaying: boolean;
  speed: DsaPlaybackSpeed;
  onPrev: () => void;
  onNext: () => void;
  onTogglePlay: () => void;
  onReset: () => void;
  onSeek: (index: number) => void;
  onChangeSpeed: (speed: DsaPlaybackSpeed) => void;
}

function actionPillClass(action: string): string {
  switch (action) {
    case 'insert':
    case 'found':
    case 'done':
      return 'pill pill--ok';
    case 'compare':
    case 'visit':
    case 'enqueue':
      return 'pill pill--cyan';
    case 'swap':
    case 'rotate':
    case 'split':
    case 'merge':
    case 'pivot':
    case 'relax':
      return 'pill pill--blue';
    case 'collision':
    case 'delete':
    case 'dequeue':
    case 'not_found':
      return 'pill pill--warn';
    default:
      return 'pill';
  }
}

export function DsaTimeline({
  operation,
  step,
  stepIndex,
  totalSteps,
  isPlaying,
  speed,
  onPrev,
  onNext,
  onTogglePlay,
  onReset,
  onSeek,
  onChangeSpeed,
}: DsaTimelineProps) {
  const hasSteps = totalSteps > 0;
  const atStart = !hasSteps || stepIndex <= 0;
  const atEnd = !hasSteps || stepIndex >= totalSteps - 1;

  return (
    <section className="panel" aria-label="DSA Playback Timeline">
      <div className="panel-header" style={{ marginBottom: 10 }}>
        <div>
          <h3 className="panel-title">
            {step ? step.title : operation || 'Ready'}
          </h3>
          <p className="panel-subtitle">
            {step
              ? step.explanation
              : 'Run an operation or algorithm above to generate reversible step-by-step snapshots.'}
          </p>
        </div>
        <div className="toolbar-group">
          {operation ? <span className="pill">{operation}</span> : null}
          {step ? (
            <span className={actionPillClass(step.action)}>{step.action}</span>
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
          >
            <IconRefresh size={14} />
            <span>First</span>
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={onPrev}
            disabled={atStart}
          >
            Prev
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={onTogglePlay}
            disabled={!hasSteps || totalSteps <= 1}
          >
            <IconPlay size={14} />
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={onNext}
            disabled={atEnd}
          >
            Next
          </button>

          <label htmlFor="dsa-speed" className="sr-only">
            Animation speed
          </label>
          <select
            id="dsa-speed"
            className="select-control"
            value={speed}
            disabled={!hasSteps}
            onChange={(event) => {
              const next = Number(event.target.value) as DsaPlaybackSpeed;
              if (DSA_SPEEDS.includes(next)) {
                onChangeSpeed(next);
              }
            }}
          >
            {DSA_SPEEDS.map((opt) => (
              <option key={opt} value={opt}>
                Speed: {opt}×
              </option>
            ))}
          </select>
        </div>

        <span className="mono viz-step-meta">
          Step {hasSteps ? stepIndex + 1 : 0} / {totalSteps}
        </span>
      </div>

      <div className="viz-slider-row">
        <label htmlFor="dsa-step-slider" className="sr-only">
          DSA step slider
        </label>
        <input
          id="dsa-step-slider"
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
