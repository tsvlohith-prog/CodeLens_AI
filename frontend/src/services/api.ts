import { API_BASE_URL } from '../config';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  version: string;
  environment: string;
  database: 'ok' | 'error';
}

export async function fetchBackendHealth(
  signal?: AbortSignal,
): Promise<HealthResponse> {
  const response = await fetch(`${API_BASE_URL}/health`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.toLowerCase().includes('application/json');

  if (!response.ok) {
    if (isJson) {
      const errorBody = (await response.json().catch(() => null)) as {
        detail?: unknown;
        status?: unknown;
      } | null;
      if (errorBody && typeof errorBody.detail === 'string') {
        throw new Error(
          `Health check failed with HTTP ${response.status}: ${errorBody.detail}`,
        );
      }
    }
    throw new Error(`Health check failed with HTTP ${response.status}`);
  }

  if (!isJson) {
    throw new Error(
      `Health check returned unexpected content type (HTTP ${response.status})`,
    );
  }

  const data = (await response.json()) as Partial<HealthResponse>;

  if (
    (data.status !== 'ok' && data.status !== 'degraded') ||
    typeof data.service !== 'string' ||
    typeof data.version !== 'string' ||
    typeof data.environment !== 'string' ||
    (data.database !== 'ok' && data.database !== 'error')
  ) {
    throw new Error('Health check returned an invalid response payload');
  }

  return data as HealthResponse;
}
