import type {
  BinaryTreeNode,
  DsaAction,
  DsaStep,
  DsaTrace,
  HashEntry,
} from '../types.ts';

function makeErrorTrace(operation: string, message: string): DsaTrace {
  return { operation, summary: message, steps: [], error: message };
}

function pushStep(
  steps: DsaStep[],
  action: DsaAction,
  title: string,
  explanation: string,
  scene: DsaStep['scene'],
): void {
  steps.push({ index: steps.length, action, title, explanation, scene });
}

/* ---- Min & Max Heap ---- */

export type HeapMode = 'min' | 'max';

function shouldSwapHeap(mode: HeapMode, parent: number, child: number): boolean {
  return mode === 'min' ? child < parent : child > parent;
}

export function validateHeapInvariant(arr: number[], mode: HeapMode): boolean {
  for (let i = 0; i < arr.length; i += 1) {
    const left = 2 * i + 1;
    const right = 2 * i + 2;
    if (left < arr.length && shouldSwapHeap(mode, arr[i], arr[left])) {
      return false;
    }
    if (right < arr.length && shouldSwapHeap(mode, arr[i], arr[right])) {
      return false;
    }
  }
  return true;
}

function heapArrayToTree(arr: number[], index = 0): BinaryTreeNode | null {
  if (index >= arr.length) {
    return null;
  }
  return {
    id: `heap-${index}`,
    value: arr[index],
    left: heapArrayToTree(arr, 2 * index + 1),
    right: heapArrayToTree(arr, 2 * index + 2),
  };
}

export function heapInsert(
  mode: HeapMode,
  current: number[],
  value: number,
): { next: number[]; trace: DsaTrace } {
  if (current.length >= 15) {
    return {
      next: current,
      trace: makeErrorTrace('Heap Insert', 'Heap is capped at 15 nodes for clarity.'),
    };
  }
  const arr = [...current, value];
  const steps: DsaStep[] = [];
  let i = arr.length - 1;
  const variant = mode === 'min' ? 'min-heap' : 'max-heap';

  pushStep(
    steps,
    'insert',
    `Append ${value}`,
    `Placed ${value} at index ${i} (bottom-right leaf). Now sift up if needed.`,
    {
      kind: 'binary_tree',
      variant,
      root: heapArrayToTree(arr),
      heapArray: [...arr],
      activeIds: [`heap-${i}`],
      compareIds: [],
      rotateIds: [],
      foundId: null,
    },
  );

  while (i > 0) {
    const parent = Math.floor((i - 1) / 2);
    const swapNeeded = shouldSwapHeap(mode, arr[parent], arr[i]);
    pushStep(
      steps,
      'compare',
      `Compare ${arr[i]} vs parent ${arr[parent]}`,
      swapNeeded
        ? `${arr[i]} violates the ${mode}-heap property with parent ${arr[parent]}; swapping.`
        : `${arr[i]} satisfies the ${mode}-heap property with parent ${arr[parent]}; stop.`,
      {
        kind: 'binary_tree',
        variant,
        root: heapArrayToTree(arr),
        heapArray: [...arr],
        activeIds: [`heap-${i}`],
        compareIds: [`heap-${parent}`],
        rotateIds: [],
        foundId: null,
      },
    );
    if (!swapNeeded) {
      break;
    }
    const tmp = arr[parent];
    arr[parent] = arr[i];
    arr[i] = tmp;
    pushStep(
      steps,
      'swap',
      `Sift up → index ${parent}`,
      `Swapped index ${i} and parent ${parent}.`,
      {
        kind: 'binary_tree',
        variant,
        root: heapArrayToTree(arr),
        heapArray: [...arr],
        activeIds: [`heap-${parent}`],
        compareIds: [],
        rotateIds: [],
        foundId: null,
      },
    );
    i = parent;
  }

  pushStep(
    steps,
    'done',
    `Inserted ${value}`,
    `${mode === 'min' ? 'Min' : 'Max'} heap property restored. Root is ${arr[0]}.`,
    {
      kind: 'binary_tree',
      variant,
      root: heapArrayToTree(arr),
      heapArray: [...arr],
      activeIds: [],
      compareIds: [],
      rotateIds: [],
      foundId: null,
    },
  );

  return {
    next: arr,
    trace: {
      operation: `${mode === 'min' ? 'Min' : 'Max'} Heap Insert(${value})`,
      summary: `Inserted ${value}; root is ${arr[0]}.`,
      steps,
    },
  };
}

