import { useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { IconDsa } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import { DSA_CATALOG } from '../data/samples';

type DsaFilter = 'all' | 'structure' | 'algorithm';

export function DsaLabPage() {
  const [filter, setFilter] = useState<DsaFilter>('all');
  const [selectedId, setSelectedId] = useState<string>(DSA_CATALOG[0].id);

  const visibleItems = DSA_CATALOG.filter((item) =>
    filter === 'all' ? true : item.kind === filter,
  );
  const activeItem =
    visibleItems.find((item) => item.id === selectedId) ??
    DSA_CATALOG.find((item) => item.id === selectedId) ??
    DSA_CATALOG[0];

  return (
    <div className="stack">
      <PageHeader
        title="DSA Laboratory"
        badge="Coming in Phase 5"
        subtitle="Planned interactive SVG lab for data structures and algorithms with user-supplied inputs and step controls."
      />

      <div className="grid-sidebar-stage">
        <aside className="panel panel--flush" aria-label="DSA catalog">
          <div className="tabs-bar" role="tablist" aria-label="Filter catalog">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'structure', label: 'Structures' },
                { id: 'algorithm', label: 'Algorithms' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                className={`tab-btn${filter === tab.id ? ' tab-btn--active' : ''}`}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div
            className="catalog-list"
            style={{ padding: 10, maxHeight: 460, overflowY: 'auto' }}
          >
            {visibleItems.map((item) => {
              const isSelected = item.id === activeItem.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`catalog-item${isSelected ? ' catalog-item--active' : ''}`}
                  onClick={() => setSelectedId(item.id)}
                >
                  <span>{item.name}</span>
                  <span className="pill" style={{ fontSize: '0.68rem' }}>
                    {item.kind === 'structure' ? 'DS' : 'Algo'}
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="panel stack" aria-label="DSA visualization stage">
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <div>
              <h2 className="panel-title">{activeItem.name}</h2>
              <p className="panel-subtitle">{activeItem.summary}</p>
            </div>
            <div className="toolbar-group">
              <span className="pill pill--cyan mono">
                {activeItem.complexity}
              </span>
              <span className="pill">Phase 5</span>
            </div>
          </div>

          <div className="toolbar-group">
            <input
              type="text"
              className="input-control"
              placeholder="Custom input values (Phase 5)"
              disabled
              aria-label="Custom input values"
            />
            <button type="button" className="btn btn--sm" disabled>
              Insert
            </button>
            <button type="button" className="btn btn--sm" disabled>
              Delete
            </button>
            <button type="button" className="btn btn--sm" disabled>
              Search
            </button>
            <button type="button" className="btn btn--sm" disabled>
              Step
            </button>
            <button type="button" className="btn btn--sm" disabled>
              Reset
            </button>
          </div>

          <div className="stage-canvas">
            <EmptyState
              icon={<IconDsa size={20} />}
              badge="Interactive SVG · Coming Soon"
              title={`${activeItem.name} visualizer not built yet`}
              description="Phase 5 will add real step-driven SVG rendering linked to actual execution traces wherever possible—without fake pre-baked animations."
            />
          </div>
        </section>
      </div>
    </div>
  );
}
