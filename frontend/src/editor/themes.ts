import type * as Monaco from 'monaco-editor/editor';

export type EditorThemeId = 'codelens-dark' | 'vs-dark' | 'hc-black' | 'vs';

export interface EditorThemeOption {
  id: EditorThemeId;
  label: string;
}

export const EDITOR_THEMES: EditorThemeOption[] = [
  { id: 'codelens-dark', label: 'CodeLens Dark' },
  { id: 'vs-dark', label: 'VS Dark' },
  { id: 'hc-black', label: 'High Contrast' },
  { id: 'vs', label: 'VS Light' },
];

export const DEFAULT_EDITOR_THEME: EditorThemeId = 'codelens-dark';

export function isEditorThemeId(value: string): value is EditorThemeId {
  return EDITOR_THEMES.some((theme) => theme.id === value);
}

let themesRegistered = false;

export function registerCustomThemes(monaco: typeof Monaco): void {
  if (themesRegistered) {
    return;
  }

  monaco.editor.defineTheme('codelens-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '', foreground: 'e2ebfa', background: '080d18' },
      { token: 'comment', foreground: '64748b', fontStyle: 'italic' },
      { token: 'keyword', foreground: '60a5fa', fontStyle: 'bold' },
      { token: 'string', foreground: '6ee7b7' },
      { token: 'string.escape', foreground: '34d399' },
      { token: 'number', foreground: 'fbbf24' },
      { token: 'number.hex', foreground: 'f59e0b' },
      { token: 'delimiter', foreground: '94a3b8' },
      { token: 'delimiter.parenthesis', foreground: '93c5fd' },
      { token: 'delimiter.bracket', foreground: '22d3ee' },
      { token: 'delimiter.curly', foreground: 'a5b4fc' },
      { token: 'tag', foreground: 'c084fc' },
      { token: 'identifier', foreground: 'e2ebfa' },
    ],
    colors: {
      'editor.background': '#080d18',
      'editor.foreground': '#e2ebfa',
      'editor.lineHighlightBackground': '#0f1729',
      'editor.selectionBackground': '#1d4ed855',
      'editor.inactiveSelectionBackground': '#1e3a8a38',
      'editorLineNumber.foreground': '#475569',
      'editorLineNumber.activeForeground': '#22d3ee',
      'editorCursor.foreground': '#22d3ee',
      'editorIndentGuide.background1': '#1e293b',
      'editorIndentGuide.activeBackground1': '#3b82f6',
      'editorBracketMatch.background': '#22d3ee22',
      'editorBracketMatch.border': '#22d3ee88',
      'editorWidget.background': '#0f1729',
      'editorWidget.border': '#24304a',
      'input.background': '#070b14',
      'input.border': '#334155',
      'input.foreground': '#e2ebfa',
      'focusBorder': '#22d3ee',
      'scrollbarSlider.background': '#47556944',
      'scrollbarSlider.hoverBackground': '#64748b66',
    },
  });

  themesRegistered = true;
}