export function heapExtract(
  mode: HeapMode,
  current: number[],
): { next: number[]; extracted: number | null; trace: DsaTrace } {
  if (current.length === 0) {
    return {
      next: [],
      extracted: null,
      trace: makeErrorTrace('Extract', 'Heap is empty.'),
    };
  }
  const variant = mode === 'min' ? 'min-heap' : 'max-heap';
  const arr = [...current];
  const extracted = arr[0];
  const steps: DsaStep[] = [];

  pushStep(
    steps,
    'delete',
    `Extract root ${extracted}`,
    `Removing root ${extracted} and moving last element (${arr[arr.length - 1]}) to index 0.`,
    {
      kind: 'binary_tree',
      variant,
      root: heapArrayToTree(arr),
      heapArray: [...arr],
      activeIds: ['heap-0'],
      compareIds: [],
      rotateIds: [],
      foundId: null,
    },
  );

  if (arr.length === 1) {
    arr.pop();
    pushStep(steps, 'done', `Extracted ${extracted}`, 'Heap is now empty.', {
      kind: 'binary_tree',
      variant,
      root: null,
      heapArray: [],
      activeIds: [],
      compareIds: [],
      rotateIds: [],
      foundId: null,
    });
    return {
      next: arr,
      extracted,
      trace: {
        operation: `Extract ${mode === 'min' ? 'Min' : 'Max'} → ${extracted}`,
        summary: `Removed ${extracted}; heap empty.`,
        steps,
      },
    };
  }

  arr[0] = arr.pop() as number;
  let i = 0;
  while (true) {
    const left = 2 * i + 1;
    const right = 2 * i + 2;
    let best = i;
    if (left < arr.length && shouldSwapHeap(mode, arr[best], arr[left])) {
      best = left;
    }
    if (right < arr.length && shouldSwapHeap(mode, arr[best], arr[right])) {
      best = right;
    }
    if (best === i) {
      break;
    }
    pushStep(
      steps,
      'compare',
      `Sift down ${arr[i]} ↔ ${arr[best]}`,
      `Swapping index ${i} (${arr[i]}) with child index ${best} (${arr[best]}) to restore heap order.`,
      {
        kind: 'binary_tree',
        variant,
        root: heapArrayToTree(arr),
        heapArray: [...arr],
        activeIds: [`heap-${i}`],
        compareIds: [`heap-${best}`],
        rotateIds: [],
        foundId: null,
      },
    );
    const tmp = arr[i];
    arr[i] = arr[best];
    arr[best] = tmp;
    i = best;
  }

  pushStep(
    steps,
    'done',
    `Extracted ${extracted}`,
    `Returned ${extracted}. New root is ${arr[0]}.`,
    {
      kind: 'binary_tree',
      variant,
      root: heapArrayToTree(arr),
      heapArray: [...arr],
      activeIds: [],
      compareIds: [],
      rotateIds: [],
      foundId: null,
    },
  );

  return {
    next: arr,
    extracted,
    trace: {
      operation: `Extract ${mode === 'min' ? 'Min' : 'Max'} → ${extracted}`,
      summary: `Extracted ${extracted}; new root is ${arr[0]}.`,
      steps,
    },
  };
}

/* ---- Hash Table (Separate Chaining, 7 buckets) ---- */

export const HASH_BUCKET_COUNT = 7;

export function createEmptyHashBuckets(count = HASH_BUCKET_COUNT): HashEntry[][] {
  return Array.from({ length: count }, () => []);
}

function cloneBuckets(buckets: HashEntry[][]): HashEntry[][] {
  return buckets.map((chain) => chain.map((entry) => ({ ...entry })));
}

export function hashKey(
  key: string,
  bucketCount = HASH_BUCKET_COUNT,
): { bucket: number; formula: string } {
  const trimmed = key.trim();
  if (/^-?\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    const bucket = ((num % bucketCount) + bucketCount) % bucketCount;
    return { bucket, formula: `${num} mod ${bucketCount} = ${bucket}` };
  }
  let total = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    total += trimmed.charCodeAt(i);
  }
  const bucket = total % bucketCount;
  return {
    bucket,
    formula: `sum(codes "${trimmed}")=${total} mod ${bucketCount} = ${bucket}`,
  };
}

