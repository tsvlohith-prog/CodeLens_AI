import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createDefaultGraph,
  graphAddNode,
  graphAddOrUpdateEdge,
  graphRemoveEdge,
  graphRemoveNode,
  runBfs,
  runDfs,
  runDijkstra,
} from '../src/dsa/engines/graph.ts';
import {
  createEmptyHashBuckets,
  hashDelete,
  hashInsert,
  hashKey,
  hashSearch,
  heapExtract,
  heapInsert,
  validateHeapInvariant,
} from '../src/dsa/engines/heapHash.ts';
import {
  arrayDelete,
  arrayInsert,
  arrayUpdate,
  createInitialList,
  listDeleteValue,
  listInsertHead,
  listInsertTail,
  listSearch,
  queueDequeue,
  queueEnqueue,
  stackPop,
  stackPush,
  stackQueuePeek,
} from '../src/dsa/engines/linear.ts';
import { runBinarySearch, runLinearSearch } from '../src/dsa/engines/searching.ts';
import {
  runBubbleSort,
  runInsertionSort,
  runMergeSort,
  runQuickSort,
  runSelectionSort,
} from '../src/dsa/engines/sorting.ts';
import {
  avlDelete,
  avlInsert,
  bstDelete,
  bstInsert,
  bstSearch,
  btreeContains,
  btreeDelete,
  btreeInsert,
  btreeSearch,
  buildAvlPreset,
  validateAvlInvariants,
  validateBstInvariants,
  validateBTreeInvariants,
} from '../src/dsa/engines/trees.ts';
import {
  parseEdgeInput,
  parseHashKeyValue,
  parseInteger,
  parseNodeId,
  parseNumberArray,
} from '../src/dsa/parsers.ts';

test('all 5 sorting algorithms sort correctly with valid intermediate steps', () => {
  const cases = [
    [38, 12, 47, 5, 29, 16, 8],
    [5, 4, 3, 2, 1],
    [1, 2, 3, 4, 5],
    [7, -3, 7, 0, -10, 4],
    [42],
  ];
  const algos = [
    runBubbleSort,
    runSelectionSort,
    runInsertionSort,
    runMergeSort,
    runQuickSort,
  ];

  for (const input of cases) {
    const expected = [...input].sort((a, b) => a - b);
    for (const algo of algos) {
      const trace = algo(input);
      assert.equal(trace.error, undefined);
      assert.ok(trace.steps.length >= 2);
      // Forward & backward immutability: step 0 retains unsorted input
      const firstScene = trace.steps[0].scene;
      const lastScene = trace.steps[trace.steps.length - 1].scene;
      assert.equal(firstScene.kind, 'array');
      assert.equal(lastScene.kind, 'array');
      assert.deepEqual(firstScene.values, input);
      assert.deepEqual(lastScene.values, expected);
      assert.equal(trace.steps[trace.steps.length - 1].action, 'done');
      // Sequential indices
      trace.steps.forEach((step, idx) => {
        assert.equal(step.index, idx);
        assert.equal(step.scene.kind, 'array');
        assert.equal(step.scene.values.length, input.length);
      });
    }
  }
});

test('linear and binary search handle success, failure, empty, and unsorted input', () => {
  const unsorted = [19, 7, 32, 16, 4];
  const linOk = runLinearSearch(unsorted, 16);
  assert.equal(linOk.steps[linOk.steps.length - 1].action, 'found');
  const linMiss = runLinearSearch(unsorted, 99);
  assert.equal(linMiss.steps[linMiss.steps.length - 1].action, 'not_found');
  assert.ok(runLinearSearch([], 1).error);

  const sorted = [5, 8, 12, 16, 23, 38, 47];
  const binOk = runBinarySearch(sorted, 23);
  assert.equal(binOk.steps[binOk.steps.length - 1].action, 'found');
  const binMiss = runBinarySearch(sorted, 100);
  assert.equal(binMiss.steps[binMiss.steps.length - 1].action, 'not_found');
  assert.ok(runBinarySearch(unsorted, 16).error);
  assert.ok(runBinarySearch([], 16).error);
});

