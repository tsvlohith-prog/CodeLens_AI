import { useEffect, useRef, useState } from 'react';
import type * as Monaco from 'monaco-editor/editor';
import { getLanguageConfig, type EditorLanguageId } from '../editor/languages';
import { loadMonaco } from '../editor/monacoSetup';
import type { EditorThemeId } from '../editor/themes';

interface EditorPanelProps {
  code: string;
  onChange: (nextCode: string) => void;
  filename: string;
  languageId?: EditorLanguageId;
  theme: EditorThemeId;
  fontSize: number;
  dirty?: boolean;
  onSaveDraft?: () => void;
}

interface CursorPosition {
  line: number;
  column: number;
}

/**
 * Interactive Monaco Editor panel (Phase 2).
 * Uses monaco-editor directly (no React wrapper) and lazy-loads only the
 * editor core, Python grammar, and editor.worker when mounted.
 */
export function EditorPanel({
  code,
  onChange,
  filename,
  languageId = 'python',
  theme,
  fontSize,
  dirty = false,
  onSaveDraft,
}: EditorPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<typeof Monaco | null>(null);
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSaveDraft);
  const codeRef = useRef(code);
  const themeRef = useRef(theme);
  const fontSizeRef = useRef(fontSize);
  const languageRef = useRef(languageId);
  const isApplyingExternalUpdateRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cursor, setCursor] = useState<CursorPosition>({ line: 1, column: 1 });
  const [copied, setCopied] = useState(false);

  const languageConfig = getLanguageConfig(languageId);
  const lineCount = code.split('\n').length;

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onSaveRef.current = onSaveDraft;
  }, [onSaveDraft]);

  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  useEffect(() => {
    fontSizeRef.current = fontSize;
  }, [fontSize]);

  useEffect(() => {
    languageRef.current = languageId;
  }, [languageId]);

  // Initialize Monaco Editor once while mounted
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    const disposables: Monaco.IDisposable[] = [];

    loadMonaco()
      .then((monaco) => {
        if (disposed || !containerRef.current) {
          return;
        }

        monacoRef.current = monaco;
        const lang = getLanguageConfig(languageRef.current);
        const editorInstance = monaco.editor.create(containerRef.current, {
          value: codeRef.current,
          language: lang.monacoId,
          theme: themeRef.current,
          fontSize: fontSizeRef.current,
          fontFamily:
            "'JetBrains Mono', 'Cascadia Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          lineNumbers: 'on',
          matchBrackets: 'always',
          bracketPairColorization: { enabled: true },
          autoIndent: 'full',
          tabSize: 4,
          insertSpaces: true,
          folding: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          smoothScrolling: true,
          renderLineHighlight: 'all',
          roundedSelection: true,
          padding: { top: 14, bottom: 14 },
          automaticLayout: false,
          wordWrap: 'off',
          accessibilitySupport: 'auto',
          find: {
            addExtraSpaceOnTop: false,
            seedSearchStringFromSelection: 'selection',
          },
        });

        editorRef.current = editorInstance;

        editorInstance.addCommand(
          monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
          () => {
            onSaveRef.current?.();
          },
        );

        disposables.push(
          editorInstance.onDidChangeModelContent(() => {
            if (isApplyingExternalUpdateRef.current) {
              return;
            }
            const nextValue = editorInstance.getValue();
            codeRef.current = nextValue;
            onChangeRef.current(nextValue);
          }),
        );

        disposables.push(
          editorInstance.onDidChangeCursorPosition((event) => {
            setCursor({
              line: event.position.lineNumber,
              column: event.position.column,
            });
          }),
        );

        resizeObserver = new ResizeObserver(() => {
          editorInstance.layout();
        });
        resizeObserver.observe(containerRef.current);
        editorInstance.layout();

        setLoadError(null);
        setReady(true);
      })
      .catch((error: unknown) => {
        if (disposed) {
          return;
        }
        setLoadError(
          error instanceof Error
            ? error.message
            : 'Unable to load Monaco Editor.',
        );
      });

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      for (const disposable of disposables) {
        disposable.dispose();
      }
      editorRef.current?.dispose();
      editorRef.current = null;
      monacoRef.current = null;
    };
  }, []);

  // Synchronize external code updates (sample switch / reset)
  useEffect(() => {
    const editorInstance = editorRef.current;
    if (!editorInstance) {
      return;
    }
    const model = editorInstance.getModel();
    if (!model || model.getValue() === code) {
      return;
    }
    isApplyingExternalUpdateRef.current = true;
    model.setValue(code);
    editorInstance.setPosition({ lineNumber: 1, column: 1 });
    editorInstance.revealLine(1);
    isApplyingExternalUpdateRef.current = false;
  }, [code]);

  // Synchronize theme changes without re-creating the editor
  useEffect(() => {
    if (!ready || !monacoRef.current) {
      return;
    }
    monacoRef.current.editor.setTheme(theme);
  }, [ready, theme]);

  // Synchronize font size changes (including from Settings)
  useEffect(() => {
    editorRef.current?.updateOptions({ fontSize });
  }, [ready, fontSize]);

  // Synchronize language id cleanly for future C/Java/JS support
  useEffect(() => {
    const editorInstance = editorRef.current;
    const monaco = monacoRef.current;
    if (!ready || !editorInstance || !monaco) {
      return;
    }
    const model = editorInstance.getModel();
    if (!model) {
      return;
    }
    monaco.editor.setModelLanguage(model, getLanguageConfig(languageId).monacoId);
  }, [ready, languageId]);

  const handleOpenFind = () => {
    const editorInstance = editorRef.current;
    if (!editorInstance) {
      return;
    }
    editorInstance.focus();
    void editorInstance.getAction('actions.find')?.run();
  };

  const handleOpenReplace = () => {
    const editorInstance = editorRef.current;
    if (!editorInstance) {
      return;
    }
    editorInstance.focus();
    void editorInstance.getAction('editor.action.startFindReplaceAction')?.run();
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Fallback: select all in editor for manual copy
      const editorInstance = editorRef.current;
      const model = editorInstance?.getModel();
      if (editorInstance && model) {
        editorInstance.focus();
        editorInstance.setSelection(model.getFullModelRange());
      }
    }
  };

  return (
    <section className="editor-shell" aria-label="Monaco Code Editor">
      <div className="editor-tabbar">
        <div className="editor-tab">
          <span className="pill pill--cyan" style={{ padding: '1px 6px' }}>
            {languageConfig.shortLabel}
          </span>
          <span>{filename}</span>
          {dirty ? (
            <span
              className="editor-dirty-dot"
              title="Unsaved edits"
              aria-label="Unsaved edits"
            />
          ) : null}
        </div>

        <div className="toolbar-group">
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={handleOpenFind}
            disabled={!ready}
            title="Find (Ctrl+F)"
          >
            Find
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={handleOpenReplace}
            disabled={!ready}
            title="Find & Replace (Ctrl+H)"
          >
            Replace
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => void handleCopyCode()}
            title="Copy editor contents"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      <div className="editor-monaco-wrap">
        {!ready && !loadError ? (
          <div className="editor-loading" role="status">
            Loading Monaco Editor…
          </div>
        ) : null}

        {loadError ? (
          <div className="editor-loading notice notice--error" role="alert">
            <span>Failed to load Monaco Editor: {loadError}</span>
          </div>
        ) : null}

        <div
          ref={containerRef}
          className={`monaco-host${ready ? ' monaco-host--ready' : ''}`}
          aria-label={`${languageConfig.label} source code editor`}
        />
      </div>

      <div className="editor-statusbar">
        <span
          className="mono"
          title="Shortcuts: Ctrl+F Find · Ctrl+H Replace · Ctrl+S Save draft · F1 Commands"
        >
          {ready ? 'Monaco Ready' : loadError ? 'Editor Error' : 'Initializing…'}
          {' · '}
          {languageConfig.label}
          {' · UTF-8'}
        </span>
        <span className="mono">
          Ln {cursor.line}, Col {cursor.column} · {lineCount} lines · {fontSize}
          px
        </span>
      </div>
    </section>
  );
}
