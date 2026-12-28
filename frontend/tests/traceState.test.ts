import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { validateTraceSession, type TraceSession } from '../src/types/trace.ts';
import {
  buildStepSnapshots,
  parseCollectionPreview,
} from '../src/visualizer/traceState.ts';

const BASE_LIMITS = {
  max_events: 500,
  max_output_bytes: 8192,
  max_repr_chars: 200,
  max_trace_bytes: 131072,
  timeout_ms: 2000,
};

function makeSession(overrides: Partial<TraceSession>): TraceSession {
  return {
    session_id: 'test-session',
    language: 'python',
    execution_mode: 'trusted_fixture',
    is_simulated: false,
    executed_submitted_code: false,
    status: 'completed',
    source_id: 'sample_fixture',
    source_code: 'x = 10\nx = 20\nprint(x)',
    events: [],
    stdout: '',
    stderr: '',
    duration_ms: 1.5,
    truncated: false,
    truncation_reasons: [],
    limits_applied: BASE_LIMITS,
    warnings: [],
    ...overrides,
  };
}

test('variable creation, update and backward/forward snapshot immutability', () => {
  const session = makeSession({
    events: [
      {
        seq: 1,
        timestamp_ms: 0.1,
        type: 'call',
        line: 1,
        function: 'main',
        frame_id: 1,
        depth: 1,
        args: {},
      },
      {
        seq: 2,
        timestamp_ms: 0.2,
        type: 'line',
        line: 1,
        function: 'main',
        frame_id: 1,
        depth: 1,
      },
      {
        seq: 3,
        timestamp_ms: 0.3,
        type: 'variable_change',
        line: 1,
        function: 'main',
        frame_id: 1,
        depth: 1,
        name: 'x',
        change_kind: 'created',
        value: { type: 'int', repr: '10', truncated: false, redacted: false },
        previous_value: null,
      },
      {
        seq: 4,
        timestamp_ms: 0.4,
        type: 'line',
        line: 2,
        function: 'main',
        frame_id: 1,
        depth: 1,
      },
      {
        seq: 5,
        timestamp_ms: 0.5,
        type: 'variable_change',
        line: 2,
        function: 'main',
        frame_id: 1,
        depth: 1,
        name: 'x',
        change_kind: 'updated',
        value: { type: 'int', repr: '20', truncated: false, redacted: false },
        previous_value: { type: 'int', repr: '10', truncated: false, redacted: false },
      },
      {
        seq: 6,
        timestamp_ms: 0.6,
        type: 'output',
        line: 3,
        function: 'main',
        frame_id: 1,
        depth: 1,
        stream: 'stdout',
        text: '20\n',
        truncated: false,
      },
      {
        seq: 7,
        timestamp_ms: 0.7,
        type: 'return',
        line: 3,
        function: 'main',
        frame_id: 1,
        depth: 1,
        return_value: { type: 'NoneType', repr: 'None', truncated: false, redacted: false },
      },
      {
        seq: 8,
        timestamp_ms: 0.8,
        type: 'complete',
        line: null,
        function: null,
        frame_id: null,
        depth: 0,
        status: 'completed',
        exit_reason: 'finished',
        duration_ms: 0.8,
        total_events: 8,
        truncated: false,
      },
    ],
  });

  const snaps = buildStepSnapshots(session);
  assert.equal(snaps.length, 8);

  // Step forward & backward arbitrarily: snapshots remain exact
  assert.equal(snaps[2].frames[0].locals.x.value.repr, '10');
  assert.equal(snaps[2].frames[0].locals.x.changeKind, 'created');
  assert.equal(snaps[4].frames[0].locals.x.value.repr, '20');
  assert.equal(snaps[4].frames[0].locals.x.previousValue?.repr, '10');
  assert.equal(snaps[4].frames[0].locals.x.changeKind, 'updated');
  assert.equal(snaps[2].frames[0].locals.x.value.repr, '10'); // backward untouched
  assert.equal(snaps[5].consoleEntries[0].text, '20\n');
  assert.equal(snaps[6].frames.length, 0);
  assert.equal(snaps[6].lastReturn?.functionName, 'main');
  assert.equal(snaps[7].activeLine, null);
  assert.equal(snaps[7].completion?.status, 'completed');
});

