/**
 * Safe, zero-eval, browser-local step tracer for Python, JavaScript, TypeScript,
 * Java, C, and C++.
 *
 * Security guarantees:
 * - Pure TypeScript recursive-descent parser & bounded interpreter.
 * - Never executes dynamic JS code strings, WebAssembly, or network execution.
 * - Never sends arbitrary editor code to the backend or connector-enabled Sprite.
 * - Hard-capped on step count, call depth, loop iterations, and output bytes.
 * - Emits standard TraceSession events compatible with the Phase 4 visualizer.
 */

import type {
  SafeValue,
  TraceEvent,
  TraceLanguage,
  TraceSession,
} from '../types/trace';

const MAX_STEPS = 350;
const MAX_CALL_DEPTH = 24;
const MAX_LOOP_ITERS = 150;
const MAX_OUTPUT_CHARS = 8192;
const MAX_REPR_CHARS = 180;

export interface LiveTraceResult {
  session: TraceSession;
  warnings: string[];
}

export interface VariableOverride {
  atSeq: number;
  name: string;
  valueExpr: string;
}

export interface LiveTraceOptions {
  stdin?: string;
  variableOverrides?: VariableOverride[];
}

/**
 * Safely parses a user-entered override literal without dynamic code execution.
 * Supports int/float, bool (true/True/false/False), null/None, quoted strings,
 * JSON-style arrays `[1, 2, 3]` and objects `{"a": 1}`.
 */
export function parseSafeOverrideValue(raw: string): unknown {
  const s = raw.trim();
  if (s === '' || s === 'null' || s === 'None' || s === 'undefined') return null;
  if (s === 'true' || s === 'True') return true;
  if (s === 'false' || s === 'False') return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return unescapeString(s.slice(1, -1));
  }
  if (s.startsWith('[') || s.startsWith('{')) {
    try {
      // Normalize single-quoted Python list/dict literals & booleans safely for JSON.parse
      const normalized = s
        .replace(/'/g, '"')
        .replace(/\bTrue\b/g, 'true')
        .replace(/\bFalse\b/g, 'false')
        .replace(/\bNone\b/g, 'null');
      return JSON.parse(normalized);
    } catch {
      return s;
    }
  }
  return s;
}

class TraceLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TraceLimitError';
  }
}

class ReturnSignal {
  value: unknown;
  constructor(value: unknown) {
    this.value = value;
  }
}

class BreakSignal {}
class ContinueSignal {}

function formatValue(
  val: unknown,
  getObjectId?: (obj: object) => string,
): SafeValue {
  let type = 'object';
  let repr = '';
  let objectId: string | undefined;
  if (val === null || val === undefined) {
    type = 'NoneType';
    repr = 'None';
  } else if (typeof val === 'boolean') {
    type = 'bool';
    repr = val ? 'True' : 'False';
  } else if (typeof val === 'number') {
    type = Number.isInteger(val) ? 'int' : 'float';
    repr = Number.isFinite(val) ? String(val) : String(val);
  } else if (typeof val === 'string') {
    type = 'str';
    repr = `'${val.replace(/'/g, "\\'")}'`;
  } else if (Array.isArray(val)) {
    type = 'list';
    if (getObjectId) objectId = getObjectId(val);
    repr = `[${val.slice(0, 20).map((item) => formatValue(item).repr).join(', ')}${val.length > 20 ? ', ...' : ''}]`;
  } else if (typeof val === 'object') {
    type = 'dict';
    if (getObjectId) objectId = getObjectId(val as object);
    const entries = Object.entries(val as Record<string, unknown>);
    repr = `{${entries.slice(0, 12).map(([k, v]) => `'${k}': ${formatValue(v).repr}`).join(', ')}${entries.length > 12 ? ', ...' : ''}}`;
  } else if (typeof val === 'function') {
    type = 'function';
    repr = '<function>';
  }
  const truncated = repr.length > MAX_REPR_CHARS;
  if (truncated) {
    repr = `${repr.slice(0, MAX_REPR_CHARS - 3)}...`;
  }
  const out: SafeValue = { type, repr, truncated, redacted: false };
  if (objectId) out.object_id = objectId;
  return out;
}

class TraceRecorder {
  events: TraceEvent[] = [];
  warnings: string[] = [];
  stdout = '';
  stderr = '';
  truncated = false;
  truncationReasons: string[] = [];
  private seq = 0;
  private startMs = Date.now();
  private steps = 0;
  private nextFrameId = 1;
  private frames: Array<{ id: number; name: string; locals: Map<string, unknown> }> = [];
  private stdinLines: string[];
  private stdinPos = 0;
  private objectIds = new WeakMap<object, string>();
  private nextObjId = 1;
  private overrides: Array<VariableOverride & { applied: boolean }>;
  private applyingOverride = false;

  constructor(stdinText = '', variableOverrides: VariableOverride[] = []) {
    this.stdinLines = stdinText ? stdinText.replace(/\r\n/g, '\n').split('\n') : [];
    this.overrides = [...variableOverrides]
      .sort((a, b) => a.atSeq - b.atSeq)
      .map((o) => ({ ...o, applied: false }));
  }

  getObjectId(obj: object): string {
    const existing = this.objectIds.get(obj);
    if (existing) return existing;
    const assigned = `obj-${this.nextObjId++}`;
    this.objectIds.set(obj, assigned);
    return assigned;
  }

  fmt(val: unknown): SafeValue {
    return formatValue(val, (o) => this.getObjectId(o));
  }

  readStdinLine(): string {
    if (this.stdinPos >= this.stdinLines.length) {
      this.warnings.push('stdin reached EOF; returned empty string.');
      return '';
    }
    const line = this.stdinLines[this.stdinPos++];
    return line;
  }

  get depth(): number {
    return this.frames.length;
  }

  get currentFrame() {
    return this.frames[this.frames.length - 1] ?? null;
  }

  private ts(): number {
    return Math.max(0.1, Date.now() - this.startMs + this.seq * 0.1);
  }

  private pushEvent(ev: TraceEvent): void {
    this.steps += 1;
    if (this.steps > MAX_STEPS) {
      this.truncated = true;
      this.truncationReasons.push(`max_events (${MAX_STEPS})`);
      throw new TraceLimitError(`Step limit reached (${MAX_STEPS} events).`);
    }
    this.events.push(ev);
    if (!this.applyingOverride && this.overrides.length > 0 && ev.type !== 'complete') {
      this.applyDueOverrides(ev.line);
    }
  }

  private applyDueOverrides(lineNo: number | null): void {
    this.applyingOverride = true;
    try {
      for (const ov of this.overrides) {
        if (ov.applied || this.seq < ov.atSeq) continue;
        // Find target variable in innermost active frame first
        let target: { id: number; name: string; locals: Map<string, unknown> } | null = null;
        for (let i = this.frames.length - 1; i >= 0; i -= 1) {
          if (this.frames[i].locals.has(ov.name)) {
            target = this.frames[i];
            break;
          }
        }
        if (!target && this.frames.length > 0) {
          target = this.frames[this.frames.length - 1];
        }
        if (!target) continue;
        ov.applied = true;
        const nextVal = parseSafeOverrideValue(ov.valueExpr);
        const existed = target.locals.has(ov.name);
        const prev = existed ? this.fmt(target.locals.get(ov.name)) : null;
        target.locals.set(ov.name, nextVal);
        const nextFormatted = this.fmt(nextVal);
        this.seq += 1;
        this.events.push({
          seq: this.seq,
          timestamp_ms: this.ts(),
          type: 'variable_change',
          line: lineNo,
          function: target.name,
          frame_id: target.id,
          depth: this.frames.indexOf(target) + 1,
          name: ov.name,
          change_kind: existed ? 'updated' : 'created',
          value: nextFormatted,
          previous_value: prev,
        });
        this.warnings.push(
          `Variable override applied at step ${this.seq}: ${ov.name} = ${nextFormatted.repr} (following lines recomputed).`,
        );
      }
    } finally {
      this.applyingOverride = false;
    }
  }

  enterFrame(name: string, line: number, args: Record<string, unknown>): { id: number; name: string; locals: Map<string, unknown> } {
    if (this.frames.length >= MAX_CALL_DEPTH) {
      this.truncated = true;
      this.truncationReasons.push(`max_call_depth (${MAX_CALL_DEPTH})`);
      throw new TraceLimitError(`Call stack depth limit reached (${MAX_CALL_DEPTH}).`);
    }
    const frame = {
      id: this.nextFrameId++,
      name,
      locals: new Map<string, unknown>(Object.entries(args)),
    };
    this.frames.push(frame);
    const formattedArgs: Record<string, SafeValue> = {};
    for (const [k, v] of Object.entries(args)) {
      formattedArgs[k] = this.fmt(v);
    }
    this.seq += 1;
    this.pushEvent({
      seq: this.seq,
      timestamp_ms: this.ts(),
      type: 'call',
      line,
      function: name,
      frame_id: frame.id,
      depth: this.frames.length,
      args: formattedArgs,
    });
    return frame;
  }

  exitFrame(line: number, returnValue: unknown): void {
    const frame = this.frames.pop();
    if (!frame) return;
    this.seq += 1;
    this.pushEvent({
      seq: this.seq,
      timestamp_ms: this.ts(),
      type: 'return',
      line,
      function: frame.name,
      frame_id: frame.id,
      depth: this.frames.length + 1,
      return_value: this.fmt(returnValue),
    });
  }

