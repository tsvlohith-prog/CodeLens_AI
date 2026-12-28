import { edgeKey, type DsaStep, type DsaTrace, type GraphState } from '../types.ts';

export function createDefaultGraph(): GraphState {
  return {
    directed: false,
    nodes: ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ({ id, label: id })),
    edges: [
      { from: 'A', to: 'B', weight: 4 },
      { from: 'A', to: 'C', weight: 2 },
      { from: 'B', to: 'C', weight: 1 },
      { from: 'B', to: 'D', weight: 5 },
      { from: 'C', to: 'E', weight: 8 },
      { from: 'C', to: 'D', weight: 3 },
      { from: 'D', to: 'F', weight: 6 },
      { from: 'E', to: 'F', weight: 2 },
    ],
  };
}

export function cloneGraph(graph: GraphState): GraphState {
  return {
    directed: graph.directed,
    nodes: graph.nodes.map((n) => ({ ...n })),
    edges: graph.edges.map((e) => ({ ...e })),
  };
}

function makeErrorTrace(operation: string, message: string): DsaTrace {
  return { operation, summary: message, steps: [], error: message };
}

function buildAdjacency(
  graph: GraphState,
): Map<string, Array<{ to: string; weight: number }>> {
  const adj = new Map<string, Array<{ to: string; weight: number }>>();
  for (const node of graph.nodes) {
    adj.set(node.id, []);
  }
  for (const edge of graph.edges) {
    adj.get(edge.from)?.push({ to: edge.to, weight: edge.weight });
    if (!graph.directed) {
      adj.get(edge.to)?.push({ to: edge.from, weight: edge.weight });
    }
  }
  // Keep deterministic neighbor ordering
  for (const neighbors of adj.values()) {
    neighbors.sort((a, b) => a.to.localeCompare(b.to));
  }
  return adj;
}

export function graphAddNode(
  current: GraphState,
  id: string,
): { next: GraphState; trace: DsaTrace } {
  if (current.nodes.length >= 10) {
    return {
      next: current,
      trace: makeErrorTrace('Add Node', 'Graph is capped at 10 nodes for SVG clarity.'),
    };
  }
  if (current.nodes.some((n) => n.id === id)) {
    return {
      next: current,
      trace: makeErrorTrace('Add Node', `Node "${id}" already exists.`),
    };
  }
  const next = cloneGraph(current);
  next.nodes.push({ id, label: id });
  return {
    next,
    trace: {
      operation: `Add Node ${id}`,
      summary: `Added vertex ${id}.`,
      steps: [
        {
          index: 0,
          action: 'insert',
          title: `Added node ${id}`,
          explanation: `Vertex ${id} added to the graph.`,
          scene: {
            kind: 'graph',
            graph: cloneGraph(next),
            activeNodeIds: [id],
            visitedNodeIds: [],
            frontierIds: [],
            activeEdgeKeys: [],
            pathEdgeKeys: [],
          },
        },
      ],
    },
  };
}

export function graphRemoveNode(
  current: GraphState,
  id: string,
): { next: GraphState; trace: DsaTrace } {
  if (!current.nodes.some((n) => n.id === id)) {
    return {
      next: current,
      trace: makeErrorTrace('Remove Node', `Node "${id}" does not exist.`),
    };
  }
  const next: GraphState = {
    directed: current.directed,
    nodes: current.nodes.filter((n) => n.id !== id),
    edges: current.edges.filter((e) => e.from !== id && e.to !== id),
  };
  return {
    next,
    trace: {
      operation: `Remove Node ${id}`,
      summary: `Removed node ${id} and incident edges.`,
      steps: [
        {
          index: 0,
          action: 'delete',
          title: `Removed node ${id}`,
          explanation: `Deleted vertex ${id} and all edges connected to it.`,
          scene: {
            kind: 'graph',
            graph: cloneGraph(next),
            activeNodeIds: [],
            visitedNodeIds: [],
            frontierIds: [],
            activeEdgeKeys: [],
            pathEdgeKeys: [],
          },
        },
      ],
    },
  };
}

