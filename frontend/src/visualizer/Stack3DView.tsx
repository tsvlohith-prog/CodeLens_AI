/**
 * GPU-composited CSS 3D Interactive Call-Stack Tower (zero WebGL bloat).
 *
 * Features:
 * - Drag to orbit (pitch/yaw), zoom controls, and instant reset camera.
 * - Floating translucent stack frame slabs stacked in 3D space along Z/Y axes.
 * - Smooth spring transitions on push/pop + active cyan glow + exception highlight.
 * - Accessible fallback & honors prefers-reduced-motion.
 */

import { useRef, useState, type PointerEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import type { StepSnapshot } from './traceState';

interface Stack3DViewProps {
  snapshot: StepSnapshot | null;
}

export function Stack3DView({ snapshot }: Stack3DViewProps) {
  const [rotX, setRotX] = useState(52);
  const [rotZ, setRotZ] = useState(-28);
  const [zoom, setZoom] = useState(1);
  const dragRef = useRef<{ x: number; y: number; rx: number; rz: number } | null>(null);

  if (!snapshot || snapshot.frames.length === 0) {
    return (
      <EmptyState
        compact
        badge="3D Call Stack"
        title="No active stack frames to project"
        description="Trace a recursive or multi-function program and step into a function call to explore the interactive 3D stack tower."
      />
    );
  }

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    dragRef.current = { x: e.clientX, y: e.clientY, rx: rotX, rz: rotZ };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = dragRef.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    setRotZ(Math.max(-75, Math.min(75, start.rz + dx * 0.45)));
    setRotX(Math.max(15, Math.min(75, start.rx - dy * 0.35)));
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const resetCamera = () => {
    setRotX(52);
    setRotZ(-28);
    setZoom(1);
  };

  const frames = snapshot.frames;

  return (
    <div className="stack3d-shell">
      <div className="stack3d-controls">
        <span className="subtle-text">Drag to orbit · {frames.length} active layers</span>
        <div className="toolbar-group">
          <button
            type="button"
            className="btn btn--sm btn--ghost"
            onClick={() => setZoom((z) => Math.max(0.7, Number((z - 0.15).toFixed(2))))}
          >
            −
          </button>
          <button
            type="button"
            className="btn btn--sm btn--ghost"
            onClick={() => setZoom((z) => Math.min(1.4, Number((z + 0.15).toFixed(2))))}
          >
            +
          </button>
          <button type="button" className="btn btn--sm" onClick={resetCamera}>
            Reset 3D
          </button>
        </div>
      </div>

      <div
        className="stack3d-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        role="img"
        aria-label={`Interactive 3D call stack tower with ${frames.length} frames`}
      >
        <div
          className="stack3d-scene"
          style={{
            transform: `scale(${zoom}) rotateX(${rotX}deg) rotateZ(${rotZ}deg)`,
          }}
        >
          <div className="stack3d-grid-floor" aria-hidden="true" />
          {frames.map((frame, idx) => {
            const isTop = idx === frames.length - 1;
            const zOffset = idx * 32;
            const args = Object.entries(frame.args).filter(
              ([k, v]) => !(k === frame.functionName && v.repr === '<function omitted>'),
            );
            const localCount = Object.keys(frame.locals).length;
            return (
              <div
                key={`${frame.frameId}-${frame.depth}`}
                className={[
                  'stack3d-slab',
                  isTop ? 'stack3d-slab--active' : '',
                  frame.hasException ? 'stack3d-slab--error' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  transform: `translateZ(${zOffset}px)`,
                }}
              >
                <div className="stack3d-slab-head">
                  <span className="mono stack3d-fn">{frame.functionName}()</span>
                  <span className={isTop ? 'pill pill--cyan' : 'pill'}>
                    D{frame.depth}
                  </span>
                </div>
                <div className="mono stack3d-meta">
                  L{frame.currentLine ?? frame.entryLine ?? '—'} · {localCount} vars
                </div>
                {args.length > 0 ? (
                  <div className="stack3d-args mono">
                    {args.slice(0, 3).map(([k, v]) => `${k}=${v.repr}`).join(', ')}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