test('recursive call stack push and pop tracks frame depths accurately', () => {
  const session = makeSession({
    events: [
      {
        seq: 1,
        timestamp_ms: 0.1,
        type: 'call',
        line: 1,
        function: 'fact',
        frame_id: 1,
        depth: 1,
        args: { n: { type: 'int', repr: '3', truncated: false, redacted: false } },
      },
      {
        seq: 2,
        timestamp_ms: 0.2,
        type: 'call',
        line: 1,
        function: 'fact',
        frame_id: 2,
        depth: 2,
        args: { n: { type: 'int', repr: '2', truncated: false, redacted: false } },
      },
      {
        seq: 3,
        timestamp_ms: 0.3,
        type: 'call',
        line: 1,
        function: 'fact',
        frame_id: 3,
        depth: 3,
        args: { n: { type: 'int', repr: '1', truncated: false, redacted: false } },
      },
      {
        seq: 4,
        timestamp_ms: 0.4,
        type: 'return',
        line: 2,
        function: 'fact',
        frame_id: 3,
        depth: 3,
        return_value: { type: 'int', repr: '1', truncated: false, redacted: false },
      },
      {
        seq: 5,
        timestamp_ms: 0.5,
        type: 'return',
        line: 3,
        function: 'fact',
        frame_id: 2,
        depth: 2,
        return_value: { type: 'int', repr: '2', truncated: false, redacted: false },
      },
      {
        seq: 6,
        timestamp_ms: 0.6,
        type: 'return',
        line: 3,
        function: 'fact',
        frame_id: 1,
        depth: 1,
        return_value: { type: 'int', repr: '6', truncated: false, redacted: false },
      },
    ],
  });

  const snaps = buildStepSnapshots(session);
  assert.deepEqual(
    snaps[2].frames.map((f) => f.args.n.repr),
    ['3', '2', '1'],
  );
  assert.equal(snaps[3].frames.length, 2);
  assert.equal(snaps[3].lastReturn?.returnValue.repr, '1');
  assert.equal(snaps[4].frames.length, 1);
  assert.equal(snaps[5].frames.length, 0);
  assert.equal(snaps[5].lastReturn?.returnValue.repr, '6');
});

test('exceptions and stdout/stderr ordering preserved', () => {
  const session = makeSession({
    status: 'exception',
    events: [
      {
        seq: 1,
        timestamp_ms: 0.1,
        type: 'call',
        line: 1,
        function: 'boom',
        frame_id: 1,
        depth: 1,
        args: {},
      },
      {
        seq: 2,
        timestamp_ms: 0.2,
        type: 'output',
        line: 2,
        function: 'boom',
        frame_id: 1,
        depth: 1,
        stream: 'stdout',
        text: 'before error\n',
        truncated: false,
      },
      {
        seq: 3,
        timestamp_ms: 0.3,
        type: 'output',
        line: 2,
        function: 'boom',
        frame_id: 1,
        depth: 1,
        stream: 'stderr',
        text: 'warn\n',
        truncated: false,
      },
      {
        seq: 4,
        timestamp_ms: 0.4,
        type: 'exception',
        line: 3,
        function: 'boom',
        frame_id: 1,
        depth: 1,
        exception_type: 'ZeroDivisionError',
        message: 'division by zero',
      },
    ],
  });

  const snaps = buildStepSnapshots(session);
  assert.deepEqual(
    snaps[3].consoleEntries.map((e) => e.kind),
    ['output', 'output', 'exception'],
  );
  assert.equal(snaps[3].consoleEntries[1].stream, 'stderr');
  assert.equal(snaps[3].consoleEntries[2].exceptionType, 'ZeroDivisionError');
  assert.equal(snaps[3].frames[0].hasException, true);
});

