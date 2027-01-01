import { useEffect, useState } from 'react';
import { SAMPLE_PROGRAMS, type SampleProgram } from './data/samples';
import type { EditorLanguageId } from './editor/languages';
import {
  DEFAULT_EDITOR_THEME,
  isEditorThemeId,
  type EditorThemeId,
} from './editor/themes';
import { useBackendHealth } from './hooks/useBackendHealth';
import { useHashRoute } from './hooks/useHashRoute';
import { AppShell } from './layouts/AppShell';
import { AiAssistantPage } from './pages/AiAssistantPage';
import { CodeStudioPage } from './pages/CodeStudioPage';
import { DashboardPage } from './pages/DashboardPage';
import { DsaLabPage } from './pages/DsaLabPage';
import { ExecutionHistoryPage } from './pages/ExecutionHistoryPage';
import { FlowchartStudioPage } from './pages/FlowchartStudioPage';
import { ProjectExplorerPage } from './pages/ProjectExplorerPage';
import { SettingsPage } from './pages/SettingsPage';
import type { AgentInvestigateResponse, StaticFileAnalysis } from './types/agent';
import { getNavItem } from './types/navigation';

const STORAGE_KEYS = {
  theme: 'codelens.editorTheme',
  fontSize: 'codelens.editorFontSize',
  draft: 'codelens.editorDraft.v1',
} as const;

interface StoredDraft {
  sampleId: string;
  code: string;
}

function readStoredFontSize(): number {
  try {
    const raw = Number(localStorage.getItem(STORAGE_KEYS.fontSize));
    if (Number.isFinite(raw) && raw >= 11 && raw <= 18) {
      return raw;
    }
  } catch {
    // Ignore storage access failures
  }
  return 13;
}

function readStoredTheme(): EditorThemeId {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.theme);
    if (raw && isEditorThemeId(raw)) {
      return raw;
    }
  } catch {
    // Ignore storage access failures
  }
  return DEFAULT_EDITOR_THEME;
}

function readStoredDraft(): StoredDraft | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.draft);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<StoredDraft>;
    if (typeof parsed.sampleId === 'string' && typeof parsed.code === 'string') {
      return { sampleId: parsed.sampleId, code: parsed.code };
    }
  } catch {
    // Ignore malformed or blocked storage
  }
  return null;
}

