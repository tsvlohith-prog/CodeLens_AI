/**
 * Auto-rendered 3D Time-Lapse Theater showing EVERY recorded execution step
 * along a perspective Z-axis tunnel/ribbon.
 *
 * - Past steps recede softly to the left/back.
 * - Current executing step sits front-and-center with full line code, active
 *   function, stack depth, variable mutation diff, and stdout preview.
 * - Future steps queue cleanly ahead in 3D space.
 * - Supports drag-to-orbit, auto-play/pause, loop, click-any-card jump, and
 *   honors prefers-reduced-motion.
 */

import { useRef, useState, type PointerEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import { IconPlay } from '../components/Icons';
import type { TraceSession } from '../types/trace';
import type { StepSnapshot } from '../visualizer/traceState';

interface Timelapse3DViewProps {
  session: TraceSession | null;
  snapshots: StepSnapshot[];
  stepIndex: number;
  isPlaying: boolean;
  looping: boolean;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onSeek: (index: number) => void;
}

function eventAccent(type: string): { stroke: string; badge: string; label: string } {
  switch (type) {
    case 'call':
      return { stroke: '#60a5fa', badge: 'pill pill--blue', label: 'CALL' };
    case 'return':
      return { stroke: '#818cf8', badge: 'pill pill--blue', label: 'RETURN' };
    case 'variable_change':
      return { stroke: '#22d3ee', badge: 'pill pill--cyan', label: 'MUTATION' };
    case 'output':
      return { stroke: '#34d399', badge: 'pill pill--ok', label: 'OUTPUT' };
    case 'exception':
      return { stroke: '#f43f5e', badge: 'pill pill--err', label: 'ERROR' };
    case 'complete':
      return { stroke: '#10b981', badge: 'pill pill--ok', label: 'DONE' };
    default:
      return { stroke: '#38bdf8', badge: 'pill', label: 'LINE' };
  }
}

export function Timelapse3DView({
  session,
  snapshots,
  stepIndex,
  isPlaying,
  looping,
  onTogglePlay,
  onToggleLoop,
  onSeek,
}: Timelapse3DViewProps) {
  const [yaw, setYaw] = useState(-10);
  const [pitch, setPitch] = useState(8);
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  if (!session || snapshots.length === 0) {
    return (
      <EmptyState
        compact
        badge="3D Time-Lapse Theater"
        title="Trace any program to render the 3D step filmstrip"
        description="Write or load code in Python, JS, TS, Java, C, or C++ and click Trace Code to auto-render every step along a live 3D ribbon."
      />
    );
  }

  const sourceLines = (session.source_code ?? '').replace(/\r\n/g, '\n').split('\n');
  const clamped = Math.min(Math.max(0, stepIndex), snapshots.length - 1);

  // Render a smooth 3D sliding window centered on the current step (max 9 visible slabs)
  const windowRadius = 4;
  const startIdx = Math.max(0, clamped - windowRadius);
  const endIdx = Math.min(snapshots.length - 1, clamped + windowRadius);

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    dragRef.current = { x: e.clientX, y: e.clientY, yaw, pitch };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setYaw(Math.max(-32, Math.min(32, d.yaw + (e.clientX - d.x) * 0.2)));
    setPitch(Math.max(-20, Math.min(26, d.pitch - (e.clientY - d.y) * 0.16)));
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const activeSnap = snapshots[clamped];

  return (
    <section className="panel tl3d-panel" aria-label="3D Step-by-Step Time-Lapse">
      <div className="panel-header" style={{ marginBottom: 10 }}>
        <div>
          <h2 className="panel-title">3D Time-Lapse Theater</h2>
          <p className="panel-subtitle">
            Every step rendered in 3D depth with live code lines, mutations, and
            call stack. Drag to orbit or click any card to jump.
          </p>
        </div>
        <div className="toolbar-group">
          <span className="pill pill--cyan mono">
            {session.language.toUpperCase()} · {snapshots.length} steps
          </span>
          <button
            type="button"
            className="btn btn--sm btn--primary"
            onClick={onTogglePlay}
            disabled={snapshots.length <= 1}
          >
            <IconPlay size={13} />
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            className={`btn btn--sm${looping ? ' btn--primary' : ''}`}
            onClick={onToggleLoop}
          >
            Loop: {looping ? 'On' : 'Off'}
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              setYaw(-10);
              setPitch(8);
            }}
          >
            Reset View
          </button>
        </div>
      </div>

      <div
        className="tl3d-viewport"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="img"
        aria-label={`3D timelapse at step ${clamped + 1} of ${snapshots.length}`}
      >
        <div
          className="tl3d-camera"
          style={{ transform: `rotateX(${pitch}deg) rotateY(${yaw}deg)` }}
        >
          <div className="tl3d-track-line" aria-hidden="true" />
          {snapshots.slice(startIdx, endIdx + 1).map((snap, localIdx) => {
            const realIdx = startIdx + localIdx;
            const offset = realIdx - clamped;
            const absOff = Math.abs(offset);
            const tx = offset * 172;
            const tz = -absOff * 95 + (offset === 0 ? 36 : 0);
            const ry = offset * -14;
            const scale = offset === 0 ? 1 : Math.max(0.7, 1 - absOff * 0.08);
            const opacity = offset === 0 ? 1 : Math.max(0.26, 0.85 - absOff * 0.17);
            const accent = eventAccent(snap.event.type);
            const lineText =
              snap.activeLine && snap.activeLine >= 1 && snap.activeLine <= sourceLines.length
                ? sourceLines[snap.activeLine - 1].trim()
                : '';

            let headline = lineText || snap.event.type;
            let detail = '';
            if (snap.event.type === 'variable_change') {
              headline = `${snap.event.name} = ${snap.event.value.repr}`;
              detail = snap.event.previous_value
                ? `was ${snap.event.previous_value.repr}`
                : 'created';
            } else if (snap.event.type === 'call') {
              headline = `call ${snap.event.function}()`;
              const args = Object.entries(snap.event.args)
                .map(([k, v]) => `${k}=${v.repr}`)
                .join(', ');
              detail = args || 'no args';
            } else if (snap.event.type === 'return') {
              headline = `return ${snap.event.return_value.repr}`;
              detail = `from ${snap.event.function}()`;
            } else if (snap.event.type === 'output') {
              headline = snap.event.text.trim() || '(newline)';
              detail = snap.event.stream;
            } else if (snap.event.type === 'exception') {
              headline = snap.event.exception_type;
              detail = snap.event.message;
            } else if (snap.event.type === 'complete') {
              headline = `Finished: ${snap.event.status}`;
              detail = `${snap.event.duration_ms.toFixed(1)} ms`;
            }

            return (
              <button
                key={`tl-${snap.event.seq}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSeek(realIdx);
                }}
                className={`tl3d-card${offset === 0 ? ' tl3d-card--active' : ''}`}
                style={{
                  transform: `translate(-50%, -50%) translate3d(${tx}px, ${absOff * 6}px, ${tz}px) rotateY(${ry}deg) scale(${scale})`,
                  opacity,
                  borderColor: offset === 0 ? accent.stroke : undefined,
                  zIndex: 20 - absOff,
                }}
              >
                <div className="tl3d-card-head">
                  <span className="mono tl3d-step-num">#{realIdx + 1}</span>
                  <span className={accent.badge}>{accent.label}</span>
                </div>
                <div className="mono tl3d-line-meta">
                  {snap.activeLine ? `L${snap.activeLine}` : '—'} ·{' '}
                  {snap.activeFunction ?? 'module'} · D{snap.frames.length}
                </div>
                <div className="mono tl3d-headline">{headline.slice(0, 44)}</div>
                {detail ? (
                  <div className="mono tl3d-detail">{detail.slice(0, 48)}</div>
                ) : lineText && snap.event.type !== 'line' ? (
                  <div className="mono tl3d-detail">{lineText.slice(0, 48)}</div>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Live readout of current step variables */}
      <div className="tl3d-hud mono">
        <span>
          Step {clamped + 1}/{snapshots.length}
          {activeSnap.activeLine ? ` · Line ${activeSnap.activeLine}` : ''}
        </span>
        <span>
          {activeSnap.frames.length > 0
            ? Object.entries(activeSnap.frames[activeSnap.frames.length - 1].locals)
                .slice(0, 5)
                .map(([k, v]) => `${k}=${v.value.repr}`)
                .join('  ·  ') || 'no locals yet'
            : 'all frames exited'}
        </span>
      </div>
    </section>
  );
}
