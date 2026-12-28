import type {
  ChangeKind,
  CompleteEvent,
  ExceptionEvent,
  OutputStream,
  SafeValue,
  TraceEvent,
  TraceSession,
} from '../types/trace';

export interface VariableSnapshot {
  name: string;
  value: SafeValue;
  previousValue: SafeValue | null;
  changeKind: ChangeKind | 'arg';
  lastChangedSeq: number;
  lastChangedLine: number | null;
}

export interface StackFrameSnapshot {
  frameId: number;
  functionName: string;
  depth: number;
  entryLine: number | null;
  currentLine: number | null;
  args: Record<string, SafeValue>;
  locals: Record<string, VariableSnapshot>;
  hasException: boolean;
}

export interface ConsoleEntry {
  seq: number;
  kind: 'output' | 'exception';
  stream?: OutputStream;
  text: string;
  truncated?: boolean;
  exceptionType?: string;
  line: number | null;
  functionName: string | null;
}

export interface ReturnNotice {
  seq: number;
  frameId: number;
  functionName: string;
  line: number | null;
  returnValue: SafeValue;
}

export interface StepSnapshot {
  stepIndex: number;
  event: TraceEvent;
  activeLine: number | null;
  activeFrameId: number | null;
  activeFunction: string | null;
  frames: StackFrameSnapshot[];
  changedVariable: {
    frameId: number;
    name: string;
    changeKind: ChangeKind;
  } | null;
  lastReturn: ReturnNotice | null;
  lastException: ExceptionEvent | null;
  consoleEntries: ConsoleEntry[];
  completion: CompleteEvent | null;
}

export interface ParsedCollectionPreview {
  kind: 'list' | 'tuple' | 'set' | 'dict' | 'scalar' | 'redacted' | 'object' | 'cycle';
  items: string[];
  entries: Array<{ key: string; value: string }>;
  raw: string;
}

function cloneFrames(frames: StackFrameSnapshot[]): StackFrameSnapshot[] {
  return frames.map((frame) => ({
    ...frame,
    args: { ...frame.args },
    locals: { ...frame.locals },
  }));
}

function findFrameIndex(
  frames: StackFrameSnapshot[],
  frameId: number | null,
): number {
  if (frameId === null) {
    return frames.length - 1;
  }
  for (let idx = frames.length - 1; idx >= 0; idx -= 1) {
    if (frames[idx].frameId === frameId) {
      return idx;
    }
  }
  return -1;
}

/**
 * Reconstructs an immutable snapshot for every trace event index so backward
 * and forward Time Machine navigation is O(1) without rerunning any code.
 */
export function buildStepSnapshots(session: TraceSession): StepSnapshot[] {
  const snapshots: StepSnapshot[] = [];
  const frames: StackFrameSnapshot[] = [];
  const consoleEntries: ConsoleEntry[] = [];
  let lastLine: number | null = null;
  let lastException: ExceptionEvent | null = null;
  let completion: CompleteEvent | null = null;

  for (let i = 0; i < session.events.length; i += 1) {
    const event = session.events[i];
    let changedVariable: StepSnapshot['changedVariable'] = null;
    let lastReturn: ReturnNotice | null = null;

    if (event.type === 'call') {
      const frameId = event.frame_id ?? i + 1;
      const locals: Record<string, VariableSnapshot> = {};
      for (const [argName, argValue] of Object.entries(event.args)) {
        locals[argName] = {
          name: argName,
          value: argValue,
          previousValue: null,
          changeKind: 'arg',
          lastChangedSeq: event.seq,
          lastChangedLine: event.line,
        };
      }
      frames.push({
        frameId,
        functionName: event.function,
        depth: event.depth || frames.length + 1,
        entryLine: event.line,
        currentLine: event.line,
        args: { ...event.args },
        locals,
        hasException: false,
      });
      if (event.line !== null) {
        lastLine = event.line;
      }
    } else if (event.type === 'line') {
      lastLine = event.line;
      const idx = findFrameIndex(frames, event.frame_id);
      if (idx >= 0) {
        frames[idx].currentLine = event.line;
      } else if (event.frame_id !== null) {
        // Supports mock traces that omit an initial call event
        frames.push({
          frameId: event.frame_id,
          functionName: event.function ?? '<frame>',
          depth: event.depth || frames.length + 1,
          entryLine: event.line,
          currentLine: event.line,
          args: {},
          locals: {},
          hasException: false,
        });
      }
    } else if (event.type === 'variable_change') {
      let idx = findFrameIndex(frames, event.frame_id);
      if (idx < 0) {
        const syntheticId = event.frame_id ?? 0;
        frames.push({
          frameId: syntheticId,
          functionName: event.function ?? '<frame>',
          depth: event.depth || frames.length + 1,
          entryLine: event.line,
          currentLine: event.line,
          args: {},
          locals: {},
          hasException: false,
        });
        idx = frames.length - 1;
      }
      frames[idx].locals[event.name] = {
        name: event.name,
        value: event.value,
        previousValue: event.previous_value,
        changeKind: event.change_kind,
        lastChangedSeq: event.seq,
        lastChangedLine: event.line,
      };
      changedVariable = {
        frameId: frames[idx].frameId,
        name: event.name,
        changeKind: event.change_kind,
      };
      if (event.line !== null) {
        lastLine = event.line;
      }
    } else if (event.type === 'output') {
      consoleEntries.push({
        seq: event.seq,
        kind: 'output',
        stream: event.stream,
        text: event.text,
        truncated: event.truncated,
        line: event.line,
        functionName: event.function,
      });
      if (event.line !== null) {
        lastLine = event.line;
      }
    } else if (event.type === 'exception') {
      lastException = event;
      const idx = findFrameIndex(frames, event.frame_id);
      if (idx >= 0) {
        frames[idx].hasException = true;
        if (event.line !== null) {
          frames[idx].currentLine = event.line;
        }
      }
      consoleEntries.push({
        seq: event.seq,
        kind: 'exception',
        text: event.message,
        exceptionType: event.exception_type,
        line: event.line,
        functionName: event.function,
      });
      if (event.line !== null) {
        lastLine = event.line;
      }
    } else if (event.type === 'return') {
      const idx = findFrameIndex(frames, event.frame_id);
      const poppedFrame = idx >= 0 ? frames[idx] : null;
      lastReturn = {
        seq: event.seq,
        frameId: poppedFrame?.frameId ?? event.frame_id ?? 0,
        functionName: event.function,
        line: event.line,
        returnValue: event.return_value,
      };
      if (event.line !== null) {
        lastLine = event.line;
      }
      if (idx >= 0) {
        frames.splice(idx, 1);
      }
    } else if (event.type === 'complete') {
      completion = event;
      lastLine = null;
    }

    const topFrame = frames.length > 0 ? frames[frames.length - 1] : null;
    snapshots.push({
      stepIndex: i,
      event,
      activeLine: event.type === 'complete' ? null : (event.line ?? lastLine),
      activeFrameId: topFrame?.frameId ?? event.frame_id ?? null,
      activeFunction: topFrame?.functionName ?? event.function ?? null,
      frames: cloneFrames(frames),
      changedVariable,
      lastReturn,
      lastException,
      consoleEntries: [...consoleEntries],
      completion,
    });
  }

  return snapshots;
}