test('mock traces without initial call event create synthetic frame and stay simulated', () => {
  const session = makeSession({
    execution_mode: 'mock',
    is_simulated: true,
    executed_submitted_code: false,
    events: [
      {
        seq: 1,
        timestamp_ms: 0,
        type: 'line',
        line: 1,
        function: '<mock>',
        frame_id: 1,
        depth: 1,
      },
      {
        seq: 2,
        timestamp_ms: 0.5,
        type: 'variable_change',
        line: 1,
        function: '<mock>',
        frame_id: 1,
        depth: 1,
        name: 'x',
        change_kind: 'created',
        value: { type: 'int', repr: '10', truncated: false, redacted: false },
        previous_value: null,
      },
    ],
  });

  const validated = validateTraceSession(session);
  assert.equal(validated.is_simulated, true);
  assert.equal(validated.executed_submitted_code, false);

  const snaps = buildStepSnapshots(validated);
  assert.equal(snaps[1].frames.length, 1);
  assert.equal(snaps[1].frames[0].functionName, '<mock>');
  assert.equal(snaps[1].frames[0].locals.x.value.repr, '10');
});

test('empty trace returns empty snapshot list cleanly', () => {
  const snaps = buildStepSnapshots(makeSession({ events: [] }));
  assert.deepEqual(snaps, []);
});

test('validateTraceSession rejects malformed trace responses', () => {
  assert.throws(() => validateTraceSession(null));
  assert.throws(() => validateTraceSession({}));
  assert.throws(() =>
    validateTraceSession({
      ...makeSession({}),
      events: [{ type: 'bogus', seq: 1, timestamp_ms: 0, depth: 0 }],
    }),
  );
  assert.throws(() =>
    validateTraceSession({
      ...makeSession({}),
      events: [
        {
          type: 'variable_change',
          seq: 1,
          timestamp_ms: 0,
          line: 1,
          function: 'f',
          frame_id: 1,
          depth: 1,
          name: 'x',
          change_kind: 'created',
          value: { type: 'int' }, // missing repr/truncated/redacted
          previous_value: null,
        },
      ],
    }),
  );
});

test('parseCollectionPreview handles collections, redacted values and cycles safely', () => {
  assert.deepEqual(
    parseCollectionPreview({
      type: 'list',
      repr: '[10, 20, 30]',
      truncated: false,
      redacted: false,
    }).items,
    ['10', '20', '30'],
  );

  assert.deepEqual(
    parseCollectionPreview({
      type: 'dict',
      repr: "{'name': 'Ada', 'token': '[REDACTED]'}",
      truncated: false,
      redacted: true,
    }).entries,
    [
      { key: "'name'", value: "'Ada'" },
      { key: "'token'", value: "'[REDACTED]'" },
    ],
  );

  assert.equal(
    parseCollectionPreview({
      type: 'str',
      repr: '[REDACTED]',
      truncated: false,
      redacted: true,
    }).kind,
    'redacted',
  );

  assert.equal(
    parseCollectionPreview({
      type: 'list',
      repr: '[<circular list>, ...]',
      truncated: true,
      redacted: false,
    }).kind,
    'cycle',
  );
});

test('executionApi never sends arbitrary editor code to backend execution', () => {
  const apiPath = path.resolve(
    import.meta.dirname,
    '../src/services/executionApi.ts',
  );
  const source = fs.readFileSync(apiPath, 'utf-8');
  assert.match(source, /fixture_id:\s*fixtureId/);
  assert.match(source, /code:\s*''/);
  assert.doesNotMatch(source, /\beval\s*\(/);
  assert.doesNotMatch(source, /\/api\/executions\/remote/);
});
