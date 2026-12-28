import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '../components/PageHeader';
import { DSA_ITEMS, getDsaItem } from '../dsa/catalog';
import { DsaTimeline } from '../dsa/DsaTimeline';
import {
  cloneGraph,
  createDefaultGraph,
  graphAddNode,
  graphAddOrUpdateEdge,
  graphRemoveEdge,
  graphRemoveNode,
  runBfs,
  runDfs,
  runDijkstra,
} from '../dsa/engines/graph';
import {
  createEmptyHashBuckets,
  hashDelete,
  hashInsert,
  hashSearch,
  heapExtract,
  heapInsert,
} from '../dsa/engines/heapHash';
import {
  arrayDelete,
  arrayInsert,
  arrayUpdate,
  createInitialList,
  DEFAULT_ARRAY,
  listDeleteValue,
  listInsertHead,
  listInsertTail,
  listSearch,
  queueDequeue,
  queueEnqueue,
  stackPop,
  stackPush,
  stackQueuePeek,
} from '../dsa/engines/linear';
import { runBinarySearch, runLinearSearch } from '../dsa/engines/searching';
import {
  runBubbleSort,
  runInsertionSort,
  runMergeSort,
  runQuickSort,
  runSelectionSort,
} from '../dsa/engines/sorting';
import {
  avlDelete,
  avlInsert,
  bstDelete,
  bstInsert,
  bstSearch,
  BTREE_T,
  btreeDelete,
  btreeInsert,
  btreeSearch,
  buildAvlPreset,
  cloneBinaryTree,
  cloneBTree,
} from '../dsa/engines/trees';
import {
  parseEdgeInput,
  parseHashKeyValue,
  parseInteger,
  parseNodeId,
  parseNonNegativeInt,
  parseNumberArray,
} from '../dsa/parsers';
import { ArraySvg, StackQueueSvg } from '../dsa/renderers/ArraySvg';
import { GraphSvg } from '../dsa/renderers/GraphSvg';
import { HashTableSvg } from '../dsa/renderers/HashTableSvg';
import { LinkedListSvg } from '../dsa/renderers/LinkedListSvg';
import { BinaryTreeSvg, BTreeSvg } from '../dsa/renderers/TreeSvg';
import type {
  BinaryTreeNode,
  BTreeNodeData,
  DsaItemId,
  DsaPlaybackSpeed,
  DsaScene,
  DsaTrace,
  GraphState,
  HashEntry,
  LinkedListNodeData,
} from '../dsa/types';

type CatalogFilter = 'all' | 'structure' | 'algorithm';
type LearnTab = 'learn' | 'practice';

const DSA_SPEED_MS: Record<DsaPlaybackSpeed, number> = {
  0.5: 900,
  1: 520,
  2: 260,
  4: 130,
};

function buildInitialBst(): BinaryTreeNode | null {
  let root: BinaryTreeNode | null = null;
  for (const v of [40, 20, 60, 10, 30, 50, 70]) {
    root = bstInsert(root, v).next;
  }
  return root;
}

function buildInitialAvl(): BinaryTreeNode | null {
  let root: BinaryTreeNode | null = null;
  for (const v of [30, 15, 45, 10, 25]) {
    root = avlInsert(root, v).next;
  }
  return root;
}

function buildInitialBTree(): BTreeNodeData | null {
  let root: BTreeNodeData | null = null;
  for (const v of [10, 20, 30, 5, 15]) {
    root = btreeInsert(root, v).next;
  }
  return root;
}

function buildInitialMinHeap(): number[] {
  let arr: number[] = [];
  for (const v of [15, 10, 30, 20, 8, 25]) {
    arr = heapInsert('min', arr, v).next;
  }
  return arr;
}

function buildInitialMaxHeap(): number[] {
  let arr: number[] = [];
  for (const v of [15, 40, 25, 10, 50, 30]) {
    arr = heapInsert('max', arr, v).next;
  }
  return arr;
}

function buildInitialHash(): HashEntry[][] {
  let buckets = createEmptyHashBuckets();
  buckets = hashInsert(buckets, '7', 'alpha').next;
  buckets = hashInsert(buckets, '14', 'beta').next;
  buckets = hashInsert(buckets, '3', 'gamma').next;
  return buckets;
}

function buildHeapTree(arr: number[], index = 0): BinaryTreeNode | null {
  if (index >= arr.length) {
    return null;
  }
  return {
    id: `heap-${index}`,
    value: arr[index],
    left: buildHeapTree(arr, 2 * index + 1),
    right: buildHeapTree(arr, 2 * index + 2),
  };
}