test('array, linked list, stack and queue operations and empty errors', () => {
  // Array
  let arr = [10, 20, 30];
  arr = arrayInsert(arr, 15, 1).next;
  assert.deepEqual(arr, [10, 15, 20, 30]);
  arr = arrayUpdate(arr, 2, 25).next;
  assert.deepEqual(arr, [10, 15, 25, 30]);
  arr = arrayDelete(arr, 0).next;
  assert.deepEqual(arr, [15, 25, 30]);
  assert.ok(arrayInsert(arr, 1, 99).trace.error);
  assert.ok(arrayDelete([], 0).trace.error);

  // SLL & DLL
  for (const variant of ['singly', 'doubly'] as const) {
    let list = createInitialList(variant === 'singly' ? 'sll' : 'dll');
    list = listInsertHead(variant, list, 5).next;
    list = listInsertTail(variant, list, 40).next;
    assert.deepEqual(
      list.map((n) => n.value),
      [5, 10, 20, 30, 40],
    );
    assert.equal(
      listSearch(variant, list, 20).steps.at(-1)?.action,
      'found',
    );
    assert.equal(
      listSearch(variant, list, 999).steps.at(-1)?.action,
      'not_found',
    );
    list = listDeleteValue(variant, list, 20).next;
    assert.deepEqual(
      list.map((n) => n.value),
      [5, 10, 30, 40],
    );
    assert.ok(listDeleteValue(variant, [], 10).trace.error);
  }

  // Stack
  let stk: number[] = [];
  assert.ok(stackPop(stk).trace.error);
  assert.ok(stackQueuePeek('stack', stk).error);
  stk = stackPush(stk, 10).next;
  stk = stackPush(stk, 20).next;
  assert.equal(stackQueuePeek('stack', stk).operation, 'Peek() → 20');
  stk = stackPop(stk).next;
  assert.deepEqual(stk, [10]);

  // Queue
  let q: number[] = [];
  assert.ok(queueDequeue(q).trace.error);
  assert.ok(stackQueuePeek('queue', q).error);
  q = queueEnqueue(q, 10).next;
  q = queueEnqueue(q, 20).next;
  assert.equal(stackQueuePeek('queue', q).operation, 'Peek() → 10');
  q = queueDequeue(q).next;
  assert.deepEqual(q, [20]);
});

test('BST invariants preserved across insert, search, and 0/1/2-child delete', () => {
  let root = null;
  for (const v of [40, 20, 60, 10, 30, 50, 70, 25]) {
    root = bstInsert(root, v).next;
    assert.ok(validateBstInvariants(root));
  }
  assert.equal(bstSearch('bst', root, 30).steps.at(-1)?.action, 'found');
  assert.equal(bstSearch('bst', root, 99).steps.at(-1)?.action, 'not_found');

  // Delete leaf (10), 1-child (30), and 2-child root (40)
  for (const target of [10, 30, 40, 60]) {
    root = bstDelete(root, target).next;
    assert.ok(validateBstInvariants(root));
  }
  assert.ok(bstDelete(null, 10).trace.error);
});

test('AVL triggers LL, RR, LR, RL rotations and keeps |bf| <= 1', () => {
  for (const preset of ['LL', 'RR', 'LR', 'RL'] as const) {
    const { root, trace } = buildAvlPreset(preset);
    assert.ok(
      trace.steps.some(
        (step) => step.action === 'rotate' && step.title.includes(preset),
      ),
      `Expected ${preset} rotation step`,
    );
    assert.ok(validateAvlInvariants(root), `AVL invariant failed after ${preset}`);
  }

  let root = null;
  for (const v of [50, 20, 70, 10, 30, 60, 80, 5, 15, 25]) {
    root = avlInsert(root, v).next;
    assert.ok(validateAvlInvariants(root));
  }
  for (const target of [70, 60, 80, 50]) {
    root = avlDelete(root, target).next;
    assert.ok(validateAvlInvariants(root));
  }
});

test('B-Tree splitting, search, and deletion preserve CLRS t=2 invariants', () => {
  let root = null;
  let sawSplit = false;
  const inserts = [10, 20, 30, 40, 50, 60, 70, 5, 15, 25, 35, 45, 55, 65];
  for (const k of inserts) {
    const res = btreeInsert(root, k);
    root = res.next;
    if (res.trace.steps.some((s) => s.action === 'split')) {
      sawSplit = true;
    }
    assert.ok(validateBTreeInvariants(root), `B-Tree invariant failed after insert ${k}`);
  }
  assert.ok(sawSplit, 'Expected at least one B-Tree split');
  assert.equal(btreeSearch(root, 35).steps.at(-1)?.action, 'found');
  assert.equal(btreeSearch(root, 999).steps.at(-1)?.action, 'not_found');

  // Delete every inserted key in mixed order checking invariants every step
  const deletes = [40, 10, 55, 20, 70, 5, 30, 65, 25, 50, 15, 45, 60, 35];
  for (const k of deletes) {
    const res = btreeDelete(root, k);
    root = res.next;
    assert.ok(validateBTreeInvariants(root), `B-Tree invariant failed after delete ${k}`);
    assert.equal(btreeContains(root, k), false);
  }
  assert.equal(root, null);
  assert.ok(btreeDelete(null, 5).trace.error);
});

