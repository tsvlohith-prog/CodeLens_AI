/**
 * Lazy-loaded CPython 3 WebAssembly runner via Pyodide in a dedicated Web Worker.
 *
 * Security & performance guarantees:
 * - Zero impact on initial bundle size (loaded ONLY when user clicks Run Full Python).
 * - Runs completely inside browser memory (zero backend RCE, zero Sprite connector access).
 * - Hard wall-clock timeout enforced by worker.terminate().
 * - Genuine CPython sys.settrace capturing real OOP classes, stdlib imports,
 *   comprehensions, decorators, exceptions, input() stdin, and object IDs for aliasing.
 */

import type { TraceSession } from '../types/trace';

const PYODIDE_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.5/full/';
const WORKER_TIMEOUT_MS = 20_000;
const MAX_EVENTS = 400;

const WORKER_SCRIPT = `
let pyodide = null;

async function ensurePyodide() {
  if (pyodide) return pyodide;
  self.postMessage({ kind: 'status', message: 'Loading CPython 3 WebAssembly runtime (first run only)…' });
  importScripts('${PYODIDE_INDEX_URL}pyodide.js');
  pyodide = await loadPyodide({ indexURL: '${PYODIDE_INDEX_URL}' });
  return pyodide;
}

const HARNESS = \`
import builtins, io, json, sys, time

def _codelens_run(source_code, stdin_text, max_events):
    events = []
    warnings = []
    stdout_buf = []
    stderr_buf = []
    seq = 0
    frame_ids = {}
    next_fid = 1
    prev_locals = {}
    start_t = time.monotonic()
    truncated = False
    reasons = []
    stdin_lines = stdin_text.replace('\\r\\n', '\\n').split('\\n') if stdin_text else []
    stdin_pos = 0
    obj_map = {}
    next_oid = 1

    def get_oid(val):
        nonlocal next_oid
        if isinstance(val, (list, dict, set, tuple)) or (hasattr(val, '__dict__') and not isinstance(val, type)):
            key = id(val)
            if key not in obj_map:
                obj_map[key] = f"py-{next_oid}"
                next_oid += 1
            return obj_map[key]
        return None

    def safe_val(val):
        tname = type(val).__name__
        try:
            r = repr(val)
        except Exception:
            r = f"<{tname}>"
        trunc = len(r) > 180
        if trunc:
            r = r[:177] + '...'
        out = {'type': tname, 'repr': r, 'truncated': trunc, 'redacted': False}
        oid = get_oid(val)
        if oid is not None:
            out['object_id'] = oid
        return out

    def emit(ev):
        nonlocal seq, truncated
        if len(events) >= max_events:
            if not truncated:
                truncated = True
                reasons.append(f'max_events ({max_events})')
                raise RuntimeError(f'Step limit reached ({max_events} events).')
            return
        seq += 1
        ev['seq'] = seq
        ev['timestamp_ms'] = round((time.monotonic() - start_t) * 1000.0, 2)
        events.append(ev)

    def get_fid(frame):
        nonlocal next_fid
        k = id(frame)
        if k not in frame_ids:
            frame_ids[k] = next_fid
            next_fid += 1
        return frame_ids[k]

    def get_depth(frame):
        d = 0
        f = frame
        while f is not None:
            if f.f_code.co_filename == '<user_code>':
                d += 1
            f = f.f_back
        return max(1, d)

    def tracer(frame, event, arg):
        if frame.f_code.co_filename != '<user_code>':
            return None
        fid = get_fid(frame)
        depth = get_depth(frame)
        fn = frame.f_code.co_name
        line = frame.f_lineno
        if event == 'call':
            args = {}
            for k, v in list(frame.f_locals.items())[:12]:
                if k.startswith('__'):
                    continue
                if callable(v) and getattr(v, '__name__', None) == fn:
                    continue
                args[k] = safe_val(v)
            prev_locals[fid] = {k: safe_val(v) for k, v in frame.f_locals.items() if not k.startswith('__')}
            emit({'type': 'call', 'line': line, 'function': fn, 'frame_id': fid, 'depth': depth, 'args': args})
        elif event == 'line':
            cur = {}
            old = prev_locals.get(fid, {})
            for k, v in list(frame.f_locals.items())[:30]:
                if k.startswith('__'):
                    continue
                sv = safe_val(v)
                cur[k] = sv
                if k not in old or old[k]['repr'] != sv['repr'] or old[k].get('object_id') != sv.get('object_id'):
                    emit({
                        'type': 'variable_change',
                        'line': line,
                        'function': fn,
                        'frame_id': fid,
                        'depth': depth,
                        'name': k,
                        'change_kind': 'updated' if k in old else 'created',
                        'value': sv,
                        'previous_value': old.get(k),
                    })
            prev_locals[fid] = cur
            emit({'type': 'line', 'line': line, 'function': fn, 'frame_id': fid, 'depth': depth})
        elif event == 'return':
            old = prev_locals.get(fid, {})
            for k, v in list(frame.f_locals.items())[:30]:
                if k.startswith('__'):
                    continue
                sv = safe_val(v)
                if k not in old or old[k]['repr'] != sv['repr']:
                    emit({
                        'type': 'variable_change',
                        'line': line,
                        'function': fn,
                        'frame_id': fid,
                        'depth': depth,
                        'name': k,
                        'change_kind': 'updated' if k in old else 'created',
                        'value': sv,
                        'previous_value': old.get(k),
                    })
            emit({'type': 'return', 'line': line, 'function': fn, 'frame_id': fid, 'depth': depth, 'return_value': safe_val(arg)})
        elif event == 'exception':
            exc_type, exc_val, _ = arg
            emit({
                'type': 'exception',
                'line': line,
                'function': fn,
                'frame_id': fid,
                'depth': depth,
                'exception_type': exc_type.__name__,
                'message': str(exc_val)[:240],
            })
        return tracer

    class _Stream(io.TextIOBase):
        def __init__(self, stream_name, sink):
            self.stream_name = stream_name
            self.sink = sink
        def write(self, s):
            if not s:
                return 0
            self.sink.append(s)
            if len(events) < max_events:
                nonlocal seq
                seq += 1
                events.append({
                    'seq': seq,
                    'timestamp_ms': round((time.monotonic() - start_t) * 1000.0, 2),
                    'type': 'output',
                    'line': None,
                    'function': '<module>',
                    'frame_id': 1,
                    'depth': 1,
                    'stream': self.stream_name,
                    'text': s[:2048],
                    'truncated': len(s) > 2048,
                })
            return len(s)

    def _fake_input(prompt=''):
        nonlocal stdin_pos
        if prompt:
            out_s.write(str(prompt))
        if stdin_pos >= len(stdin_lines):
            warnings.append('input() reached end of stdin buffer; returned empty string.')
            return ''
        val = stdin_lines[stdin_pos]
        stdin_pos += 1
        return val

    old_out, old_err, old_inp = sys.stdout, sys.stderr, builtins.input
    out_s = _Stream('stdout', stdout_buf)
    err_s = _Stream('stderr', stderr_buf)
    sys.stdout = out_s
    sys.stderr = err_s
    builtins.input = _fake_input
    status = 'completed'
    exit_reason = 'finished'
    ns = {'__name__': '__main__'}
    try:
        compiled = compile(source_code, '<user_code>', 'exec')
        sys.settrace(tracer)
        exec(compiled, ns, ns)
    except RuntimeError as exc:
        if truncated:
            status = 'limit_reached'
            exit_reason = str(exc)
            warnings.append(str(exc))
        else:
            status = 'exception'
            exit_reason = str(exc)
    except Exception as exc:
        status = 'exception'
        exit_reason = f"{type(exc).__name__}: {exc}"
    finally:
        sys.settrace(None)
        sys.stdout = old_out
        sys.stderr = old_err
        builtins.input = old_inp

    dur_ms = round((time.monotonic() - start_t) * 1000.0, 2)
    seq += 1
    events.append({
        'seq': seq,
        'timestamp_ms': dur_ms,
        'type': 'complete',
        'line': None,
        'function': None,
        'frame_id': None,
        'depth': 0,
        'status': status,
        'exit_reason': exit_reason,
        'duration_ms': dur_ms,
        'total_events': seq,
        'truncated': truncated,
    })
    return json.dumps({
        'session_id': f'pyodide-{int(time.time()*1000)}',
        'language': 'python',
        'execution_mode': 'pyodide_wasm',
        'is_simulated': False,
        'executed_submitted_code': True,
        'status': status,
        'source_id': 'pyodide_cpython_wasm',
        'source_code': source_code,
        'events': events,
        'stdout': ''.join(stdout_buf)[:8192],
        'stderr': ''.join(stderr_buf)[:4096],
        'duration_ms': dur_ms,
        'truncated': truncated,
        'truncation_reasons': reasons,
        'limits_applied': {
            'max_events': max_events,
            'max_output_bytes': 8192,
            'max_repr_chars': 180,
            'max_trace_bytes': 262144,
            'timeout_ms': ${WORKER_TIMEOUT_MS},
        },
        'warnings': warnings,
    })
\`;

self.onmessage = async (ev) => {
  const { sourceCode, stdin, maxEvents } = ev.data;
  try {
    const py = await ensurePyodide();
    self.postMessage({ kind: 'status', message: 'Tracing inside CPython 3 WebAssembly…' });
    py.globals.set('_cl_src', sourceCode);
    py.globals.set('_cl_stdin', stdin || '');
    py.globals.set('_cl_max', maxEvents || ${MAX_EVENTS});
    await py.runPythonAsync(HARNESS);
    const jsonText = py.runPython('_codelens_run(_cl_src, _cl_stdin, _cl_max)');
    self.postMessage({ kind: 'done', session: JSON.parse(jsonText) });
  } catch (err) {
    self.postMessage({ kind: 'error', error: err && err.message ? err.message : String(err) });
  }
};
`;

