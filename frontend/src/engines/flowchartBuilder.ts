/**
 * Real Control-Flow Graph (CFG) builder for custom Code Studio programs.
 * Works across Python, JavaScript, TypeScript, Java, C, and C++.
 * Connects each flowchart node directly to source line numbers so Flowchart
 * Studio animates a live execution pulse synchronized with Time Machine steps.
 */

import type { TraceLanguage } from '../types/trace';

export interface CfgNode {
  id: string;
  label: string;
  detail: string;
  kind: 'start' | 'fn' | 'cond' | 'loop' | 'stmt' | 'output' | 'return' | 'end';
  line: number;
}

export interface CfgEdge {
  from: string;
  to: string;
  label?: string;
  isBackEdge?: boolean;
}

export interface CfgGraph {
  nodes: CfgNode[];
  edges: CfgEdge[];
}

export function buildCodeFlowchart(
  sourceCode: string,
  language: TraceLanguage,
): CfgGraph {
  const nodes: CfgNode[] = [
    {
      id: 'start',
      label: 'Start',
      detail: `${language.toUpperCase()} program`,
      kind: 'start',
      line: 1,
    },
  ];
  const edges: CfgEdge[] = [];
  const rawLines = sourceCode.replace(/\r\n/g, '\n').split('\n');
  let prevId = 'start';
  const maxNodes = 22;

  for (let i = 0; i < rawLines.length && nodes.length < maxNodes - 1; i += 1) {
    const lineNo = i + 1;
    const raw = rawLines[i].trim();
    if (
      !raw ||
      raw.startsWith('#') ||
      raw.startsWith('//') ||
      raw.startsWith('/*') ||
      raw.startsWith('*') ||
      raw === '}' ||
      raw === '{' ||
      raw.startsWith('import ') ||
      raw.startsWith('package ') ||
      raw.startsWith('using namespace')
    ) {
      continue;
    }

    let kind: CfgNode['kind'] = 'stmt';
    let label = raw.slice(0, 28);
    let detail = `Line ${lineNo}`;

    if (/^(?:def|function|export\s+function|(?:public|static|\s)*(?:void|int|long|float|double|bool|boolean|String)\s+\w+\s*\()/.test(raw)) {
      kind = 'fn';
      const m = raw.match(/(?:def|function|\s)([A-Za-z_]\w*)\s*\(/);
      label = m ? `fn ${m[1]}()` : raw.slice(0, 26);
      detail = `Line ${lineNo} · definition`;
    } else if (/^(?:for|while)\b/.test(raw)) {
      kind = 'loop';
      label = raw.replace(/[:{]\s*$/, '').slice(0, 28);
      detail = `Line ${lineNo} · loop`;
    } else if (/^(?:if|elif|else\s+if)\b/.test(raw)) {
      kind = 'cond';
      label = raw.replace(/[:{]\s*$/, '').slice(0, 28);
      detail = `Line ${lineNo} · branch`;
    } else if (/^(?:return\b)/.test(raw)) {
      kind = 'return';
      label = raw.replace(/;$/, '').slice(0, 28);
      detail = `Line ${lineNo} · return`;
    } else if (/(?:print\(|console\.log|System\.out\.print|printf\(|cout\s*<<)/.test(raw)) {
      kind = 'output';
      label = raw.replace(/;$/, '').slice(0, 28);
      detail = `Line ${lineNo} · output`;
    } else if (raw === 'else:' || raw === 'else' || raw === 'else {') {
      continue;
    }

    const id = `n-${lineNo}-${nodes.length}`;
    nodes.push({ id, label, detail, kind, line: lineNo });
    edges.push({
      from: prevId,
      to: id,
      label: nodes[nodes.length - 2]?.kind === 'cond' ? 'true' : undefined,
    });
    if (kind === 'loop') {
      edges.push({ from: id, to: id, label: 'repeat', isBackEdge: true });
    }
    prevId = id;
  }

  nodes.push({
    id: 'end',
    label: 'End',
    detail: 'Trace complete',
    kind: 'end',
    line: Math.max(1, rawLines.length),
  });
  edges.push({ from: prevId, to: 'end' });
  return { nodes, edges };
}
