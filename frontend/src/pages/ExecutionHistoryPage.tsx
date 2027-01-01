import { useCallback, useEffect, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { IconHistory, IconRefresh } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import {
  deleteCustomRun,
  loadCustomRuns,
  type CustomRunRecord,
} from '../engines/customHistoryStore';
import {
  fetchInvestigationDetail,
  fetchInvestigationHistory,
} from '../services/agentApi';
import type { AgentHistoryItem, AgentInvestigateResponse } from '../types/agent';

interface ExecutionHistoryPageProps {
  onOpenInvestigation?: (inv: AgentInvestigateResponse) => void;
  onOpenCustomRun?: (run: CustomRunRecord) => void;
}

export function ExecutionHistoryPage({
  onOpenInvestigation,
  onOpenCustomRun,
}: ExecutionHistoryPageProps) {
  const [tab, setTab] = useState<'repo' | 'custom'>('repo');
  const [items, setItems] = useState<AgentHistoryItem[]>([]);
  const [customRuns, setCustomRuns] = useState<CustomRunRecord[]>(() => loadCustomRuns());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'public_api' | 'private_connector'>('all');

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    setCustomRuns(loadCustomRuns());
    try {
      const res = await fetchInvestigationHistory();
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load investigation history.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const filteredRepo = items.filter((item) => {
    if (modeFilter !== 'all' && item.access_mode !== modeFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      `${item.owner}/${item.repo}`.toLowerCase().includes(q) ||
      item.languages.some((l) => l.toLowerCase().includes(q))
    );
  });

  const filteredCustom = customRuns.filter((run) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      run.title.toLowerCase().includes(q) ||
      run.language.toLowerCase().includes(q) ||
      run.stdoutPreview.toLowerCase().includes(q)
    );
  });

  const handleOpenRepo = async (jobId: string) => {
    try {
      const detail = await fetchInvestigationDetail(jobId);
      onOpenInvestigation?.(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load saved investigation.');
    }
  };

  const handleExport = () => {
    const data = tab === 'repo' ? { items: filteredRepo } : { custom_runs: filteredCustom };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      tab === 'repo'
        ? 'codelens-investigation-history.json'
        : 'codelens-custom-runs.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="stack">
      <PageHeader
        title="Execution History"
        badge="SQLite + Local Custom Runs"
        subtitle="Inspect repository investigations stored in SQLite and reopen your own Code Studio traces recorded locally in this browser."
        actions={
          <button type="button" className="btn btn--sm" onClick={() => void loadHistory()}>
            <IconRefresh size={14} />
            <span>Refresh</span>
          </button>
        }
      />

      {error ? (
        <div className="notice notice--error" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      <div className="studio-toolbar" aria-label="History controls">
        <div className="toolbar-group" style={{ flex: 1 }}>
          <div className="viz-mode-switch" role="group" aria-label="History type">
            <button
              type="button"
              className={`tab-btn${tab === 'repo' ? ' tab-btn--active' : ''}`}
              onClick={() => setTab('repo')}
            >
              Repo Scans ({items.length})
            </button>
            <button
              type="button"
              className={`tab-btn${tab === 'custom' ? ' tab-btn--active' : ''}`}
              onClick={() => setTab('custom')}
            >
              Custom Runs ({customRuns.length})
            </button>
          </div>
          <input
            type="search"
            className="input-control"
            style={{ width: '100%', maxWidth: 280 }}
            placeholder={tab === 'repo' ? 'Search repo or language…' : 'Search custom run…'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search execution history"
          />
          {tab === 'repo' ? (
            <select
              className="select-control"
              value={modeFilter}
              onChange={(e) =>
                setModeFilter(e.target.value as 'all' | 'public_api' | 'private_connector')
              }
              aria-label="Filter by access mode"
            >
              <option value="all">All sources</option>
              <option value="public_api">Public GitHub API</option>
              <option value="private_connector">Approved Connector</option>
            </select>
          ) : null}
        </div>
        <button
          type="button"
          className="btn btn--sm"
          disabled={tab === 'repo' ? filteredRepo.length === 0 : filteredCustom.length === 0}
          onClick={handleExport}
        >
          Export JSON
        </button>
      </div>

      {tab === 'repo' ? (
        <section className="panel panel--flush" aria-label="Repository investigations">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Repository</th>
                  <th>Source</th>
                  <th>Languages</th>
                  <th>Files</th>
                  <th>Findings</th>
                  <th>Recorded</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} style={{ padding: 20 }}>
                      Loading history…
                    </td>
                  </tr>
                ) : filteredRepo.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ padding: 20, whiteSpace: 'normal' }}>
                      <EmptyState
                        compact
                        icon={<IconHistory size={18} />}
                        badge={`${items.length} recorded`}
                        title="No matching investigations"
                        description="Run a repository investigation in Project Explorer to record real sanitized metadata here."
                      />
                    </td>
                  </tr>
                ) : (
                  filteredRepo.map((item) => (
                    <tr key={item.job_id}>
                      <td className="mono">
                        {item.owner}/{item.repo}
                        {item.ref ? ` @ ${item.ref}` : ''}
                      </td>
                      <td>
                        <span
                          className={
                            item.access_mode === 'public_api' ? 'pill pill--blue' : 'pill pill--ok'
                          }
                        >
                          {item.access_mode === 'public_api' ? 'Public API' : 'Connector'}
                        </span>
                      </td>
                      <td className="mono">{item.languages.join(', ') || '—'}</td>
                      <td>{item.file_count}</td>
                      <td>
                        <span className={item.high_risk_count > 0 ? 'pill pill--err' : 'pill'}>
                          {item.risk_count} ({item.high_risk_count} high)
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: '0.76rem' }}>
                        {item.created_at.slice(0, 19).replace('T', ' ')}Z
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn--sm"
                          onClick={() => void handleOpenRepo(item.job_id)}
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="panel panel--flush" aria-label="Custom Code Studio runs">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Program</th>
                  <th>Language</th>
                  <th>Engine</th>
                  <th>Steps</th>
                  <th>Status</th>
                  <th>Output Preview</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredCustom.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ padding: 20, whiteSpace: 'normal' }}>
                      <EmptyState
                        compact
                        icon={<IconHistory size={18} />}
                        badge="Local Browser History"
                        title="No custom Code Studio runs yet"
                        description="Click Trace Code or Run Full Python (WASM) inside Code Studio to automatically record your custom runs here."
                      />
                    </td>
                  </tr>
                ) : (
                  filteredCustom.map((run) => (
                    <tr key={run.id}>
                      <td className="mono">{run.title}</td>
                      <td>
                        <span className="pill pill--cyan mono">{run.language}</span>
                      </td>
                      <td className="mono" style={{ fontSize: '0.76rem' }}>
                        {run.executionMode === 'pyodide_wasm' ? 'CPython WASM' : 'Browser Tracer'}
                      </td>
                      <td>{run.steps}</td>
                      <td>
                        <span className={run.status === 'completed' ? 'pill pill--ok' : 'pill pill--warn'}>
                          {run.status}
                        </span>
                      </td>
                      <td className="mono" style={{ fontSize: '0.76rem', maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {run.stdoutPreview || '—'}
                      </td>
                      <td>
                        <div className="toolbar-group">
                          <button
                            type="button"
                            className="btn btn--sm btn--primary"
                            onClick={() => onOpenCustomRun?.(run)}
                          >
                            Reopen
                          </button>
                          <button
                            type="button"
                            className="btn btn--sm"
                            onClick={() => setCustomRuns(deleteCustomRun(run.id))}
                          >
                            Remove
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