/**
 * Splits top-level comma-separated Python repr tokens without eval().
 * Handles nested brackets and quoted strings safely.
 */
function splitTopLevel(content: string, maxItems = 12): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;
  let start = 0;

  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '[' || ch === '(' || ch === '{') {
      depth += 1;
    } else if (ch === ']' || ch === ')' || ch === '}') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ',' && depth === 0) {
      const piece = content.slice(start, i).trim();
      if (piece.length > 0) {
        parts.push(piece);
        if (parts.length >= maxItems) {
          return parts;
        }
      }
      start = i + 1;
    }
  }

  const tail = content.slice(start).trim();
  if (tail.length > 0) {
    parts.push(tail);
  }
  return parts;
}

function splitDictEntry(pair: string): { key: string; value: string } | null {
  let depth = 0;
  let quote: string | null = null;
  let escaped = false;

  for (let i = 0; i < pair.length; i += 1) {
    const ch = pair[i];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '[' || ch === '(' || ch === '{') {
      depth += 1;
    } else if (ch === ']' || ch === ')' || ch === '}') {
      depth = Math.max(0, depth - 1);
    } else if (ch === ':' && depth === 0) {
      return {
        key: pair.slice(0, i).trim(),
        value: pair.slice(i + 1).trim(),
      };
    }
  }
  return null;
}

export function parseCollectionPreview(value: SafeValue): ParsedCollectionPreview {
  const raw = value.repr.trim();
  if (value.redacted && raw === '[REDACTED]') {
    return { kind: 'redacted', items: [], entries: [], raw };
  }
  if (raw.includes('<circular ')) {
    return { kind: 'cycle', items: [], entries: [], raw };
  }
  if (value.type === 'list' && raw.startsWith('[') && raw.endsWith(']')) {
    return {
      kind: 'list',
      items: splitTopLevel(raw.slice(1, -1)),
      entries: [],
      raw,
    };
  }
  if (value.type === 'tuple' && raw.startsWith('(') && raw.endsWith(')')) {
    return {
      kind: 'tuple',
      items: splitTopLevel(raw.slice(1, -1)),
      entries: [],
      raw,
    };
  }
  if (value.type === 'set' && raw.startsWith('{') && raw.endsWith('}')) {
    return {
      kind: 'set',
      items: splitTopLevel(raw.slice(1, -1)),
      entries: [],
      raw,
    };
  }
  if (value.type === 'dict' && raw.startsWith('{') && raw.endsWith('}')) {
    const entries: Array<{ key: string; value: string }> = [];
    for (const part of splitTopLevel(raw.slice(1, -1))) {
      const parsed = splitDictEntry(part);
      if (parsed) {
        entries.push(parsed);
      }
    }
    return { kind: 'dict', items: [], entries, raw };
  }
  if (raw.startsWith('<') && raw.endsWith('>')) {
    return { kind: 'object', items: [], entries: [], raw };
  }
  return { kind: 'scalar', items: [], entries: [], raw };
}
