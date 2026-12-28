import { API_BASE_URL } from '../config';
import {
  validateFixtureList,
  validateScenarioList,
  validateTraceSession,
  type FixtureSummary,
  type TraceSession,
} from '../types/trace';

async function requestJson(
  path: string,
  init: RequestInit,
): Promise<unknown> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.toLowerCase().includes('application/json');

  if (!response.ok) {
    if (isJson) {
      const errorBody = (await response.json().catch(() => null)) as {
        detail?: unknown;
        message?: unknown;
      } | null;
      if (errorBody) {
        if (typeof errorBody.detail === 'string') {
          throw new Error(`HTTP ${response.status}: ${errorBody.detail}`);
        }
        if (
          typeof errorBody.detail === 'object' &&
          errorBody.detail !== null &&
          'message' in errorBody.detail &&
          typeof errorBody.detail.message === 'string'
        ) {
          throw new Error(
            `HTTP ${response.status}: ${errorBody.detail.message}`,
          );
        }
        if (typeof errorBody.message === 'string') {
          throw new Error(`HTTP ${response.status}: ${errorBody.message}`);
        }
      }
    }
    throw new Error(`Request failed with HTTP ${response.status}`);
  }

  if (!isJson) {
    throw new Error(
      `Unexpected non-JSON response (HTTP ${response.status}) from ${path}`,
    );
  }

  return response.json();
}

export async function fetchTrustedFixtures(
  signal?: AbortSignal,
): Promise<FixtureSummary[]> {
  const payload = await requestJson('/api/executions/fixtures', {
    method: 'GET',
    signal,
  });
  return validateFixtureList(payload);
}

/**
 * Traces an allowlisted hardcoded backend fixture by ID.
 * Never transmits or executes arbitrary Monaco editor code.
 */
export async function runTrustedFixtureTrace(
  fixtureId: string,
  signal?: AbortSignal,
): Promise<TraceSession> {
  const payload = await requestJson('/api/executions/fixtures/trace', {
    method: 'POST',
    body: JSON.stringify({ fixture_id: fixtureId }),
    signal,
  });
  return validateTraceSession(payload);
}

export async function fetchMockScenarios(
  signal?: AbortSignal,
): Promise<string[]> {
  const payload = await requestJson('/api/executions/mock/scenarios', {
    method: 'GET',
    signal,
  });
  return validateScenarioList(payload);
}

/**
 * Requests a predefined simulated mock trace.
 * Never transmits arbitrary user code for local execution.
 */
export async function runMockTraceScenario(
  scenario: string,
  signal?: AbortSignal,
): Promise<TraceSession> {
  const payload = await requestJson('/api/executions/mock', {
    method: 'POST',
    body: JSON.stringify({
      language: 'python',
      scenario,
      code: '',
    }),
    signal,
  });
  return validateTraceSession(payload);
}
