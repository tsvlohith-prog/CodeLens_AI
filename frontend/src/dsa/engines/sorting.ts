import type { DsaAction, DsaStep, DsaTrace } from '../types.ts';

function pushStep(
  steps: DsaStep[],
  action: DsaAction,
  title: string,
  explanation: string,
  values: number[],
  opts: {
    active?: number[];
    compare?: number[];
    swapped?: number[];
    sorted?: number[];
    pivot?: number | null;
    label?: string;
  } = {},
): void {
  steps.push({
    index: steps.length,
    action,
    title,
    explanation,
    scene: {
      kind: 'array',
      values: [...values],
      activeIndices: opts.active ?? [],
      compareIndices: opts.compare ?? [],
      swappedIndices: opts.swapped ?? [],
      sortedIndices: opts.sorted ?? [],
      foundIndex: null,
      pivotIndex: opts.pivot ?? null,
      label: opts.label,
    },
  });
}

function makeAllIndices(len: number): number[] {
  return Array.from({ length: len }, (_, i) => i);
}

export function runBubbleSort(input: number[]): DsaTrace {
  const arr = [...input];
  const n = arr.length;
  const steps: DsaStep[] = [];
  const sorted = new Set<number>();

  pushStep(steps, 'init', 'Start Bubble Sort', `Sorting ${n} element(s).`, arr);

  for (let i = 0; i < n; i += 1) {
    let swapped = false;
    for (let j = 0; j < n - i - 1; j += 1) {
      pushStep(
        steps,
        'compare',
        `Compare [${j}] & [${j + 1}]`,
        `Is ${arr[j]} > ${arr[j + 1]}?`,
        arr,
        { compare: [j, j + 1], sorted: [...sorted] },
      );
      if (arr[j] > arr[j + 1]) {
        const tmp = arr[j];
        arr[j] = arr[j + 1];
        arr[j + 1] = tmp;
        swapped = true;
        pushStep(
          steps,
          'swap',
          `Swap ${arr[j + 1]} ↔ ${arr[j]}`,
          `Swapped out-of-order pair at indices ${j} and ${j + 1}.`,
          arr,
          { swapped: [j, j + 1], sorted: [...sorted] },
        );
      }
    }
    sorted.add(n - i - 1);
    if (!swapped) {
      break;
    }
  }

  pushStep(
    steps,
    'done',
    'Array Sorted',
    `Result: [${arr.join(', ')}].`,
    arr,
    { sorted: makeAllIndices(n) },
  );
  return {
    operation: 'Bubble Sort',
    summary: `Sorted ${n} item(s) → [${arr.join(', ')}].`,
    steps,
  };
}

export function runSelectionSort(input: number[]): DsaTrace {
  const arr = [...input];
  const n = arr.length;
  const steps: DsaStep[] = [];
  const sorted: number[] = [];

  pushStep(steps, 'init', 'Start Selection Sort', `Sorting ${n} element(s).`, arr);

  for (let i = 0; i < n; i += 1) {
    let minIdx = i;
    for (let j = i + 1; j < n; j += 1) {
      pushStep(
        steps,
        'compare',
        `Compare min ${arr[minIdx]} vs ${arr[j]}`,
        `Checking index ${j} against current minimum at index ${minIdx}.`,
        arr,
        { active: [minIdx], compare: [j], sorted: [...sorted] },
      );
      if (arr[j] < arr[minIdx]) {
        minIdx = j;
      }
    }
    if (minIdx !== i) {
      const tmp = arr[i];
      arr[i] = arr[minIdx];
      arr[minIdx] = tmp;
      pushStep(
        steps,
        'swap',
        `Place min ${arr[i]} at [${i}]`,
        `Swapped minimum from index ${minIdx} into index ${i}.`,
        arr,
        { swapped: [i, minIdx], sorted: [...sorted] },
      );
    }
    sorted.push(i);
  }

  pushStep(
    steps,
    'done',
    'Array Sorted',
    `Result: [${arr.join(', ')}].`,
    arr,
    { sorted: makeAllIndices(n) },
  );
  return {
    operation: 'Selection Sort',
    summary: `Sorted ${n} item(s) → [${arr.join(', ')}].`,
    steps,
  };
}

export function runInsertionSort(input: number[]): DsaTrace {
  const arr = [...input];
  const n = arr.length;
  const steps: DsaStep[] = [];

  pushStep(steps, 'init', 'Start Insertion Sort', `Sorting ${n} element(s).`, arr);

  for (let i = 1; i < n; i += 1) {
    const key = arr[i];
    let j = i - 1;
    pushStep(
      steps,
      'visit',
      `Pick key = ${key}`,
      `Inserting ${key} from index ${i} into the sorted left prefix.`,
      arr,
      { active: [i], sorted: Array.from({ length: i }, (_, k) => k) },
    );
    while (j >= 0 && arr[j] > key) {
      pushStep(
        steps,
        'compare',
        `Compare ${arr[j]} > ${key}`,
        `Shifting ${arr[j]} right from index ${j} to ${j + 1}.`,
        arr,
        { compare: [j], active: [j + 1], sorted: Array.from({ length: i }, (_, k) => k) },
      );
      arr[j + 1] = arr[j];
      j -= 1;
    }
    arr[j + 1] = key;
    pushStep(
      steps,
      'insert',
      `Placed ${key} at [${j + 1}]`,
      `Prefix [0..${i}] is now sorted.`,
      arr,
      { swapped: [j + 1], sorted: Array.from({ length: i + 1 }, (_, k) => k) },
    );
  }

  pushStep(
    steps,
    'done',
    'Array Sorted',
    `Result: [${arr.join(', ')}].`,
    arr,
    { sorted: makeAllIndices(n) },
  );
  return {
    operation: 'Insertion Sort',
    summary: `Sorted ${n} item(s) → [${arr.join(', ')}].`,
    steps,
  };
}

