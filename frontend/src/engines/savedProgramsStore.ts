/**
 * Local browser library for user-authored custom programs (max 40 programs).
 * Works across Python, JavaScript, TypeScript, Java, C, and C++ with zero
 * backend storage or arbitrary server execution.
 */

import type { EditorLanguageId } from '../editor/languages';

const SAVED_PROGRAMS_KEY = 'codelens.savedPrograms.v1';
const MAX_SAVED_PROGRAMS = 40;

export interface SavedCustomProgram {
  id: string;
  name: string;
  language: EditorLanguageId;
  code: string;
  stdin: string;
  updatedAt: string;
}

export function loadSavedPrograms(): SavedCustomProgram[] {
  try {
    const raw = localStorage.getItem(SAVED_PROGRAMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_SAVED_PROGRAMS) : [];
  } catch {
    return [];
  }
}

function persist(items: SavedCustomProgram[]): SavedCustomProgram[] {
  const capped = items.slice(0, MAX_SAVED_PROGRAMS);
  try {
    localStorage.setItem(SAVED_PROGRAMS_KEY, JSON.stringify(capped));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
  return capped;
}

export function upsertSavedProgram(input: {
  id?: string;
  name: string;
  language: EditorLanguageId;
  code: string;
  stdin: string;
}): { items: SavedCustomProgram[]; saved: SavedCustomProgram } {
  const existing = loadSavedPrograms();
  const cleanName = input.name.trim().slice(0, 64) || `custom-${input.language}`;
  const now = new Date().toISOString();
  const matchIdx = input.id
    ? existing.findIndex((p) => p.id === input.id)
    : existing.findIndex(
        (p) => p.name.toLowerCase() === cleanName.toLowerCase() && p.language === input.language,
      );

  const saved: SavedCustomProgram = {
    id: matchIdx >= 0 ? existing[matchIdx].id : `prog-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    language: input.language,
    code: input.code,
    stdin: input.stdin,
    updatedAt: now,
  };

  const next =
    matchIdx >= 0
      ? [saved, ...existing.filter((_, i) => i !== matchIdx)]
      : [saved, ...existing];
  return { items: persist(next), saved };
}

export function deleteSavedProgram(id: string): SavedCustomProgram[] {
  return persist(loadSavedPrograms().filter((p) => p.id !== id));
}