export function graphAddOrUpdateEdge(
  current: GraphState,
  from: string,
  to: string,
  weight: number,
): { next: GraphState; trace: DsaTrace } {
  if (!current.nodes.some((n) => n.id === from)) {
    return {
      next: current,
      trace: makeErrorTrace('Add Edge', `Source node "${from}" does not exist.`),
    };
  }
  if (!current.nodes.some((n) => n.id === to)) {
    return {
      next: current,
      trace: makeErrorTrace('Add Edge', `Target node "${to}" does not exist.`),
    };
  }
  const next = cloneGraph(current);
  const key = edgeKey(from, to, next.directed);
  const existingIdx = next.edges.findIndex(
    (e) => edgeKey(e.from, e.to, next.directed) === key,
  );
  if (existingIdx >= 0) {
    next.edges[existingIdx] = { from, to, weight };
  } else {
    next.edges.push({ from, to, weight });
  }
  return {
    next,
    trace: {
      operation: `${existingIdx >= 0 ? 'Update' : 'Add'} Edge ${from}→${to} (${weight})`,
      summary: `Saved edge with weight ${weight}.`,
      steps: [
        {
          index: 0,
          action: existingIdx >= 0 ? 'update' : 'insert',
          title: `Edge ${from}${next.directed ? '→' : '—'}${to} (w=${weight})`,
          explanation:
            existingIdx >= 0
              ? `Updated edge weight to ${weight}.`
              : `Connected ${from} and ${to} with weight ${weight}.`,
          scene: {
            kind: 'graph',
            graph: cloneGraph(next),
            activeNodeIds: [from, to],
            visitedNodeIds: [],
            frontierIds: [],
            activeEdgeKeys: [key],
            pathEdgeKeys: [],
          },
        },
      ],
    },
  };
}

export function graphRemoveEdge(
  current: GraphState,
  from: string,
  to: string,
): { next: GraphState; trace: DsaTrace } {
  const key = edgeKey(from, to, current.directed);
  const exists = current.edges.some(
    (e) => edgeKey(e.from, e.to, current.directed) === key,
  );
  if (!exists) {
    return {
      next: current,
      trace: makeErrorTrace('Remove Edge', `No edge found between ${from} and ${to}.`),
    };
  }
  const next: GraphState = {
    directed: current.directed,
    nodes: current.nodes.map((n) => ({ ...n })),
    edges: current.edges.filter(
      (e) => edgeKey(e.from, e.to, current.directed) !== key,
    ),
  };
  return {
    next,
    trace: {
      operation: `Remove Edge ${from}–${to}`,
      summary: `Removed edge between ${from} and ${to}.`,
      steps: [
        {
          index: 0,
          action: 'delete',
          title: `Removed edge ${from}–${to}`,
          explanation: `Deleted edge connecting ${from} and ${to}.`,
          scene: {
            kind: 'graph',
            graph: cloneGraph(next),
            activeNodeIds: [],
            visitedNodeIds: [],
            frontierIds: [],
            activeEdgeKeys: [],
            pathEdgeKeys: [],
          },
        },
      ],
    },
  };
}

export function runBfs(graph: GraphState, startId: string): DsaTrace {
  if (!graph.nodes.some((n) => n.id === startId)) {
    return makeErrorTrace('BFS', `Start node "${startId}" does not exist.`);
  }
  const adj = buildAdjacency(graph);
  const visited = new Set<string>([startId]);
  const queue: string[] = [startId];
  const order: string[] = [];
  const steps: DsaStep[] = [];

  steps.push({
    index: 0,
    action: 'enqueue',
    title: `Enqueue start ${startId}`,
    explanation: `Starting BFS from ${startId}. Queue holds [${queue.join(', ')}].`,
    scene: {
      kind: 'graph',
      graph: cloneGraph(graph),
      activeNodeIds: [startId],
      visitedNodeIds: [],
      frontierIds: [...queue],
      activeEdgeKeys: [],
      pathEdgeKeys: [],
      order: [],
      structureLabel: `Queue: [${queue.join(', ')}]`,
    },
  });

  while (queue.length > 0) {
    const u = queue.shift() as string;
    order.push(u);
    steps.push({
      index: steps.length,
      action: 'visit',
      title: `Visit ${u}`,
      explanation: `Dequeued ${u}. Exploring unvisited neighbors in wave order.`,
      scene: {
        kind: 'graph',
        graph: cloneGraph(graph),
        activeNodeIds: [u],
        visitedNodeIds: [...order],
        frontierIds: [...queue],
        activeEdgeKeys: [],
        pathEdgeKeys: [],
        order: [...order],
        structureLabel: `Queue: [${queue.join(', ')}]`,
      },
    });

    for (const neighbor of adj.get(u) ?? []) {
      if (!visited.has(neighbor.to)) {
        visited.add(neighbor.to);
        queue.push(neighbor.to);
        steps.push({
          index: steps.length,
          action: 'enqueue',
          title: `Discover ${neighbor.to}`,
          explanation: `Edge ${u}→${neighbor.to} discovered ${neighbor.to}; enqueued for next wave.`,
          scene: {
            kind: 'graph',
            graph: cloneGraph(graph),
            activeNodeIds: [u, neighbor.to],
            visitedNodeIds: [...order],
            frontierIds: [...queue],
            activeEdgeKeys: [edgeKey(u, neighbor.to, graph.directed)],
            pathEdgeKeys: [],
            order: [...order],
            structureLabel: `Queue: [${queue.join(', ')}]`,
          },
        });
      }
    }
  }

  steps.push({
    index: steps.length,
    action: 'done',
    title: 'BFS Complete',
    explanation: `Visit order: ${order.join(' → ')}.`,
    scene: {
      kind: 'graph',
      graph: cloneGraph(graph),
      activeNodeIds: [],
      visitedNodeIds: [...order],
      frontierIds: [],
      activeEdgeKeys: [],
      pathEdgeKeys: [],
      order: [...order],
      structureLabel: `Order: ${order.join(' → ')}`,
    },
  });

  return {
    operation: `BFS(${startId})`,
    summary: `Order: ${order.join(' → ')}.`,
    steps,
  };
}

