import { useRef, useState } from 'react';
import { EmptyState } from '../components/EmptyState';
import { IconFlowchart } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import type { EditorLanguageId } from '../editor/languages';
import { buildCodeFlowchart } from '../engines/flowchartBuilder';
import type { StaticFileAnalysis } from '../types/agent';

interface FlowNode {
  id: string;
  label: string;
  detail: string;
  kind: 'start' | 'import' | 'class' | 'fn' | 'cond' | 'loop' | 'stmt' | 'output' | 'return' | 'entry' | 'risk' | 'end';
  line?: number;
}

interface FlowEdge {
  fromIdx: number;
  toIdx: number;
  isBackEdge?: boolean;
  label?: string;
}

function buildFromRepoFile(file: StaticFileAnalysis): { nodes: FlowNode[]; edges: FlowEdge[] } {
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
      line: cls.lineno,
    });
  }
  for (const fn of file.functions.slice(0, 6)) {
    nodes.push({
      id: `fn-${fn.name}-${fn.lineno}`,
      label: `${fn.is_async ? 'async ' : ''}${fn.name}()`,
      detail: `Line ${fn.lineno} · args: ${fn.args.join(', ') || 'none'}`,
      kind: 'fn',
      line: fn.lineno,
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
      detail: file.risky_patterns.slice(0, 3).map((r) => `${r.symbol}@L${r.lineno}`).join(', '),
      kind: 'risk',
    });
  }
  nodes.push({ id: 'end', label: 'Analysis End', detail: 'Static only · never executed', kind: 'end' });
  const edges: FlowEdge[] = [];
  for (let i = 1; i < nodes.length; i += 1) {
    edges.push({ fromIdx: i - 1, toIdx: i });
  }
  return { nodes, edges };
}

const NODE_COLORS: Record<FlowNode['kind'], { fill: string; stroke: string }> = {
  start: { fill: '#1e3a8a', stroke: '#60a5fa' },
  import: { fill: '#164e63', stroke: '#22d3ee' },
  class: { fill: '#312e81', stroke: '#818cf8' },
  fn: { fill: '#0f172a', stroke: '#38bdf8' },
  cond: { fill: '#451a03', stroke: '#fbbf24' },
  loop: { fill: '#3b0764', stroke: '#c084fc' },
  stmt: { fill: '#0f172a', stroke: '#475569' },
  output: { fill: '#064e3b', stroke: '#34d399' },
  return: { fill: '#1e1b4b', stroke: '#818cf8' },
  entry: { fill: '#064e3b', stroke: '#34d399' },
  risk: { fill: '#7f1d1d', stroke: '#f87171' },
  end: { fill: '#1e293b', stroke: '#94a3b8' },
};

interface FlowchartStudioPageProps {
  activeFile?: StaticFileAnalysis | null;
  studioCode?: string;
  studioLanguage?: EditorLanguageId;
  studioActiveLine?: number | null;
}

