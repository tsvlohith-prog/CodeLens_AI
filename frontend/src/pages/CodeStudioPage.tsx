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

type InspectorTab = 'variables' | 'stack' | 'memory' | 'console';

interface CodeStudioPageProps {
  selectedSample: SampleProgram;
  onSelectSample: (sample: SampleProgram) => void;
  editorFontSize: number;
}

const INSPECTOR_TABS: { id: InspectorTab; label: string }[] = [
  { id: 'variables', label: 'Variables' },
  { id: 'stack', label: 'Call Stack' },
  { id: 'memory', label: 'Memory' },
  { id: 'console', label: 'Console' },
];

export function CodeStudioPage({
  selectedSample,
  onSelectSample,
  editorFontSize,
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
        badge="Editor: Phase 2 · Execution: Phase 3–4"
        subtitle="Workspace layout prepared for Monaco Editor, remote Python execution, and live trace visualization."
      />

      <div className="notice notice--info" role="note">
        <IconInfo size={17} />
        <span>
          <strong>Preview mode:</strong> Monaco Editor, remote code execution,
          and step-by-step tracing are not enabled yet. You can switch between
          static Python sample previews below.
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
            disabled
            title="Python ships first; C, Java, and JavaScript are planned later"
          >
            <option value="python">Python 3</option>
          </select>

          <label htmlFor="studio-sample" className="sr-only">
            Sample preview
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
                Sample: {sample.title}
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
            onClick={() => onSelectSample(SAMPLE_PROGRAMS[0])}
          >
            <IconRefresh size={14} />
            <span>Reset</span>
          </button>
        </div>

        <div className="toolbar-group">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled
            title="Available after Phase 3 execution engine"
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
          <button
            type="button"
            className="btn btn--sm"
            disabled
            title="Saving programs arrives in Phase 2"
          >
            Save
          </button>
        </div>
      </div>

      <div className="grid-studio">
        <EditorPanel sample={selectedSample} fontSize={editorFontSize} />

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
