import { useState } from 'react';
import { EditorPanel } from '../components/EditorPanel';
import { EmptyState } from '../components/EmptyState';
import {
  IconBug,
  IconInfo,
  IconPlay,
  IconRefresh,
  IconSpark,
} from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import { SAMPLE_PROGRAMS, type SampleProgram } from '../data/samples';
import { EDITOR_LANGUAGES } from '../editor/languages';
import {
  EDITOR_THEMES,
  isEditorThemeId,
  type EditorThemeId,
} from '../editor/themes';

type InspectorTab = 'variables' | 'stack' | 'memory' | 'console';

interface CodeStudioPageProps {
  selectedSample: SampleProgram;
  code: string;
  dirty: boolean;
  saveStatus: string | null;
  onChangeCode: (nextCode: string) => void;
  onSelectSample: (sample: SampleProgram) => void;
  onResetCode: () => void;
  onSaveDraft: () => void;
  editorFontSize: number;
  editorTheme: EditorThemeId;
  onChangeEditorTheme: (theme: EditorThemeId) => void;
}

const INSPECTOR_TABS: { id: InspectorTab; label: string }[] = [
  { id: 'variables', label: 'Variables' },
  { id: 'stack', label: 'Call Stack' },
  { id: 'memory', label: 'Memory' },
  { id: 'console', label: 'Console' },
];

