import { useCallback, useEffect, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { IconHistory, IconRefresh } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import {
  fetchInvestigationDetail,
  fetchInvestigationHistory,
} from '../services/agentApi';
import type { AgentHistoryItem, AgentInvestigateResponse } from '../types/agent';

interface ExecutionHistoryPageProps {
  onOpenInvestigation?: (inv: AgentInvestigateResponse) => void;
}

export function ExecutionHistoryPage({ onOpenInvestigation }: ExecutionHistoryPageProps) {
  const [items, setItems] = useState<AgentHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'public_api' | 'private_connector'>('all');

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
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

  const filtered = items.filter((item) => {
    if (modeFilter !== 'all' && item.access_mode !== modeFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      `${item.owner}/${item.repo}`.toLowerCase().includes(q) ||
      item.languages.some((l) => l.toLowerCase().includes(q))
    );
  });

  const handleOpen = async (jobId: string) => {
    try {
      const detail = await fetchInvestigationDetail(jobId);
      onOpenInvestigation?.(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load saved investigation.');
    }
  };

  const handleExport = () => {
    const blob = new Blob([JSON.stringify({ items: filtered }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'codelens-investigation-history.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="stack">
      <PageHeader
        title="Execution History"
        badge="SQLite History"
        subtitle="Inspect, filter, reopen, and export recent sanitized repository investigations stored with retention limits in SQLite."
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

      <div className="studio-toolbar" aria-label="History filters">
        <div className="toolbar-group" style={{ flex: 1 }}>
          <input
            type="search"
            className="input-control"
            style={{ width: '100%', maxWidth: 320 }}
            placeholder="Search repo or language…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search investigation history"
          />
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
        </div>
        <button
          type="button"
          className="btn btn--sm"
          disabled={filtered.length === 0}
          onClick={handleExport}
        >
          Export JSON
        </button>
      </div>

      <section className="panel panel--flush" aria-label="Investigation records">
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
              ) : filtered.length === 0 ? (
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
                filtered.map((item) => (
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
                        onClick={() => void handleOpen(item.job_id)}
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
    </div>
  );
}
