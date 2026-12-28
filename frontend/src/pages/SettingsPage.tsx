import { IconRefresh, IconShield } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import { API_BASE_URL } from '../config';
import {
  EDITOR_THEMES,
  isEditorThemeId,
  type EditorThemeId,
} from '../editor/themes';
import type { BackendHealthSnapshot } from '../hooks/useBackendHealth';

interface SettingsPageProps {
  backend: BackendHealthSnapshot;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  editorFontSize: number;
  onChangeEditorFontSize: (size: number) => void;
  editorTheme: EditorThemeId;
  onChangeEditorTheme: (theme: EditorThemeId) => void;
}

export function SettingsPage({
  backend,
  sidebarCollapsed,
  onToggleSidebar,
  editorFontSize,
  onChangeEditorFontSize,
  editorTheme,
  onChangeEditorTheme,
}: SettingsPageProps) {
  const integrations = [
    {
      name: 'FastAPI Backend',
      detail: API_BASE_URL,
      status:
        backend.state === 'connected'
          ? 'Connected'
          : backend.state === 'checking'
            ? 'Checking'
            : 'Offline',
      pillClass:
        backend.state === 'connected'
          ? 'pill--ok'
          : backend.state === 'checking'
            ? 'pill--warn'
            : 'pill--err',
    },
    {
      name: 'SQLite Database',
      detail: 'Built-in sqlite3 (local metadata)',
      status: backend.health?.database === 'ok' ? 'Healthy' : 'Unknown',
      pillClass: backend.health?.database === 'ok' ? 'pill--ok' : 'pill--warn',
    },
    {
      name: 'Monaco Editor',
      detail: 'monaco-editor 0.58.0 (Python 3)',
      status: 'Ready',
      pillClass: 'pill--ok',
    },
    {
      name: 'Python Trace Engine',
      detail: 'Phase 3 (sys.settrace adapter)',
      status: 'Planned',
      pillClass: '',
    },
    {
      name: 'AI Providers (Gemini / Groq / OpenRouter)',
      detail: 'Phase 6 (backend env keys only)',
      status: 'Not configured',
      pillClass: 'pill--warn',
    },
    {
      name: 'Fly.io Sprites & GitHub Connector',
      detail: 'Phase 7 (docs & cost check first)',
      status: 'Not configured',
      pillClass: 'pill--warn',
    },
  ];

  return (
    <div className="stack">
      <PageHeader
        title="Settings"
        badge="Phase 2"
        subtitle="Live backend status, editor preferences, and read-only integration readiness."
      />

      <div className="grid-2">
        <section className="panel" aria-labelledby="backend-conn-heading">
          <div className="panel-header">
            <div>
              <h2 id="backend-conn-heading" className="panel-title">
                Backend Connection
              </h2>
              <p className="panel-subtitle">Live status from GET /health</p>
            </div>
            <button
              type="button"
              className="btn btn--sm"
              onClick={backend.retry}
              disabled={backend.state === 'checking'}
            >
              <IconRefresh size={14} />
              <span>Retry</span>
            </button>
          </div>

          <dl className="details-list">
            <div className="details-row">
              <dt>Public API URL</dt>
              <dd className="mono">{API_BASE_URL}</dd>
            </div>
            <div className="details-row">
              <dt>Service</dt>
              <dd>{backend.health?.service ?? '—'}</dd>
            </div>
            <div className="details-row">
              <dt>Version</dt>
              <dd className="mono">{backend.health?.version ?? '—'}</dd>
            </div>
            <div className="details-row">
              <dt>Environment</dt>
              <dd className="mono">{backend.health?.environment ?? '—'}</dd>
            </div>
            <div className="details-row">
              <dt>SQLite</dt>
              <dd className="mono">{backend.health?.database ?? '—'}</dd>
            </div>
            <div className="details-row">
              <dt>Last checked</dt>
              <dd className="mono">{backend.lastChecked ?? '—'}</dd>
            </div>
          </dl>

          {backend.errorMessage ? (
            <div className="notice notice--error" role="alert" style={{ marginTop: 14 }}>
              <span>{backend.errorMessage}</span>
            </div>
          ) : null}
        </section>

        <section className="panel stack" aria-labelledby="prefs-heading">
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <div>
              <h2 id="prefs-heading" className="panel-title">
                Interface Preferences
              </h2>
              <p className="panel-subtitle">
                Local UI controls for this browser session.
              </p>
            </div>
          </div>

          <div className="details-row">
            <div>
              <div style={{ fontWeight: 500 }}>Compact Sidebar</div>
              <div className="subtle-text">
                Collapse the desktop navigation rail to icons.
              </div>
            </div>
            <button type="button" className="btn btn--sm" onClick={onToggleSidebar}>
              {sidebarCollapsed ? 'Expand' : 'Collapse'}
            </button>
          </div>

          <div className="details-row">
            <div>
              <label htmlFor="settings-editor-theme" style={{ fontWeight: 500 }}>
                Editor Theme
              </label>
              <div className="subtle-text">
                Synced directly with Monaco Editor in Code Studio.
              </div>
            </div>
            <select
              id="settings-editor-theme"
              className="select-control"
              value={editorTheme}
              onChange={(event) => {
                if (isEditorThemeId(event.target.value)) {
                  onChangeEditorTheme(event.target.value);
                }
              }}
            >
              {EDITOR_THEMES.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.label}
                </option>
              ))}
            </select>
          </div>

          <div className="details-row">
            <div>
              <label htmlFor="preview-font-size" style={{ fontWeight: 500 }}>
                Editor Font Size
              </label>
              <div className="subtle-text">
                Synced directly with Monaco Editor in Code Studio.
              </div>
            </div>
            <div className="range-row">
              <input
                id="preview-font-size"
                type="range"
                min={11}
                max={18}
                step={1}
                value={editorFontSize}
                onChange={(event) =>
                  onChangeEditorFontSize(Number(event.target.value))
                }
                className="range-input"
              />
              <span className="mono" style={{ minWidth: '3.2ch' }}>
                {editorFontSize}px
              </span>
            </div>
          </div>

          <div className="notice notice--info" role="note">
            <IconShield size={17} />
            <span>
              <strong>Security policy:</strong> API keys for Gemini, Groq,
              OpenRouter, and Fly.io Sprites are never entered or stored in the
              frontend. Configure them later in{' '}
              <span className="mono">backend/.env</span> only.
            </span>
          </div>
        </section>
      </div>

      <section className="panel panel--flush" aria-labelledby="integrations-heading">
        <div className="panel-header panel-header--bordered">
          <div>
            <h2 id="integrations-heading" className="panel-title">
              Integrations Overview
            </h2>
            <p className="panel-subtitle">
              Accurate readiness status for planned services.
            </p>
          </div>
          <span className="pill">Target Budget: ₹0</span>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Component</th>
                <th>Details</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {integrations.map((item) => (
                <tr key={item.name}>
                  <td style={{ fontWeight: 500 }}>{item.name}</td>
                  <td className="muted-text mono">{item.detail}</td>
                  <td>
                    <span className={`pill ${item.pillClass}`.trim()}>
                      {item.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
