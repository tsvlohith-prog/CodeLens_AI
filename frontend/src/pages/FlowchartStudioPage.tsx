import { useRef, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { IconFlowchart } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import type { StaticFileAnalysis } from '../types/agent';

interface FlowNode {
  id: string;
  label: string;
  detail: string;
  kind: 'start' | 'import' | 'class' | 'fn' | 'entry' | 'risk' | 'end';
}

function buildNodes(file: StaticFileAnalysis): FlowNode[] {
  const nodes: FlowNode[] = [
    { id: 'start', label: file.path, detail: `${file.language} · ${file.line_count} lines`, kind: 'start' },
  ];
  if (file.imports.length > 0) {
    nodes.push({
      id: 'imports',
      label: `Imports (${file.imports.length})`,
      detail: file.imports.slice(0, 3).map((i) => i.module).join(', '),
      kind: 'import',
    });
  }
  for (const cls of file.classes.slice(0, 4)) {
    nodes.push({
      id: `cls-${cls.name}-${cls.lineno}`,
      label: `class ${cls.name}`,
      detail: `Line ${cls.lineno}${cls.methods.length ? ` · ${cls.methods.length} methods` : ''}`,
      kind: 'class',
    });
  }
  for (const fn of file.functions.slice(0, 6)) {
    nodes.push({
      id: `fn-${fn.name}-${fn.lineno}`,
      label: `${fn.is_async ? 'async ' : ''}${fn.name}()`,
      detail: `Line ${fn.lineno} · args: ${fn.args.join(', ') || 'none'}`,
      kind: 'fn',
    });
  }
  if (file.entry_points.length > 0) {
    nodes.push({
      id: 'entry',
      label: 'Entry Point',
      detail: `Lines: ${file.entry_points.map((l) => `L${l}`).join(', ')}`,
      kind: 'entry',
    });
  }
  if (file.risky_patterns.length > 0) {
    nodes.push({
      id: 'risks',
      label: `Static Risks (${file.risky_patterns.length})`,
      detail: file.risky_patterns
        .slice(0, 3)
        .map((r) => `${r.symbol}@L${r.lineno}`)
        .join(', '),
      kind: 'risk',
    });
  }
  nodes.push({ id: 'end', label: 'Analysis End', detail: 'Static only · never executed', kind: 'end' });
  return nodes;
}

const NODE_COLORS: Record<FlowNode['kind'], { fill: string; stroke: string }> = {
  start: { fill: '#1e3a8a', stroke: '#60a5fa' },
  import: { fill: '#164e63', stroke: '#22d3ee' },
  class: { fill: '#312e81', stroke: '#818cf8' },
  fn: { fill: '#0f172a', stroke: '#38bdf8' },
  entry: { fill: '#064e3b', stroke: '#34d399' },
  risk: { fill: '#7f1d1d', stroke: '#f87171' },
  end: { fill: '#1e293b', stroke: '#94a3b8' },
};

interface FlowchartStudioPageProps {
  activeFile?: StaticFileAnalysis | null;
}

export function FlowchartStudioPage({ activeFile = null }: FlowchartStudioPageProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compact, setCompact] = useState(false);

  const nodes = activeFile ? buildNodes(activeFile) : [];
  const selectedNode = nodes.find((n) => n.id === selectedId) ?? null;
  const nodeW = compact ? 220 : 280;
  const nodeH = 54;
  const gapY = 26;
  const totalH = Math.max(200, nodes.length * (nodeH + gapY) + 32);
  const svgW = nodeW + 80;

  const handleExportSvg = () => {
    if (!svgRef.current) return;
    const serialized = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([serialized], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'codelens-flowchart.svg';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="stack">
      <PageHeader
        title="Flowchart Studio"
        badge="Static Structure SVG"
        subtitle="Generate interactive SVG structure diagrams directly from analyzed repository files without executing code."
      />

      <div className="studio-toolbar" aria-label="Flowchart controls">
        <div className="toolbar-group">
          <button
            type="button"
            className="btn btn--sm"
            disabled={!activeFile}
            onClick={() => setCompact((prev) => !prev)}
          >
            {compact ? 'Expand View' : 'Fit View'}
          </button>
          <button
            type="button"
            className="btn btn--sm"
            disabled={!activeFile}
            onClick={handleExportSvg}
          >
            Export SVG
          </button>
        </div>
        <span className={activeFile ? 'pill pill--ok' : 'pill'}>
          {activeFile ? `${activeFile.path} (${nodes.length} nodes)` : 'No file selected'}
        </span>
      </div>

      {selectedNode ? (
        <div className="notice notice--info" role="status">
          <span>
            <strong className="mono">{selectedNode.label}</strong> — {selectedNode.detail}
          </span>
        </div>
      ) : null}

      <section className="panel" aria-label="Flowchart canvas">
        <div className="stage-canvas" style={{ minHeight: 420 }}>
          {!activeFile ? (
            <EmptyState
              icon={<IconFlowchart size={20} />}
              badge="Connected to Project Explorer"
              title="Select an analyzed file to visualize"
              description="Run an investigation in Project Explorer and click Flowchart on any analyzed Python, JS, TS, Java, C, or C++ file."
            />
          ) : (
            <svg
              ref={svgRef}
              width={svgW}
              height={totalH}
              viewBox={`0 0 ${svgW} ${totalH}`}
              role="img"
              aria-label={`Static structure flowchart for ${activeFile.path}`}
            >
              {nodes.map((node, idx) => {
                const x = 40;
                const y = 16 + idx * (nodeH + gapY);
                const c = NODE_COLORS[node.kind];
                return (
                  <g
                    key={node.id}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedId(node.id)}
                  >
                    {idx > 0 ? (
                      <line
                        x1={svgW / 2}
                        y1={y - gapY}
                        x2={svgW / 2}
                        y2={y}
                        stroke="#64748b"
                        strokeWidth={2}
                      />
                    ) : null}
                    <rect
                      x={x}
                      y={y}
                      width={nodeW}
                      height={nodeH}
                      rx={8}
                      fill={c.fill}
                      stroke={selectedId === node.id ? '#e0f2fe' : c.stroke}
                      strokeWidth={selectedId === node.id ? 2.5 : 1.5}
                    />
                    <text
                      x={svgW / 2}
                      y={y + 23}
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize="12"
                      fontFamily="monospace"
                    >
                      {node.label.slice(0, 30)}
                    </text>
                    <text
                      x={svgW / 2}
                      y={y + 41}
                      textAnchor="middle"
                      fill="#cbd5e1"
                      fontSize="10"
                    >
                      {node.detail.slice(0, 38)}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>
      </section>
    </div>
  );
}
