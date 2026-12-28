import { EmptyState } from '../components/EmptyState';
import { IconHistory } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';

export function ExecutionHistoryPage() {
  return (
    <div className="stack">
      <PageHeader
        title="Execution History"
        badge="Coming in Phase 8"
        subtitle="Inspect, filter, reopen, and compare recorded Python execution traces stored with size limits in SQLite."
      />

      <div className="studio-toolbar" aria-label="History filters">
        <div className="toolbar-group" style={{ flex: 1 }}>
          <input
            type="search"
            className="input-control"
            style={{ width: '100%', maxWidth: 320 }}
            placeholder="Search runs (enabled once traces exist)"
            disabled
            aria-label="Search execution history"
          />
          <select
            className="select-control"
            defaultValue="all"
            disabled
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="ok">Completed</option>
            <option value="error">Exception</option>
          </select>
        </div>
        <button type="button" className="btn btn--sm" disabled>
          Export Trace
        </button>
      </div>

      <section className="panel panel--flush" aria-label="Execution records">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Program</th>
                <th>Language</th>
                <th>Status</th>
                <th>Steps</th>
                <th>Duration</th>
                <th>Timestamp</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td colSpan={6} style={{ padding: 20, whiteSpace: 'normal' }}>
                  <EmptyState
                    compact
                    icon={<IconHistory size={18} />}
                    badge="0 recorded runs"
                    title="No execution history yet"
                    description="Real execution runs will be persisted here with trace size and retention limits after Phases 3 and 8."
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
