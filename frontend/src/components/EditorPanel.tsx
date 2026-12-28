import { SAMPLE_PROGRAMS, type SampleProgram } from '../data/samples';

interface EditorPanelProps {
  sample?: SampleProgram;
  fontSize?: number;
}

/**
 * Structural placeholder prepared for Monaco Editor (Phase 2).
 * Displays static sample previews without executing code or bundling Monaco yet.
 */
export function EditorPanel({
  sample = SAMPLE_PROGRAMS[0],
  fontSize = 13,
}: EditorPanelProps) {
  const lines = sample.code.split('\n');

  return (
    <section className="editor-shell" aria-label="Python Editor Preview">
      <div className="editor-tabbar">
        <div className="editor-tab">
          <span className="pill pill--cyan" style={{ padding: '1px 6px' }}>
            PY
          </span>
          <span>{sample.filename}</span>
        </div>
        <span className="pill">Sample Preview · Read-Only</span>
      </div>

      <div className="editor-code-area" style={{ fontSize: `${fontSize}px` }}>
        <div className="editor-gutter" aria-hidden="true">
          {lines.map((_, index) => (
            <div key={index + 1}>{index + 1}</div>
          ))}
        </div>
        <pre className="editor-pre">
          <code>{sample.code}</code>
        </pre>
      </div>

      <div className="editor-statusbar">
        <span>Monaco Editor slot · Coming in Phase 2</span>
        <span className="mono">
          Python 3 · {lines.length} lines · UTF-8 · {fontSize}px
        </span>
      </div>
    </section>
  );
}
