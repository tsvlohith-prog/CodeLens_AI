/**
 * Local browser storage for custom Code Studio runs (max 25 entries).
 * Keeps user programs and execution summaries private to their browser without
 * sending arbitrary code to the backend database.
 */

import type { EditorLanguageId } from '../editor/languages';
import type { TraceSession } from '../types/trace';

const CUSTOM_HISTORY_KEY = 'codelens.customRuns.v1';
const MAX_CUSTOM_RUNS = 25;

export interface CustomRunRecord {
  id: string;
  title: string;
  language: EditorLanguageId;
  executionMode: TraceSession['execution_mode'];
  code: string;
  stdin: string;
  steps: number;
  status: TraceSession['status'];
  stdoutPreview: string;
  createdAt: string;
}

export function loadCustomRuns(): CustomRunRecord[] {
  try {
    const raw = localStorage.getItem(CUSTOM_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_CUSTOM_RUNS) : [];
  } catch {
    return [];
  }
}

export function saveCustomRun(
  entry: Omit<CustomRunRecord, 'id' | 'createdAt'>,
): CustomRunRecord[] {
  const existing = loadCustomRuns();
  const next: CustomRunRecord = {
    ...entry,
    id: `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  };
  const updated = [next, ...existing].slice(0, MAX_CUSTOM_RUNS);
  try {
    localStorage.setItem(CUSTOM_HISTORY_KEY, JSON.stringify(updated));
  } catch {
    // Ignore quota / privacy mode errors
  }
  return updated;
}

export function deleteCustomRun(id: string): CustomRunRecord[] {
  const updated = loadCustomRuns().filter((r) => r.id !== id);
  try {
    localStorage.setItem(CUSTOM_HISTORY_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
  return updated;
}
