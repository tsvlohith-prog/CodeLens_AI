import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiChatPanel } from '../components/AiChatPanel';
import { EditorPanel } from '../components/EditorPanel';
import {
  IconCheck,
  IconClose,
  IconFlowchart,
  IconInfo,
  IconPlay,
  IconRefresh,
  IconSpark,
} from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import { Timelapse3DView } from '../components/Timelapse3DView';
import { SAMPLE_PROGRAMS, type SampleProgram } from '../data/samples';
import {
  EDITOR_LANGUAGES,
  getLanguageConfig,
  type EditorLanguageId,
} from '../editor/languages';
import {
  EDITOR_THEMES,
  isEditorThemeId,
  type EditorThemeId,
} from '../editor/themes';
import type {
  CodeChangeProposal,
  VisualizationAction,
} from '../engines/aiChatCopilot';
import { saveCustomRun } from '../engines/customHistoryStore';
import {
  runBrowserLocalTrace,
  type VariableOverride,
} from '../engines/liveTracer';
import { runPyodideTrace } from '../engines/pyodideWorkerClient';
import {
  deleteSavedProgram,
  loadSavedPrograms,
  upsertSavedProgram,
  type SavedCustomProgram,
} from '../engines/savedProgramsStore';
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
import { Stack3DView } from '../visualizer/Stack3DView';
import { buildStepSnapshots } from '../visualizer/traceState';
import { VariableInspector } from '../visualizer/VariableInspector';

type InspectorTab = 'variables' | 'stack' | 'stack3d' | 'memory' | 'console';
type TraceSourceKind = 'browser' | 'fixture' | 'mock';
type EditorViewMode = 'draft' | 'trace';

interface CodeStudioPageProps {
  selectedSample: SampleProgram;
  language: EditorLanguageId;
  onChangeLanguage: (nextLang: EditorLanguageId) => void;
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
  stdin?: string;
  onChangeStdin?: (next: string) => void;
  onActiveLineChange?: (line: number | null) => void;
  onOpenFlowchart?: () => void;
}

const SPEED_INTERVAL_MS: Record<PlaybackSpeed, number> = {
  0.5: 900,
  1: 480,
  2: 240,
  4: 120,
};

