export type EventType =
  | 'line'
  | 'variable_change'
  | 'call'
  | 'return'
  | 'exception'
  | 'output'
  | 'complete';

export type ExecutionMode =
  | 'trusted_fixture'
  | 'mock'
  | 'remote_sprites'
  | 'browser_local'
  | 'pyodide_wasm';

export type TraceLanguage =
  | 'python'
  | 'javascript'
  | 'typescript'
  | 'java'
  | 'c'
  | 'cpp';

export type ExecutionStatus =
  | 'completed'
  | 'exception'
  | 'limit_reached'
  | 'timeout'
  | 'cancelled';

export type OutputStream = 'stdout' | 'stderr';
export type ChangeKind = 'created' | 'updated';

export interface TraceLimits {
  max_events: number;
  max_output_bytes: number;
  max_repr_chars: number;
  max_trace_bytes: number;
  timeout_ms: number;
}

export interface SafeValue {
  type: string;
  repr: string;
  truncated: boolean;
  redacted: boolean;
  object_id?: string;
}

interface BaseTraceEvent {
  seq: number;
  timestamp_ms: number;
  line: number | null;
  function: string | null;
  frame_id: number | null;
  depth: number;
}

export interface LineEvent extends BaseTraceEvent {
  type: 'line';
  line: number;
}

export interface VariableChangeEvent extends BaseTraceEvent {
  type: 'variable_change';
  name: string;
  change_kind: ChangeKind;
  value: SafeValue;
  previous_value: SafeValue | null;
}

export interface CallEvent extends BaseTraceEvent {
  type: 'call';
  function: string;
  args: Record<string, SafeValue>;
}

export interface ReturnEvent extends BaseTraceEvent {
  type: 'return';
  function: string;
  return_value: SafeValue;
}

export interface ExceptionEvent extends BaseTraceEvent {
  type: 'exception';
  exception_type: string;
  message: string;
}

export interface OutputEvent extends BaseTraceEvent {
  type: 'output';
  stream: OutputStream;
  text: string;
  truncated: boolean;
}

export interface CompleteEvent extends BaseTraceEvent {
  type: 'complete';
  status: ExecutionStatus;
  exit_reason: string | null;
  duration_ms: number;
  total_events: number;
  truncated: boolean;
}

export type TraceEvent =
  | LineEvent
  | VariableChangeEvent
  | CallEvent
  | ReturnEvent
  | ExceptionEvent
  | OutputEvent
  | CompleteEvent;

export interface TraceSession {
  session_id: string;
  language: TraceLanguage;
  execution_mode: ExecutionMode;
  is_simulated: boolean;
  executed_submitted_code: boolean;
  status: ExecutionStatus;
  source_id: string | null;
  source_code: string | null;
  events: TraceEvent[];
  stdout: string;
  stderr: string;
  duration_ms: number;
  truncated: boolean;
  truncation_reasons: string[];
  limits_applied: TraceLimits;
  warnings: string[];
}

export interface FixtureSummary {
  fixture_id: string;
  title: string;
  category: string;
  filename: string;
  description: string;
  source_code: string;
}

const VALID_MODES = new Set<string>(['trusted_fixture', 'mock', 'remote_sprites']);
const VALID_STATUSES = new Set<string>([
  'completed',
  'exception',
  'limit_reached',
  'timeout',
  'cancelled',
]);
const VALID_EVENTS = new Set<string>([
  'line',
  'variable_change',
  'call',
  'return',
  'exception',
  'output',
  'complete',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSafeValue(value: unknown): value is SafeValue {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.type === 'string' &&
    typeof value.repr === 'string' &&
    typeof value.truncated === 'boolean' &&
    typeof value.redacted === 'boolean'
  );
}

function isValidEvent(value: unknown): value is TraceEvent {
  if (!isRecord(value)) {
    return false;
  }
  if (
    typeof value.type !== 'string' ||
    !VALID_EVENTS.has(value.type) ||
    typeof value.seq !== 'number' ||
    !Number.isFinite(value.seq) ||
    typeof value.timestamp_ms !== 'number' ||
    !Number.isFinite(value.timestamp_ms) ||
    typeof value.depth !== 'number'
  ) {
    return false;
  }

  switch (value.type) {
    case 'line':
      return typeof value.line === 'number' && value.line >= 1;
    case 'variable_change':
      return (
        typeof value.name === 'string' &&
        (value.change_kind === 'created' || value.change_kind === 'updated') &&
        isSafeValue(value.value) &&
        (value.previous_value === null || isSafeValue(value.previous_value))
      );
    case 'call':
      if (typeof value.function !== 'string' || !isRecord(value.args)) {
        return false;
      }
      return Object.values(value.args).every(isSafeValue);
    case 'return':
      return (
        typeof value.function === 'string' && isSafeValue(value.return_value)
      );
    case 'exception':
      return (
        typeof value.exception_type === 'string' &&
        typeof value.message === 'string'
      );
    case 'output':
      return (
        (value.stream === 'stdout' || value.stream === 'stderr') &&
        typeof value.text === 'string' &&
        typeof value.truncated === 'boolean'
      );
    case 'complete':
      return (
        typeof value.status === 'string' &&
        VALID_STATUSES.has(value.status) &&
        typeof value.duration_ms === 'number' &&
        typeof value.total_events === 'number' &&
        typeof value.truncated === 'boolean'
      );
    default:
      return false;
  }
}

export function validateTraceSession(payload: unknown): TraceSession {
  if (!isRecord(payload)) {
    throw new Error('Trace response must be a JSON object.');
  }
  if (
    typeof payload.session_id !== 'string' ||
    payload.language !== 'python' ||
    typeof payload.execution_mode !== 'string' ||
    !VALID_MODES.has(payload.execution_mode) ||
    typeof payload.is_simulated !== 'boolean' ||
    typeof payload.executed_submitted_code !== 'boolean' ||
    typeof payload.status !== 'string' ||
    !VALID_STATUSES.has(payload.status) ||
    !Array.isArray(payload.events) ||
    typeof payload.stdout !== 'string' ||
    typeof payload.stderr !== 'string' ||
    typeof payload.duration_ms !== 'number' ||
    typeof payload.truncated !== 'boolean' ||
    !Array.isArray(payload.truncation_reasons) ||
    !isRecord(payload.limits_applied) ||
    !Array.isArray(payload.warnings)
  ) {
    throw new Error('Trace response is missing required fields or has invalid types.');
  }

  for (const event of payload.events) {
    if (!isValidEvent(event)) {
      throw new Error('Trace response contains a malformed event.');
    }
  }

  return payload as unknown as TraceSession;
}

export function validateFixtureList(payload: unknown): FixtureSummary[] {
  if (!Array.isArray(payload)) {
    throw new Error('Fixture list response must be an array.');
  }
  for (const item of payload) {
    if (
      !isRecord(item) ||
      typeof item.fixture_id !== 'string' ||
      typeof item.title !== 'string' ||
      typeof item.category !== 'string' ||
      typeof item.filename !== 'string' ||
      typeof item.description !== 'string' ||
      typeof item.source_code !== 'string'
    ) {
      throw new Error('Fixture list response contains an invalid item.');
    }
  }
  return payload as FixtureSummary[];
}

export function validateScenarioList(payload: unknown): string[] {
  if (!Array.isArray(payload) || !payload.every((s) => typeof s === 'string')) {
    throw new Error('Mock scenario list response must be a string array.');
  }
  return payload;
}
