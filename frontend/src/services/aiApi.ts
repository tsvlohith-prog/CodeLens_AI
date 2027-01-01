import { API_BASE_URL } from '../config';

export interface AiStatusSnapshot {
  deployment_scope: string;
  storage_mode: string;
  active_mode: string;
  effective_provider: string;
  effective_model: string;
  billing_scope: string;
  platform_gemini_configured: boolean;
  platform_gemini_available: boolean;
  platform_gemini_unavailable_reason: string | null;
  platform_gemini_model: string;
  platform_requests_used_today: number;
  platform_daily_limit: number;
  allow_deterministic_fallback: boolean;
  deterministic_available: boolean;
}

export interface AiExplainResult {
  summary: string;
  observed_facts: Array<{ text: string; seq: number | null; line: number | null }>;
  inferences: string[];
  suggestions: string[];
  active_provider: string;
  model: string;
  is_llm: boolean;
  fallback_used: boolean;
  fallback_reason: string | null;
  latency_ms: number;
}

export async function fetchAiStatus(signal?: AbortSignal): Promise<AiStatusSnapshot> {
  const res = await fetch(`${API_BASE_URL}/api/ai/status`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as AiStatusSnapshot;
}

export async function askAiExplain(
  question: string,
  sourceCode?: string,
  signal?: AbortSignal,
): Promise<AiExplainResult> {
  const res = await fetch(`${API_BASE_URL}/api/ai/explain`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      task: 'question',
      question: question.slice(0, 1800),
      source_code: sourceCode ? sourceCode.slice(0, 12000) : undefined,
    }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`AI explain request failed (HTTP ${res.status})`);
  }
  return (await res.json()) as AiExplainResult;
}