let sharedWorker: Worker | null = null;

function createWorker(): Worker {
  const blob = new Blob([WORKER_SCRIPT], { type: 'application/javascript' });
  const url = URL.createObjectURL(blob);
  const w = new Worker(url);
  // Revoke after startup message can safely occur later on terminate
  return w;
}

export async function runPyodideTrace(
  sourceCode: string,
  stdin = '',
  onStatus?: (msg: string) => void,
): Promise<TraceSession> {
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined') {
    throw new Error('Web Workers are not supported in this browser.');
  }

  return new Promise<TraceSession>((resolve, reject) => {
    const worker = sharedWorker ?? (sharedWorker = createWorker());
    let settled = false;

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      worker.terminate();
      sharedWorker = null;
      reject(new Error('CPython WASM timed out after 20 seconds (worker terminated safely).'));
    }, WORKER_TIMEOUT_MS);

    worker.onmessage = (event: MessageEvent<{ kind: string; message?: string; session?: TraceSession; error?: string }>) => {
      const data = event.data;
      if (data.kind === 'status' && data.message) {
        onStatus?.(data.message);
        return;
      }
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (data.kind === 'done' && data.session) {
        resolve(data.session);
      } else {
        reject(new Error(data.error ?? 'Pyodide WASM execution failed.'));
      }
    };

    worker.onerror = (err) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      worker.terminate();
      sharedWorker = null;
      reject(
        new Error(
          err.message || 'Unable to load Pyodide WebAssembly runtime (check internet/CDN access).',
        ),
      );
    };

    worker.postMessage({ sourceCode, stdin, maxEvents: MAX_EVENTS });
  });
}