  line(lineNo: number): void {
    const frame = this.currentFrame;
    this.seq += 1;
    this.pushEvent({
      seq: this.seq,
      timestamp_ms: this.ts(),
      type: 'line',
      line: lineNo,
      function: frame?.name ?? '<module>',
      frame_id: frame?.id ?? 1,
      depth: this.frames.length || 1,
    });
  }

  setVar(name: string, val: unknown, lineNo: number, forceLocal = false): void {
    const frame = this.currentFrame;
    if (!frame) return;
    let target = frame;
    if (!forceLocal && !frame.locals.has(name) && this.frames.length > 1) {
      // Allow writing to module-level variable if it already exists there (Python/JS global style)
      for (let i = 0; i < this.frames.length - 1; i += 1) {
        if (this.frames[i].locals.has(name)) {
          target = this.frames[i];
          break;
        }
      }
    }
    const existed = target.locals.has(name);
    const prev = existed ? this.fmt(target.locals.get(name)) : null;
    target.locals.set(name, val);
    this.seq += 1;
    this.pushEvent({
      seq: this.seq,
      timestamp_ms: this.ts(),
      type: 'variable_change',
      line: lineNo,
      function: target.name,
      frame_id: target.id,
      depth: this.frames.indexOf(target) + 1,
      name,
      change_kind: existed ? 'updated' : 'created',
      value: this.fmt(val),
      previous_value: prev,
    });
  }

  getVar(name: string): { found: boolean; value: unknown } {
    for (let i = this.frames.length - 1; i >= 0; i -= 1) {
      if (this.frames[i].locals.has(name)) {
        return { found: true, value: this.frames[i].locals.get(name) };
      }
    }
    return { found: false, value: undefined };
  }

  output(text: string, lineNo: number, stream: 'stdout' | 'stderr' = 'stdout'): void {
    let chunk = text;
    let trunc = false;
    const current = stream === 'stdout' ? this.stdout : this.stderr;
    if (current.length + chunk.length > MAX_OUTPUT_CHARS) {
      chunk = chunk.slice(0, Math.max(0, MAX_OUTPUT_CHARS - current.length));
      trunc = true;
      this.truncated = true;
      if (!this.truncationReasons.includes('max_output_bytes')) {
        this.truncationReasons.push('max_output_bytes');
      }
    }
    if (stream === 'stdout') {
      this.stdout += chunk;
    } else {
      this.stderr += chunk;
    }
    const frame = this.currentFrame;
    this.seq += 1;
    this.pushEvent({
      seq: this.seq,
      timestamp_ms: this.ts(),
      type: 'output',
      line: lineNo,
      function: frame?.name ?? '<module>',
      frame_id: frame?.id ?? 1,
      depth: this.frames.length || 1,
      stream,
      text: chunk,
      truncated: trunc,
    });
  }

  exception(type: string, message: string, lineNo: number | null): void {
    const frame = this.currentFrame;
    this.seq += 1;
    try {
      this.events.push({
        seq: this.seq,
        timestamp_ms: this.ts(),
        type: 'exception',
        line: lineNo,
        function: frame?.name ?? '<module>',
        frame_id: frame?.id ?? 1,
        depth: this.frames.length || 1,
        exception_type: type,
        message,
      });
    } catch {
      // Ignore overflow during exception recording
    }
  }

