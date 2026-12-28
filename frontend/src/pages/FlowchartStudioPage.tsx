import { EmptyState } from '../components/EmptyState';
import { IconFlowchart } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';

export function FlowchartStudioPage() {
  return (
    <div className="stack">
      <PageHeader
        title="Flowchart Studio"
        badge="Coming in Phase 8"
        subtitle="Automatic code-to-flowchart SVG diagrams synchronized with source lines, branches, loops, and function calls."
      />

      <div className="studio-toolbar" aria-label="Flowchart controls">
        <div className="toolbar-group">
          <button type="button" className="btn btn--primary btn--sm" disabled>
            Generate from Code
          </button>
          <button type="button" className="btn btn--sm" disabled>
            Fit View
          </button>
          <button type="button" className="btn btn--sm" disabled>
            Export SVG
          </button>
        </div>
        <span className="pill">No AST parser wired yet</span>
      </div>

      <section className="panel" aria-label="Flowchart canvas">
        <div className="stage-canvas" style={{ minHeight: 420 }}>
          <EmptyState
            icon={<IconFlowchart size={20} />}
            badge="Phase 8"
            title="Flowchart canvas is ready"
            description="Once code parsing is added, selecting a decision, loop, or function node will highlight the corresponding Python lines inside Code Studio."
          />
        </div>
      </section>
    </div>
  );
}