export function runDfs(graph: GraphState, startId: string): DsaTrace {
  if (!graph.nodes.some((n) => n.id === startId)) {
    return makeErrorTrace('DFS', `Start node "${startId}" does not exist.`);
  }
  const adj = buildAdjacency(graph);
  const visited = new Set<string>();
  const stack: string[] = [startId];
  const order: string[] = [];
  const steps: DsaStep[] = [];

  steps.push({
    index: 0,
    action: 'init',
    title: `Push start ${startId}`,
    explanation: `Starting DFS from ${startId}. Stack holds [${stack.join(', ')}].`,
    scene: {
      kind: 'graph',
      graph: cloneGraph(graph),
      activeNodeIds: [startId],
      visitedNodeIds: [],
      frontierIds: [...stack],
      activeEdgeKeys: [],
      pathEdgeKeys: [],
      order: [],
      structureLabel: `Stack: [${stack.join(', ')}]`,
    },
  });

  while (stack.length > 0) {
    const u = stack.pop() as string;
    if (visited.has(u)) {
      continue;
    }
    visited.add(u);
    order.push(u);
    const neighbors = [...(adj.get(u) ?? [])].reverse();
    const activeEdges: string[] = [];
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor.to)) {
        stack.push(neighbor.to);
        activeEdges.push(edgeKey(u, neighbor.to, graph.directed));
      }
    }
    steps.push({
      index: steps.length,
      action: 'visit',
      title: `Visit ${u}`,
      explanation: `Popped ${u} from stack and pushed unvisited neighbors.`,
      scene: {
        kind: 'graph',
        graph: cloneGraph(graph),
        activeNodeIds: [u],
        visitedNodeIds: [...order],
        frontierIds: [...stack],
        activeEdgeKeys: activeEdges,
        pathEdgeKeys: [],
        order: [...order],
        structureLabel: `Stack: [${stack.join(', ')}]`,
      },
    });
  }

  steps.push({
    index: steps.length,
    action: 'done',
    title: 'DFS Complete',
    explanation: `Visit order: ${order.join(' → ')}.`,
    scene: {
      kind: 'graph',
      graph: cloneGraph(graph),
      activeNodeIds: [],
      visitedNodeIds: [...order],
      frontierIds: [],
      activeEdgeKeys: [],
      pathEdgeKeys: [],
      order: [...order],
      structureLabel: `Order: ${order.join(' → ')}`,
    },
  });

  return {
    operation: `DFS(${startId})`,
    summary: `Order: ${order.join(' → ')}.`,
    steps,
  };
}

