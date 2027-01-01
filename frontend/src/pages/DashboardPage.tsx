import { useEffect, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import {
  IconArrowRight,
  IconCode,
  IconHistory,
  RouteIcon,
} from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import {
  PLATFORM_TOOLS,
  SAMPLE_PROGRAMS,
  type SampleProgram,
} from '../data/samples';
import type { BackendHealthSnapshot } from '../hooks/useBackendHealth';
import { fetchInvestigationHistory } from '../services/agentApi';
import { fetchAiStatus, type AiStatusSnapshot } from '../services/aiApi';
import type { AgentHistoryItem } from '../types/agent';
import type { RouteId } from '../types/navigation';

interface DashboardPageProps {
  backend: BackendHealthSnapshot;
  onNavigate: (route: RouteId) => void;
  onOpenSample: (sample: SampleProgram) => void;
}

export function DashboardPage({
  backend,
  onNavigate,
  onOpenSample,
}: DashboardPageProps) {
  const [historyItems, setHistoryItems] = useState<AgentHistoryItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatusSnapshot | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchInvestigationHistory(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setHistoryItems(res.items);
          setHistoryLoaded(true);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistoryLoaded(true);
      });
    fetchAiStatus(controller.signal)
      .then((snap) => {
        if (!controller.signal.aborted) setAiStatus(snap);
      })
      .catch(() => {
        // Optional status tile
      });
    return () => controller.abort();
  }, [backend.state]);

  const statusLabel =
    backend.state === 'connected'
      ? 'Connected'
      : backend.state === 'checking'
        ? 'Checking…'
        : 'Offline';

  return (
    <div className="stack">
      <PageHeader
        title="Dashboard"
        badge="Live Workspace"
        subtitle="Multi-language static repo analysis, safe browser-local step tracing (Python, JS, TS, Java, C, C++), DSA Lab, and voice-enabled AI visual copilot."
        actions={
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => onNavigate('studio')}
          >
            <IconCode size={15} />
            <span>Open Code Studio</span>
          </button>
        }
      />

      <section className="hero-banner" aria-label="CodeLens AI overview">
        <div className="hero-copy">
          <span className="pill pill--cyan" style={{ alignSelf: 'flex-start' }}>
            6 Languages · Live Browser Tracer · Voice AI Copilot
          </span>
          <h2>Write, trace, speak, and visualize code live</h2>
          <p>
            Write Python, JavaScript, TypeScript, Java, C, or C++ in Code Studio
            and step through variables, call stacks, and output immediately — or
            inspect any public GitHub repository with zero code execution.
          </p>
        </div>
        <div className="hero-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => onOpenSample(SAMPLE_PROGRAMS[0])}
          >
            Trace Factorial Live
            <IconArrowRight size={15} />
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onNavigate('explorer')}
          >
            Explore GitHub Repo
          </button>
        </div>
      </section>

      <section className="grid-4 stagger-grid" aria-label="Workspace metrics">
        <div className="panel stat-tile">
          <span className="stat-label">Backend API</span>
          <span className="stat-value">{statusLabel}</span>
          <span className="stat-meta mono">
            {backend.health ? `FastAPI v${backend.health.version}` : 'GET /health'}
          </span>
        </div>

        <div className="panel stat-tile">
          <span className="stat-label">SQLite History</span>
          <span className="stat-value">
            {historyLoaded ? historyItems.length : '—'}
          </span>
          <span className="stat-meta">Real recorded investigations</span>
        </div>

        <div className="panel stat-tile">
          <span className="stat-label">AI Copilot</span>
          <span className="stat-value">
            {aiStatus ? aiStatus.effective_provider : 'Local'}
          </span>
          <span className="stat-meta mono">
            {aiStatus ? aiStatus.effective_model : 'Voice + preview ready'}
          </span>
        </div>

        <div className="panel stat-tile">
          <span className="stat-label">Sample Programs</span>
          <span className="stat-value">{SAMPLE_PROGRAMS.length}</span>
          <span className="stat-meta">Python, JS, TS, Java, C, C++</span>
        </div>
      </section>

      <section className="stack" aria-labelledby="tools-heading">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <h2 id="tools-heading" className="panel-title">
              Visualization &amp; Analysis Tools
            </h2>
            <p className="panel-subtitle">
              All core workspaces are live and interconnected.
            </p>
          </div>
        </div>

        <div className="grid-3 stagger-grid">
          {PLATFORM_TOOLS.map((tool) => (
            <button
              key={tool.id}
              type="button"
              className="panel panel--interactive"
              onClick={() => onNavigate(tool.route)}
            >
              <div className="sample-card-top">
                <span className="icon-box">
                  <RouteIcon route={tool.route} size={18} />
                </span>
                <span className={tool.availableNow ? 'pill pill--ok' : 'pill'}>
                  {tool.phase}
                </span>
              </div>
              <h3 className="panel-title">{tool.title}</h3>
              <p className="panel-subtitle" style={{ marginTop: 6 }}>
                {tool.description}
              </p>
            </button>
          ))}
        </div>
      </section>

      <section className="grid-2" aria-label="Recent activity">
        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Quick Actions</h2>
              <p className="panel-subtitle">Jump straight into live data flows</p>
            </div>
            <span className="pill pill--cyan">Live</span>
          </div>
          <div className="stack" style={{ gap: 10 }}>
            <button
              type="button"
              className="btn"
              style={{ justifyContent: 'space-between' }}
              onClick={() => onNavigate('studio')}
            >
              <span>Trace your own code (6 languages)</span>
              <IconArrowRight size={14} />
            </button>
            <button
              type="button"
              className="btn"
              style={{ justifyContent: 'space-between' }}
              onClick={() => onNavigate('ai')}
            >
              <span>Open Voice AI Visual Copilot</span>
              <IconArrowRight size={14} />
            </button>
            <button
              type="button"
              className="btn"
              style={{ justifyContent: 'space-between' }}
              onClick={() => onNavigate('dsa')}
            >
              <span>Practice in Interactive DSA Lab</span>
              <IconArrowRight size={14} />
            </button>
          </div>
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Recent Repository Investigations</h2>
              <p className="panel-subtitle">Live SQLite records from backend</p>
            </div>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => onNavigate('history')}
            >
              View All
            </button>
          </div>
          {historyItems.length === 0 ? (
            <EmptyState
              compact
              icon={<IconHistory size={18} />}
              title={historyLoaded ? 'No investigations recorded yet' : 'Loading history…'}
              description="Run a public GitHub repository or approved connector scan in Project Explorer to populate real history here."
              action={
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => onNavigate('explorer')}
                >
                  Open Project Explorer
                </button>
              }
            />
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {historyItems.slice(0, 4).map((item) => (
                <div
                  key={item.job_id}
                  className="viz-var-row"
                  style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="mono" style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                      {item.owner}/{item.repo}
                    </div>
                    <div className="subtle-text mono">
                      {item.languages.join(', ') || 'none'} · {item.file_count} files · {item.risk_count} risks
                    </div>
                  </div>
                  <span
                    className={
                      item.access_mode === 'public_api' ? 'pill pill--cyan' : 'pill pill--ok'
                    }
                  >
                    {item.access_mode === 'public_api' ? 'Public' : 'Connector'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="stack" aria-labelledby="samples-heading">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <h2 id="samples-heading" className="panel-title">
              Multi-Language Quick-Start Examples
            </h2>
            <p className="panel-subtitle">
              Clicking opens the sample in Code Studio ready for instant browser-local tracing.
            </p>
          </div>
          <span className="pill pill--cyan">{SAMPLE_PROGRAMS.length} Samples</span>
        </div>

        <div className="grid-3 stagger-grid">
          {SAMPLE_PROGRAMS.map((sample) => (
            <button
              key={sample.id}
              type="button"
              className="panel panel--interactive"
              onClick={() => onOpenSample(sample)}
            >
              <div className="sample-card-top">
                <h3 className="panel-title">{sample.title}</h3>
                <span className="pill pill--blue">
                  {(sample.language ?? 'python').toUpperCase()} · {sample.category}
                </span>
              </div>
              <p className="subtle-text">{sample.description}</p>
              <pre className="sample-snippet">
                <code>{sample.code.split('\n').slice(0, 4).join('\n')}</code>
              </pre>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
