import { useEffect, useState } from 'react';
import { SAMPLE_PROGRAMS, type SampleProgram } from './data/samples';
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
import { getNavItem } from './types/navigation';

export function App() {
  const [route, navigate] = useHashRoute();
  const backend = useBackendHealth();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [selectedSample, setSelectedSample] = useState<SampleProgram>(
    SAMPLE_PROGRAMS[0],
  );
  const [editorFontSize, setEditorFontSize] = useState(13);

  useEffect(() => {
    const active = getNavItem(route);
    document.title = `CodeLens AI — ${active.label}`;
  }, [route]);

  const handleOpenSample = (sample: SampleProgram) => {
    setSelectedSample(sample);
    navigate('studio');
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
          onSelectSample={setSelectedSample}
          editorFontSize={editorFontSize}
        />
      ) : null}

      {route === 'dsa' ? <DsaLabPage /> : null}

      {route === 'flowchart' ? <FlowchartStudioPage /> : null}

      {route === 'ai' ? <AiAssistantPage /> : null}

      {route === 'explorer' ? <ProjectExplorerPage /> : null}

      {route === 'history' ? <ExecutionHistoryPage /> : null}

      {route === 'settings' ? (
        <SettingsPage
          backend={backend}
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={() => setSidebarCollapsed((prev) => !prev)}
          editorFontSize={editorFontSize}
          onChangeEditorFontSize={setEditorFontSize}
        />
      ) : null}
    </AppShell>
  );
}

export default App;
