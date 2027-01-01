import {
  validateAgentConnectorsResponse,
  validateAgentInvestigateResponse,
  validateAgentStatusResponse,
  type AgentConnectorsResponse,
  type AgentHistoryResponse,
  type AgentInvestigateRequest,
  type AgentInvestigateResponse,
  type AgentStatusResponse,
  type GitHubAuthStatusResponse,
} from '../types/agent.ts';

export class AgentApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = 'AgentApiError';
    this.status = status;
    this.code = code;
  }
}

export interface AgentApiClientOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;

function extractErrorDetail(body: unknown): { code: string | null; message: string | null } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { code: null, message: null };
  }
  const record = body as Record<string, unknown>;
  if (typeof record.detail === 'string') {
    return { code: null, message: record.detail };
  }
  if (typeof record.detail === 'object' && record.detail !== null && !Array.isArray(record.detail)) {
    const detail = record.detail as Record<string, unknown>;
    return {
      code: typeof detail.code === 'string' ? detail.code : null,
      message: typeof detail.message === 'string' ? detail.message : null,
    };
  }
  if (Array.isArray(record.detail) && record.detail.length > 0) {
    const first = record.detail[0] as Record<string, unknown>;
    if (first && typeof first.msg === 'string') {
      return { code: 'validation_error', message: first.msg };
    }
  }
  if (typeof record.message === 'string') {
    return { code: null, message: record.message };
  }
  return { code: null, message: null };
}

function buildCombinedSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (callerSignal) {
        callerSignal.removeEventListener('abort', onCallerAbort);
      }
    },
    didTimeout: () => timedOut,
  };
}

export function createAgentApiClient(options: AgentApiClientOptions) {
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const defaultTimeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function requestJson(
    path: string,
    init: RequestInit,
    callerSignal?: AbortSignal,
    timeoutMs: number = defaultTimeoutMs,
  ): Promise<unknown> {
    const combined = buildCombinedSignal(callerSignal, timeoutMs);
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        signal: combined.signal,
        headers: {
          Accept: 'application/json',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
        },
      });
    } catch (err) {
      if (combined.didTimeout()) {
        throw new AgentApiError(
          'Request timed out waiting for the CodeLens backend.',
          504,
          'request_timeout',
        );
      }
      if (err instanceof Error && err.name === 'AbortError') {
        throw new AgentApiError('Request was cancelled.', 0, 'cancelled');
      }
      throw new AgentApiError(
        'Could not reach the CodeLens backend. Ensure the FastAPI server is running.',
        0,
        'network_error',
      );
    } finally {
      combined.cleanup();
    }

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.toLowerCase().includes('application/json');

    if (!response.ok) {
      if (isJson) {
        const errBody = await response.json().catch(() => null);
        const { code, message } = extractErrorDetail(errBody);
        if (message) {
          throw new AgentApiError(message, response.status, code);
        }
      }
      throw new AgentApiError(
        `Request failed with HTTP ${response.status}.`,
        response.status,
        null,
      );
    }

    if (!isJson) {
      throw new AgentApiError(
        `Unexpected non-JSON response (HTTP ${response.status}) from backend.`,
        502,
        'invalid_content_type',
      );
    }

    try {
      return await response.json();
    } catch {
      throw new AgentApiError(
        'Backend returned malformed JSON data.',
        502,
        'malformed_json',
      );
    }
  }

  return {
    async fetchAgentStatus(signal?: AbortSignal): Promise<AgentStatusResponse> {
      const payload = await requestJson('/api/agent/status', { method: 'GET' }, signal, 10_000);
      try {
        return validateAgentStatusResponse(payload);
      } catch {
        throw new AgentApiError(
          'Backend returned an invalid agent status payload.',
          502,
          'invalid_response_schema',
        );
      }
    },

    async fetchAgentConnectors(signal?: AbortSignal): Promise<AgentConnectorsResponse> {
      const payload = await requestJson(
        '/api/agent/connectors',
        { method: 'GET' },
        signal,
        25_000,
      );
      try {
        return validateAgentConnectorsResponse(payload);
      } catch {
        throw new AgentApiError(
          'Backend returned an invalid connector status payload.',
          502,
          'invalid_response_schema',
        );
      }
    },

    async investigateRepository(
      request: AgentInvestigateRequest,
      signal?: AbortSignal,
    ): Promise<AgentInvestigateResponse> {
      const body = JSON.stringify({
        task: request.task ?? 'investigate_repo',
        owner: request.owner,
        repo: request.repo,
        ref: request.ref ?? null,
        target_path: request.target_path ?? null,
        max_files: Math.max(1, Math.min(10, request.max_files ?? 5)),
        include_ai_explanation: Boolean(request.include_ai_explanation),
        ai_question: request.ai_question ?? '',
        ai_mode_override: request.ai_mode_override ?? null,
      });
      const payload = await requestJson(
        '/api/agent/investigate',
        { method: 'POST', body },
        signal,
        defaultTimeoutMs,
      );
      try {
        return validateAgentInvestigateResponse(payload);
      } catch {
        throw new AgentApiError(
          'Backend returned a malformed or unsafe investigation payload.',
          502,
          'invalid_response_schema',
        );
      }
    },

    async investigatePublicRepository(
      request: AgentInvestigateRequest,
      signal?: AbortSignal,
    ): Promise<AgentInvestigateResponse> {
      const body = JSON.stringify({
        task: request.task ?? 'investigate_repo',
        owner: request.owner,
        repo: request.repo,
        ref: request.ref ?? null,
        target_path: request.target_path ?? null,
        max_files: Math.max(1, Math.min(10, request.max_files ?? 5)),
        include_ai_explanation: Boolean(request.include_ai_explanation),
        ai_question: request.ai_question ?? '',
        ai_mode_override: request.ai_mode_override ?? null,
      });
      const payload = await requestJson(
        '/api/agent/investigate/public',
        { method: 'POST', body },
        signal,
        defaultTimeoutMs,
      );
      try {
        return validateAgentInvestigateResponse(payload);
      } catch {
        throw new AgentApiError(
          'Backend returned a malformed or unsafe public investigation payload.',
          502,
          'invalid_response_schema',
        );
      }
    },

    async fetchInvestigationHistory(signal?: AbortSignal): Promise<AgentHistoryResponse> {
      const payload = await requestJson('/api/agent/history', { method: 'GET' }, signal, 10_000);
      if (typeof payload !== 'object' || payload === null || !Array.isArray((payload as { items?: unknown }).items)) {
        throw new AgentApiError('Invalid investigation history response.', 502, 'invalid_response_schema');
      }
      return payload as AgentHistoryResponse;
    },

    async fetchInvestigationDetail(
      jobId: string,
      signal?: AbortSignal,
    ): Promise<AgentInvestigateResponse> {
      const payload = await requestJson(
        `/api/agent/history/${encodeURIComponent(jobId)}`,
        { method: 'GET' },
        signal,
        10_000,
      );
      return validateAgentInvestigateResponse(payload);
    },

    async fetchGithubAuthStatus(signal?: AbortSignal): Promise<GitHubAuthStatusResponse> {
      const payload = await requestJson('/api/agent/auth/status', { method: 'GET' }, signal, 10_000);
      return payload as GitHubAuthStatusResponse;
    },
  };
}
