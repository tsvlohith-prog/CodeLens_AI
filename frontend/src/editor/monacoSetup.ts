import type * as Monaco from 'monaco-editor/editor';
import { registerCustomThemes } from './themes';

let monacoPromise: Promise<typeof Monaco> | null = null;
let environmentConfigured = false;

/**
 * Lazily loads a lightweight Monaco Editor bundle with syntax highlighting for
 * Python, JavaScript, TypeScript, Java, C, and C++ using only editor.worker
 * (no heavy TS/HTML/CSS/JSON language workers).
 */
export function loadMonaco(): Promise<typeof Monaco> {
  if (monacoPromise) {
    return monacoPromise;
  }

  monacoPromise = (async () => {
    const [monaco, workerModule] = await Promise.all([
      import('monaco-editor/editor'),
      import('monaco-editor/editor/editor.worker?worker'),
      import('monaco-editor/editor/browser/coreCommands'),
      import('monaco-editor/features/codeEditor/register'),
      import('monaco-editor/features/codicon/register'),
      import('monaco-editor/features/bracketMatching/register'),
      import('monaco-editor/features/clipboard/register'),
      import('monaco-editor/features/comment/register'),
      import('monaco-editor/features/contextmenu/register'),
      import('monaco-editor/features/cursorUndo/register'),
      import('monaco-editor/features/find/register'),
      import('monaco-editor/features/folding/register'),
      import('monaco-editor/features/indentation/register'),
      import('monaco-editor/features/linesOperations/register'),
      import('monaco-editor/features/multicursor/register'),
      import('monaco-editor/features/wordHighlighter/register'),
      import('monaco-editor/features/wordOperations/register'),
      import('monaco-editor/features/quickCommand/register'),
      import('monaco-editor/languages/definitions/python/register'),
      import('monaco-editor/languages/definitions/javascript/register'),
      import('monaco-editor/languages/definitions/typescript/register'),
      import('monaco-editor/languages/definitions/java/register'),
      import('monaco-editor/languages/definitions/cpp/register'),
    ]);

    if (!environmentConfigured) {
      const EditorWorker = workerModule.default;
      const globalScope = self as typeof self & {
        MonacoEnvironment?: {
          getWorker: (moduleId: string, label: string) => Worker;
        };
      };
      globalScope.MonacoEnvironment = {
        getWorker() {
          return new EditorWorker();
        },
      };
      environmentConfigured = true;
    }

    registerCustomThemes(monaco);
    return monaco;
  })().catch((error) => {
    // Allow retry if lazy loading fails temporarily
    monacoPromise = null;
    throw error;
  });

  return monacoPromise;
}