export function CodeStudioPage({
  selectedSample,
  code,
  dirty,
  saveStatus,
  onChangeCode,
  onSelectSample,
  onResetCode,
  onSaveDraft,
  editorFontSize,
  editorTheme,
  onChangeEditorTheme,
}: CodeStudioPageProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('variables');

  const handleLoadNextExample = () => {
    const currentIndex = SAMPLE_PROGRAMS.findIndex(
      (item) => item.id === selectedSample.id,
    );
    const nextIndex = (currentIndex + 1) % SAMPLE_PROGRAMS.length;
    onSelectSample(SAMPLE_PROGRAMS[nextIndex]);
  };

  return (
    <div className="stack">
      <PageHeader
        title="Code Studio"
        badge="Editor: Phase 2 Ready · Execution: Phase 3–4"
        subtitle="Edit Python code with Monaco Editor, switch themes, search/replace, and load starter examples. Remote execution arrives next."
      />

      <div className="notice notice--info" role="note">
        <IconInfo size={17} />
        <span>
          <strong>Safe editing mode:</strong> Monaco Editor is active for Python
          editing. User code is <strong>never executed locally</strong>; isolated
          remote execution and step-by-step tracing are planned for Phases 3–4
          and 7.
        </span>
      </div>

      <div className="studio-toolbar" aria-label="Editor controls">
        <div className="toolbar-group">
          <label htmlFor="studio-language" className="sr-only">
            Language
          </label>
          <select
            id="studio-language"
            className="select-control"
            value="python"
            onChange={() => {
              // Additional languages are prepared in src/editor/languages.ts
            }}
            title="Python 3 is active; C, Java, and JavaScript are planned later"
          >
            {EDITOR_LANGUAGES.map((lang) => (
              <option key={lang.id} value={lang.id} disabled={!lang.enabled}>
                {lang.label}
              </option>
            ))}
          </select>

          <label htmlFor="studio-sample" className="sr-only">
            Sample program
          </label>
          <select
            id="studio-sample"
            className="select-control"
            value={selectedSample.id}
            onChange={(event) => {
              const found = SAMPLE_PROGRAMS.find(
                (item) => item.id === event.target.value,
              );
              if (found) {
                onSelectSample(found);
              }
            }}
          >
            {SAMPLE_PROGRAMS.map((sample) => (
              <option key={sample.id} value={sample.id}>
                {sample.category}: {sample.title}
              </option>
            ))}
          </select>

          <label htmlFor="studio-theme" className="sr-only">
            Editor theme
          </label>
          <select
            id="studio-theme"
            className="select-control"
            value={editorTheme}
            onChange={(event) => {
              if (isEditorThemeId(event.target.value)) {
                onChangeEditorTheme(event.target.value);
              }
            }}
            title="Monaco Editor theme (synced with Settings)"
          >
            {EDITOR_THEMES.map((theme) => (
              <option key={theme.id} value={theme.id}>
                Theme: {theme.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn btn--sm"
            onClick={handleLoadNextExample}
          >
            Load example
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={onResetCode}
            title="Restore the selected sample's original code"
          >
            <IconRefresh size={14} />
            <span>Reset</span>
          </button>
        </div>

        <div className="toolbar-group">
          {saveStatus ? (
            <span className="pill pill--ok" role="status">
              {saveStatus}
            </span>
          ) : null}
          <button
            type="button"
            className="btn btn--sm"
            onClick={onSaveDraft}
            title="Save draft to local browser storage (Ctrl+S)"
          >
            Save draft
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled
            title="Remote execution arrives in Phase 3 (never executed locally)"
          >
            <IconPlay size={14} />
            <span>Run</span>
          </button>
          <button
            type="button"
            className="btn btn--sm"
            disabled
            title="Available after Phase 4 visualizer"
          >
            <IconSpark size={14} />
            <span>Visualize</span>
          </button>
          <button
            type="button"
            className="btn btn--sm"
            disabled
            title="Available after Phase 3–4 trace engine"
          >
            <IconBug size={14} />
            <span>Debug</span>
          </button>
        </div>
      </div>

      <div className="grid-studio">
        <EditorPanel
          code={code}
          onChange={onChangeCode}
          filename={selectedSample.filename}
          languageId="python"
          theme={editorTheme}
          fontSize={editorFontSize}
          dirty={dirty}
          onSaveDraft={onSaveDraft}
        />

        <aside className="panel panel--flush" aria-label="Execution Inspector">
          <div className="tabs-bar" role="tablist" aria-label="Inspector tabs">
            {INSPECTOR_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={`tab-btn${activeTab === tab.id ? ' tab-btn--active' : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div style={{ padding: 16 }}>
            {activeTab === 'variables' ? (
              <EmptyState
                compact
                badge="Phase 4"
                title="Variable Inspector awaits trace data"
                description="Names, types, current values, and mutation history will render here from real sys.settrace execution events."
              />
            ) : null}

            {activeTab === 'stack' ? (
              <EmptyState
                compact
                badge="Phase 4"
                title="Call Stack is empty"
                description="Active frames, function arguments, and return values will appear here during step-by-step execution."
              />
            ) : null}

            {activeTab === 'memory' ? (
              <EmptyState
                compact
                badge="Phase 4"
                title="Object & Reference View is empty"
                description="SVG diagrams for lists, dictionaries, and nested Python references will render from real execution snapshots."
              />
            ) : null}

            {activeTab === 'console' ? (
              <EmptyState
                compact
                badge="Phase 3"
                title="No output captured yet"
                description="Standard output, stderr, exceptions, and runtime duration will appear here once isolated remote execution is connected."
              />
            ) : null}
          </div>
        </aside>
      </div>

      <section className="panel" aria-label="Execution Timeline">
        <div className="panel-header" style={{ marginBottom: 10 }}>
          <div>
            <h2 className="panel-title">Execution Time Machine</h2>
            <p className="panel-subtitle">
              Step backward and forward through recorded trace states.
            </p>
          </div>
          <span className="pill">Coming in Phase 4</span>
        </div>
        <div className="toolbar-group">
          <button type="button" className="btn btn--sm" disabled>
            Prev
          </button>
          <button type="button" className="btn btn--sm" disabled>
            Play
          </button>
          <button type="button" className="btn btn--sm" disabled>
            Next
          </button>
          <span className="subtle-text mono" style={{ marginLeft: 8 }}>
            Step 0 / 0 · No trace loaded
          </span>
        </div>
      </section>
    </div>
  );
}