  finalize(
    language: TraceLanguage,
    sourceCode: string,
    status: TraceSession['status'],
    exitReason: string,
  ): TraceSession {
    const durationMs = Math.max(0.1, Date.now() - this.startMs);
    this.seq += 1;
    this.events.push({
      seq: this.seq,
      timestamp_ms: durationMs,
      type: 'complete',
      line: null,
      function: null,
      frame_id: null,
      depth: 0,
      status,
      exit_reason: exitReason,
      duration_ms: durationMs,
      total_events: this.seq,
      truncated: this.truncated,
    });
    return {
      session_id: `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      language,
      execution_mode: 'browser_local',
      is_simulated: false,
      executed_submitted_code: true,
      status,
      source_id: `browser_${language}`,
      source_code: sourceCode,
      events: this.events,
      stdout: this.stdout,
      stderr: this.stderr,
      duration_ms: durationMs,
      truncated: this.truncated,
      truncation_reasons: this.truncationReasons,
      limits_applied: {
        max_events: MAX_STEPS,
        max_output_bytes: MAX_OUTPUT_CHARS,
        max_repr_chars: MAX_REPR_CHARS,
        max_trace_bytes: 262144,
        timeout_ms: 2000,
      },
      warnings: this.warnings,
    };
  }
}

/* ============================================================================
 * Shared safe expression helpers
 * ============================================================================ */

function toBool(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') {
    return false;
  }
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  return true;
}

function splitTopLevel(src: string, sep: string): string[] {
  const out: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let quote: string | null = null;
  let esc = false;
  let start = 0;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (esc) {
        esc = false;
      } else if (ch === '\\') {
        esc = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    } else if (ch === '(') {
      depthParen += 1;
    } else if (ch === ')') {
      depthParen = Math.max(0, depthParen - 1);
    } else if (ch === '[') {
      depthBracket += 1;
    } else if (ch === ']') {
      depthBracket = Math.max(0, depthBracket - 1);
    } else if (ch === '{') {
      depthBrace += 1;
    } else if (ch === '}') {
      depthBrace = Math.max(0, depthBrace - 1);
    } else if (
      depthParen === 0 &&
      depthBracket === 0 &&
      depthBrace === 0 &&
      src.slice(i, i + sep.length) === sep
    ) {
      out.push(src.slice(start, i));
      start = i + sep.length;
      i += sep.length - 1;
    }
  }
  out.push(src.slice(start));
  return out;
}

function unescapeString(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\t/g, '\t')
    .replace(/\\r/g, '\r')
    .replace(/\\"/g, '"')
    .replace(/\\'/g, "'")
    .replace(/\\\\/g, '\\');
}

function findMatchingClose(src: string, openIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  let quote: string | null = null;
  let esc = false;
  for (let i = openIdx; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === openCh) depth += 1;
    else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function stripTrailingComment(line: string, hashComment: boolean): string {
  let quote: string | null = null;
  let esc = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    } else if (hashComment && ch === '#') {
      return line.slice(0, i);
    } else if (!hashComment && ch === '/' && line[i + 1] === '/') {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitAtTopOperator(expr: string, ops: string[]): { left: string; op: string; right: string } | null {
  let dp = 0;
  let db = 0;
  let dc = 0;
  let quote: string | null = null;
  let esc = false;
  for (let i = expr.length - 1; i >= 0; i -= 1) {
    const ch = expr[i];
    if (quote) {
      if (ch === quote && expr[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      // Rough right-to-left quote scan (fine for single-line expressions)
      if (!esc) {
        quote = ch;
        continue;
      }
    }
    if (ch === ')') dp += 1;
    else if (ch === '(') dp -= 1;
    else if (ch === ']') db += 1;
    else if (ch === '[') db -= 1;
    else if (ch === '}') dc += 1;
    else if (ch === '{') dc -= 1;
    if (dp !== 0 || db !== 0 || dc !== 0) continue;

    for (const op of ops) {
      const start = i - op.length + 1;
      if (start < 0) continue;
      if (expr.slice(start, i + 1) !== op) continue;
      const before = expr[start - 1] ?? ' ';
      const after = expr[i + 1] ?? ' ';
      // Word operators require whitespace/boundary around them
      if (/^[a-z]/.test(op)) {
        if (/[A-Za-z0-9_]/.test(before) || /[A-Za-z0-9_]/.test(after)) continue;
      } else {
        // Avoid matching unary +/-, or == inside ===, or = inside ==, !=, <=, >=
        if ((op === '+' || op === '-') && start === 0) continue;
        if ((op === '+' || op === '-') && /[+\-*/%(<>=!,:]/.test(expr.slice(0, start).trim().slice(-1))) continue;
        if (op === '<' && (before === '<' || after === '<' || after === '=')) continue;
        if (op === '>' && (before === '>' || after === '>' || after === '=' || before === '=' || before === '-')) continue;
        if (op === '==' && (before === '=' || before === '!' || after === '=')) continue;
        if (op === '!=' && after === '=') continue;
        if (op === '*' && (before === '*' || after === '*')) continue;
        if (op === '/' && (before === '/' || after === '/')) continue;
      }
      return {
        left: expr.slice(0, start).trim(),
        op,
        right: expr.slice(i + 1).trim(),
      };
    }
  }
  return null;
}

function findTopIndexOfKeyword(expr: string, kw: string): number {
  let dp = 0;
  let db = 0;
  let dc = 0;
  let quote: string | null = null;
  let esc = false;
  for (let i = 0; i <= expr.length - kw.length; i += 1) {
    const ch = expr[i];
    if (quote) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') dp += 1;
    else if (ch === ')') dp -= 1;
    else if (ch === '[') db += 1;
    else if (ch === ']') db -= 1;
    else if (ch === '{') dc += 1;
    else if (ch === '}') dc -= 1;
    if (dp === 0 && db === 0 && dc === 0 && expr.slice(i, i + kw.length) === kw) {
      const before = expr[i - 1] ?? ' ';
      const after = expr[i + kw.length] ?? ' ';
      if (!/[A-Za-z0-9_]/.test(before) && !/[A-Za-z0-9_]/.test(after)) {
        return i;
      }
    }
  }
  return -1;
}

/* ============================================================================
 * Expression evaluator shared by Python and C-family modes
 * ============================================================================ */

interface UserFunction {
  name: string;
  params: Array<{ name: string; defaultExpr?: string }>;
  body: unknown[];
  line: number;
}

function evalBinaryOp(op: string, a: unknown, b: unknown): unknown {
  const na = Number(a);
  const nb = Number(b);
  switch (op) {
    case '+':
      if (typeof a === 'string' || typeof b === 'string') return String(a ?? '') + String(b ?? '');
      if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
      return na + nb;
    case '-':
      return na - nb;
    case '*':
      if (typeof a === 'string' && typeof b === 'number') return a.repeat(Math.max(0, Math.floor(b)));
      if (Array.isArray(a) && typeof b === 'number') {
        const res: unknown[] = [];
        for (let k = 0; k < Math.min(200, Math.floor(b)); k += 1) res.push(...a);
        return res;
      }
      return na * nb;
    case '/':
      if (nb === 0) throw new Error('ZeroDivisionError: division by zero');
      return na / nb;
    case '//':
      if (nb === 0) throw new Error('ZeroDivisionError: integer division by zero');
      return Math.floor(na / nb);
    case '%':
      if (nb === 0) throw new Error('ZeroDivisionError: modulo by zero');
      return na % nb;
    case '**':
      return na ** nb;
    case '==':
    case '===':
      return Array.isArray(a) && Array.isArray(b)
        ? JSON.stringify(a) === JSON.stringify(b)
        : a === b;
    case '!=':
    case '!==':
      return a !== b;
    case '<':
      return na < nb;
    case '<=':
      return na <= nb;
    case '>':
      return na > nb;
    case '>=':
      return na >= nb;
    case 'in':
      if (Array.isArray(b)) return b.includes(a);
      if (typeof b === 'string') return b.includes(String(a));
      if (b && typeof b === 'object') return Object.prototype.hasOwnProperty.call(b, String(a));
      return false;
    case 'not in':
      return !evalBinaryOp('in', a, b);
    default:
      throw new Error(`Unsupported operator '${op}'`);
  }
}

function evalSlice(target: unknown, spec: string, evalOne: (e: string) => unknown): unknown {
  const parts = splitTopLevel(spec, ':').map((p) => p.trim());
  const arr = Array.isArray(target) ? target : typeof target === 'string' ? [...target] : null;
  if (!arr) throw new Error('TypeError: object is not subscriptable');
  const len = arr.length;
  const step = parts[2] ? Number(evalOne(parts[2])) : 1;
  if (!step) throw new Error('ValueError: slice step cannot be zero');
  const norm = (idx: number) => (idx < 0 ? Math.max(0, len + idx) : Math.min(len, idx));
  let res: unknown[] = [];
  if (step > 0) {
    const start = parts[0] ? norm(Number(evalOne(parts[0]))) : 0;
    const stop = parts[1] ? norm(Number(evalOne(parts[1]))) : len;
    for (let i = start; i < stop; i += step) res.push(arr[i]);
  } else {
    const start = parts[0] ? Math.min(len - 1, Number(evalOne(parts[0])) < 0 ? len + Number(evalOne(parts[0])) : Number(evalOne(parts[0]))) : len - 1;
    const stop = parts[1] ? (Number(evalOne(parts[1])) < 0 ? len + Number(evalOne(parts[1])) : Number(evalOne(parts[1]))) : -1;
    for (let i = start; i > stop; i += step) {
      if (i >= 0 && i < len) res.push(arr[i]);
    }
  }
  return typeof target === 'string' ? res.join('') : res;
}

/* ============================================================================
 * Python subset interpreter
 * ============================================================================ */

interface PyStmt {
  indent: number;
  line: number;
  text: string;
  children?: PyStmt[];
}

function parsePyBlock(lines: Array<{ indent: number; line: number; text: string }>, start: number, minIndent: number): { stmts: PyStmt[]; next: number } {
  const stmts: PyStmt[] = [];
  let i = start;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.indent < minIndent) break;
    const stmt: PyStmt = { indent: cur.indent, line: cur.line, text: cur.text };
    i += 1;
    if (cur.text.endsWith(':')) {
      if (i < lines.length && lines[i].indent > cur.indent) {
        const sub = parsePyBlock(lines, i, lines[i].indent);
        stmt.children = sub.stmts;
        i = sub.next;
      } else {
        stmt.children = [];
      }
    }
    stmts.push(stmt);
  }
  return { stmts, next: i };
}

function stripPyTypeHint(param: string): { name: string; defaultExpr?: string } {
  const eqParts = splitTopLevel(param, '=');
  const left = eqParts[0].trim();
  const name = left.split(':')[0].trim();
  return {
    name,
    defaultExpr: eqParts.length > 1 ? eqParts.slice(1).join('=').trim() : undefined,
  };
}

function tracePython(
  sourceCode: string,
  stdinText = '',
  variableOverrides: VariableOverride[] = [],
): LiveTraceResult {
  const rec = new TraceRecorder(stdinText, variableOverrides);
  const funcs = new Map<string, UserFunction>();

  // Prepare logical lines (skip blanks/comments; join simple multi-line brackets not needed for starter scripts)
  const rawLines = sourceCode.replace(/\r\n/g, '\n').split('\n');
  const parsedLines: Array<{ indent: number; line: number; text: string }> = [];
  let inTripleQuote: string | null = null;
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    if (inTripleQuote) {
      if (raw.includes(inTripleQuote)) inTripleQuote = null;
      continue;
    }
    const stripped = stripTrailingComment(raw, true);
    const trimmed = stripped.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
      const q = trimmed.slice(0, 3);
      if (trimmed.indexOf(q, 3) === -1) inTripleQuote = q;
      continue;
    }
    const indent = stripped.match(/^\s*/)?.[0].replace(/\t/g, '    ').length ?? 0;
    parsedLines.push({ indent, line: i + 1, text: trimmed });
  }

  const rootBlock = parsePyBlock(parsedLines, 0, 0).stmts;

  function evalExpr(rawExpr: string, lineNo: number): unknown {
    const expr = rawExpr.trim();
    if (!expr) return null;

    // Outer parentheses stripping
    if (expr.startsWith('(') && findMatchingClose(expr, 0, '(', ')') === expr.length - 1) {
      const inner = expr.slice(1, -1).trim();
      const tupleParts = splitTopLevel(inner, ',');
      if (tupleParts.length > 1) {
        return tupleParts.filter((p) => p.trim() !== '').map((p) => evalExpr(p, lineNo));
      }
      return evalExpr(inner, lineNo);
    }

    // Ternary: a if cond else b
    const ifIdx = findTopIndexOfKeyword(expr, 'if');
    if (ifIdx > 0) {
      const elseIdx = findTopIndexOfKeyword(expr.slice(ifIdx + 2), 'else');
      if (elseIdx >= 0) {
        const truePart = expr.slice(0, ifIdx).trim();
        const condPart = expr.slice(ifIdx + 2, ifIdx + 2 + elseIdx).trim();
        const falsePart = expr.slice(ifIdx + 2 + elseIdx + 4).trim();
        return toBool(evalExpr(condPart, lineNo)) ? evalExpr(truePart, lineNo) : evalExpr(falsePart, lineNo);
      }
    }

    // Boolean operators
    const orSplit = splitAtTopOperator(expr, ['or']);
    if (orSplit) {
      const lv = evalExpr(orSplit.left, lineNo);
      return toBool(lv) ? lv : evalExpr(orSplit.right, lineNo);
    }
    const andSplit = splitAtTopOperator(expr, ['and']);
    if (andSplit) {
      const lv = evalExpr(andSplit.left, lineNo);
      return !toBool(lv) ? lv : evalExpr(andSplit.right, lineNo);
    }
    if (expr.startsWith('not ') && !/[A-Za-z0-9_]/.test(expr[3])) {
      return !toBool(evalExpr(expr.slice(4), lineNo));
    }

    // Comparisons & membership
    const cmpSplit = splitAtTopOperator(expr, ['not in', '==', '!=', '<=', '>=', '<', '>', 'in']);
    if (cmpSplit) {
      return evalBinaryOp(cmpSplit.op, evalExpr(cmpSplit.left, lineNo), evalExpr(cmpSplit.right, lineNo));
    }

    // Additive / multiplicative / power
    const addSplit = splitAtTopOperator(expr, ['+', '-']);
    if (addSplit && addSplit.left.length > 0) {
      return evalBinaryOp(addSplit.op, evalExpr(addSplit.left, lineNo), evalExpr(addSplit.right, lineNo));
    }
    const mulSplit = splitAtTopOperator(expr, ['//', '*', '/', '%']);
    if (mulSplit) {
      return evalBinaryOp(mulSplit.op, evalExpr(mulSplit.left, lineNo), evalExpr(mulSplit.right, lineNo));
    }
    const powSplit = splitAtTopOperator(expr, ['**']);
    if (powSplit) {
      return evalBinaryOp('**', evalExpr(powSplit.left, lineNo), evalExpr(powSplit.right, lineNo));
    }

    // Unary +/-
    if (expr.startsWith('-')) return -Number(evalExpr(expr.slice(1), lineNo));
    if (expr.startsWith('+')) return +Number(evalExpr(expr.slice(1), lineNo));

    // f-string
    if (/^f(["'])/.test(expr) && expr.endsWith(expr[1]) && expr.length >= 3) {
      const body = expr.slice(2, -1);
      return unescapeString(body).replace(/\{([^}]+)\}/g, (_, inner: string) => {
        const val = evalExpr(inner.trim(), lineNo);
        return typeof val === 'string' ? val : val === null ? 'None' : String(val);
      });
    }

    // String literal
    if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'"))) {
      const q = expr[0];
      let closedAt = -1;
      for (let i = 1; i < expr.length; i += 1) {
        if (expr[i] === '\\') i += 1;
        else if (expr[i] === q) {
          closedAt = i;
          break;
        }
      }
      if (closedAt === expr.length - 1) {
        return unescapeString(expr.slice(1, -1));
      }
    }

    // Numeric / bool / None literals
    if (/^\d+(\.\d+)?$/.test(expr)) return Number(expr);
    if (expr === 'True') return true;
    if (expr === 'False') return false;
    if (expr === 'None') return null;

    // List literal or list comprehension `[expr for var in iter (if cond)?]`
    if (expr.startsWith('[') && findMatchingClose(expr, 0, '[', ']') === expr.length - 1) {
      const inner = expr.slice(1, -1).trim();
      if (!inner) return [];
      const compMatch = inner.match(/^(.+?)\s+for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+(.+?)(?:\s+if\s+(.+))?$/);
      if (compMatch) {
        const [, bodyExpr, varName, iterExpr, condExpr] = compMatch;
        const seq = evalExpr(iterExpr, lineNo);
        const items = Array.isArray(seq) ? seq : typeof seq === 'string' ? [...seq] : [];
        const out: unknown[] = [];
        for (const item of items.slice(0, MAX_LOOP_ITERS)) {
          const saved = rec.currentFrame?.locals.has(varName);
          const prevVal = rec.currentFrame?.locals.get(varName);
          rec.currentFrame?.locals.set(varName, item);
          if (!condExpr || toBool(evalExpr(condExpr, lineNo))) {
            out.push(evalExpr(bodyExpr, lineNo));
          }
          if (saved) rec.currentFrame?.locals.set(varName, prevVal);
          else rec.currentFrame?.locals.delete(varName);
        }
        return out;
      }
      return splitTopLevel(inner, ',').filter((p) => p.trim() !== '').map((p) => evalExpr(p, lineNo));
    }

    // Dict literal
    if (expr.startsWith('{') && findMatchingClose(expr, 0, '{', '}') === expr.length - 1) {
      const inner = expr.slice(1, -1).trim();
      const obj: Record<string, unknown> = {};
      if (!inner) return obj;
      for (const pair of splitTopLevel(inner, ',')) {
        if (!pair.trim()) continue;
        const [k, v] = splitTopLevel(pair, ':');
        if (k !== undefined && v !== undefined) {
          obj[String(evalExpr(k, lineNo))] = evalExpr(v, lineNo);
        }
      }
      return obj;
    }

    // Trailing call: fn(...) or obj.method(...)
    if (expr.endsWith(')')) {
      let depth = 0;
      let quote: string | null = null;
      let openIdx = -1;
      for (let i = expr.length - 1; i >= 0; i -= 1) {
        const ch = expr[i];
        if (quote) {
          if (ch === quote && expr[i - 1] !== '\\') quote = null;
          continue;
        }
        if (ch === "'" || ch === '"') {
          quote = ch;
          continue;
        }
        if (ch === ')') depth += 1;
        else if (ch === '(') {
          depth -= 1;
          if (depth === 0) {
            openIdx = i;
            break;
          }
        }
      }
      if (openIdx > 0) {
        const callee = expr.slice(0, openIdx).trim();
        const rawArgs = expr.slice(openIdx + 1, -1).trim();
        const argParts = rawArgs ? splitTopLevel(rawArgs, ',').map((p) => p.trim()).filter(Boolean) : [];
        return evalCall(callee, argParts, lineNo);
      }
    }

    // Indexing / slicing: target[idx]
    if (expr.endsWith(']')) {
      let depth = 0;
      let openIdx = -1;
      for (let i = expr.length - 1; i >= 0; i -= 1) {
        if (expr[i] === ']') depth += 1;
        else if (expr[i] === '[') {
          depth -= 1;
          if (depth === 0) {
            openIdx = i;
            break;
          }
        }
      }
      if (openIdx > 0) {
        const target = evalExpr(expr.slice(0, openIdx), lineNo);
        const idxExpr = expr.slice(openIdx + 1, -1).trim();
        if (idxExpr.includes(':') && splitTopLevel(idxExpr, ':').length >= 2) {
          return evalSlice(target, idxExpr, (e) => evalExpr(e, lineNo));
        }
        const idx = evalExpr(idxExpr, lineNo);
        if (Array.isArray(target)) {
          const n = Number(idx);
          const pos = n < 0 ? target.length + n : n;
          if (pos < 0 || pos >= target.length) throw new Error('IndexError: list index out of range');
          return target[pos];
        }
        if (typeof target === 'string') {
          const n = Number(idx);
          const pos = n < 0 ? target.length + n : n;
          if (pos < 0 || pos >= target.length) throw new Error('IndexError: string index out of range');
          return target[pos];
        }
        if (target && typeof target === 'object') {
          return (target as Record<string, unknown>)[String(idx)];
        }
      }
    }

    // Bare identifier
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(expr)) {
      const lookup = rec.getVar(expr);
      if (lookup.found) return lookup.value;
      if (funcs.has(expr)) return funcs.get(expr);
      throw new Error(`NameError: name '${expr}' is not defined`);
    }

    throw new Error(`Unsupported Python expression: '${expr}'`);
  }

  function evalCall(callee: string, argParts: string[], lineNo: number): unknown {
    // Method calls like arr.append(x)
    const dotIdx = callee.lastIndexOf('.');
    if (dotIdx > 0) {
      const objExpr = callee.slice(0, dotIdx).trim();
      const method = callee.slice(dotIdx + 1).trim();
      const obj = evalExpr(objExpr, lineNo);
      // Lazy built-in handling for map(int|float|str, seq) before evaluating fn name
    if (callee === 'map' && argParts.length === 2) {
      const fnName = argParts[0].trim();
      const seq = evalExpr(argParts[1], lineNo);
      if (Array.isArray(seq)) {
        if (fnName === 'int') return seq.map((x) => parseInt(String(x), 10));
        if (fnName === 'float') return seq.map((x) => Number(x));
        if (fnName === 'str') return seq.map((x) => String(x));
      }
      return [];
    }

    const args = argParts.map((p) => evalExpr(p, lineNo));
      if (Array.isArray(obj)) {
        if (method === 'append') {
          obj.push(args[0]);
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(objExpr)) rec.setVar(objExpr, obj, lineNo);
          return null;
        }
        if (method === 'pop') {
          const popped = args.length > 0 ? obj.splice(Number(args[0]), 1)[0] : obj.pop();
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(objExpr)) rec.setVar(objExpr, obj, lineNo);
          return popped ?? null;
        }
        if (method === 'insert') {
          obj.splice(Number(args[0] ?? 0), 0, args[1]);
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(objExpr)) rec.setVar(objExpr, obj, lineNo);
          return null;
        }
        if (method === 'sort') {
          obj.sort((a, b) => Number(a) - Number(b));
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(objExpr)) rec.setVar(objExpr, obj, lineNo);
          return null;
        }
        if (method === 'reverse') {
          obj.reverse();
          if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(objExpr)) rec.setVar(objExpr, obj, lineNo);
          return null;
        }
      }
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const recObj = obj as Record<string, unknown>;
        if (method === 'keys') return Object.keys(recObj);
        if (method === 'values') return Object.values(recObj);
        if (method === 'items') return Object.entries(recObj);
        if (method === 'get') return Object.prototype.hasOwnProperty.call(recObj, String(args[0])) ? recObj[String(args[0])] : (args[1] ?? null);
      }
      if (typeof obj === 'string') {
        if (method === 'upper') return obj.toUpperCase();
        if (method === 'lower') return obj.toLowerCase();
        if (method === 'strip') return obj.trim();
        if (method === 'split') return obj.split(args[0] !== undefined ? String(args[0]) : /\s+/);
        if (method === 'join' && Array.isArray(args[0])) return args[0].map(String).join(obj);
      }
      throw new Error(`Unsupported method '.${method}()'`);
    }

    // Simple generator expression support for sum(f(x) for x in arr)
    if (callee === 'sum' && argParts.length === 1 && /\s+for\s+/.test(argParts[0])) {
      const m = argParts[0].match(/^(.+?)\s+for\s+([A-Za-z_][A-Za-z0-9_]*)\s+in\s+(.+)$/);
      if (m) {
        const [, bodyExpr, varName, iterExpr] = m;
        const seq = evalExpr(iterExpr, lineNo);
        if (Array.isArray(seq)) {
          let acc = 0;
          for (const item of seq) {
            const saved = rec.getVar(varName);
            rec.currentFrame?.locals.set(varName, item);
            acc += Number(evalExpr(bodyExpr, lineNo));
            if (saved.found) rec.currentFrame?.locals.set(varName, saved.value);
            else rec.currentFrame?.locals.delete(varName);
          }
          return acc;
        }
      }
    }

    // Lazy built-in handling for map(int|float|str, seq) before evaluating fn name
    if (callee === 'map' && argParts.length === 2) {
      const fnName = argParts[0].trim();
      const seq = evalExpr(argParts[1], lineNo);
      if (Array.isArray(seq)) {
        if (fnName === 'int') return seq.map((x) => parseInt(String(x), 10));
        if (fnName === 'float') return seq.map((x) => Number(x));
        if (fnName === 'str') return seq.map((x) => String(x));
      }
      return [];
    }

    const args = argParts.map((p) => evalExpr(p, lineNo));

    switch (callee) {
      case 'print': {
        const text = args.map((v) => (typeof v === 'string' ? v : v === null ? 'None' : typeof v === 'boolean' ? (v ? 'True' : 'False') : formatValue(v).repr)).join(' ');
        rec.output(`${text}\n`, lineNo, 'stdout');
        return null;
      }
      case 'input': {
        if (args[0] !== undefined) rec.output(String(args[0]), lineNo, 'stdout');
        return rec.readStdinLine();
      }
      case 'zip': {
        const arrs = args.filter(Array.isArray) as unknown[][];
        if (arrs.length === 0) return [];
        const minLen = Math.min(...arrs.map((a) => a.length));
        return Array.from({ length: minLen }, (_, idx) => arrs.map((a) => a[idx]));
      }
      case 'len':
        if (Array.isArray(args[0]) || typeof args[0] === 'string') return args[0].length;
        if (args[0] && typeof args[0] === 'object') return Object.keys(args[0] as object).length;
        return 0;
      case 'range': {
        const start = args.length >= 2 ? Number(args[0]) : 0;
        const stop = args.length === 1 ? Number(args[0]) : Number(args[1]);
        const step = args.length >= 3 ? Number(args[2]) : 1;
        const out: number[] = [];
        if (step > 0) for (let k = start; k < stop && out.length < MAX_LOOP_ITERS; k += step) out.push(k);
        else if (step < 0) for (let k = start; k > stop && out.length < MAX_LOOP_ITERS; k += step) out.push(k);
        return out;
      }
      case 'enumerate':
        return Array.isArray(args[0]) ? args[0].map((v, i) => [i, v]) : [];
      case 'sum':
        return Array.isArray(args[0]) ? args[0].reduce((a: number, b) => a + Number(b), 0) : 0;
      case 'min':
        return Math.min(...(args.length === 1 && Array.isArray(args[0]) ? args[0].map(Number) : args.map(Number)));
      case 'max':
        return Math.max(...(args.length === 1 && Array.isArray(args[0]) ? args[0].map(Number) : args.map(Number)));
      case 'abs':
        return Math.abs(Number(args[0]));
      case 'round': {
        const d = args.length > 1 ? Number(args[1]) : 0;
        const p = 10 ** d;
        return Math.round(Number(args[0]) * p) / p;
      }
      case 'int':
        return parseInt(String(args[0]), 10);
      case 'float':
        return Number(args[0]);
      case 'str':
        return args[0] === null ? 'None' : String(args[0]);
      case 'bool':
        return toBool(args[0]);
      case 'list':
        return Array.isArray(args[0]) ? [...args[0]] : typeof args[0] === 'string' ? [...args[0]] : [];
      case 'sorted':
        return Array.isArray(args[0]) ? [...args[0]].sort((a, b) => Number(a) - Number(b)) : [];
      case 'reversed':
        return Array.isArray(args[0]) ? [...args[0]].reverse() : [];
      default:
        break;
    }

    const fn = funcs.get(callee);
    if (!fn) throw new Error(`NameError: function '${callee}' is not defined`);

    const callArgs: Record<string, unknown> = {};
    for (let i = 0; i < fn.params.length; i += 1) {
      const p = fn.params[i];
      if (i < args.length) callArgs[p.name] = args[i];
      else if (p.defaultExpr !== undefined) callArgs[p.name] = evalExpr(p.defaultExpr, lineNo);
      else throw new Error(`TypeError: ${callee}() missing argument '${p.name}'`);
    }

    rec.enterFrame(fn.name, fn.line, callArgs);
    let ret: unknown = null;
    try {
      execBlock(fn.body as PyStmt[]);
    } catch (sig) {
      if (sig instanceof ReturnSignal) ret = sig.value;
      else {
        rec.exitFrame(lineNo, null);
        throw sig;
      }
    }
    rec.exitFrame(lineNo, ret);
    return ret;
  }

  function assignTarget(lhs: string, value: unknown, lineNo: number): void {
    const clean = lhs.trim();
    const parts = splitTopLevel(clean, ',').map((p) => p.trim());
    if (parts.length > 1 && Array.isArray(value)) {
      parts.forEach((part, i) => assignTarget(part, value[i], lineNo));
      return;
    }
    // Indexed assignment: arr[i] = val
    const idxMatch = clean.match(/^([A-Za-z_][A-Za-z0-9_]*)\[(.+)\]$/);
    if (idxMatch) {
      const arrLookup = rec.getVar(idxMatch[1]);
      const idx = evalExpr(idxMatch[2], lineNo);
      if (arrLookup.found && Array.isArray(arrLookup.value)) {
        arrLookup.value[Number(idx)] = value;
        rec.setVar(idxMatch[1], arrLookup.value, lineNo);
        return;
      }
      if (arrLookup.found && arrLookup.value && typeof arrLookup.value === 'object') {
        (arrLookup.value as Record<string, unknown>)[String(idx)] = value;
        rec.setVar(idxMatch[1], arrLookup.value, lineNo);
        return;
      }
    }
    const varName = clean.split(':')[0].trim();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(varName)) {
      rec.setVar(varName, value, lineNo);
    }
  }

  function execBlock(stmts: PyStmt[]): void {
    let i = 0;
    while (i < stmts.length) {
      const stmt = stmts[i];
      const text = stmt.text;

      // Function definition (registered without stepping inside)
      const defMatch = text.match(/^def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\((.*)\)(?:\s*->.*)?\s*:$/);
      if (defMatch) {
        const params = defMatch[2].trim()
          ? splitTopLevel(defMatch[2], ',').map((p) => stripPyTypeHint(p.trim())).filter((p) => p.name)
          : [];
        funcs.set(defMatch[1], { name: defMatch[1], params, body: stmt.children ?? [], line: stmt.line });
        i += 1;
        continue;
      }

      if (text.startsWith('class ')) {
        rec.warnings.push(`Line ${stmt.line}: class definitions are skipped in the lightweight browser subset tracer (use a trusted fixture for full OOP traces).`);
        i += 1;
        continue;
      }

      rec.line(stmt.line);

      if (text === 'pass') {
        i += 1;
        continue;
      }
      if (text === 'break') throw new BreakSignal();
      if (text === 'continue') throw new ContinueSignal();
      if (text === 'return' || text.startsWith('return ')) {
        const retExpr = text.slice(6).trim();
        throw new ReturnSignal(retExpr ? evalExpr(retExpr, stmt.line) : null);
      }

      // if / elif / else chain
      if (text.startsWith('if ') && text.endsWith(':')) {
        let taken = false;
        if (toBool(evalExpr(text.slice(3, -1), stmt.line))) {
          taken = true;
          execBlock(stmt.children ?? []);
        }
        let j = i + 1;
        while (j < stmts.length && (stmts[j].text.startsWith('elif ') || stmts[j].text === 'else:')) {
          const branch = stmts[j];
          if (!taken) {
            if (branch.text === 'else:') {
              rec.line(branch.line);
              taken = true;
              execBlock(branch.children ?? []);
            } else {
              rec.line(branch.line);
              if (toBool(evalExpr(branch.text.slice(5, -1), branch.line))) {
                taken = true;
                execBlock(branch.children ?? []);
              }
            }
          }
          j += 1;
        }
        i = j;
        continue;
      }

      // for loop
      const forMatch = text.match(/^for\s+(.+?)\s+in\s+(.+):$/);
      if (forMatch) {
        const iterVal = evalExpr(forMatch[2], stmt.line);
        const items = Array.isArray(iterVal) ? iterVal : typeof iterVal === 'string' ? [...iterVal] : [];
        let iters = 0;
        for (const item of items) {
          iters += 1;
          if (iters > MAX_LOOP_ITERS) {
            throw new TraceLimitError(`Loop iteration cap reached (${MAX_LOOP_ITERS}).`);
          }
          assignTarget(forMatch[1], item, stmt.line);
          try {
            execBlock(stmt.children ?? []);
          } catch (sig) {
            if (sig instanceof BreakSignal) break;
            if (sig instanceof ContinueSignal) continue;
            throw sig;
          }
        }
        i += 1;
        continue;
      }

      // while loop
      if (text.startsWith('while ') && text.endsWith(':')) {
        const condExpr = text.slice(6, -1);
        let iters = 0;
        while (toBool(evalExpr(condExpr, stmt.line))) {
          iters += 1;
          if (iters > MAX_LOOP_ITERS) {
            throw new TraceLimitError(`Loop iteration cap reached (${MAX_LOOP_ITERS}).`);
          }
          try {
            execBlock(stmt.children ?? []);
          } catch (sig) {
            if (sig instanceof BreakSignal) break;
            if (sig instanceof ContinueSignal) continue;
            throw sig;
          }
        }
        i += 1;
        continue;
      }

      // Augmented assignment
      const augMatch = text.match(/^(.+?)\s*(\+=|-=|\*=|\/\/=|\/=|%=)\s*(.+)$/);
      if (augMatch && !text.includes('==')) {
        const [, lhs, op, rhs] = augMatch;
        const curVal = evalExpr(lhs, stmt.line);
        const rVal = evalExpr(rhs, stmt.line);
        assignTarget(lhs, evalBinaryOp(op.slice(0, -1), curVal, rVal), stmt.line);
        i += 1;
        continue;
      }

      // Simple assignment (skip ==, !=, <=, >=)
      const eqIdx = (() => {
        let dp = 0, db = 0, dc = 0, quote: string | null = null;
        for (let k = 0; k < text.length; k += 1) {
          const ch = text[k];
          if (quote) {
            if (ch === '\\') k += 1;
            else if (ch === quote) quote = null;
            continue;
          }
          if (ch === "'" || ch === '"') quote = ch;
          else if (ch === '(') dp += 1;
          else if (ch === ')') dp -= 1;
          else if (ch === '[') db += 1;
          else if (ch === ']') db -= 1;
          else if (ch === '{') dc += 1;
          else if (ch === '}') dc -= 1;
          else if (dp === 0 && db === 0 && dc === 0 && ch === '=') {
            const prev = text[k - 1] ?? '';
            const next = text[k + 1] ?? '';
            if (!['=', '!', '<', '>'].includes(prev) && next !== '=') return k;
          }
        }
        return -1;
      })();
      if (eqIdx > 0) {
        const lhs = text.slice(0, eqIdx).trim();
        const rhs = text.slice(eqIdx + 1).trim();
        assignTarget(lhs, evalExpr(rhs, stmt.line), stmt.line);
        i += 1;
        continue;
      }

      // Expression statement (e.g. print(...))
      evalExpr(text, stmt.line);
      i += 1;
    }
  }

  rec.enterFrame('<module>', 1, {});
  let status: TraceSession['status'] = 'completed';
  let exitReason = 'finished';
  try {
    execBlock(rootBlock);
    rec.exitFrame(Math.max(1, rawLines.length), null);
  } catch (err) {
    if (err instanceof TraceLimitError) {
      status = 'limit_reached';
      exitReason = err.message;
      rec.truncated = true;
      rec.truncationReasons.push(`max_loop_iters (${MAX_LOOP_ITERS})`);
      rec.warnings.push(err.message);
    } else {
      status = 'exception';
      const msg = err instanceof Error ? err.message : String(err);
      const colon = msg.indexOf(':');
      const errType = colon > 0 ? msg.slice(0, colon) : 'RuntimeError';
      const errMsg = colon > 0 ? msg.slice(colon + 1).trim() : msg;
      rec.exception(errType, errMsg, null);
      exitReason = msg;
    }
  }
  return {
    session: rec.finalize('python', sourceCode, status, exitReason),
    warnings: rec.warnings,
  };
}

/* ============================================================================
 * C-family / JS / TS subset interpreter
 * ============================================================================ */

interface CStmt {
  line: number;
  text: string;
  children?: CStmt[];
}

function parseCStatements(rawCode: string): CStmt[] {
  const cleaned = rawCode
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map((line, idx) => ({ line: idx + 1, text: stripTrailingComment(line, false) }))
    .filter((l) => {
      const t = l.text.trim();
      return !(
        t.startsWith('#include') ||
        t.startsWith('using namespace') ||
        t.startsWith('import ') ||
        t.startsWith('package ')
      );
    });

  // Unwrap Java/C# outer `public class Foo { ... }` safely while preserving line numbers
  const joined = cleaned.map((l) => `${l.line}\u0000${l.text}`).join('\n');
  void joined;

  // Flatten line-aware brace scanner
  const chars: Array<{ ch: string; line: number }> = [];
  for (const l of cleaned) {
    for (const ch of l.text) chars.push({ ch, line: l.line });
    chars.push({ ch: '\n', line: l.line });
  }

  function readBlock(pos: { idx: number }, stopAtBrace: boolean): CStmt[] {
    const out: CStmt[] = [];
    let buf = '';
    let startLine = chars[pos.idx]?.line ?? 1;
    let paren = 0;
    let quote: string | null = null;

    while (pos.idx < chars.length) {
      const { ch, line } = chars[pos.idx];
      if (!buf.trim()) startLine = line;
      pos.idx += 1;

      if (quote) {
        buf += ch;
        if (ch === '\\' && pos.idx < chars.length) {
          buf += chars[pos.idx].ch;
          pos.idx += 1;
        } else if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        buf += ch;
        continue;
      }
      if (ch === '(') {
        paren += 1;
        buf += ch;
        continue;
      }
      if (ch === ')') {
        paren = Math.max(0, paren - 1);
        buf += ch;
        continue;
      }
      if (ch === '}' && paren === 0) {
        const rem = buf.trim();
        if (rem) out.push({ line: startLine, text: rem });
        if (stopAtBrace) return out;
        buf = '';
        continue;
      }
      if (ch === ';' && paren === 0) {
        const st = buf.trim();
        if (st) out.push({ line: startLine, text: st });
        buf = '';
        continue;
      }
      if (ch === '{' && paren === 0) {
        const head = buf.trim();
        // Keep array initializer braces `{1, 2, 3}` inline on RHS of `=`
        if (head.includes('=') && !head.includes('=>') && !/^(if|for|while|else|function)\b/.test(head)) {
          let depth = 1;
          buf += '{';
          while (pos.idx < chars.length && depth > 0) {
            const nxt = chars[pos.idx++];
            buf += nxt.ch;
            if (nxt.ch === '{') depth += 1;
            else if (nxt.ch === '}') depth -= 1;
          }
          continue;
        }
        const children = readBlock(pos, true);
        // Unwrap Java `public class Foo { ... }` transparently
        if (/^(?:public\s+|export\s+)?class\s+[A-Za-z_]\w*/.test(head)) {
          out.push(...children);
        } else {
          out.push({ line: startLine, text: head, children });
        }
        buf = '';
        continue;
      }
      buf += ch;
    }
    const tail = buf.trim();
    if (tail) out.push({ line: startLine, text: tail });
    return out;
  }

  return readBlock({ idx: 0 }, false);
}

function stripDeclPrefix(text: string): { isDecl: boolean; name: string; rhs?: string } | null {
  // Handle JS/TS: let/const/var name (: Type)? (= rhs)?
  const js = text.match(/^(?:export\s+)?(?:let|const|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*:\s*[^=]+)?(?:\s*=\s*([\s\S]+))?$/);
  if (js) return { isDecl: true, name: js[1], rhs: js[2]?.trim() };
  // Handle C/C++/Java typed decl: int[] values = {1,2}; or int x = 5;
  const typed = text.match(
    /^(?:static\s+|final\s+|const\s+|unsigned\s+|long\s+)*(?:int|long|short|float|double|bool|boolean|char|String|std::string|string|auto|var)(?:\s*\[[^\]]*\]|\s*\*)*\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s*\[[^\]]*\])?(?:\s*=\s*([\s\S]+))?$/,
  );
  if (typed) return { isDecl: true, name: typed[1], rhs: typed[2]?.trim() };
  return null;
}

function parseCParamName(raw: string): string {
  const cleaned = raw.split('=')[0].split(':')[0].trim().replace(/\[\]|\*/g, ' ').trim();
  const toks = cleaned.split(/\s+/);
  return toks[toks.length - 1] || '';
}

function traceCFamily(
  sourceCode: string,
  language: TraceLanguage,
  stdinText = '',
  variableOverrides: VariableOverride[] = [],
): LiveTraceResult {
  const rec = new TraceRecorder(stdinText, variableOverrides);
  const funcs = new Map<string, UserFunction>();
  const stmts = parseCStatements(sourceCode);

  function evalExpr(rawExpr: string, lineNo: number): unknown {
    let expr = rawExpr.trim();
    if (!expr) return null;

    // Outer parens
    if (expr.startsWith('(') && findMatchingClose(expr, 0, '(', ')') === expr.length - 1) {
      return evalExpr(expr.slice(1, -1), lineNo);
    }

    // Ternary cond ? a : b
    const qIdx = expr.indexOf('?');
    if (qIdx > 0 && findTopIndexOfKeyword(expr.slice(0, qIdx), '?') === -1) {
      const parts = splitTopLevel(expr, '?');
      if (parts.length === 2) {
        const rhs = splitTopLevel(parts[1], ':');
        if (rhs.length === 2) {
          return toBool(evalExpr(parts[0], lineNo)) ? evalExpr(rhs[0], lineNo) : evalExpr(rhs[1], lineNo);
        }
      }
    }

    const orSplit = splitAtTopOperator(expr, ['||']);
    if (orSplit) return toBool(evalExpr(orSplit.left, lineNo)) || toBool(evalExpr(orSplit.right, lineNo));
    const andSplit = splitAtTopOperator(expr, ['&&']);
    if (andSplit) return toBool(evalExpr(andSplit.left, lineNo)) && toBool(evalExpr(andSplit.right, lineNo));
    if (expr.startsWith('!') && !expr.startsWith('!=')) return !toBool(evalExpr(expr.slice(1), lineNo));

    const cmpSplit = splitAtTopOperator(expr, ['===', '!==', '==', '!=', '<=', '>=', '<', '>']);
    if (cmpSplit) return evalBinaryOp(cmpSplit.op, evalExpr(cmpSplit.left, lineNo), evalExpr(cmpSplit.right, lineNo));

    const addSplit = splitAtTopOperator(expr, ['+', '-']);
    if (addSplit && addSplit.left.length > 0) {
      return evalBinaryOp(addSplit.op, evalExpr(addSplit.left, lineNo), evalExpr(addSplit.right, lineNo));
    }
    const mulSplit = splitAtTopOperator(expr, ['*', '/', '%']);
    if (mulSplit) {
      const lv = evalExpr(mulSplit.left, lineNo);
      const rv = evalExpr(mulSplit.right, lineNo);
      if (mulSplit.op === '/' && (language === 'c' || language === 'cpp' || language === 'java') && Number.isInteger(lv) && Number.isInteger(rv)) {
        if (Number(rv) === 0) throw new Error('ZeroDivisionError: division by zero');
        return Math.trunc(Number(lv) / Number(rv));
      }
      return evalBinaryOp(mulSplit.op, lv, rv);
    }

    if (expr.startsWith('-')) return -Number(evalExpr(expr.slice(1), lineNo));
    if (expr.startsWith('+')) return +Number(evalExpr(expr.slice(1), lineNo));

    // String literals
    if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'"))) {
      return unescapeString(expr.slice(1, -1));
    }
    if (/^\d+(\.\d+)?[fFlL]?$/.test(expr)) return Number(expr.replace(/[fFlL]$/, ''));
    if (expr === 'true') return true;
    if (expr === 'false') return false;
    if (expr === 'null' || expr === 'nullptr' || expr === 'undefined') return null;

    // Array literal `[...]` or `{...}`
    if (
      (expr.startsWith('[') && findMatchingClose(expr, 0, '[', ']') === expr.length - 1) ||
      (expr.startsWith('{') && findMatchingClose(expr, 0, '{', '}') === expr.length - 1)
    ) {
      const inner = expr.slice(1, -1).trim();
      if (!inner) return [];
      return splitTopLevel(inner, ',').filter((p) => p.trim() !== '').map((p) => evalExpr(p, lineNo));
    }

    // Postfix .length / .size()
    const lenMatch = expr.match(/^([A-Za-z_$][A-Za-z0-9_$]*)\.(?:length|size\(\))$/);
    if (lenMatch) {
      const v = rec.getVar(lenMatch[1]);
      if (v.found && (Array.isArray(v.value) || typeof v.value === 'string')) return v.value.length;
    }

    // Call expression
    if (expr.endsWith(')')) {
      let depth = 0, quote: string | null = null, openIdx = -1;
      for (let i = expr.length - 1; i >= 0; i -= 1) {
        const ch = expr[i];
        if (quote) {
          if (ch === quote && expr[i - 1] !== '\\') quote = null;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
          quote = ch;
          continue;
        }
        if (ch === ')') depth += 1;
        else if (ch === '(') {
          depth -= 1;
          if (depth === 0) {
            openIdx = i;
            break;
          }
        }
      }
      if (openIdx > 0) {
        const callee = expr.slice(0, openIdx).trim();
        const rawArgs = expr.slice(openIdx + 1, -1).trim();
        const argParts = rawArgs ? splitTopLevel(rawArgs, ',').map((p) => p.trim()).filter(Boolean) : [];
        return evalCall(callee, argParts, lineNo);
      }
    }

    // Array indexing
    if (expr.endsWith(']')) {
      let depth = 0, openIdx = -1;
      for (let i = expr.length - 1; i >= 0; i -= 1) {
        if (expr[i] === ']') depth += 1;
        else if (expr[i] === '[') {
          depth -= 1;
          if (depth === 0) {
            openIdx = i;
            break;
          }
        }
      }
      if (openIdx > 0) {
        const target = evalExpr(expr.slice(0, openIdx), lineNo);
        const idx = Number(evalExpr(expr.slice(openIdx + 1, -1), lineNo));
        if (Array.isArray(target)) return target[idx];
        if (typeof target === 'string') return target[idx];
      }
    }

    if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(expr)) {
      const lookup = rec.getVar(expr);
      if (lookup.found) return lookup.value;
      throw new Error(`ReferenceError: '${expr}' is not defined`);
    }

    throw new Error(`Unsupported ${language} expression: '${expr}'`);
  }

  function evalCall(callee: string, argParts: string[], lineNo: number): unknown {
    // Lazy built-in handling for map(int|float|str, seq) before evaluating fn name
    if (callee === 'map' && argParts.length === 2) {
      const fnName = argParts[0].trim();
      const seq = evalExpr(argParts[1], lineNo);
      if (Array.isArray(seq)) {
        if (fnName === 'int') return seq.map((x) => parseInt(String(x), 10));
        if (fnName === 'float') return seq.map((x) => Number(x));
        if (fnName === 'str') return seq.map((x) => String(x));
      }
      return [];
    }

    if (callee === 'scanf' && argParts.length >= 2) {
      const fmtStr = String(evalExpr(argParts[0], lineNo));
      const target = argParts[1].replace(/^&\s*/, '').trim();
      const rawLine = rec.readStdinLine();
      const val = /%d|%i|%ld/.test(fmtStr) ? parseInt(rawLine, 10) : /%f|%lf/.test(fmtStr) ? Number(rawLine) : rawLine;
      rec.setVar(target, Number.isNaN(val) ? 0 : val, lineNo);
      return 1;
    }

    const args = argParts.map((p) => evalExpr(p, lineNo));
    if (callee === 'console.log' || callee === 'System.out.println') {
      const text = args.map((v) => (typeof v === 'string' ? v : Array.isArray(v) ? JSON.stringify(v) : String(v))).join(' ');
      rec.output(`${text}\n`, lineNo, 'stdout');
      return null;
    }
    if (callee === 'System.out.print') {
      rec.output(args.map(String).join(''), lineNo, 'stdout');
      return null;
    }
    if (callee === 'printf' && typeof args[0] === 'string') {
      let argIdx = 1;
      const formatted = args[0].replace(/%(d|i|f|s|c|ld|lf)/g, () => String(args[argIdx++] ?? ''));
      rec.output(formatted, lineNo, 'stdout');
      return null;
    }
    if (callee === 'prompt') {
      if (args[0] !== undefined) rec.output(String(args[0]), lineNo, 'stdout');
      return rec.readStdinLine();
    }
    if (callee === 'swap' && argParts.length === 2) {
      const aName = argParts[0].trim();
      const bName = argParts[1].trim();
      const aVal = rec.getVar(aName).value;
      const bVal = rec.getVar(bName).value;
      rec.setVar(aName, bVal, lineNo);
      rec.setVar(bName, aVal, lineNo);
      return null;
    }
    if (callee === 'Math.floor') return Math.floor(Number(args[0]));
    if (callee === 'Math.max') return Math.max(...args.map(Number));
    if (callee === 'Math.min') return Math.min(...args.map(Number));
    if (callee === 'Math.abs') return Math.abs(Number(args[0]));
    if (callee.endsWith('.push') || callee.endsWith('.push_back')) {
      const targetName = callee.slice(0, callee.lastIndexOf('.')).trim();
      const target = rec.getVar(targetName);
      if (target.found && Array.isArray(target.value)) {
        target.value.push(args[0]);
        rec.setVar(targetName, target.value, lineNo);
      }
      return null;
    }

    const fn = funcs.get(callee);
    if (!fn) throw new Error(`ReferenceError: function '${callee}' is not defined`);

    const callArgs: Record<string, unknown> = {};
    fn.params.forEach((p, idx) => {
      callArgs[p.name] = args[idx] ?? null;
    });
    rec.enterFrame(fn.name, fn.line, callArgs);
    let ret: unknown = null;
    try {
      execBlock(fn.body as CStmt[]);
    } catch (sig) {
      if (sig instanceof ReturnSignal) ret = sig.value;
      else {
        rec.exitFrame(lineNo, null);
        throw sig;
      }
    }
    rec.exitFrame(lineNo, ret);
    return ret;
  }

  function execSimple(text: string, lineNo: number): void {
    const t = text.trim();
    if (!t) return;

    // C++ std::cout << a << b << std::endl
    if (t.startsWith('std::cout') || t.startsWith('cout')) {
      const parts = t.split('<<').slice(1);
      const out = parts
        .map((p) => p.trim())
        .map((p) => (p === 'std::endl' || p === 'endl' ? '\n' : String(evalExpr(p, lineNo))))
        .join('');
      rec.output(out, lineNo, 'stdout');
      return;
    }

    // C++ std::cin >> x >> y
    if (t.startsWith('std::cin') || t.startsWith('cin')) {
      const vars = t.split('>>').slice(1).map((v) => v.trim()).filter(Boolean);
      for (const v of vars) {
        const raw = rec.readStdinLine().trim();
        const num = Number(raw);
        rec.setVar(v, raw !== '' && Number.isFinite(num) ? num : raw, lineNo);
      }
      return;
    }

    // return ...
    if (t === 'return' || t.startsWith('return ')) {
      const rest = t.slice(6).trim();
      throw new ReturnSignal(rest ? evalExpr(rest, lineNo) : null);
    }
    if (t === 'break') throw new BreakSignal();
    if (t === 'continue') throw new ContinueSignal();

    // i++ / ++i / i-- / --i
    const incDec = t.match(/^(?:(\+\+|--)([A-Za-z_$][A-Za-z0-9_$]*)|([A-Za-z_$][A-Za-z0-9_$]*)(\+\+|--))$/);
    if (incDec) {
      const op = incDec[1] || incDec[4];
      const name = incDec[2] || incDec[3];
      const cur = rec.getVar(name);
      rec.setVar(name, Number(cur.value ?? 0) + (op === '++' ? 1 : -1), lineNo);
      return;
    }

    // Declaration
    const decl = stripDeclPrefix(t);
    if (decl) {
      const val = decl.rhs !== undefined ? evalExpr(decl.rhs, lineNo) : null;
      rec.setVar(decl.name, val, lineNo, true);
      return;
    }

    // Augmented assign
    const aug = t.match(/^(.+?)\s*(\+=|-=|\*=|\/=|%=)\s*([\s\S]+)$/);
    if (aug && !t.includes('==')) {
      const cur = evalExpr(aug[1], lineNo);
      const rhs = evalExpr(aug[3], lineNo);
      const next = evalBinaryOp(aug[2].slice(0, -1), cur, rhs);
      const idxM = aug[1].trim().match(/^([A-Za-z_$][A-Za-z0-9_$]*)\[(.+)\]$/);
      if (idxM) {
        const arr = rec.getVar(idxM[1]);
        if (arr.found && Array.isArray(arr.value)) {
          arr.value[Number(evalExpr(idxM[2], lineNo))] = next;
          rec.setVar(idxM[1], arr.value, lineNo);
          return;
        }
      }
      rec.setVar(aug[1].trim(), next, lineNo);
      return;
    }

    // Assignment
    const eq = t.match(/^([A-Za-z_$][A-Za-z0-9_$]*(?:\[[^\]]+\])?)\s*=\s*([\s\S]+)$/);
    if (eq && !eq[2].startsWith('=')) {
      const val = evalExpr(eq[2], lineNo);
      const idxM = eq[1].match(/^([A-Za-z_$][A-Za-z0-9_$]*)\[(.+)\]$/);
      if (idxM) {
        const arr = rec.getVar(idxM[1]);
        if (arr.found && Array.isArray(arr.value)) {
          arr.value[Number(evalExpr(idxM[2], lineNo))] = val;
          rec.setVar(idxM[1], arr.value, lineNo);
          return;
        }
      }
      rec.setVar(eq[1], val, lineNo);
      return;
    }

    evalExpr(t, lineNo);
  }

  function registerFunc(stmt: CStmt): boolean {
    const t = stmt.text.trim();
    if (!stmt.children) return false;
    // JS/TS: function foo(a, b) { ... }
    const jsFn = t.match(/^(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^)]*)\)/);
    if (jsFn) {
      const params = jsFn[2].trim() ? splitTopLevel(jsFn[2], ',').map(parseCParamName).filter(Boolean).map((name) => ({ name })) : [];
      funcs.set(jsFn[1], { name: jsFn[1], params, body: stmt.children, line: stmt.line });
      return true;
    }
    // Java/C/C++: (public static) int foo(int a, int b) { ... }
    const cFn = t.match(
      /^(?:public\s+|private\s+|protected\s+|static\s+|final\s+|inline\s+|const\s+)*(?:void|int|long|short|float|double|bool|boolean|char|String|std::string|auto)(?:\s*\[[^\]]*\]|\s*\*)*\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)$/,
    );
    if (cFn) {
      const params = cFn[2].trim() ? splitTopLevel(cFn[2], ',').map(parseCParamName).filter(Boolean).map((name) => ({ name })) : [];
      funcs.set(cFn[1], { name: cFn[1], params, body: stmt.children, line: stmt.line });
      return true;
    }
    return false;
  }

  function execBlock(block: CStmt[]): void {
    let i = 0;
    while (i < block.length) {
      const stmt = block[i];
      const t = stmt.text.trim();

      if (registerFunc(stmt)) {
        i += 1;
        continue;
      }

      rec.line(stmt.line);

      // if / else if / else
      const ifM = t.match(/^if\s*\(([\s\S]+)\)$/);
      if (ifM && stmt.children) {
        let taken = false;
        if (toBool(evalExpr(ifM[1], stmt.line))) {
          taken = true;
          execBlock(stmt.children);
        }
        let j = i + 1;
        while (j < block.length && (block[j].text.startsWith('else if') || block[j].text === 'else')) {
          const br = block[j];
          if (!taken) {
            if (br.text === 'else') {
              rec.line(br.line);
              taken = true;
              execBlock(br.children ?? []);
            } else {
              const eif = br.text.match(/^else\s+if\s*\(([\s\S]+)\)$/);
              if (eif && toBool(evalExpr(eif[1], br.line))) {
                rec.line(br.line);
                taken = true;
                execBlock(br.children ?? []);
              }
            }
          }
          j += 1;
        }
        i = j;
        continue;
      }

      // while
      const whileM = t.match(/^while\s*\(([\s\S]+)\)$/);
      if (whileM && stmt.children) {
        let iters = 0;
        while (toBool(evalExpr(whileM[1], stmt.line))) {
          iters += 1;
          if (iters > MAX_LOOP_ITERS) throw new TraceLimitError(`Loop iteration cap reached (${MAX_LOOP_ITERS}).`);
          try {
            execBlock(stmt.children);
          } catch (sig) {
            if (sig instanceof BreakSignal) break;
            if (sig instanceof ContinueSignal) continue;
            throw sig;
          }
        }
        i += 1;
        continue;
      }

      // for (init; cond; update)
      const forM = t.match(/^for\s*\(([\s\S]+)\)$/);
      if (forM && stmt.children) {
        const header = forM[1].trim();
        const clauses = splitTopLevel(header, ';').map((c) => c.trim());
        if (clauses.length === 3) {
          if (clauses[0]) execSimple(clauses[0], stmt.line);
          let iters = 0;
          while (!clauses[1] || toBool(evalExpr(clauses[1], stmt.line))) {
            iters += 1;
            if (iters > MAX_LOOP_ITERS) throw new TraceLimitError(`Loop iteration cap reached (${MAX_LOOP_ITERS}).`);
            try {
              execBlock(stmt.children);
            } catch (sig) {
              if (sig instanceof BreakSignal) break;
              if (sig instanceof ContinueSignal) {
                if (clauses[2]) execSimple(clauses[2], stmt.line);
                continue;
              }
              throw sig;
            }
            if (clauses[2]) execSimple(clauses[2], stmt.line);
          }
        } else {
          // Range-for: for (let x of arr) / for (int x : arr)
          const rM = header.match(/^(?:let|const|var|int|auto|double|String)?\s*([A-Za-z_$][A-Za-z0-9_$]*)\s+(?:of|:)\s+(.+)$/);
          if (rM) {
            const seq = evalExpr(rM[2], stmt.line);
            const arr = Array.isArray(seq) ? seq : [];
            let iters = 0;
            for (const item of arr) {
              iters += 1;
              if (iters > MAX_LOOP_ITERS) break;
              rec.setVar(rM[1], item, stmt.line, true);
              try {
                execBlock(stmt.children);
              } catch (sig) {
                if (sig instanceof BreakSignal) break;
                if (sig instanceof ContinueSignal) continue;
                throw sig;
              }
            }
          }
        }
        i += 1;
        continue;
      }

      execSimple(t, stmt.line);
      i += 1;
    }
  }

  rec.enterFrame('<global>', 1, {});
  let status: TraceSession['status'] = 'completed';
  let exitReason = 'finished';
  try {
    // Pass 1: register all functions so forward calls work (C/Java/JS hoisting)
    const nonFuncStmts: CStmt[] = [];
    for (const s of stmts) {
      if (!registerFunc(s)) {
        nonFuncStmts.push(s);
      }
    }
    execBlock(nonFuncStmts);
    if (funcs.has('main') && nonFuncStmts.length === 0) {
      evalCall('main', [], funcs.get('main')!.line);
    }
    rec.exitFrame(1, null);
  } catch (err) {
    if (err instanceof TraceLimitError) {
      status = 'limit_reached';
      exitReason = err.message;
      rec.truncated = true;
      rec.truncationReasons.push(`max_loop_iters (${MAX_LOOP_ITERS})`);
      rec.warnings.push(err.message);
    } else {
      status = 'exception';
      const msg = err instanceof Error ? err.message : String(err);
      const colon = msg.indexOf(':');
      rec.exception(colon > 0 ? msg.slice(0, colon) : 'RuntimeError', colon > 0 ? msg.slice(colon + 1).trim() : msg, null);
      exitReason = msg;
    }
  }

  return {
    session: rec.finalize(language, sourceCode, status, exitReason),
    warnings: rec.warnings,
  };
}

/**
 * Safely trace user-written source code entirely in browser memory.
 * Zero dynamic JS execution, zero network calls, bounded step/depth/output limits.
 */
export function runBrowserLocalTrace(
  sourceCode: string,
  language: TraceLanguage,
  options: LiveTraceOptions = {},
): LiveTraceResult {
  const stdin = options.stdin ?? '';
  const overrides = options.variableOverrides ?? [];
  if (!sourceCode.trim()) {
    const rec = new TraceRecorder(stdin, overrides);
    return {
      session: rec.finalize(language, sourceCode, 'completed', 'empty_program'),
      warnings: ['Program is empty. Write code or load a starter sample first.'],
    };
  }
  if (language === 'python') {
    return tracePython(sourceCode, stdin, overrides);
  }
  return traceCFamily(sourceCode, language, stdin, overrides);
}