export function FlowchartStudioPage({
  activeFile = null,
  studioCode = '',
  studioLanguage = 'python',
  studioActiveLine = null,
}: FlowchartStudioPageProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [sourceMode, setSourceMode] = useState<'studio' | 'repo'>(
    activeFile ? 'repo' : 'studio',
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compact, setCompact] = useState(false);

  const usingStudio = sourceMode === 'studio' || !activeFile;
  let graph: { nodes: FlowNode[]; edges: FlowEdge[] } = { nodes: [], edges: [] };
  if (usingStudio && studioCode.trim()) {
    const cfg = buildCodeFlowchart(studioCode, studioLanguage);
    const idToIdx = new Map(cfg.nodes.map((n, i) => [n.id, i]));
    graph = {
      nodes: cfg.nodes.map((n) => ({ ...n })),
      edges: cfg.edges
        .map((e) => ({
          fromIdx: idToIdx.get(e.from) ?? -1,
          toIdx: idToIdx.get(e.to) ?? -1,
          isBackEdge: e.isBackEdge,
          label: e.label,
        }))
        .filter((e) => e.fromIdx >= 0 && e.toIdx >= 0),
    };
  } else if (activeFile) {
    graph = buildFromRepoFile(activeFile);
  }

  const { nodes, edges } = graph;
  const selectedNode = nodes.find((n) => n.id === selectedId) ?? null;
  const nodeW = compact ? 230 : 300;
  const nodeH = 54;
  const gapY = 28;
  const totalH = Math.max(220, nodes.length * (nodeH + gapY) + 40);
  const svgW = nodeW + 120;
  const centerX = svgW / 2;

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
        badge="Live Code + Repo SVG"
        subtitle="Generate animated control-flow diagrams directly from your custom Code Studio program or from any analyzed GitHub repository file."
      />

      <div className="studio-toolbar" aria-label="Flowchart controls">
        <div className="toolbar-group">
          <div className="viz-mode-switch" role="group" aria-label="Flowchart source">
            <button
              type="button"
              className={`tab-btn${usingStudio ? ' tab-btn--active' : ''}`}
              onClick={() => setSourceMode('studio')}
            >
              Code Studio ({studioLanguage.toUpperCase()})
            </button>
            <button
              type="button"
              className={`tab-btn${!usingStudio ? ' tab-btn--active' : ''}`}
              disabled={!activeFile}
              onClick={() => setSourceMode('repo')}
            >
              Repo File{activeFile ? '' : ' (none)'}
            </button>
          </div>
          <button
            type="button"
            className="btn btn--sm"
            disabled={nodes.length === 0}
            onClick={() => setCompact((prev) => !prev)}
          >
            {compact ? 'Expand View' : 'Fit View'}
          </button>
          <button
            type="button"
            className="btn btn--sm"
            disabled={nodes.length === 0}
            onClick={handleExportSvg}
          >
            Export SVG
          </button>
        </div>
        <span className={nodes.length > 0 ? 'pill pill--ok' : 'pill'}>
          {nodes.length > 0
            ? `${usingStudio ? `Custom ${studioLanguage}` : activeFile?.path} (${nodes.length} nodes)`
            : 'No source selected'}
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
        <div className="stage-canvas" style={{ minHeight: 440, overflowX: 'auto' }}>
          {nodes.length === 0 ? (
            <EmptyState
              icon={<IconFlowchart size={20} />}
              badge="Connected to Code Studio & Explorer"
              title="No code or repo file available"
              description="Write code in Code Studio or investigate a repository in Project Explorer to generate an interactive SVG flowchart."
            />
          ) : (
            <svg
              ref={svgRef}
              width={svgW}
              height={totalH}
              viewBox={`0 0 ${svgW} ${totalH}`}
              role="img"
              aria-label="Interactive control-flow diagram"
            >
              <defs>
                <marker
                  id="cl-flow-arrow"
                  markerWidth="7"
                  markerHeight="7"
                  refX="6"
                  refY="3.5"
                  orient="auto"
                >
                  <path d="M0,0 L7,3.5 L0,7 Z" fill="#64748b" />
                </marker>
                <marker
                  id="cl-flow-loop"
                  markerWidth="7"
                  markerHeight="7"
                  refX="6"
                  refY="3.5"
                  orient="auto"
                >
                  <path d="M0,0 L7,3.5 L0,7 Z" fill="#c084fc" />
                </marker>
              </defs>

              {edges.map((edge, eIdx) => {
                const y1 = 20 + edge.fromIdx * (nodeH + gapY) + nodeH;
                const y2 = 20 + edge.toIdx * (nodeH + gapY);
                if (edge.isBackEdge) {
                  const midY = 20 + edge.fromIdx * (nodeH + gapY) + nodeH / 2;
                  const rx = centerX + nodeW / 2;
                  return (
                    <g key={`be-${eIdx}`}>
                      <path
                        d={`M ${rx} ${midY - 8} C ${rx + 46} ${midY - 26}, ${rx + 46} ${midY + 26}, ${rx} ${midY + 8}`}
                        fill="none"
                        stroke="#c084fc"
                        strokeWidth={1.7}
                        strokeDasharray="5 3"
                        className="mem-ribbon-flow"
                        markerEnd="url(#cl-flow-loop)"
                      />
                      <text x={rx + 36} y={midY + 3} fill="#d8b4fe" fontSize="9" fontFamily="monospace">
                        loop
                      </text>
                    </g>
                  );
                }
                return (
                  <g key={`e-${eIdx}`}>
                    <line
                      x1={centerX}
                      y1={y1}
                      x2={centerX}
                      y2={y2 - 2}
                      stroke="#64748b"
                      strokeWidth={1.8}
                      markerEnd="url(#cl-flow-arrow)"
                    />
                    {edge.label ? (
                      <text x={centerX + 8} y={(y1 + y2) / 2 + 3} fill="#fbbf24" fontSize="9" fontFamily="monospace">
                        {edge.label}
                      </text>
                    ) : null}
                  </g>
                );
              })}

              {nodes.map((node, idx) => {
                const x = centerX - nodeW / 2;
                const y = 20 + idx * (nodeH + gapY);
                const c = NODE_COLORS[node.kind];
                const isLiveActive =
                  usingStudio &&
                  studioActiveLine !== null &&
                  node.line === studioActiveLine;
                const isSelected = selectedId === node.id;
                return (
                  <g
                    key={node.id}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedId(node.id)}
                  >
                    <rect
                      x={x}
                      y={y}
                      width={nodeW}
                      height={nodeH}
                      rx={node.kind === 'cond' ? 16 : node.kind === 'start' || node.kind === 'end' ? 24 : 9}
                      fill={isLiveActive ? '#132a42' : c.fill}
                      stroke={isLiveActive ? '#22d3ee' : isSelected ? '#e0f2fe' : c.stroke}
                      strokeWidth={isLiveActive ? 2.8 : isSelected ? 2.4 : 1.5}
                      className={isLiveActive ? 'flow-node-pulse' : undefined}
                    />
                    {isLiveActive ? (
                      <circle cx={x + 14} cy={y + nodeH / 2} r={4.5} fill="#22d3ee" />
                    ) : null}
                    <text
                      x={centerX}
                      y={y + 23}
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize="11.5"
                      fontFamily="monospace"
                    >
                      {node.label.slice(0, compact ? 26 : 34)}
                    </text>
                    <text
                      x={centerX}
                      y={y + 41}
                      textAnchor="middle"
                      fill="#cbd5e1"
                      fontSize="9.5"
                    >
                      {node.detail.slice(0, compact ? 30 : 40)}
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
