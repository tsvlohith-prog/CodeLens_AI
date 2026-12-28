export type DsaCategory = 'structure' | 'algorithm';
export type DsaSubCategory =
  | 'linear'
  | 'tree'
  | 'heap'
  | 'hash'
  | 'graph'
  | 'sorting'
  | 'searching'
  | 'graph_algo';

export type DsaAction =
  | 'init'
  | 'compare'
  | 'swap'
  | 'insert'
  | 'delete'
  | 'update'
  | 'rotate'
  | 'split'
  | 'merge'
  | 'visit'
  | 'enqueue'
  | 'dequeue'
  | 'relax'
  | 'collision'
  | 'found'
  | 'not_found'
  | 'pivot'
  | 'done';

export type DsaItemId =
  | 'array'
  | 'sll'
  | 'dll'
  | 'stack'
  | 'queue'
  | 'bst'
  | 'avl'
  | 'btree'
  | 'min-heap'
  | 'max-heap'
  | 'hash-table'
  | 'graph'
  | 'bubble-sort'
  | 'selection-sort'
  | 'insertion-sort'
  | 'merge-sort'
  | 'quick-sort'
  | 'linear-search'
  | 'binary-search-algo'
  | 'bfs'
  | 'dfs'
  | 'dijkstra';

export interface DsaComplexity {
  best: string;
  average: string;
  worst: string;
  space: string;
}

export interface DsaChallenge {
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface DsaItemMeta {
  id: DsaItemId;
  name: string;
  category: DsaCategory;
  subCategory: DsaSubCategory;
  shortLabel: string;
  explanation: string;
  howItWorks: string[];
  complexity: DsaComplexity;
  example: string;
  challenge: DsaChallenge;
}

/* ---- Scene Snapshots (strictly separate from Python TraceSession) ---- */

export interface ArrayScene {
  kind: 'array';
  values: number[];
  activeIndices: number[];
  compareIndices: number[];
  swappedIndices: number[];
  sortedIndices: number[];
  foundIndex: number | null;
  pivotIndex: number | null;
  range?: { low: number; mid?: number; high: number };
  label?: string;
}

export interface LinkedListNodeData {
  id: string;
  value: number;
}

export interface LinkedListScene {
  kind: 'linked_list';
  variant: 'singly' | 'doubly';
  nodes: LinkedListNodeData[];
  activeIds: string[];
  foundId: string | null;
}

export interface StackQueueScene {
  kind: 'stack_queue';
  variant: 'stack' | 'queue';
  values: number[];
  activeIndex: number | null;
}

export interface BinaryTreeNode {
  id: string;
  value: number;
  left: BinaryTreeNode | null;
  right: BinaryTreeNode | null;
  height?: number;
  balance?: number;
}

export interface BinaryTreeScene {
  kind: 'binary_tree';
  variant: 'bst' | 'avl' | 'min-heap' | 'max-heap';
  root: BinaryTreeNode | null;
  heapArray?: number[];
  activeIds: string[];
  compareIds: string[];
  rotateIds: string[];
  foundId: string | null;
}

export interface BTreeNodeData {
  id: string;
  keys: number[];
  children: BTreeNodeData[];
}

export interface BTreeScene {
  kind: 'btree';
  root: BTreeNodeData | null;
  minDegree: number;
  activeIds: string[];
  highlightKeys: number[];
  foundKey: number | null;
}

export interface HashEntry {
  key: string;
  value: string;
}

export interface HashTableScene {
  kind: 'hash_table';
  bucketCount: number;
  buckets: HashEntry[][];
  activeBucket: number | null;
  activeKey: string | null;
  collisionBucket: number | null;
  formulaText: string | null;
}

export interface GraphNodeData {
  id: string;
  label: string;
}

export interface GraphEdgeData {
  from: string;
  to: string;
  weight: number;
}

export interface GraphState {
  directed: boolean;
  nodes: GraphNodeData[];
  edges: GraphEdgeData[];
}

export interface GraphScene {
  kind: 'graph';
  graph: GraphState;
  activeNodeIds: string[];
  visitedNodeIds: string[];
  frontierIds: string[];
  activeEdgeKeys: string[];
  pathEdgeKeys: string[];
  distances?: Record<string, number | null>;
  order?: string[];
  structureLabel?: string;
}

export type DsaScene =
  | ArrayScene
  | LinkedListScene
  | StackQueueScene
  | BinaryTreeScene
  | BTreeScene
  | HashTableScene
  | GraphScene;

export interface DsaStep {
  index: number;
  action: DsaAction;
  title: string;
  explanation: string;
  scene: DsaScene;
}

export interface DsaTrace {
  operation: string;
  summary: string;
  steps: DsaStep[];
  error?: string;
}

export const DSA_SPEEDS = [0.5, 1, 2, 4] as const;
export type DsaPlaybackSpeed = (typeof DSA_SPEEDS)[number];

export function edgeKey(from: string, to: string, directed: boolean): string {
  if (directed) {
    return `${from}->${to}`;
  }
  return from < to ? `${from}--${to}` : `${to}--${from}`;
}
