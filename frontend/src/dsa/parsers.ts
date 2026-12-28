const MAX_ARRAY_LENGTH = 16;
const MIN_INT = -9999;
const MAX_INT = 9999;

export interface ParseResult<T> {
  ok: true;
  value: T;
}

export interface ParseError {
  ok: false;
  error: string;
}

export type Parsed<T> = ParseResult<T> | ParseError;

export function parseInteger(raw: string, label = 'Value'): Parsed<number> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: `${label} is required.` };
  }
  if (!/^-?\d+$/.test(trimmed)) {
    return { ok: false, error: `${label} must be a whole integer.` };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < MIN_INT || num > MAX_INT) {
    return {
      ok: false,
      error: `${label} must be between ${MIN_INT} and ${MAX_INT}.`,
    };
  }
  return { ok: true, value: num };
}

export function parseNonNegativeInt(
  raw: string,
  max: number,
  label = 'Index',
): Parsed<number> {
  const parsed = parseInteger(raw, label);
  if (!parsed.ok) {
    return parsed;
  }
  if (parsed.value < 0 || parsed.value > max) {
    return { ok: false, error: `${label} must be between 0 and ${max}.` };
  }
  return parsed;
}

export function parseNumberArray(
  raw: string,
  minLen = 1,
  maxLen = MAX_ARRAY_LENGTH,
): Parsed<number[]> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter comma-separated integers (e.g. 8, 3, 5, 1).' };
  }
  const tokens = trimmed.split(/[,\s]+/).filter(Boolean);
  if (tokens.length < minLen) {
    return { ok: false, error: `Enter at least ${minLen} integer(s).` };
  }
  if (tokens.length > maxLen) {
    return { ok: false, error: `Please enter at most ${maxLen} integers.` };
  }
  const numbers: number[] = [];
  for (const token of tokens) {
    const parsed = parseInteger(token, `Value "${token}"`);
    if (!parsed.ok) {
      return parsed;
    }
    numbers.push(parsed.value);
  }
  return { ok: true, value: numbers };
}

export function parseNodeId(raw: string): Parsed<string> {
  const normalized = raw.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{0,2}$/.test(normalized)) {
    return {
      ok: false,
      error: 'Node ID must start with a letter (1–3 chars, e.g. A, B1).',
    };
  }
  return { ok: true, value: normalized };
}

export function parseEdgeInput(raw: string): Parsed<{
  from: string;
  to: string;
  weight: number;
}> {
  const trimmed = raw.trim();
  const match = trimmed.match(
    /^([A-Za-z][A-Za-z0-9]{0,2})\s*[-–>,\s]\s*([A-Za-z][A-Za-z0-9]{0,2})(?:\s*[:=,\s]\s*(-?\d+))?$/,
  );
  if (!match) {
    return {
      ok: false,
      error: 'Use format "A-B:4" (or "A B 4"; weight defaults to 1).',
    };
  }
  const from = match[1].toUpperCase();
  const to = match[2].toUpperCase();
  if (from === to) {
    return { ok: false, error: 'Self-loops are not supported here.' };
  }
  const weight = match[3] !== undefined ? Number(match[3]) : 1;
  if (!Number.isSafeInteger(weight) || weight < -999 || weight > 999) {
    return { ok: false, error: 'Edge weight must be between -999 and 999.' };
  }
  return { ok: true, value: { from, to, weight } };
}

export function parseHashKeyValue(
  rawKey: string,
  rawValue: string,
): Parsed<{ key: string; value: string }> {
  const key = rawKey.trim();
  const value = rawValue.trim();
  if (!key) {
    return { ok: false, error: 'Key cannot be empty.' };
  }
  if (key.length > 20) {
    return { ok: false, error: 'Key must be 20 characters or fewer.' };
  }
  if (value.length > 24) {
    return { ok: false, error: 'Value must be 24 characters or fewer.' };
  }
  return { ok: true, value: { key, value: value || key } };
}
