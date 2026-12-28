import { EmptyState } from '../components/EmptyState';
import { IconFolder } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';

export function ProjectExplorerPage() {
  return (
    <div className="stack">
      <PageHeader
        title="Project Explorer"
        badge="Coming in Phase 7–8"
        subtitle="Connect and investigate GitHub repositories through the Fly.io Sprites Connector."
      />

      <div className="studio-toolbar" aria-label="Repository controls">
        <div className="toolbar-group" style={{ flex: 1, minWidth: 220 }}>
          <input
            type="text"
            className="input-control"
            style={{ width: '100%', maxWidth: 420 }}
            placeholder="GitHub repository URL (available in Phase 7–8)"
            disabled
            aria-label="GitHub repository URL"
          />
          <button type="button" className="btn btn--primary btn--sm" disabled>
            Connect Repository
          </button>
        </div>
        <span className="pill pill--warn">Connector not configured</span>
      </div>

      <div className="grid-sidebar-stage">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Repository Files</h2>
            <span className="pill">0 files</span>
          </div>
          <EmptyState
            compact
            title="No repository connected"
            description="No placeholder repository tree is shown. Real file listings appear once the Sprites GitHub Connector is verified in Phase 7."
          />
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Planned Investigator Capabilities</h2>
            <span className="pill">Phase 7–8</span>
          </div>
          <EmptyState
            icon={<IconFolder size={20} />}
            badge="Isolated Remote Workspace"
            title="Fly.io Sprites Connector required"
            description="Before creating any cloud resources, Phase 7 will inspect current Sprites documentation, verify free-tier allowances, and test the GitHub Connector."
          />
        </section>
      </div>
    </div>
  );
}