export function runMergeSort(input: number[]): DsaTrace {
  const arr = [...input];
  const n = arr.length;
  const steps: DsaStep[] = [];

  pushStep(steps, 'init', 'Start Merge Sort', `Divide & conquer across ${n} item(s).`, arr);

  const sortRange = (left: number, right: number): void => {
    if (left >= right) {
      return;
    }
    const mid = Math.floor((left + right) / 2);
    sortRange(left, mid);
    sortRange(mid + 1, right);

    const leftPart = arr.slice(left, mid + 1);
    const rightPart = arr.slice(mid + 1, right + 1);
    let i = 0;
    let j = 0;
    let k = left;

    pushStep(
      steps,
      'visit',
      `Merge [${left}..${mid}] & [${mid + 1}..${right}]`,
      `Combining sorted halves [${leftPart.join(', ')}] and [${rightPart.join(', ')}].`,
      arr,
      { active: Array.from({ length: right - left + 1 }, (_, idx) => left + idx) },
    );

    while (i < leftPart.length && j < rightPart.length) {
      pushStep(
        steps,
        'compare',
        `Compare ${leftPart[i]} vs ${rightPart[j]}`,
        `Picking the smaller head element for index ${k}.`,
        arr,
        { compare: [left + i, mid + 1 + j] },
      );
      if (leftPart[i] <= rightPart[j]) {
        arr[k] = leftPart[i];
        i += 1;
      } else {
        arr[k] = rightPart[j];
        j += 1;
      }
      pushStep(
        steps,
        'update',
        `Write ${arr[k]} at [${k}]`,
        `Merged value ${arr[k]} into position ${k}.`,
        arr,
        { swapped: [k] },
      );
      k += 1;
    }

    while (i < leftPart.length) {
      arr[k] = leftPart[i];
      pushStep(steps, 'update', `Copy ${arr[k]} at [${k}]`, `Copying remaining left half item.`, arr, {
        swapped: [k],
      });
      i += 1;
      k += 1;
    }

    while (j < rightPart.length) {
      arr[k] = rightPart[j];
      pushStep(steps, 'update', `Copy ${arr[k]} at [${k}]`, `Copying remaining right half item.`, arr, {
        swapped: [k],
      });
      j += 1;
      k += 1;
    }
  };

  sortRange(0, n - 1);
  pushStep(
    steps,
    'done',
    'Array Sorted',
    `Result: [${arr.join(', ')}].`,
    arr,
    { sorted: makeAllIndices(n) },
  );
  return {
    operation: 'Merge Sort',
    summary: `Sorted ${n} item(s) → [${arr.join(', ')}].`,
    steps,
  };
}

export function runQuickSort(input: number[]): DsaTrace {
  const arr = [...input];
  const n = arr.length;
  const steps: DsaStep[] = [];
  const fixed = new Set<number>();

  pushStep(steps, 'init', 'Start Quick Sort', `Partitioning ${n} item(s) with Lomuto scheme.`, arr);

  const partition = (low: number, high: number): number => {
    const pivotVal = arr[high];
    pushStep(
      steps,
      'pivot',
      `Choose pivot ${pivotVal}`,
      `Selected arr[${high}] = ${pivotVal} as pivot for slice [${low}..${high}].`,
      arr,
      { pivot: high, sorted: [...fixed] },
    );

    let i = low - 1;
    for (let j = low; j < high; j += 1) {
      pushStep(
        steps,
        'compare',
        `Compare ${arr[j]} ≤ ${pivotVal}?`,
        `Checking index ${j} against pivot ${pivotVal}.`,
        arr,
        { compare: [j], pivot: high, sorted: [...fixed] },
      );
      if (arr[j] <= pivotVal) {
        i += 1;
        if (i !== j) {
          const tmp = arr[i];
          arr[i] = arr[j];
          arr[j] = tmp;
          pushStep(
            steps,
            'swap',
            `Swap [${i}] ↔ [${j}]`,
            `Moved ${arr[i]} into the ≤ pivot partition.`,
            arr,
            { swapped: [i, j], pivot: high, sorted: [...fixed] },
          );
        }
      }
    }

    const pivotFinal = i + 1;
    if (pivotFinal !== high) {
      const tmp = arr[pivotFinal];
      arr[pivotFinal] = arr[high];
      arr[high] = tmp;
      pushStep(
        steps,
        'swap',
        `Place pivot at [${pivotFinal}]`,
        `Pivot ${pivotVal} is now at its final sorted index ${pivotFinal}.`,
        arr,
        { swapped: [pivotFinal, high], sorted: [...fixed] },
      );
    }
    fixed.add(pivotFinal);
    return pivotFinal;
  };

  const quickRec = (low: number, high: number): void => {
    if (low >= high) {
      if (low === high) {
        fixed.add(low);
      }
      return;
    }
    const p = partition(low, high);
    quickRec(low, p - 1);
    quickRec(p + 1, high);
  };

  quickRec(0, n - 1);
  pushStep(
    steps,
    'done',
    'Array Sorted',
    `Result: [${arr.join(', ')}].`,
    arr,
    { sorted: makeAllIndices(n) },
  );
  return {
    operation: 'Quick Sort',
    summary: `Sorted ${n} item(s) → [${arr.join(', ')}].`,
    steps,
  };
}