export function App() {
  const [route, navigate] = useHashRoute();
  const backend = useBackendHealth();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [selectedSample, setSelectedSample] = useState<SampleProgram>(() => {
    const draft = readStoredDraft();
    if (draft) {
      const matched = SAMPLE_PROGRAMS.find((s) => s.id === draft.sampleId);
      if (matched) {
        return matched;
      }
    }
    return SAMPLE_PROGRAMS[0];
  });

  const [editorCode, setEditorCode] = useState<string>(() => {
    const draft = readStoredDraft();
    return draft ? draft.code : SAMPLE_PROGRAMS[0].code;
  });

  const [editorLanguage, setEditorLanguage] = useState<EditorLanguageId>(() => {
    const draft = readStoredDraft();
    const matched = draft
      ? SAMPLE_PROGRAMS.find((s) => s.id === draft.sampleId)
      : SAMPLE_PROGRAMS[0];
    return matched?.language ?? 'python';
  });

  const [savedCodeSnapshot, setSavedCodeSnapshot] = useState<string>(() => {
    const draft = readStoredDraft();
    return draft ? draft.code : SAMPLE_PROGRAMS[0].code;
  });

  const [saveStatus, setSaveStatus] = useState<string | null>(null);
  const [editorFontSize, setEditorFontSize] = useState<number>(readStoredFontSize);
  const [editorTheme, setEditorTheme] = useState<EditorThemeId>(readStoredTheme);
  const [latestInvestigation, setLatestInvestigation] =
    useState<AgentInvestigateResponse | null>(null);
  const [flowFile, setFlowFile] = useState<StaticFileAnalysis | null>(null);
  const [studioStdin, setStudioStdin] = useState<string>('');
  const [studioActiveLine, setStudioActiveLine] = useState<number | null>(null);

  const isDirty = editorCode !== savedCodeSnapshot;

  useEffect(() => {
    const active = getNavItem(route);
    document.title = `CodeLens AI — ${active.label}`;
  }, [route]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.fontSize, String(editorFontSize));
    } catch {
      // Ignore storage access failures
    }
  }, [editorFontSize]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.theme, editorTheme);
    } catch {
      // Ignore storage access failures
    }
  }, [editorTheme]);

  useEffect(() => {
    if (!saveStatus) {
      return;
    }
    const timer = window.setTimeout(() => setSaveStatus(null), 2400);
    return () => window.clearTimeout(timer);
  }, [saveStatus]);

  const handleSelectSample = (sample: SampleProgram) => {
    setSelectedSample(sample);
    setEditorLanguage(sample.language ?? 'python');
    setEditorCode(sample.code);
    setSavedCodeSnapshot(sample.code);
    setSaveStatus(null);
  };

  const handleOpenSample = (sample: SampleProgram) => {
    handleSelectSample(sample);
    navigate('studio');
  };

  const handleResetCode = () => {
    setEditorCode(selectedSample.code);
    setSavedCodeSnapshot(selectedSample.code);
    setSaveStatus('Reset to sample');
  };

  const handleSaveDraft = () => {
    try {
      const payload: StoredDraft = {
        sampleId: selectedSample.id,
        code: editorCode,
      };
      localStorage.setItem(STORAGE_KEYS.draft, JSON.stringify(payload));
      setSavedCodeSnapshot(editorCode);
      setSaveStatus('Draft saved locally');
    } catch {
      setSaveStatus('Browser storage unavailable');
    }
  };

  return (
    <AppShell
      activeRoute={route}
      onNavigate={navigate}
      sidebarCollapsed={sidebarCollapsed}
      onToggleSidebar={() => setSidebarCollapsed((prev) => !prev)}
      backend={backend}
    >
      {route === 'dashboard' ? (
        <DashboardPage
          backend={backend}
          onNavigate={navigate}
          onOpenSample={handleOpenSample}
        />
      ) : null}

      {route === 'studio' ? (
        <CodeStudioPage
          selectedSample={selectedSample}
          language={editorLanguage}
          onChangeLanguage={setEditorLanguage}
          code={editorCode}
          dirty={isDirty}
          saveStatus={saveStatus}
          onChangeCode={setEditorCode}
          onSelectSample={handleSelectSample}
          onResetCode={handleResetCode}
          onSaveDraft={handleSaveDraft}
          editorFontSize={editorFontSize}
          editorTheme={editorTheme}
          onChangeEditorTheme={setEditorTheme}
          stdin={studioStdin}
          onChangeStdin={setStudioStdin}
          onActiveLineChange={setStudioActiveLine}
          onOpenFlowchart={() => navigate('flowchart')}
        />
      ) : null}

      {route === 'dsa' ? <DsaLabPage /> : null}

      {route === 'flowchart' ? (
        <FlowchartStudioPage
          activeFile={flowFile}
          studioCode={editorCode}
          studioLanguage={editorLanguage}
          studioActiveLine={studioActiveLine}
        />
      ) : null}

      {route === 'ai' ? (
        <AiAssistantPage
          code={editorCode}
          language={editorLanguage}
          onApplyCode={(nextCode, nextLang) => {
            setEditorLanguage(nextLang);
            setEditorCode(nextCode);
            setSaveStatus('Applied AI edit');
            navigate('studio');
          }}
        />
      ) : null}

      {route === 'explorer' ? (
        <ProjectExplorerPage
          externalInvestigation={latestInvestigation}
          onInvestigationChange={(inv) => {
            setLatestInvestigation(inv);
            setFlowFile(inv.result.files_analyzed[0] ?? null);
          }}
          onOpenFlowchart={(file) => {
            setFlowFile(file);
            navigate('flowchart');
          }}
        />
      ) : null}

      {route === 'history' ? (
        <ExecutionHistoryPage
          onOpenInvestigation={(inv) => {
            setLatestInvestigation(inv);
            setFlowFile(inv.result.files_analyzed[0] ?? null);
            navigate('explorer');
          }}
          onOpenCustomRun={(run) => {
            const matchedSample = SAMPLE_PROGRAMS.find((s) => s.filename === run.title);
            if (matchedSample) {
              setSelectedSample(matchedSample);
            }
            setEditorLanguage(run.language);
            setEditorCode(run.code);
            setSavedCodeSnapshot(run.code);
            setStudioStdin(run.stdin);
            setSaveStatus(`Loaded ${run.title}`);
            navigate('studio');
          }}
        />
      ) : null}

      {route === 'settings' ? (
        <SettingsPage
          backend={backend}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={() => setSidebarCollapsed((prev) => !prev)}
          editorFontSize={editorFontSize}
          onChangeEditorFontSize={setEditorFontSize}
          editorTheme={editorTheme}
          onChangeEditorTheme={setEditorTheme}
        />
      ) : null}
    </AppShell>
  );
}

export default App;