const BLANK_TEMPLATES: Record<EditorLanguageId, string> = {
  python: 'x = 5\ny = x * 2\nprint("Result:", y)\n',
  javascript: 'let x = 5;\nlet y = x * 2;\nconsole.log("Result:", y);\n',
  typescript: 'const x: number = 5;\nconst y: number = x * 2;\nconsole.log("Result:", y);\n',
  java: 'public class Main {\n  public static void main(String[] args) {\n    int x = 5;\n    int y = x * 2;\n    System.out.println("Result: " + y);\n  }\n}\n',
  c: '#include <stdio.h>\nint main() {\n  int x = 5;\n  int y = x * 2;\n  printf("Result: %d\\n", y);\n  return 0;\n}\n',
  cpp: '#include <iostream>\nint main() {\n  int x = 5;\n  int y = x * 2;\n  std::cout << "Result: " << y << std::endl;\n  return 0;\n}\n',
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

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
  language,
  onChangeLanguage,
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
  stdin = '',
  onChangeStdin,
  onActiveLineChange,
  onOpenFlowchart,
}: CodeStudioPageProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('variables');
  const [viewMode, setViewMode] = useState<EditorViewMode>('draft');
  const [chatOpen, setChatOpen] = useState(true);
  const [stdinOpen, setStdinOpen] = useState(false);
  const [wasmStatus, setWasmStatus] = useState<string | null>(null);
  const [highlightedVar, setHighlightedVar] = useState<string | null>(null);
  const [looping, setLooping] = useState(false);
  const [variableOverrides, setVariableOverrides] = useState<VariableOverride[]>([]);
  const [savedPrograms, setSavedPrograms] = useState<SavedCustomProgram[]>(() =>
    loadSavedPrograms(),
  );
  const [selectedSavedId, setSelectedSavedId] = useState<string>('');
  const [saveProgramName, setSaveProgramName] = useState<string>('');
  const [libraryNotice, setLibraryNotice] = useState<string | null>(null);

  // Source selector (default to instant browser-local safe tracer!)
  const [sourceKind, setSourceKind] = useState<TraceSourceKind>('browser');
  const [fixtures, setFixtures] = useState<FixtureSummary[]>([]);
  const [mockScenarios, setMockScenarios] = useState<string[]>([]);
  const [selectedFixtureId, setSelectedFixtureId] = useState('');
  const [selectedMockScenario, setSelectedMockScenario] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  // Active trace session & AI visualization-first preview proposal
  const [traceSession, setTraceSession] = useState<TraceSession | null>(null);
  const [previewProposal, setPreviewProposal] =
    useState<CodeChangeProposal | null>(null);
  const [traceFilename, setTraceFilename] = useState(selectedSample.filename);
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);

  const traceAbortRef = useRef<AbortController | null>(null);
  const activeSession = previewProposal?.previewSession ?? traceSession;
  const langConfig = getLanguageConfig(language);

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
    () => (activeSession ? buildStepSnapshots(activeSession) : []),
    [activeSession],
  );
  const totalSteps = snapshots.length;
  const clampedStepIndex =
    totalSteps > 0 ? Math.min(Math.max(0, stepIndex), totalSteps - 1) : 0;
  const currentSnapshot =
    totalSteps > 0 ? snapshots[clampedStepIndex] : null;

  useEffect(() => {
    onActiveLineChange?.(currentSnapshot?.activeLine ?? null);
  }, [currentSnapshot?.activeLine, onActiveLineChange]);

  useEffect(() => {
    if (!isPlaying || totalSteps <= 1) {
      return;
    }
    const intervalId = window.setInterval(() => {
      setStepIndex((prev) => {
        if (prev >= totalSteps - 1) {
          if (looping) {
            return 0;
          }
          setIsPlaying(false);
          return totalSteps - 1;
        }
        return prev + 1;
      });
    }, SPEED_INTERVAL_MS[speed]);

    return () => window.clearInterval(intervalId);
  }, [isPlaying, speed, totalSteps, looping]);

  const executeBrowserTrace = useCallback(
    (
      nextOverrides: VariableOverride[],
      jumpToSeq?: number,
      autoPlayTimelapse = true,
    ) => {
      setTraceError(null);
      setWasmStatus(null);
      setPreviewProposal(null);
      const traced = runBrowserLocalTrace(code, language, {
        stdin,
        variableOverrides: nextOverrides,
      });
      setTraceSession(traced.session);
      const fname =
        saveProgramName.trim() ||
        `${selectedSample.filename.replace(/\.[^.]+$/, '')}${langConfig.extension}`;
      setTraceFilename(fname);
      let startStep = 0;
      if (jumpToSeq !== undefined) {
        const hit = traced.session.events.findIndex((e) => e.seq >= jumpToSeq);
        startStep = hit >= 0 ? hit : 0;
      }
      setStepIndex(startStep);
      setViewMode('draft');
      setIsPlaying(
        autoPlayTimelapse &&
          traced.session.events.length > 1 &&
          !prefersReducedMotion(),
      );
      saveCustomRun({
        title: fname,
        language,
        executionMode: traced.session.execution_mode,
        code,
        stdin,
        steps: traced.session.events.length,
        status: traced.session.status,
        stdoutPreview: traced.session.stdout.trim().replace(/\s+/g, ' ').slice(0, 80),
      });
    },
    [code, language, langConfig.extension, saveProgramName, selectedSample.filename, stdin],
  );

  const handleTraceOwnCode = useCallback(() => {
    setVariableOverrides([]);
    executeBrowserTrace([], undefined, true);
  }, [executeBrowserTrace]);

  const handleEditVariable = useCallback(
    (variableName: string, newValueExpr: string) => {
      if (!currentSnapshot) return;
      const targetSeq = currentSnapshot.event.seq;
      const nextOverrides: VariableOverride[] = [
        ...variableOverrides.filter(
          (o) => !(o.atSeq === targetSeq && o.name === variableName),
        ),
        { atSeq: targetSeq, name: variableName, valueExpr: newValueExpr },
      ].sort((a, b) => a.atSeq - b.atSeq);
      setVariableOverrides(nextOverrides);
      setActiveTab('variables');
      setHighlightedVar(variableName);
      executeBrowserTrace(nextOverrides, targetSeq, true);
    },
    [currentSnapshot, executeBrowserTrace, variableOverrides],
  );

  const handleRemoveOverride = useCallback(
    (idx: number) => {
      const next = variableOverrides.filter((_, i) => i !== idx);
      setVariableOverrides(next);
      executeBrowserTrace(next, undefined, false);
    },
    [executeBrowserTrace, variableOverrides],
  );

  const handleSaveCustomProgram = useCallback(() => {
    const label =
      saveProgramName.trim() ||
      `${selectedSample.filename.replace(/\.[^.]+$/, '')}${langConfig.extension}`;
    const { items, saved } = upsertSavedProgram({
      id: selectedSavedId || undefined,
      name: label,
      language,
      code,
      stdin,
    });
    setSavedPrograms(items);
    setSelectedSavedId(saved.id);
    setSaveProgramName(saved.name);
    setLibraryNotice(`Saved "${saved.name}" locally.`);
    window.setTimeout(() => setLibraryNotice(null), 2600);
  }, [code, langConfig.extension, language, saveProgramName, selectedSample.filename, selectedSavedId, stdin]);

  const handleLoadSavedProgram = useCallback(
    (id: string) => {
      setSelectedSavedId(id);
      const found = savedPrograms.find((p) => p.id === id);
      if (!found) return;
      onChangeLanguage(found.language);
      onChangeCode(found.code);
      onChangeStdin?.(found.stdin);
      setSaveProgramName(found.name);
      setVariableOverrides([]);
      setPreviewProposal(null);
      setViewMode('draft');
      setLibraryNotice(`Loaded "${found.name}".`);
      window.setTimeout(() => setLibraryNotice(null), 2400);
    },
    [onChangeCode, onChangeLanguage, onChangeStdin, savedPrograms],
  );

  const handleNewBlankProgram = useCallback(() => {
    setSelectedSavedId('');
    setSaveProgramName(`custom${langConfig.extension}`);
    onChangeCode(BLANK_TEMPLATES[language]);
    setVariableOverrides([]);
    setPreviewProposal(null);
    setViewMode('draft');
    setLibraryNotice(`Created new ${langConfig.label} program.`);
    window.setTimeout(() => setLibraryNotice(null), 2200);
  }, [langConfig.extension, langConfig.label, language, onChangeCode]);

  const handleDeleteSavedProgram = useCallback(() => {
    if (!selectedSavedId) return;
    const next = deleteSavedProgram(selectedSavedId);
    setSavedPrograms(next);
    setSelectedSavedId('');
    setLibraryNotice('Removed saved program.');
    window.setTimeout(() => setLibraryNotice(null), 2200);
  }, [selectedSavedId]);

  const handleRunPyodide = useCallback(async () => {
    if (language !== 'python') return;
    setIsPlaying(false);
    setTraceLoading(true);
    setTraceError(null);
    setPreviewProposal(null);
    setWasmStatus('Starting CPython 3 WebAssembly worker…');
    try {
      const session = await runPyodideTrace(code, stdin, (msg) => setWasmStatus(msg));
      setTraceSession(session);
      const fname = `${selectedSample.filename.replace(/\.[^.]+$/, '')}.py`;
      setTraceFilename(fname);
      setStepIndex(0);
      setViewMode('draft');
      setWasmStatus(null);
      saveCustomRun({
        title: fname,
        language: 'python',
        executionMode: 'pyodide_wasm',
        code,
        stdin,
        steps: session.events.length,
        status: session.status,
        stdoutPreview: session.stdout.trim().replace(/\s+/g, ' ').slice(0, 80),
      });
    } catch (error) {
      setWasmStatus(null);
      setTraceError(
        error instanceof Error
          ? `${error.message} (You can still use the instant Browser Tracer.)`
          : 'CPython WASM failed to start.',
      );
    } finally {
      setTraceLoading(false);
    }
  }, [code, language, selectedSample.filename, stdin]);

  const handleLoadTrace = async () => {
    if (sourceKind === 'browser') {
      handleTraceOwnCode();
      return;
    }

    traceAbortRef.current?.abort();
    const controller = new AbortController();
    traceAbortRef.current = controller;

    setIsPlaying(false);
    setTraceLoading(true);
    setTraceError(null);
    setPreviewProposal(null);

    try {
      if (sourceKind === 'fixture') {
        if (!selectedFixtureId) {
          throw new Error('Select a trusted fixture first.');
        }
        const session = await runTrustedFixtureTrace(
          selectedFixtureId,
          controller.signal,
        );
        if (controller.signal.aborted) return;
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
        if (controller.signal.aborted) return;
        setTraceSession(session);
        setTraceFilename(`${selectedMockScenario}_simulated.py`);
      }

      setStepIndex(0);
      setViewMode('trace');
    } catch (error) {
      if (controller.signal.aborted) return;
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
    if (totalSteps <= 1) return;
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

  // Execute immediate visualization commands from the AI Voice/Text Copilot
  const handleVisualActions = useCallback(
    (actions: VisualizationAction[]) => {
      for (const action of actions) {
        switch (action.type) {
          case 'play':
            if (totalSteps > 1) setIsPlaying(true);
            break;
          case 'pause':
            setIsPlaying(false);
            break;
          case 'reset':
            setIsPlaying(false);
            setStepIndex(0);
            break;
          case 'prev':
            setIsPlaying(false);
            setStepIndex((p) => Math.max(0, p - 1));
            break;
          case 'next':
            setIsPlaying(false);
            setStepIndex((p) => Math.min(Math.max(0, totalSteps - 1), p + 1));
            break;
          case 'seek':
            setIsPlaying(false);
            setStepIndex(
              Math.min(Math.max(0, action.stepIndex), Math.max(0, totalSteps - 1)),
            );
            break;
          case 'speed':
            setSpeed(action.speed);
            break;
          case 'focus_variable':
            setHighlightedVar(action.name);
            break;
          case 'tab':
            setActiveTab(action.tab);
            break;
        }
      }
    },
    [totalSteps],
  );

  const handlePreviewProposal = useCallback((proposal: CodeChangeProposal) => {
    setIsPlaying(false);
    setPreviewProposal(proposal);
    setStepIndex(0);
    setViewMode('draft');
  }, []);

  const handleApplyProposal = useCallback(
    (proposal: CodeChangeProposal) => {
      onChangeLanguage(proposal.proposedLanguage);
      onChangeCode(proposal.proposedCode);
      setTraceSession(proposal.previewSession);
      setPreviewProposal(null);
      setStepIndex(0);
      setViewMode('draft');
    },
    [onChangeCode, onChangeLanguage],
  );

  const handleRejectProposal = useCallback(() => {
    setPreviewProposal(null);
    setStepIndex(0);
  }, []);

  useEffect(() => {
    if (totalSteps === 0) return;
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
    setPreviewProposal(null);
    setViewMode('draft');
  };

  const traceSourceCode = activeSession?.source_code ?? null;
  const showingTraceSource =
    viewMode === 'trace' && activeSession !== null && traceSourceCode !== null;
  const draftDiffersFromTrace =
    traceSession?.source_code !== null &&
    traceSession?.source_code !== undefined &&
    code.trim() !== traceSession.source_code.trim();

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
        badge="6 Languages · Live Tracer · Voice AI"
        subtitle="Write Python, JavaScript, TypeScript, Java, C, or C++ and trace it live in your browser, or load a trusted Phase 3 fixture trace."
        actions={
          <button
            type="button"
            className={`btn${chatOpen ? ' btn--primary' : ''}`}
            onClick={() => setChatOpen((prev) => !prev)}
          >
            <IconSpark size={14} />
            <span>{chatOpen ? 'Hide AI Voice Chat' : 'AI Voice Chat'}</span>
          </button>
        }
      />

      <div className="notice notice--info" role="note">
        <IconInfo size={17} />
        <span>
          <strong>Safe execution boundary:</strong> Your custom code runs inside
          a zero-<span className="mono">eval</span>, bounded{' '}
          <strong>Browser-Local Step Tracer</strong> (never sent to the backend
          or Sprite connector). Switch to <strong>Trusted Fixture</strong> for
          CPython <span className="mono">sys.settrace</span> traces.
        </span>
      </div>

      {/* Trace loader bar */}
      <section className="panel viz-loader-bar" aria-label="Trace source loader">
        <div className="toolbar-group">
          <div className="viz-mode-switch" role="group" aria-label="Trace source type">
            <button
              type="button"
              className={`tab-btn${sourceKind === 'browser' ? ' tab-btn--active' : ''}`}
              onClick={() => setSourceKind('browser')}
            >
              My Code (Live)
            </button>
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

          {sourceKind === 'browser' ? (
            <>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={handleTraceOwnCode}
                disabled={traceLoading}
              >
                <IconPlay size={14} />
                <span>Trace Code ({langConfig.shortLabel})</span>
              </button>
              {language === 'python' ? (
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => void handleRunPyodide()}
                  disabled={traceLoading}
                  title="Lazy-load real CPython 3 WebAssembly (full OOP, stdlib, input(), real object IDs)"
                >
                  <IconSpark size={14} />
                  <span>{traceLoading ? 'Loading WASM…' : 'Full Python (WASM)'}</span>
                </button>
              ) : null}
              <button
                type="button"
                className={`btn btn--sm${stdinOpen ? ' btn--primary' : ''}`}
                onClick={() => setStdinOpen((v) => !v)}
              >
                stdin
              </button>
              {onOpenFlowchart ? (
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={onOpenFlowchart}
                  title="Open live control-flow diagram for this code"
                >
                  <IconFlowchart size={14} />
                  <span>Flowchart</span>
                </button>
              ) : null}
            </>
          ) : sourceKind === 'fixture' ? (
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
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => void handleLoadTrace()}
                disabled={traceLoading || catalogLoading || !selectedFixtureId}
              >
                <IconSpark size={14} />
                <span>{traceLoading ? 'Loading…' : 'Trace Fixture'}</span>
              </button>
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
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => void handleLoadTrace()}
                disabled={
                  traceLoading || catalogLoading || !selectedMockScenario
                }
              >
                <IconSpark size={14} />
                <span>{traceLoading ? 'Loading…' : 'Load Simulated'}</span>
              </button>
            </>
          )}

          {catalogError && sourceKind !== 'browser' ? (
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
          {previewProposal ? (
            <span className="pill pill--warn" role="status">
              PREVIEWING AI EDIT · {totalSteps} steps
            </span>
          ) : activeSession ? (
            activeSession.execution_mode === 'pyodide_wasm' ? (
              <span className="pill pill--ok" role="status">
                CPYTHON WASM · {totalSteps} steps
              </span>
            ) : activeSession.execution_mode === 'browser_local' ? (
              <span className="pill pill--cyan" role="status">
                BROWSER TRACER · {totalSteps} steps
              </span>
            ) : activeSession.is_simulated ? (
              <span className="pill pill--warn" role="status">
                SIMULATED TRACE · Code not executed
              </span>
            ) : (
              <span className="pill pill--ok" role="status">
                TRUSTED FIXTURE · {totalSteps} steps
              </span>
            )
          ) : (
            <span className="subtle-text">Click Trace Code to visualize</span>
          )}
        </div>
      </section>

      {previewProposal ? (
        <div className="viz-preview-banner" role="region" aria-label="AI change preview">
          <div className="toolbar-group">
            <span className="pill pill--warn">Visualization Preview First</span>
            <span style={{ fontSize: '0.84rem' }}>
              Previewing <strong>{previewProposal.summary}</strong> (Steps:{' '}
              {previewProposal.originalSteps} → {previewProposal.proposedSteps}
              ). Your editor code is unchanged until you approve.
            </span>
          </div>
          <div className="toolbar-group">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => handleApplyProposal(previewProposal)}
            >
              <IconCheck size={13} />
              <span>Apply to Program</span>
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={handleRejectProposal}
            >
              <IconClose size={13} />
              <span>Reject</span>
            </button>
          </div>
        </div>
      ) : null}

      {wasmStatus ? (
        <div className="notice notice--info" role="status">
          <IconSpark size={16} />
          <span>{wasmStatus}</span>
        </div>
      ) : null}

      {stdinOpen ? (
        <div className="stdin-drawer" aria-label="Program stdin input">
          <div className="toolbar-group" style={{ justifyContent: 'space-between' }}>
            <span className="stat-label">Standard Input (stdin) — one line per input() / scanf / cin / prompt</span>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setStdinOpen(false)}>
              Hide
            </button>
          </div>
          <textarea
            className="stdin-textarea"
            value={stdin}
            onChange={(e) => onChangeStdin?.(e.target.value)}
            placeholder="e.g.&#10;5&#10;10 20 30"
            aria-label="Program stdin lines"
          />
        </div>
      ) : null}

      {catalogError && sourceKind !== 'browser' ? (
        <div className="notice notice--error" role="alert">
          <span>Could not load fixture catalog: {catalogError}.</span>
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
            value={language}
            onChange={(event) => {
              const nextLang = event.target.value as EditorLanguageId;
              onChangeLanguage(nextLang);
              const firstForLang = SAMPLE_PROGRAMS.find(
                (s) => (s.language ?? 'python') === nextLang,
              );
              if (firstForLang && !dirty) {
                onSelectSample(firstForLang);
              }
            }}
            title="Switch active programming language (highlighting + browser tracer)"
          >
            {EDITOR_LANGUAGES.map((lang) => (
              <option key={lang.id} value={lang.id}>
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
                setPreviewProposal(null);
                setViewMode('draft');
              }
            }}
          >
            {SAMPLE_PROGRAMS.map((sample) => (
              <option key={sample.id} value={sample.id}>
                [{(sample.language ?? 'python').toUpperCase()}] {sample.title}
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
            Next example
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              onResetCode();
              setPreviewProposal(null);
              setViewMode('draft');
            }}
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
            title="Save editable draft locally (Ctrl+S)"
          >
            Save draft
          </button>
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={handleTraceOwnCode}
            title="Trace your current editor code locally inside the browser"
          >
            <IconPlay size={14} />
            <span>Trace &amp; Visualize</span>
          </button>
        </div>
      </div>

      {/* Saved Custom Programs Library */}
      <div className="saved-bar" role="region" aria-label="Saved custom programs">
        <div className="toolbar-group" style={{ flex: 1 }}>
          <span className="stat-label">My Programs</span>
          <select
            className="select-control"
            value={selectedSavedId}
            onChange={(e) => handleLoadSavedProgram(e.target.value)}
            aria-label="Load saved custom program"
          >
            <option value="">
              {savedPrograms.length === 0
                ? 'No saved programs yet'
                : `Load saved (${savedPrograms.length})…`}
            </option>
            {savedPrograms.map((prog) => (
              <option key={prog.id} value={prog.id}>
                [{prog.language.toUpperCase()}] {prog.name}
              </option>
            ))}
          </select>
          <input
            type="text"
            className="input-control mono"
            style={{ width: 170 }}
            value={saveProgramName}
            onChange={(e) => setSaveProgramName(e.target.value)}
            placeholder={`name${langConfig.extension}`}
            aria-label="Custom program name"
          />
          <button type="button" className="btn btn--sm btn--primary" onClick={handleSaveCustomProgram}>
            Save Program
          </button>
          <button type="button" className="btn btn--sm" onClick={handleNewBlankProgram}>
            New Blank
          </button>
          {selectedSavedId ? (
            <button type="button" className="btn btn--sm" onClick={handleDeleteSavedProgram}>
              Delete
            </button>
          ) : null}
        </div>
        {libraryNotice ? (
          <span className="pill pill--ok" role="status">
            {libraryNotice}
          </span>
        ) : null}
      </div>

      {/* Active Time-Travel Variable Overrides */}
      {variableOverrides.length > 0 ? (
        <div className="override-bar" role="region" aria-label="Active variable overrides">
          <div className="toolbar-group">
            <span className="pill pill--cyan">Time-Travel Overrides Active</span>
            {variableOverrides.map((ov, idx) => (
              <span key={`${ov.atSeq}-${ov.name}-${idx}`} className="pill mono">
                @{ov.atSeq}: {ov.name} = {ov.valueExpr}
                <button
                  type="button"
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'inherit',
                    cursor: 'pointer',
                    padding: '0 2px',
                    marginLeft: 4,
                  }}
                  onClick={() => handleRemoveOverride(idx)}
                  aria-label={`Remove override for ${ov.name}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => {
              setVariableOverrides([]);
              executeBrowserTrace([], undefined, false);
            }}
          >
            Clear All
          </button>
        </div>
      ) : null}

      {/* Draft vs Trace Source switcher */}
      {activeSession && activeSession.execution_mode !== 'browser_local' ? (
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
              ? activeSession.is_simulated
                ? 'Showing predefined simulated trace source'
                : `Showing traced fixture: ${activeSession.source_id}`
              : 'Editing your local browser draft'}
          </span>
        </div>
      ) : null}

      <div className="grid-studio">
        <EditorPanel
          code={showingTraceSource ? (traceSourceCode ?? '') : code}
          onChange={onChangeCode}
          filename={
            showingTraceSource
              ? traceFilename
              : `${selectedSample.filename.replace(/\.[^.]+$/, '')}${langConfig.extension}`
          }
          languageId={language}
          theme={editorTheme}
          fontSize={editorFontSize}
          dirty={showingTraceSource ? false : dirty}
          onSaveDraft={onSaveDraft}
          readOnly={showingTraceSource}
          activeLine={
            activeSession &&
            (showingTraceSource ||
              (activeSession.execution_mode === 'browser_local' && !previewProposal))
              ? (currentSnapshot?.activeLine ?? null)
              : null
          }
          statusBadgeLabel={
            showingTraceSource
              ? activeSession.is_simulated
                ? 'SIMULATED · READ-ONLY'
                : 'TRACE SOURCE · READ-ONLY'
              : `LIVE ${langConfig.shortLabel} DRAFT`
          }
          statusBadgeTone={
            showingTraceSource
              ? activeSession.is_simulated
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
              aria-selected={activeTab === 'stack3d'}
              className={`tab-btn${activeTab === 'stack3d' ? ' tab-btn--active' : ''}`}
              onClick={() => setActiveTab('stack3d')}
            >
              3D Stack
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
              <VariableInspector
                snapshot={currentSnapshot}
                highlightedVariable={highlightedVar}
                onEditVariable={
                  !activeSession || activeSession.execution_mode === 'browser_local'
                    ? handleEditVariable
                    : undefined
                }
              />
            ) : null}

            {activeTab === 'stack' ? (
              <CallStackPanel snapshot={currentSnapshot} />
            ) : null}

            {activeTab === 'stack3d' ? (
              <Stack3DView snapshot={currentSnapshot} />
            ) : null}

            {activeTab === 'memory' ? (
              <MemoryVisualizer snapshot={currentSnapshot} />
            ) : null}

            {activeTab === 'console' ? (
              <ConsolePanel session={activeSession} snapshot={currentSnapshot} />
            ) : null}
          </div>

          {currentSnapshot && topFrame ? (
            <div className="viz-inspector-footer mono">
              Active: {topFrame.functionName}() · depth {topFrame.depth}
              {highlightedVar ? ` · watching ${highlightedVar}` : ''}
            </div>
          ) : null}
        </aside>
      </div>

      <ExecutionTimeline
        session={activeSession}
        snapshot={currentSnapshot}
        stepIndex={clampedStepIndex}
        totalSteps={totalSteps}
        isPlaying={isPlaying}
        speed={speed}
        isPreview={Boolean(previewProposal)}
        onPrev={handlePrev}
        onNext={handleNext}
        onTogglePlay={handleTogglePlay}
        onReset={handleResetPlayback}
        onSeek={handleSeek}
        onChangeSpeed={setSpeed}
      />

      <Timelapse3DView
        session={activeSession}
        snapshots={snapshots}
        stepIndex={clampedStepIndex}
        isPlaying={isPlaying}
        looping={looping}
        onTogglePlay={handleTogglePlay}
        onToggleLoop={() => setLooping((v) => !v)}
        onSeek={handleSeek}
      />

      {chatOpen ? (
        <AiChatPanel
          compact
          currentCode={code}
          language={language}
          currentSession={activeSession}
          onVisualActions={handleVisualActions}
          onPreviewProposal={handlePreviewProposal}
          onApplyProposal={handleApplyProposal}
          onRejectProposal={handleRejectProposal}
        />
      ) : null}
    </div>
  );
}
