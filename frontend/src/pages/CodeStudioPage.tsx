import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorPanel } from '../components/EditorPanel';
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
import {
  fetchMockScenarios,
  fetchTrustedFixtures,
  runMockTraceScenario,
  runTrustedFixtureTrace,
} from '../services/executionApi';
import type { FixtureSummary, TraceSession } from '../types/trace';
import { CallStackPanel } from '../visualizer/CallStackPanel';
import { ConsolePanel } from '../visualizer/ConsolePanel';
import {
  ExecutionTimeline,
  type PlaybackSpeed,
} from '../visualizer/ExecutionTimeline';
import { MemoryVisualizer } from '../visualizer/MemoryVisualizer';
import { buildStepSnapshots } from '../visualizer/traceState';
import { VariableInspector } from '../visualizer/VariableInspector';

type InspectorTab = 'variables' | 'stack' | 'memory' | 'console';
type TraceSourceKind = 'fixture' | 'mock';
type EditorViewMode = 'draft' | 'trace';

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

const SPEED_INTERVAL_MS: Record<PlaybackSpeed, number> = {
  0.5: 900,
  1: 480,
  2: 240,
  4: 120,
};

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('.monaco-editor'));
}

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
  const [viewMode, setViewMode] = useState<EditorViewMode>('draft');

  // Trusted fixture & mock scenario catalogs loaded from Phase 3 backend
  const [sourceKind, setSourceKind] = useState<TraceSourceKind>('fixture');
  const [fixtures, setFixtures] = useState<FixtureSummary[]>([]);
  const [mockScenarios, setMockScenarios] = useState<string[]>([]);
  const [selectedFixtureId, setSelectedFixtureId] = useState('');
  const [selectedMockScenario, setSelectedMockScenario] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // Active trace session & Time Machine state
  const [traceSession, setTraceSession] = useState<TraceSession | null>(null);
  const [traceFilename, setTraceFilename] = useState('trace.py');
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);

  const traceAbortRef = useRef<AbortController | null>(null);

  const loadCatalogs = useCallback(async (signal?: AbortSignal) => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const [fixtureList, scenarioList] = await Promise.all([
        fetchTrustedFixtures(signal),
        fetchMockScenarios(signal),
      ]);
      if (signal?.aborted) {
        return;
      }
      setFixtures(fixtureList);
      setMockScenarios(scenarioList);
      setSelectedFixtureId((prev) => {
        if (prev && fixtureList.some((f) => f.fixture_id === prev)) {
          return prev;
        }
        return (
          fixtureList.find((f) => f.fixture_id === 'recursion_factorial')
            ?.fixture_id ??
          fixtureList[0]?.fixture_id ??
          ''
        );
      });
      setSelectedMockScenario((prev) => {
        if (prev && scenarioList.includes(prev)) {
          return prev;
        }
        return scenarioList[0] ?? '';
      });
    } catch (error) {
      if (signal?.aborted) {
        return;
      }
      setCatalogError(
        error instanceof Error
          ? error.message
          : 'Unable to load execution fixtures from backend.',
      );
    } finally {
      if (!signal?.aborted) {
        setCatalogLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadCatalogs(controller.signal);
    return () => {
      controller.abort();
      traceAbortRef.current?.abort();
    };
  }, [loadCatalogs]);

  const snapshots = useMemo(
    () => (traceSession ? buildStepSnapshots(traceSession) : []),
    [traceSession],
  );
  const totalSteps = snapshots.length;
  const clampedStepIndex =
    totalSteps > 0 ? Math.min(Math.max(0, stepIndex), totalSteps - 1) : 0;
  const currentSnapshot =
    totalSteps > 0 ? snapshots[clampedStepIndex] : null;

  // Automatic playback timer; stops cleanly at final step
  useEffect(() => {
    if (!isPlaying || totalSteps <= 1) {
      return;
    }
    const intervalId = window.setInterval(() => {
      setStepIndex((prev) => {
        if (prev >= totalSteps - 1) {
          setIsPlaying(false);
          return totalSteps - 1;
        }
        return prev + 1;
      });
    }, SPEED_INTERVAL_MS[speed]);

    return () => window.clearInterval(intervalId);
  }, [isPlaying, speed, totalSteps]);

  const handleLoadTrace = async () => {
    traceAbortRef.current?.abort();
    const controller = new AbortController();
    traceAbortRef.current = controller;

    setIsPlaying(false);
    setTraceLoading(true);
    setTraceError(null);

    try {
      if (sourceKind === 'fixture') {
        if (!selectedFixtureId) {
          throw new Error('Select a trusted fixture first.');
        }
        const session = await runTrustedFixtureTrace(
          selectedFixtureId,
          controller.signal,
        );
        if (controller.signal.aborted) {
          return;
        }
        const meta = fixtures.find((f) => f.fixture_id === selectedFixtureId);
        setTraceSession(session);
        setTraceFilename(meta?.filename ?? `${selectedFixtureId}.py`);
      } else {
        if (!selectedMockScenario) {
          throw new Error('Select a simulated mock scenario first.');
        }
        const session = await runMockTraceScenario(
          selectedMockScenario,
          controller.signal,
        );
        if (controller.signal.aborted) {
          return;
        }
        setTraceSession(session);
        setTraceFilename(`${selectedMockScenario}_simulated.py`);
      }

      setStepIndex(0);
      setViewMode('trace');
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      setTraceSession(null);
      setStepIndex(0);
      setTraceError(
        error instanceof Error ? error.message : 'Unable to load trace.',
      );
    } finally {
      if (!controller.signal.aborted) {
        setTraceLoading(false);
      }
    }
  };

  const handlePrev = useCallback(() => {
    setIsPlaying(false);
    setStepIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const handleNext = useCallback(() => {
    setIsPlaying(false);
    setStepIndex((prev) => Math.min(Math.max(0, totalSteps - 1), prev + 1));
  }, [totalSteps]);

  const handleResetPlayback = useCallback(() => {
    setIsPlaying(false);
    setStepIndex(0);
  }, []);

  const handleTogglePlay = useCallback(() => {
    if (totalSteps <= 1) {
      return;
    }
    setIsPlaying((prev) => {
      if (!prev && clampedStepIndex >= totalSteps - 1) {
        setStepIndex(0);
      }
      return !prev;
    });
  }, [totalSteps, clampedStepIndex]);

  const handleSeek = useCallback(
    (nextIndex: number) => {
      setIsPlaying(false);
      setStepIndex(Math.min(Math.max(0, nextIndex), Math.max(0, totalSteps - 1)));
    },
    [totalSteps],
  );

  // Timeline keyboard shortcuts (ignored when typing inside inputs or Monaco)
  useEffect(() => {
    if (totalSteps === 0) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        isEditableKeyboardTarget(event.target)
      ) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handlePrev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleNext();
      } else if (event.key === ' ') {
        event.preventDefault();
        handleTogglePlay();
      } else if (event.key === 'Home') {
        event.preventDefault();
        handleResetPlayback();
      } else if (event.key === 'End') {
        event.preventDefault();
        handleSeek(totalSteps - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    totalSteps,
    handlePrev,
    handleNext,
    handleTogglePlay,
    handleResetPlayback,
    handleSeek,
  ]);

  const handleLoadNextExample = () => {
    const currentIndex = SAMPLE_PROGRAMS.findIndex(
      (item) => item.id === selectedSample.id,
    );
    const nextIndex = (currentIndex + 1) % SAMPLE_PROGRAMS.length;
    onSelectSample(SAMPLE_PROGRAMS[nextIndex]);
    setViewMode('draft');
  };

  const traceSourceCode = traceSession?.source_code ?? null;
  const showingTraceSource =
    viewMode === 'trace' && traceSession !== null && traceSourceCode !== null;
  const draftDiffersFromTrace =
    traceSourceCode !== null && code.trim() !== traceSourceCode.trim();

  const topFrame =
    currentSnapshot && currentSnapshot.frames.length > 0
      ? currentSnapshot.frames[currentSnapshot.frames.length - 1]
      : null;
  const varCount = currentSnapshot
    ? currentSnapshot.frames.reduce(
        (sum, frame) => sum + Object.keys(frame.locals).length,
        0,
      )
    : 0;
  const stackCount = currentSnapshot ? currentSnapshot.frames.length : 0;
  const consoleCount = currentSnapshot
    ? currentSnapshot.consoleEntries.length
    : 0;

  return (
    <div className="stack">
      <PageHeader
        title="Code Studio"
        badge="Phase 4 · Interactive Visualizer"
        subtitle="Edit Python in Monaco Editor and step through real Phase 3 trusted fixture traces or clearly labeled simulated mock traces."
      />

      <div className="notice notice--info" role="note">
        <IconInfo size={17} />
        <span>
          <strong>Safe execution boundary:</strong> Arbitrary Monaco editor code
          is <strong>never executed locally</strong>. Load an allowlisted{' '}
          <strong>trusted fixture</strong> for real{' '}
          <span className="mono">sys.settrace</span> events, or a{' '}
          <strong>simulated mock</strong> scenario.
        </span>
      </div>

      {/* Trace loader bar */}
      <section className="panel viz-loader-bar" aria-label="Trace source loader">
        <div className="toolbar-group">
          <div className="viz-mode-switch" role="group" aria-label="Trace source type">
            <button
              type="button"
              className={`tab-btn${sourceKind === 'fixture' ? ' tab-btn--active' : ''}`}
              onClick={() => setSourceKind('fixture')}
            >
              Trusted Fixture
            </button>
            <button
              type="button"
              className={`tab-btn${sourceKind === 'mock' ? ' tab-btn--active' : ''}`}
              onClick={() => setSourceKind('mock')}
            >
              Mock (SIMULATED)
            </button>
          </div>

          {sourceKind === 'fixture' ? (
            <>
              <label htmlFor="trace-fixture-select" className="sr-only">
                Trusted Python fixture
              </label>
              <select
                id="trace-fixture-select"
                className="select-control"
                value={selectedFixtureId}
                disabled={catalogLoading || fixtures.length === 0}
                onChange={(event) => setSelectedFixtureId(event.target.value)}
              >
                {fixtures.length === 0 ? (
                  <option value="">
                    {catalogLoading
                      ? 'Loading fixtures…'
                      : 'No fixtures available'}
                  </option>
                ) : (
                  fixtures.map((fixture) => (
                    <option key={fixture.fixture_id} value={fixture.fixture_id}>
                      {fixture.category}: {fixture.title}
                    </option>
                  ))
                )}
              </select>
            </>
          ) : (
            <>
              <label htmlFor="trace-mock-select" className="sr-only">
                Simulated mock scenario
              </label>
              <select
                id="trace-mock-select"
                className="select-control"
                value={selectedMockScenario}
                disabled={catalogLoading || mockScenarios.length === 0}
                onChange={(event) => setSelectedMockScenario(event.target.value)}
              >
                {mockScenarios.length === 0 ? (
                  <option value="">
                    {catalogLoading
                      ? 'Loading scenarios…'
                      : 'No scenarios available'}
                  </option>
                ) : (
                  mockScenarios.map((scenario) => (
                    <option key={scenario} value={scenario}>
                      SIMULATED: {scenario}
                    </option>
                  ))
                )}
              </select>
            </>
          )}

          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => void handleLoadTrace()}
            disabled={
              traceLoading ||
              catalogLoading ||
              (sourceKind === 'fixture'
                ? !selectedFixtureId
                : !selectedMockScenario)
            }
          >
            <IconSpark size={14} />
            <span>
              {traceLoading
                ? 'Loading…'
                : sourceKind === 'fixture'
                  ? 'Trace Fixture'
                  : 'Load Simulated Trace'}
            </span>
          </button>

          {catalogError ? (
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => void loadCatalogs()}
            >
              <IconRefresh size={14} />
              <span>Retry API</span>
            </button>
          ) : null}
        </div>

        <div className="toolbar-group">
          {traceSession ? (
            traceSession.is_simulated ? (
              <span className="pill pill--warn" role="status">
                SIMULATED TRACE · Code not executed
              </span>
            ) : (
              <span className="pill pill--ok" role="status">
                TRUSTED FIXTURE · {totalSteps} steps
              </span>
            )
          ) : (
            <span className="subtle-text">No trace loaded yet</span>
          )}
        </div>
      </section>

      {catalogError ? (
        <div className="notice notice--error" role="alert">
          <span>
            Could not load fixture catalog: {catalogError}. Make sure FastAPI is
            running on port 8000.
          </span>
        </div>
      ) : null}

      {traceError ? (
        <div className="notice notice--error" role="alert">
          <span>Trace request failed: {traceError}</span>
        </div>
      ) : null}

      {/* Editable Monaco toolbar */}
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
            Editable sample draft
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
                setViewMode('draft');
              }
            }}
          >
            {SAMPLE_PROGRAMS.map((sample) => (
              <option key={sample.id} value={sample.id}>
                Draft: {sample.title}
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
            onClick={() => {
              onResetCode();
              setViewMode('draft');
            }}
            title="Restore the selected sample's original code"
          >
            <IconRefresh size={14} />
            <span>Reset draft</span>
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
            title="Save editable draft locally (Ctrl+S)"
          >
            Save draft
          </button>
          <button
            type="button"
            className="btn btn--sm"
            disabled
            title="Arbitrary user code execution requires Fly.io Sprites 2 (Phase 7)"
          >
            <IconPlay size={14} />
            <span>Run custom</span>
          </button>
          <button
            type="button"
            className="btn btn--sm"
            disabled
            title="Remote debugger arrives in a future phase"
          >
            <IconBug size={14} />
            <span>Debug</span>
          </button>
        </div>
      </div>

      {/* Draft vs Trace Source switcher */}
      {traceSession ? (
        <div className="viz-source-banner" role="region" aria-label="Editor source mode">
          <div className="toolbar-group">
            <div className="viz-mode-switch" role="group" aria-label="Displayed source">
              <button
                type="button"
                className={`tab-btn${showingTraceSource ? ' tab-btn--active' : ''}`}
                onClick={() => setViewMode('trace')}
              >
                Trace Source (Read-Only)
              </button>
              <button
                type="button"
                className={`tab-btn${!showingTraceSource ? ' tab-btn--active' : ''}`}
                onClick={() => setViewMode('draft')}
              >
                Editable Draft{dirty ? ' •' : ''}
              </button>
            </div>

            {draftDiffersFromTrace ? (
              <span className="pill pill--warn">
                Differs from editable draft
              </span>
            ) : null}
          </div>

          <span className="subtle-text mono">
            {showingTraceSource
              ? traceSession.is_simulated
                ? 'Showing predefined simulated trace source'
                : `Showing traced fixture: ${traceSession.source_id}`
              : 'Editing your local browser draft (not executed)'}
          </span>
        </div>
      ) : null}

      <div className="grid-studio">
        <EditorPanel
          code={showingTraceSource ? (traceSourceCode ?? '') : code}
          onChange={onChangeCode}
          filename={showingTraceSource ? traceFilename : selectedSample.filename}
          languageId="python"
          theme={editorTheme}
          fontSize={editorFontSize}
          dirty={showingTraceSource ? false : dirty}
          onSaveDraft={onSaveDraft}
          readOnly={showingTraceSource}
          activeLine={
            showingTraceSource ? (currentSnapshot?.activeLine ?? null) : null
          }
          statusBadgeLabel={
            showingTraceSource
              ? traceSession.is_simulated
                ? 'SIMULATED · READ-ONLY'
                : 'TRACE SOURCE · READ-ONLY'
              : 'EDITABLE DRAFT'
          }
          statusBadgeTone={
            showingTraceSource
              ? traceSession.is_simulated
                ? 'warn'
                : 'ok'
              : 'cyan'
          }
        />

        <aside className="panel panel--flush viz-inspector" aria-label="Execution Inspector">
          <div className="tabs-bar" role="tablist" aria-label="Inspector tabs">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'variables'}
              className={`tab-btn${activeTab === 'variables' ? ' tab-btn--active' : ''}`}
              onClick={() => setActiveTab('variables')}
            >
              Variables{varCount > 0 ? ` (${varCount})` : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'stack'}
              className={`tab-btn${activeTab === 'stack' ? ' tab-btn--active' : ''}`}
              onClick={() => setActiveTab('stack')}
            >
              Call Stack{stackCount > 0 ? ` (${stackCount})` : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'memory'}
              className={`tab-btn${activeTab === 'memory' ? ' tab-btn--active' : ''}`}
              onClick={() => setActiveTab('memory')}
            >
              Memory
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'console'}
              className={`tab-btn${activeTab === 'console' ? ' tab-btn--active' : ''}`}
              onClick={() => setActiveTab('console')}
            >
              Console{consoleCount > 0 ? ` (${consoleCount})` : ''}
            </button>
          </div>

          <div className="viz-inspector-body">
            {activeTab === 'variables' ? (
              <VariableInspector snapshot={currentSnapshot} />
            ) : null}

            {activeTab === 'stack' ? (
              <CallStackPanel snapshot={currentSnapshot} />
            ) : null}

            {activeTab === 'memory' ? (
              <MemoryVisualizer snapshot={currentSnapshot} />
            ) : null}

            {activeTab === 'console' ? (
              <ConsolePanel session={traceSession} snapshot={currentSnapshot} />
            ) : null}
          </div>

          {currentSnapshot && topFrame ? (
            <div className="viz-inspector-footer mono">
              Active: {topFrame.functionName}() · depth {topFrame.depth}
            </div>
          ) : null}
        </aside>
      </div>

      <ExecutionTimeline
        session={traceSession}
        snapshot={currentSnapshot}
        stepIndex={clampedStepIndex}
        totalSteps={totalSteps}
        isPlaying={isPlaying}
        speed={speed}
        onPrev={handlePrev}
        onNext={handleNext}
        onTogglePlay={handleTogglePlay}
        onReset={handleResetPlayback}
        onSeek={handleSeek}
        onChangeSpeed={setSpeed}
      />
    </div>
  );
}