test('Min Heap and Max Heap preserve heap properties on insert and extract', () => {
  let minH: number[] = [];
  let maxH: number[] = [];
  for (const v of [25, 10, 40, 5, 30, 15, 50]) {
    minH = heapInsert('min', minH, v).next;
    assert.ok(validateHeapInvariant(minH, 'min'));
    maxH = heapInsert('max', maxH, v).next;
    assert.ok(validateHeapInvariant(maxH, 'max'));
  }

  const extractedMin: number[] = [];
  while (minH.length > 0) {
    const res = heapExtract('min', minH);
    extractedMin.push(res.extracted as number);
    minH = res.next;
    assert.ok(validateHeapInvariant(minH, 'min'));
  }
  assert.deepEqual(extractedMin, [5, 10, 15, 25, 30, 40, 50]);

  const extractedMax: number[] = [];
  while (maxH.length > 0) {
    const res = heapExtract('max', maxH);
    extractedMax.push(res.extracted as number);
    maxH = res.next;
    assert.ok(validateHeapInvariant(maxH, 'max'));
  }
  assert.deepEqual(extractedMax, [50, 40, 30, 25, 15, 10, 5]);
  assert.ok(heapExtract('min', []).trace.error);
});

test('Hash Table handles collisions via separate chaining, update, search, delete', () => {
  assert.equal(hashKey('7', 7).bucket, 0);
  assert.equal(hashKey('14', 7).bucket, 0);

  let buckets = createEmptyHashBuckets(7);
  const first = hashInsert(buckets, '7', 'a');
  buckets = first.next;
  assert.equal(first.collided, false);

  const second = hashInsert(buckets, '14', 'b');
  buckets = second.next;
  assert.equal(second.collided, true);
  assert.ok(second.trace.steps.some((s) => s.action === 'collision'));

  buckets = hashInsert(buckets, '14', 'b2').next;
  assert.equal(buckets[0].length, 2);
  assert.equal(buckets[0][1].value, 'b2');

  assert.equal(hashSearch(buckets, '14').steps.at(-1)?.action, 'found');
  assert.equal(hashSearch(buckets, '21').steps.at(-1)?.action, 'not_found');

  buckets = hashDelete(buckets, '7').next;
  assert.equal(buckets[0].length, 1);
  assert.equal(buckets[0][0].key, '14');
});

test('Graph edits, BFS, DFS, and Dijkstra shortest path (rejects negative weights)', () => {
  let g = createDefaultGraph();
  g = graphAddNode(g, 'G').next;
  g = graphAddOrUpdateEdge(g, 'F', 'G', 3).next;
  assert.ok(g.nodes.some((n) => n.id === 'G'));

  const bfs = runBfs(g, 'A');
  const bfsScene = bfs.steps.at(-1)?.scene;
  assert.equal(bfsScene?.kind, 'graph');
  assert.equal(bfsScene.order?.[0], 'A');
  assert.equal(bfsScene.order?.length, 7);

  const dfs = runDfs(g, 'A');
  const dfsScene = dfs.steps.at(-1)?.scene;
  assert.equal(dfsScene?.kind, 'graph');
  assert.equal(dfsScene.order?.[0], 'A');
  assert.equal(dfsScene.order?.length, 7);

  const dijkstra = runDijkstra(g, 'A', 'F');
  const dScene = dijkstra.steps.at(-1)?.scene;
  assert.equal(dScene?.kind, 'graph');
  // A->C(2), C->D(3->5), D->F(6->11) vs C->E(8->10), E->F(2->12)
  assert.equal(dScene.distances?.A, 0);
  assert.equal(dScene.distances?.C, 2);
  assert.equal(dScene.distances?.B, 3); // A->C(2)->B(1)
  assert.equal(dScene.distances?.D, 5);
  assert.equal(dScene.distances?.F, 11);
  assert.deepEqual(dScene.order, ['A', 'C', 'D', 'F']);

  // Negative weight rejected by Dijkstra
  const neg = graphAddOrUpdateEdge(g, 'F', 'G', -2).next;
  assert.ok(runDijkstra(neg, 'A', 'G').error);

  g = graphRemoveEdge(g, 'F', 'G').next;
  g = graphRemoveNode(g, 'G').next;
  assert.equal(g.nodes.length, 6);
  assert.ok(runBfs(g, 'Z').error);
});

test('Input parsers reject invalid values cleanly', () => {
  assert.equal(parseInteger('12').ok, true);
  assert.equal(parseInteger('12.5').ok, false);
  assert.equal(parseInteger('').ok, false);
  assert.equal(parseNumberArray('3, 1, 2').ok, true);
  assert.equal(parseNumberArray('3, bad, 2').ok, false);
  assert.equal(parseNumberArray('').ok, false);
  assert.equal(parseNodeId('a1').ok, true);
  assert.equal(parseNodeId('9bad').ok, false);
  assert.equal(parseEdgeInput('A-B:5').ok, true);
  assert.equal(parseEdgeInput('A-A:5').ok, false);
  assert.equal(parseEdgeInput('broken').ok, false);
  assert.equal(parseHashKeyValue('k', 'v').ok, true);
  assert.equal(parseHashKeyValue('', 'v').ok, false);
});