export function DsaLabPage() {
  const [filter, setFilter] = useState<CatalogFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<DsaItemId>('array');
  const [learnTab, setLearnTab] = useState<LearnTab>('learn');
  const [selectedAnswer, setSelectedAnswer] = useState<number | null>(null);

  // Live persistent data structure states
  const [arrayData, setArrayData] = useState<number[]>(() => [...DEFAULT_ARRAY]);
  const [sllData, setSllData] = useState<LinkedListNodeData[]>(() =>
    createInitialList('sll'),
  );
  const [dllData, setDllData] = useState<LinkedListNodeData[]>(() =>
    createInitialList('dll'),
  );
  const [stackData, setStackData] = useState<number[]>([10, 20, 30]);
  const [queueData, setQueueData] = useState<number[]>([10, 20, 30]);
  const [bstRoot, setBstRoot] = useState<BinaryTreeNode | null>(() =>
    buildInitialBst(),
  );
  const [avlRoot, setAvlRoot] = useState<BinaryTreeNode | null>(() =>
    buildInitialAvl(),
  );
  const [btreeRoot, setBtreeRoot] = useState<BTreeNodeData | null>(() =>
    buildInitialBTree(),
  );
  const [minHeap, setMinHeap] = useState<number[]>(() => buildInitialMinHeap());
  const [maxHeap, setMaxHeap] = useState<number[]>(() => buildInitialMaxHeap());
  const [hashBuckets, setHashBuckets] = useState<HashEntry[][]>(() =>
    buildInitialHash(),
  );
  const [graphState, setGraphState] = useState<GraphState>(() =>
    createDefaultGraph(),
  );

  // Controls inputs
  const [valueInput, setValueInput] = useState('25');
  const [indexInput, setIndexInput] = useState('2');
  const [arrayTextInput, setArrayTextInput] = useState('38, 12, 47, 5, 29, 16, 8');
  const [searchTargetInput, setSearchTargetInput] = useState('16');
  const [hashKeyInput, setHashKeyInput] = useState('21');
  const [hashValueInput, setHashValueInput] = useState('delta');
  const [graphNodeInput, setGraphNodeInput] = useState('G');
  const [graphEdgeInput, setGraphEdgeInput] = useState('A-F:7');
  const [graphStartNode, setGraphStartNode] = useState('A');
  const [graphTargetNode, setGraphTargetNode] = useState('F');

  // Playback trace state (strictly separate from Python TraceSession)
  const [trace, setTrace] = useState<DsaTrace | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState<DsaPlaybackSpeed>(1);
  const [inputError, setInputError] = useState<string | null>(null);

  const activeMeta = useMemo(() => getDsaItem(selectedId), [selectedId]);

  const visibleItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return DSA_ITEMS.filter((item) => {
      if (filter !== 'all' && item.category !== filter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        item.name.toLowerCase().includes(q) ||
        item.explanation.toLowerCase().includes(q) ||
        item.subCategory.toLowerCase().includes(q)
      );
    });
  }, [filter, searchQuery]);

  // Stop playback and reset transient errors when switching items
  const handleSelectItem = (id: DsaItemId) => {
    setSelectedId(id);
    setTrace(null);
    setStepIndex(0);
    setIsPlaying(false);
    setInputError(null);
    setSelectedAnswer(null);
    if (id === 'binary-search-algo') {
      setArrayTextInput('5, 8, 12, 16, 23, 38, 47');
      setSearchTargetInput('23');
    } else if (id === 'linear-search') {
      setArrayTextInput('19, 7, 32, 16, 4, 28');
      setSearchTargetInput('16');
    } else if (
      id === 'bubble-sort' ||
      id === 'selection-sort' ||
      id === 'insertion-sort' ||
      id === 'merge-sort' ||
      id === 'quick-sort'
    ) {
      setArrayTextInput('38, 12, 47, 5, 29, 16, 8');
    }
  };

  const applyTrace = (nextTrace: DsaTrace) => {
    setIsPlaying(false);
    if (nextTrace.error) {
      setInputError(nextTrace.error);
      return;
    }
    setInputError(null);
    setTrace(nextTrace);
    setStepIndex(0);
  };

  const steps = trace?.steps ?? [];
  const totalSteps = steps.length;
  const clampedStep =
    totalSteps > 0 ? Math.min(Math.max(0, stepIndex), totalSteps - 1) : 0;
  const currentStep = totalSteps > 0 ? steps[clampedStep] : null;

  useEffect(() => {
    if (!isPlaying || totalSteps <= 1) {
      return;
    }
    const timer = window.setInterval(() => {
      setStepIndex((prev) => {
        if (prev >= totalSteps - 1) {
          setIsPlaying(false);
          return totalSteps - 1;
        }
        return prev + 1;
      });
    }, DSA_SPEED_MS[speed]);
    return () => window.clearInterval(timer);
  }, [isPlaying, speed, totalSteps]);

  // Fallback scene showing live current data structure when no trace is playing
  const idleScene: DsaScene = useMemo(() => {
    switch (selectedId) {
      case 'array':
        return {
          kind: 'array',
          values: arrayData,
          activeIndices: [],
          compareIndices: [],
          swappedIndices: [],
          sortedIndices: [],
          foundIndex: null,
          pivotIndex: null,
        };
      case 'sll':
        return {
          kind: 'linked_list',
          variant: 'singly',
          nodes: sllData,
          activeIds: [],
          foundId: null,
        };
      case 'dll':
        return {
          kind: 'linked_list',
          variant: 'doubly',
          nodes: dllData,
          activeIds: [],
          foundId: null,
        };
      case 'stack':
        return {
          kind: 'stack_queue',
          variant: 'stack',
          values: stackData,
          activeIndex: stackData.length > 0 ? stackData.length - 1 : null,
        };
      case 'queue':
        return {
          kind: 'stack_queue',
          variant: 'queue',
          values: queueData,
          activeIndex: queueData.length > 0 ? 0 : null,
        };
      case 'bst':
        return {
          kind: 'binary_tree',
          variant: 'bst',
          root: cloneBinaryTree(bstRoot),
          activeIds: [],
          compareIds: [],
          rotateIds: [],
          foundId: null,
        };
      case 'avl':
        return {
          kind: 'binary_tree',
          variant: 'avl',
          root: cloneBinaryTree(avlRoot),
          activeIds: [],
          compareIds: [],
          rotateIds: [],
          foundId: null,
        };
      case 'btree':
        return {
          kind: 'btree',
          root: cloneBTree(btreeRoot),
          minDegree: BTREE_T,
          activeIds: [],
          highlightKeys: [],
          foundKey: null,
        };
      case 'min-heap':
        return {
          kind: 'binary_tree',
          variant: 'min-heap',
          root: buildHeapTree(minHeap),
          heapArray: minHeap,
          activeIds: [],
          compareIds: [],
          rotateIds: [],
          foundId: null,
        };
      case 'max-heap':
        return {
          kind: 'binary_tree',
          variant: 'max-heap',
          root: buildHeapTree(maxHeap),
          heapArray: maxHeap,
          activeIds: [],
          compareIds: [],
          rotateIds: [],
          foundId: null,
        };
      case 'hash-table':
        return {
          kind: 'hash_table',
          bucketCount: hashBuckets.length,
          buckets: hashBuckets,
          activeBucket: null,
          activeKey: null,
          collisionBucket: null,
          formulaText: null,
        };
      case 'graph':
      case 'bfs':
      case 'dfs':
      case 'dijkstra':
        return {
          kind: 'graph',
          graph: cloneGraph(graphState),
          activeNodeIds: [],
          visitedNodeIds: [],
          frontierIds: [],
          activeEdgeKeys: [],
          pathEdgeKeys: [],
        };
      default: {
        const parsed = parseNumberArray(arrayTextInput, 0, 16);
        return {
          kind: 'array',
          values: parsed.ok ? parsed.value : [],
          activeIndices: [],
          compareIndices: [],
          swappedIndices: [],
          sortedIndices: [],
          foundIndex: null,
          pivotIndex: null,
        };
      }
    }
  }, [
    selectedId,
    arrayData,
    sllData,
    dllData,
    stackData,
    queueData,
    bstRoot,
    avlRoot,
    btreeRoot,
    minHeap,
    maxHeap,
    hashBuckets,
    graphState,
    arrayTextInput,
  ]);

  const activeScene = currentStep?.scene ?? idleScene;

  /* ---- Operation Handlers ---- */

  const runSortingOrSearch = (autoSortBinary = false) => {
    const parsedArr = parseNumberArray(arrayTextInput, 1, 14);
    if (!parsedArr.ok) {
      setInputError(parsedArr.error);
      return;
    }
    const vals = autoSortBinary
      ? [...parsedArr.value].sort((a, b) => a - b)
      : parsedArr.value;
    if (autoSortBinary) {
      setArrayTextInput(vals.join(', '));
    }

    if (selectedId === 'bubble-sort') {
      applyTrace(runBubbleSort(vals));
    } else if (selectedId === 'selection-sort') {
      applyTrace(runSelectionSort(vals));
    } else if (selectedId === 'insertion-sort') {
      applyTrace(runInsertionSort(vals));
    } else if (selectedId === 'merge-sort') {
      applyTrace(runMergeSort(vals));
    } else if (selectedId === 'quick-sort') {
      applyTrace(runQuickSort(vals));
    } else if (selectedId === 'linear-search') {
      const target = parseInteger(searchTargetInput, 'Target');
      if (!target.ok) {
        setInputError(target.error);
        return;
      }
      applyTrace(runLinearSearch(vals, target.value));
    } else if (selectedId === 'binary-search-algo') {
      const target = parseInteger(searchTargetInput, 'Target');
      if (!target.ok) {
        setInputError(target.error);
        return;
      }
      applyTrace(runBinarySearch(vals, target.value));
    }
  };

  const renderControls = () => {
    switch (selectedId) {
      case 'array':
        return (
          <div className="toolbar-group">
            <input
              type="text"
              className="input-control dsa-input-sm"
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              placeholder="Value"
              aria-label="Array value"
            />
            <input
              type="text"
              className="input-control dsa-input-xs"
              value={indexInput}
              onChange={(e) => setIndexInput(e.target.value)}
              placeholder="Idx"
              aria-label="Array index"
            />
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Value');
                const i = parseNonNegativeInt(indexInput, arrayData.length, 'Index');
                if (!v.ok) return setInputError(v.error);
                if (!i.ok) return setInputError(i.error);
                const res = arrayInsert(arrayData, v.value, i.value);
                setArrayData(res.next);
                applyTrace(res.trace);
              }}
            >
              Insert
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Value');
                const i = parseNonNegativeInt(
                  indexInput,
                  Math.max(0, arrayData.length - 1),
                  'Index',
                );
                if (!v.ok) return setInputError(v.error);
                if (!i.ok) return setInputError(i.error);
                const res = arrayUpdate(arrayData, i.value, v.value);
                setArrayData(res.next);
                applyTrace(res.trace);
              }}
            >
              Update
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const i = parseInteger(indexInput, 'Index');
                if (!i.ok) return setInputError(i.error);
                const res = arrayDelete(arrayData, i.value);
                setArrayData(res.next);
                applyTrace(res.trace);
              }}
            >
              Delete @ Idx
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Target');
                if (!v.ok) return setInputError(v.error);
                applyTrace(runLinearSearch(arrayData, v.value));
              }}
            >
              Search
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setArrayData([...DEFAULT_ARRAY]);
                setTrace(null);
                setInputError(null);
              }}
            >
              Reset
            </button>
          </div>
        );

      case 'sll':
      case 'dll': {
        const variant = selectedId === 'sll' ? 'singly' : 'doubly';
        const data = selectedId === 'sll' ? sllData : dllData;
        const setData = selectedId === 'sll' ? setSllData : setDllData;
        return (
          <div className="toolbar-group">
            <input
              type="text"
              className="input-control dsa-input-sm"
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              placeholder="Value"
              aria-label="List node value"
            />
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Value');
                if (!v.ok) return setInputError(v.error);
                const res = listInsertHead(variant, data, v.value);
                setData(res.next);
                applyTrace(res.trace);
              }}
            >
              Insert Head
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Value');
                if (!v.ok) return setInputError(v.error);
                const res = listInsertTail(variant, data, v.value);
                setData(res.next);
                applyTrace(res.trace);
              }}
            >
              Insert Tail
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Value');
                if (!v.ok) return setInputError(v.error);
                applyTrace(listSearch(variant, data, v.value));
              }}
            >
              Search
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Value');
                if (!v.ok) return setInputError(v.error);
                const res = listDeleteValue(variant, data, v.value);
                setData(res.next);
                applyTrace(res.trace);
              }}
            >
              Delete
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setData(createInitialList(selectedId));
                setTrace(null);
                setInputError(null);
              }}
            >
              Reset
            </button>
          </div>
        );
      }

      case 'stack':
        return (
          <div className="toolbar-group">
            <input
              type="text"
              className="input-control dsa-input-sm"
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              placeholder="Value"
              aria-label="Stack value"
            />
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Value');
                if (!v.ok) return setInputError(v.error);
                const res = stackPush(stackData, v.value);
                setStackData(res.next);
                applyTrace(res.trace);
              }}
            >
              Push
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const res = stackPop(stackData);
                setStackData(res.next);
                applyTrace(res.trace);
              }}
            >
              Pop
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => applyTrace(stackQueuePeek('stack', stackData))}
            >
              Peek
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setStackData([]);
                setTrace(null);
                setInputError(null);
              }}
            >
              Clear
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setStackData([10, 20, 30]);
                setTrace(null);
                setInputError(null);
              }}
            >
              Reset
            </button>
          </div>
        );

      case 'queue':
        return (
          <div className="toolbar-group">
            <input
              type="text"
              className="input-control dsa-input-sm"
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              placeholder="Value"
              aria-label="Queue value"
            />
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Value');
                if (!v.ok) return setInputError(v.error);
                const res = queueEnqueue(queueData, v.value);
                setQueueData(res.next);
                applyTrace(res.trace);
              }}
            >
              Enqueue
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const res = queueDequeue(queueData);
                setQueueData(res.next);
                applyTrace(res.trace);
              }}
            >
              Dequeue
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => applyTrace(stackQueuePeek('queue', queueData))}
            >
              Peek
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setQueueData([10, 20, 30]);
                setTrace(null);
                setInputError(null);
              }}
            >
              Reset
            </button>
          </div>
        );

      case 'bst':
        return (
          <div className="toolbar-group">
            <input
              type="text"
              className="input-control dsa-input-sm"
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              placeholder="Key"
              aria-label="BST key"
            />
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Key');
                if (!v.ok) return setInputError(v.error);
                const res = bstInsert(bstRoot, v.value);
                setBstRoot(res.next);
                applyTrace(res.trace);
              }}
            >
              Insert
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Key');
                if (!v.ok) return setInputError(v.error);
                applyTrace(bstSearch('bst', bstRoot, v.value));
              }}
            >
              Search
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Key');
                if (!v.ok) return setInputError(v.error);
                const res = bstDelete(bstRoot, v.value);
                setBstRoot(res.next);
                applyTrace(res.trace);
              }}
            >
              Delete
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setBstRoot(buildInitialBst());
                setTrace(null);
                setInputError(null);
              }}
            >
              Reset
            </button>
          </div>
        );

      case 'avl':
        return (
          <div className="stack" style={{ gap: 8 }}>
            <div className="toolbar-group">
              <input
                type="text"
                className="input-control dsa-input-sm"
                value={valueInput}
                onChange={(e) => setValueInput(e.target.value)}
                placeholder="Key"
                aria-label="AVL key"
              />
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  const v = parseInteger(valueInput, 'Key');
                  if (!v.ok) return setInputError(v.error);
                  const res = avlInsert(avlRoot, v.value);
                  setAvlRoot(res.next);
                  applyTrace(res.trace);
                }}
              >
                Insert
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  const v = parseInteger(valueInput, 'Key');
                  if (!v.ok) return setInputError(v.error);
                  applyTrace(bstSearch('avl', avlRoot, v.value));
                }}
              >
                Search
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  const v = parseInteger(valueInput, 'Key');
                  if (!v.ok) return setInputError(v.error);
                  const res = avlDelete(avlRoot, v.value);
                  setAvlRoot(res.next);
                  applyTrace(res.trace);
                }}
              >
                Delete
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  setAvlRoot(buildInitialAvl());
                  setTrace(null);
                  setInputError(null);
                }}
              >
                Reset
              </button>
            </div>
            <div className="toolbar-group">
              <span className="subtle-text">Rotation demos:</span>
              {(['LL', 'RR', 'LR', 'RL'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="btn btn--sm"
                  onClick={() => {
                    const demo = buildAvlPreset(preset);
                    setAvlRoot(demo.root);
                    applyTrace(demo.trace);
                  }}
                >
                  Demo {preset}
                </button>
              ))}
            </div>
          </div>
        );

      case 'btree':
        return (
          <div className="toolbar-group">
            <input
              type="text"
              className="input-control dsa-input-sm"
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              placeholder="Key"
              aria-label="B-Tree key"
            />
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Key');
                if (!v.ok) return setInputError(v.error);
                const res = btreeInsert(btreeRoot, v.value);
                setBtreeRoot(res.next);
                applyTrace(res.trace);
              }}
            >
              Insert
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Key');
                if (!v.ok) return setInputError(v.error);
                applyTrace(btreeSearch(btreeRoot, v.value));
              }}
            >
              Search
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Key');
                if (!v.ok) return setInputError(v.error);
                const res = btreeDelete(btreeRoot, v.value);
                setBtreeRoot(res.next);
                applyTrace(res.trace);
              }}
            >
              Delete
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const fresh = buildInitialBTree();
                const res = btreeInsert(fresh, 12);
                setBtreeRoot(res.next);
                applyTrace(res.trace);
              }}
            >
              Demo Split (+12)
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setBtreeRoot(buildInitialBTree());
                setTrace(null);
                setInputError(null);
              }}
            >
              Reset
            </button>
          </div>
        );

      case 'min-heap':
      case 'max-heap': {
        const mode = selectedId === 'min-heap' ? 'min' : 'max';
        const data = mode === 'min' ? minHeap : maxHeap;
        const setData = mode === 'min' ? setMinHeap : setMaxHeap;
        return (
          <div className="toolbar-group">
            <input
              type="text"
              className="input-control dsa-input-sm"
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              placeholder="Value"
              aria-label="Heap value"
            />
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                const v = parseInteger(valueInput, 'Value');
                if (!v.ok) return setInputError(v.error);
                const res = heapInsert(mode, data, v.value);
                setData(res.next);
                applyTrace(res.trace);
              }}
            >
              Insert
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const res = heapExtract(mode, data);
                setData(res.next);
                applyTrace(res.trace);
              }}
            >
              Extract {mode === 'min' ? 'Min' : 'Max'}
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setData(mode === 'min' ? buildInitialMinHeap() : buildInitialMaxHeap());
                setTrace(null);
                setInputError(null);
              }}
            >
              Reset
            </button>
          </div>
        );
      }

      case 'hash-table':
        return (
          <div className="toolbar-group">
            <input
              type="text"
              className="input-control dsa-input-sm"
              value={hashKeyInput}
              onChange={(e) => setHashKeyInput(e.target.value)}
              placeholder="Key"
              aria-label="Hash key"
            />
            <input
              type="text"
              className="input-control dsa-input-sm"
              value={hashValueInput}
              onChange={(e) => setHashValueInput(e.target.value)}
              placeholder="Value"
              aria-label="Hash value"
            />
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                const kv = parseHashKeyValue(hashKeyInput, hashValueInput);
                if (!kv.ok) return setInputError(kv.error);
                const res = hashInsert(hashBuckets, kv.value.key, kv.value.value);
                setHashBuckets(res.next);
                applyTrace(res.trace);
              }}
            >
              Put
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const kv = parseHashKeyValue(hashKeyInput, 'x');
                if (!kv.ok) return setInputError(kv.error);
                applyTrace(hashSearch(hashBuckets, kv.value.key));
              }}
            >
              Search
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const kv = parseHashKeyValue(hashKeyInput, 'x');
                if (!kv.ok) return setInputError(kv.error);
                const res = hashDelete(hashBuckets, kv.value.key);
                setHashBuckets(res.next);
                applyTrace(res.trace);
              }}
            >
              Delete
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const res = hashInsert(hashBuckets, '28', 'collision');
                setHashBuckets(res.next);
                applyTrace(res.trace);
              }}
            >
              Demo Collision (28)
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setHashBuckets(buildInitialHash());
                setTrace(null);
                setInputError(null);
              }}
            >
              Reset
            </button>
          </div>
        );

      case 'graph':
        return (
          <div className="stack" style={{ gap: 8 }}>
            <div className="toolbar-group">
              <input
                type="text"
                className="input-control dsa-input-xs"
                value={graphNodeInput}
                onChange={(e) => setGraphNodeInput(e.target.value)}
                placeholder="Node"
                aria-label="Graph node ID"
              />
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  const id = parseNodeId(graphNodeInput);
                  if (!id.ok) return setInputError(id.error);
                  const res = graphAddNode(graphState, id.value);
                  setGraphState(res.next);
                  applyTrace(res.trace);
                }}
              >
                Add Node
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  const id = parseNodeId(graphNodeInput);
                  if (!id.ok) return setInputError(id.error);
                  const res = graphRemoveNode(graphState, id.value);
                  setGraphState(res.next);
                  applyTrace(res.trace);
                }}
              >
                Remove Node
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  setGraphState((prev) => ({
                    ...cloneGraph(prev),
                    directed: !prev.directed,
                  }));
                  setTrace(null);
                  setInputError(null);
                }}
              >
                Mode: {graphState.directed ? 'Directed' : 'Undirected'}
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  setGraphState(createDefaultGraph());
                  setTrace(null);
                  setInputError(null);
                }}
              >
                Reset
              </button>
            </div>
            <div className="toolbar-group">
              <input
                type="text"
                className="input-control dsa-input-sm"
                value={graphEdgeInput}
                onChange={(e) => setGraphEdgeInput(e.target.value)}
                placeholder="A-B:4"
                aria-label="Graph edge input"
              />
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  const edge = parseEdgeInput(graphEdgeInput);
                  if (!edge.ok) return setInputError(edge.error);
                  const res = graphAddOrUpdateEdge(
                    graphState,
                    edge.value.from,
                    edge.value.to,
                    edge.value.weight,
                  );
                  setGraphState(res.next);
                  applyTrace(res.trace);
                }}
              >
                Add/Update Edge
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  const edge = parseEdgeInput(graphEdgeInput);
                  if (!edge.ok) return setInputError(edge.error);
                  const res = graphRemoveEdge(
                    graphState,
                    edge.value.from,
                    edge.value.to,
                  );
                  setGraphState(res.next);
                  applyTrace(res.trace);
                }}
              >
                Remove Edge
              </button>
            </div>
          </div>
        );

      case 'bfs':
      case 'dfs':
      case 'dijkstra':
        return (
          <div className="toolbar-group">
            <label htmlFor="dsa-graph-start" className="subtle-text">
              Start:
            </label>
            <select
              id="dsa-graph-start"
              className="select-control"
              value={graphStartNode}
              onChange={(e) => setGraphStartNode(e.target.value)}
            >
              {graphState.nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label}
                </option>
              ))}
            </select>

            {selectedId === 'dijkstra' ? (
              <>
                <label htmlFor="dsa-graph-target" className="subtle-text">
                  Target:
                </label>
                <select
                  id="dsa-graph-target"
                  className="select-control"
                  value={graphTargetNode}
                  onChange={(e) => setGraphTargetNode(e.target.value)}
                >
                  {graphState.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label}
                    </option>
                  ))}
                </select>
              </>
            ) : null}

            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                if (selectedId === 'bfs') {
                  applyTrace(runBfs(graphState, graphStartNode));
                } else if (selectedId === 'dfs') {
                  applyTrace(runDfs(graphState, graphStartNode));
                } else {
                  applyTrace(
                    runDijkstra(graphState, graphStartNode, graphTargetNode),
                  );
                }
              }}
            >
              Run {activeMeta.name}
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                setGraphState(createDefaultGraph());
                setGraphStartNode('A');
                setGraphTargetNode('F');
                setTrace(null);
                setInputError(null);
              }}
            >
              Reset Graph
            </button>
          </div>
        );

      default:
        return (
          <div className="toolbar-group">
            <input
              type="text"
              className="input-control dsa-input-array"
              value={arrayTextInput}
              onChange={(e) => setArrayTextInput(e.target.value)}
              placeholder="e.g. 38, 12, 47, 5, 29"
              aria-label="Input array"
            />
            {selectedId === 'linear-search' ||
            selectedId === 'binary-search-algo' ? (
              <input
                type="text"
                className="input-control dsa-input-xs"
                value={searchTargetInput}
                onChange={(e) => setSearchTargetInput(e.target.value)}
                placeholder="Target"
                aria-label="Search target"
              />
            ) : null}
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => runSortingOrSearch(false)}
            >
              Run {activeMeta.name}
            </button>
            {selectedId === 'binary-search-algo' ? (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => runSortingOrSearch(true)}
              >
                Sort &amp; Run
              </button>
            ) : null}
          </div>
        );
    }
  };

  const renderScene = () => {
    switch (activeScene.kind) {
      case 'array': {
        const isBarAlgo =
          selectedId === 'bubble-sort' ||
          selectedId === 'selection-sort' ||
          selectedId === 'insertion-sort' ||
          selectedId === 'merge-sort' ||
          selectedId === 'quick-sort';
        return <ArraySvg scene={activeScene} mode={isBarAlgo ? 'bars' : 'cells'} />;
      }
      case 'stack_queue':
        return <StackQueueSvg scene={activeScene} />;
      case 'linked_list':
        return <LinkedListSvg scene={activeScene} />;
      case 'binary_tree':
        return <BinaryTreeSvg scene={activeScene} />;
      case 'btree':
        return <BTreeSvg scene={activeScene} />;
      case 'hash_table':
        return <HashTableSvg scene={activeScene} />;
      case 'graph':
        return <GraphSvg scene={activeScene} />;
    }
  };

  const isCorrectAnswer =
    selectedAnswer !== null && selectedAnswer === activeMeta.challenge.correctIndex;

  return (
    <div className="stack">
      <PageHeader
        title="DSA Laboratory"
        badge="Phase 5 · Interactive SVG"
        subtitle="Explore 12 data structures and 10 algorithms with deterministic, reversible step-by-step visualization and practice questions."
      />

      <div className="grid-sidebar-stage">
        <aside className="panel panel--flush" aria-label="DSA catalog">
          <div className="tabs-bar" role="tablist" aria-label="Filter catalog">
            {(
              [
                { id: 'all', label: 'All (22)' },
                { id: 'structure', label: 'DS (12)' },
                { id: 'algorithm', label: 'Algo (10)' },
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

          <div style={{ padding: '10px 10px 0' }}>
            <input
              type="search"
              className="input-control"
              style={{ width: '100%' }}
              placeholder="Search structures or algorithms…"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              aria-label="Search DSA catalog"
            />
          </div>

          <div className="catalog-list dsa-catalog-scroll">
            {visibleItems.length === 0 ? (
              <p className="subtle-text" style={{ padding: 10 }}>
                No matching items.
              </p>
            ) : (
              visibleItems.map((item) => {
                const isSelected = item.id === activeMeta.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`catalog-item${isSelected ? ' catalog-item--active' : ''}`}
                    onClick={() => handleSelectItem(item.id)}
                  >
                    <span>{item.name}</span>
                    <span className="pill" style={{ fontSize: '0.66rem' }}>
                      {item.shortLabel}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <div className="stack" style={{ minWidth: 0 }}>
          <section className="panel stack" aria-label="DSA visualization stage">
            <div className="panel-header" style={{ marginBottom: 0 }}>
              <div>
                <h2 className="panel-title">{activeMeta.name}</h2>
                <p className="panel-subtitle">{activeMeta.explanation}</p>
              </div>
              <span className="pill pill--cyan mono">
                Space {activeMeta.complexity.space}
              </span>
            </div>

            {renderControls()}

            {inputError ? (
              <div className="notice notice--error" role="alert">
                <span>{inputError}</span>
              </div>
            ) : null}

            <div className="stage-canvas dsa-stage">{renderScene()}</div>
          </section>

          <DsaTimeline
            operation={trace?.operation ?? activeMeta.name}
            step={currentStep}
            stepIndex={clampedStep}
            totalSteps={totalSteps}
            isPlaying={isPlaying}
            speed={speed}
            onPrev={() => {
              setIsPlaying(false);
              setStepIndex((prev) => Math.max(0, prev - 1));
            }}
            onNext={() => {
              setIsPlaying(false);
              setStepIndex((prev) =>
                Math.min(Math.max(0, totalSteps - 1), prev + 1),
              );
            }}
            onTogglePlay={() => {
              if (totalSteps <= 1) return;
              setIsPlaying((prev) => {
                if (!prev && clampedStep >= totalSteps - 1) {
                  setStepIndex(0);
                }
                return !prev;
              });
            }}
            onReset={() => {
              setIsPlaying(false);
              setStepIndex(0);
            }}
            onSeek={(idx) => {
              setIsPlaying(false);
              setStepIndex(idx);
            }}
            onChangeSpeed={setSpeed}
          />

          <section className="panel panel--flush" aria-label="Learning guide">
            <div className="tabs-bar" role="tablist" aria-label="Guide tabs">
              <button
                type="button"
                role="tab"
                aria-selected={learnTab === 'learn'}
                className={`tab-btn${learnTab === 'learn' ? ' tab-btn--active' : ''}`}
                onClick={() => setLearnTab('learn')}
              >
                Learn &amp; Complexity
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={learnTab === 'practice'}
                className={`tab-btn${learnTab === 'practice' ? ' tab-btn--active' : ''}`}
                onClick={() => setLearnTab('practice')}
              >
                Quick Check
              </button>
            </div>

            <div style={{ padding: 16 }}>
              {learnTab === 'learn' ? (
                <div className="grid-2">
                  <div className="stack" style={{ gap: 10 }}>
                    <div>
                      <h3 className="panel-title">How It Works</h3>
                      <ul className="dsa-how-list muted-text">
                        {activeMeta.howItWorks.map((line, idx) => (
                          <li key={idx}>• {line}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <h3 className="panel-title">Practical Example</h3>
                      <p className="muted-text" style={{ marginTop: 4 }}>
                        {activeMeta.example}
                      </p>
                    </div>
                  </div>

                  <div className="dsa-complexity-grid">
                    <div className="dsa-complexity-card">
                      <span className="stat-label">Best Time</span>
                      <span className="mono">{activeMeta.complexity.best}</span>
                    </div>
                    <div className="dsa-complexity-card">
                      <span className="stat-label">Average Time</span>
                      <span className="mono">{activeMeta.complexity.average}</span>
                    </div>
                    <div className="dsa-complexity-card">
                      <span className="stat-label">Worst Time</span>
                      <span className="mono">{activeMeta.complexity.worst}</span>
                    </div>
                    <div className="dsa-complexity-card">
                      <span className="stat-label">Space</span>
                      <span className="mono">{activeMeta.complexity.space}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="stack" style={{ gap: 10 }}>
                  <p style={{ fontWeight: 500 }}>
                    {activeMeta.challenge.question}
                  </p>
                  <div className="dsa-quiz-options">
                    {activeMeta.challenge.options.map((option, idx) => {
                      const picked = selectedAnswer === idx;
                      const isRight = idx === activeMeta.challenge.correctIndex;
                      const cls =
                        selectedAnswer === null
                          ? 'dsa-quiz-btn'
                          : picked && isRight
                            ? 'dsa-quiz-btn dsa-quiz-btn--ok'
                            : picked && !isRight
                              ? 'dsa-quiz-btn dsa-quiz-btn--err'
                              : isRight
                                ? 'dsa-quiz-btn dsa-quiz-btn--ok'
                                : 'dsa-quiz-btn';
                      return (
                        <button
                          key={option}
                          type="button"
                          className={cls}
                          onClick={() => setSelectedAnswer(idx)}
                        >
                          {option}
                        </button>
                      );
                    })}
                  </div>
                  {selectedAnswer !== null ? (
                    <div
                      className={`notice ${isCorrectAnswer ? 'notice--info' : 'notice--error'}`}
                      role="status"
                    >
                      <span>
                        <strong>
                          {isCorrectAnswer ? 'Correct! ' : 'Not quite. '}
                        </strong>
                        {activeMeta.challenge.explanation}
                      </span>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
