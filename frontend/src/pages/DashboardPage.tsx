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
        badge="Phase 2"
        subtitle="Workspace overview, live backend health, and starter Python samples. Monaco Editor is active in Code Studio; execution and AI arrive next."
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
            Real Execution · Visual Traces · AI Insight
          </span>
          <h2>Inspect how Python code actually runs</h2>
          <p>
            CodeLens AI is being built phase by phase to execute real code in an
            isolated environment, capture genuine execution events, visualize
            state changes, and explain observed behavior.
          </p>
        </div>
        <div className="hero-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => onOpenSample(SAMPLE_PROGRAMS[0])}
          >
            Preview Factorial Sample
            <IconArrowRight size={15} />
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onNavigate('settings')}
          >
            Inspect System Status
          </button>
        </div>
      </section>

      <section className="grid-4" aria-label="Workspace metrics">
        <div className="panel stat-tile">
          <span className="stat-label">Backend API</span>
          <span className="stat-value">{statusLabel}</span>
          <span className="stat-meta mono">
            {backend.health ? `FastAPI v${backend.health.version}` : 'GET /health'}
          </span>
        </div>

        <div className="panel stat-tile">
          <span className="stat-label">SQLite Storage</span>
          <span className="stat-value">
            {backend.health ? backend.health.database.toUpperCase() : '—'}
          </span>
          <span className="stat-meta">Built-in sqlite3 metadata</span>
        </div>

        <div className="panel stat-tile">
          <span className="stat-label">Recorded Runs</span>
          <span className="stat-value">0</span>
          <span className="stat-meta">Execution engine in Phase 3</span>
        </div>

        <div className="panel stat-tile">
          <span className="stat-label">Sample Programs</span>
          <span className="stat-value">{SAMPLE_PROGRAMS.length}</span>
          <span className="stat-meta">Editable in Monaco Editor</span>
        </div>
      </section>

      <section className="stack" aria-labelledby="tools-heading">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <h2 id="tools-heading" className="panel-title">
              Visualization &amp; Analysis Tools
            </h2>
            <p className="panel-subtitle">
              Navigate any section to inspect its workspace shell.
            </p>
          </div>
        </div>

        <div className="grid-3">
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
                <span
                  className={tool.availableNow ? 'pill pill--ok' : 'pill'}
                >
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
              <h2 className="panel-title">Recent Programs</h2>
              <p className="panel-subtitle">Saved scripts and workspace files</p>
            </div>
            <span className="pill">Coming Soon</span>
          </div>
          <EmptyState
            compact
            icon={<IconCode size={18} />}
            title="No backend-saved programs yet"
            description="Code Studio currently saves local browser drafts. SQLite-backed saved programs will arrive alongside execution storage."
            action={
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => onNavigate('studio')}
              >
                Go to Code Studio
              </button>
            }
          />
        </div>

        <div className="panel">
          <div className="panel-header">
            <div>
              <h2 className="panel-title">Recent Execution History</h2>
              <p className="panel-subtitle">
                Recorded runs and step-by-step traces
              </p>
            </div>
            <span className="pill">Phase 3 &amp; 8</span>
          </div>
          <EmptyState
            compact
            icon={<IconHistory size={18} />}
            title="No executions recorded"
            description="CodeLens AI never fabricates execution results. Real traces will appear here after the Python execution engine is wired up."
            action={
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => onNavigate('history')}
              >
                Open History View
              </button>
            }
          />
        </div>
      </section>

      <section className="stack" aria-labelledby="samples-heading">
        <div className="panel-header" style={{ marginBottom: 0 }}>
          <div>
            <h2 id="samples-heading" className="panel-title">
              Quick-Start Examples
            </h2>
            <p className="panel-subtitle">
              Clicking opens the Python sample in Monaco Editor without
              executing it.
            </p>
          </div>
          <span className="pill pill--cyan">{SAMPLE_PROGRAMS.length} Samples</span>
        </div>

        <div className="grid-3">
          {SAMPLE_PROGRAMS.map((sample) => (
            <button
              key={sample.id}
              type="button"
              className="panel panel--interactive"
              onClick={() => onOpenSample(sample)}
            >
              <div className="sample-card-top">
                <h3 className="panel-title">{sample.title}</h3>
                <span className="pill pill--blue">{sample.category}</span>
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
