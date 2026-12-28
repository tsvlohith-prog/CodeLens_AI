export type EditorLanguageId = 'python' | 'c' | 'java' | 'javascript';

export interface EditorLanguageConfig {
  id: EditorLanguageId;
  label: string;
  shortLabel: string;
  extension: string;
  monacoId: string;
  enabled: boolean;
  plannedNote?: string;
}

/**
 * Language registry prepared for future multi-language expansion.
 * Only Python is bundled in Phase 2 to keep the frontend lightweight.
 */
export const EDITOR_LANGUAGES: EditorLanguageConfig[] = [
  {
    id: 'python',
    label: 'Python 3',
    shortLabel: 'PY',
    extension: '.py',
    monacoId: 'python',
    enabled: true,
  },
  {
    id: 'c',
    label: 'C (Planned)',
    shortLabel: 'C',
    extension: '.c',
    monacoId: 'c',
    enabled: false,
    plannedNote: 'Planned after Python support is complete.',
  },
  {
    id: 'java',
    label: 'Java (Planned)',
    shortLabel: 'JV',
    extension: '.java',
    monacoId: 'java',
    enabled: false,
    plannedNote: 'Planned after Python support is complete.',
  },
  {
    id: 'javascript',
    label: 'JavaScript (Planned)',
    shortLabel: 'JS',
    extension: '.js',
    monacoId: 'javascript',
    enabled: false,
    plannedNote: 'Planned for a future phase.',
  },
];

export function getLanguageConfig(id: EditorLanguageId): EditorLanguageConfig {
  return (
    EDITOR_LANGUAGES.find((lang) => lang.id === id) ?? EDITOR_LANGUAGES[0]
  );
}