export function runDijkstra(
  graph: GraphState,
  startId: string,
  targetId?: string,
): DsaTrace {
  if (!graph.nodes.some((n) => n.id === startId)) {
    return makeErrorTrace('Dijkstra', `Start node "${startId}" does not exist.`);
  }
  const hasNegative = graph.edges.find((e) => e.weight < 0);
  if (hasNegative) {
    return makeErrorTrace(
      'Dijkstra',
      `Edge ${hasNegative.from}–${hasNegative.to} has negative weight (${hasNegative.weight}). Dijkstra requires non-negative edge weights.`,
    );
  }

  const adj = buildAdjacency(graph);
  const dist: Record<string, number | null> = {};
  const prev: Record<string, string | null> = {};
  const settled = new Set<string>();
  const steps: DsaStep[] = [];

  for (const node of graph.nodes) {
    dist[node.id] = node.id === startId ? 0 : null;
    prev[node.id] = null;
  }

  steps.push({
    index: 0,
    action: 'init',
    title: `Initialize distances from ${startId}`,
    explanation: `Set dist[${startId}] = 0 and all other distances to ∞.`,
    scene: {
      kind: 'graph',
      graph: cloneGraph(graph),
      activeNodeIds: [startId],
      visitedNodeIds: [],
      frontierIds: [startId],
      activeEdgeKeys: [],
      pathEdgeKeys: [],
      distances: { ...dist },
    },
  });

  while (settled.size < graph.nodes.length) {
    let u: string | null = null;
    let best = Infinity;
    for (const node of graph.nodes) {
      const d = dist[node.id];
      if (!settled.has(node.id) && d !== null && d < best) {
        best = d;
        u = node.id;
      }
    }
    if (u === null) {
      break;
    }

    settled.add(u);
    steps.push({
      index: steps.length,
      action: 'visit',
      title: `Settle ${u} (dist=${best})`,
      explanation: `Selected unsettled vertex ${u} with smallest distance ${best}.`,
      scene: {
        kind: 'graph',
        graph: cloneGraph(graph),
        activeNodeIds: [u],
        visitedNodeIds: [...settled],
        frontierIds: [],
        activeEdgeKeys: [],
        pathEdgeKeys: [],
        distances: { ...dist },
      },
    });

    for (const edge of adj.get(u) ?? []) {
      if (settled.has(edge.to)) {
        continue;
      }
      const alt = best + edge.weight;
      const currentDist = dist[edge.to];
      const eKey = edgeKey(u, edge.to, graph.directed);
      if (currentDist === null || alt < currentDist) {
        dist[edge.to] = alt;
        prev[edge.to] = u;
        steps.push({
          index: steps.length,
          action: 'relax',
          title: `Relax ${u}→${edge.to}: ${currentDist ?? '∞'} → ${alt}`,
          explanation: `Found shorter path to ${edge.to} via ${u}: ${best} + ${edge.weight} = ${alt}.`,
          scene: {
            kind: 'graph',
            graph: cloneGraph(graph),
            activeNodeIds: [u, edge.to],
            visitedNodeIds: [...settled],
            frontierIds: [edge.to],
            activeEdgeKeys: [eKey],
            pathEdgeKeys: [],
            distances: { ...dist },
          },
        });
      }
    }
  }

  const pathEdgeKeys: string[] = [];
  const pathNodes: string[] = [];
  if (targetId && graph.nodes.some((n) => n.id === targetId) && dist[targetId] !== null) {
    let curr: string | null = targetId;
    while (curr !== null) {
      pathNodes.unshift(curr);
      const p: string | null = prev[curr];
      if (p !== null) {
        pathEdgeKeys.push(edgeKey(p, curr, graph.directed));
      }
      curr = p;
    }
  }

  const summary =
    targetId && dist[targetId] !== null
      ? `Shortest ${startId}→${targetId}: ${pathNodes.join(' → ')} (cost ${dist[targetId]}).`
      : targetId
        ? `${targetId} is unreachable from ${startId}.`
        : `Computed shortest distances from ${startId}.`;

  steps.push({
    index: steps.length,
    action: 'done',
    title: 'Dijkstra Complete',
    explanation: summary,
    scene: {
      kind: 'graph',
      graph: cloneGraph(graph),
      activeNodeIds: pathNodes,
      visitedNodeIds: [...settled],
      frontierIds: [],
      activeEdgeKeys: [],
      pathEdgeKeys,
      distances: { ...dist },
      order: pathNodes.length > 0 ? pathNodes : [...settled],
    },
  });

  return {
    operation: targetId ? `Dijkstra(${startId} → ${targetId})` : `Dijkstra(${startId})`,
    summary,
    steps,
  };
}