export function hashInsert(
  current: HashEntry[][],
  key: string,
  value: string,
): { next: HashEntry[][]; collided: boolean; trace: DsaTrace } {
  const bucketCount = current.length;
  const { bucket, formula } = hashKey(key, bucketCount);
  const buckets = cloneBuckets(current);
  const chain = buckets[bucket];
  const steps: DsaStep[] = [];
  let collided = false;

  pushStep(
    steps,
    'init',
    `Hash "${key}" → bucket ${bucket}`,
    `Computed ${formula}. Checking bucket ${bucket}.`,
    {
      kind: 'hash_table',
      bucketCount,
      buckets: cloneBuckets(buckets),
      activeBucket: bucket,
      activeKey: key,
      collisionBucket: null,
      formulaText: formula,
    },
  );

  const existingIdx = chain.findIndex((entry) => entry.key === key);
  if (existingIdx >= 0) {
    chain[existingIdx] = { key, value };
    pushStep(
      steps,
      'update',
      `Updated "${key}"`,
      `Key "${key}" already existed in bucket ${bucket}; updated value to "${value}".`,
      {
        kind: 'hash_table',
        bucketCount,
        buckets: cloneBuckets(buckets),
        activeBucket: bucket,
        activeKey: key,
        collisionBucket: null,
        formulaText: formula,
      },
    );
  } else {
    if (chain.length > 0) {
      collided = true;
      pushStep(
        steps,
        'collision',
        `Collision at bucket ${bucket}!`,
        `Bucket ${bucket} already holds ${chain.length} entry(s). Chaining "${key}" at the end of the bucket list.`,
        {
          kind: 'hash_table',
          bucketCount,
          buckets: cloneBuckets(buckets),
          activeBucket: bucket,
          activeKey: key,
          collisionBucket: bucket,
          formulaText: formula,
        },
      );
    }
    chain.push({ key, value });
    pushStep(
      steps,
      'insert',
      `Stored "${key}": "${value}"`,
      `Added entry into bucket ${bucket} chain (length now ${chain.length}).`,
      {
        kind: 'hash_table',
        bucketCount,
        buckets: cloneBuckets(buckets),
        activeBucket: bucket,
        activeKey: key,
        collisionBucket: collided ? bucket : null,
        formulaText: formula,
      },
    );
  }

  return {
    next: buckets,
    collided,
    trace: {
      operation: `Put("${key}", "${value}")`,
      summary: collided
        ? `Collision handled by chaining in bucket ${bucket}.`
        : `Stored in bucket ${bucket}.`,
      steps,
    },
  };
}

export function hashSearch(current: HashEntry[][], key: string): DsaTrace {
  const bucketCount = current.length;
  const { bucket, formula } = hashKey(key, bucketCount);
  const chain = current[bucket];
  const steps: DsaStep[] = [];

  pushStep(
    steps,
    'compare',
    `Hash "${key}" → bucket ${bucket}`,
    `Computed ${formula}. Scanning ${chain.length} item(s) in bucket ${bucket}.`,
    {
      kind: 'hash_table',
      bucketCount,
      buckets: cloneBuckets(current),
      activeBucket: bucket,
      activeKey: key,
      collisionBucket: null,
      formulaText: formula,
    },
  );

  for (const entry of chain) {
    const matched = entry.key === key;
    pushStep(
      steps,
      matched ? 'found' : 'compare',
      matched ? `Found "${key}"` : `Skip "${entry.key}"`,
      matched
        ? `Found "${key}" → "${entry.value}" in bucket ${bucket}.`
        : `"${entry.key}" ≠ "${key}"; checking next chained entry.`,
      {
        kind: 'hash_table',
        bucketCount,
        buckets: cloneBuckets(current),
        activeBucket: bucket,
        activeKey: entry.key,
        collisionBucket: null,
        formulaText: formula,
      },
    );
    if (matched) {
      return {
        operation: `Get("${key}") → "${entry.value}"`,
        summary: `Found in bucket ${bucket}.`,
        steps,
      };
    }
  }

  pushStep(
    steps,
    'not_found',
    `"${key}" not found`,
    `Key "${key}" is absent from bucket ${bucket}.`,
    {
      kind: 'hash_table',
      bucketCount,
      buckets: cloneBuckets(current),
      activeBucket: bucket,
      activeKey: null,
      collisionBucket: null,
      formulaText: formula,
    },
  );
  return {
    operation: `Get("${key}")`,
    summary: `Key "${key}" not found.`,
    steps,
  };
}

export function hashDelete(
  current: HashEntry[][],
  key: string,
): { next: HashEntry[][]; trace: DsaTrace } {
  const bucketCount = current.length;
  const { bucket, formula } = hashKey(key, bucketCount);
  const buckets = cloneBuckets(current);
  const idx = buckets[bucket].findIndex((entry) => entry.key === key);
  const steps: DsaStep[] = [];

  if (idx < 0) {
    pushStep(
      steps,
      'not_found',
      `"${key}" not found`,
      `Computed ${formula}; key not present in bucket ${bucket}.`,
      {
        kind: 'hash_table',
        bucketCount,
        buckets: cloneBuckets(buckets),
        activeBucket: bucket,
        activeKey: null,
        collisionBucket: null,
        formulaText: formula,
      },
    );
    return {
      next: current,
      trace: {
        operation: `Delete("${key}")`,
        summary: `Key "${key}" not found.`,
        steps,
      },
    };
  }

  buckets[bucket].splice(idx, 1);
  pushStep(
    steps,
    'delete',
    `Deleted "${key}"`,
    `Removed "${key}" from bucket ${bucket} chain.`,
    {
      kind: 'hash_table',
      bucketCount,
      buckets: cloneBuckets(buckets),
      activeBucket: bucket,
      activeKey: null,
      collisionBucket: null,
      formulaText: formula,
    },
  );

  return {
    next: buckets,
    trace: {
      operation: `Delete("${key}")`,
      summary: `Removed "${key}" from bucket ${bucket}.`,
      steps,
    },
  };
}
