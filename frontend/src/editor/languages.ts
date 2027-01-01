export type EditorLanguageId =
  | 'python'
  | 'javascript'
  | 'typescript'
  | 'java'
  | 'c'
  | 'cpp';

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
 * Multi-language registry for Code Studio (syntax highlighting + browser-local
 * safe step tracer). C reuses Monaco's C/C++ grammar cleanly.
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
    id: 'javascript',
    label: 'JavaScript',
    shortLabel: 'JS',
    extension: '.js',
    monacoId: 'javascript',
    enabled: true,
  },
  {
    id: 'typescript',
    label: 'TypeScript',
    shortLabel: 'TS',
    extension: '.ts',
    monacoId: 'typescript',
    enabled: true,
  },
  {
    id: 'java',
    label: 'Java',
    shortLabel: 'JV',
    extension: '.java',
    monacoId: 'java',
    enabled: true,
  },
  {
    id: 'c',
    label: 'C',
    shortLabel: 'C',
    extension: '.c',
    monacoId: 'cpp',
    enabled: true,
  },
  {
    id: 'cpp',
    label: 'C++',
    shortLabel: 'C++',
    extension: '.cpp',
    monacoId: 'cpp',
    enabled: true,
  },
];

export function getLanguageConfig(id: EditorLanguageId): EditorLanguageConfig {
  return (
    EDITOR_LANGUAGES.find((lang) => lang.id === id) ?? EDITOR_LANGUAGES[0]
  );
}
