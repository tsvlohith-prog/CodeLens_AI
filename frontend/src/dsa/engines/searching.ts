import type { DsaStep, DsaTrace } from '../types.ts';

export function runLinearSearch(input: number[], target: number): DsaTrace {
  if (input.length === 0) {
    return {
      operation: `Linear Search(${target})`,
      summary: 'Cannot search an empty array.',
      steps: [],
      error: 'Array is empty.',
    };
  }
  const steps: DsaStep[] = [];
  for (let i = 0; i < input.length; i += 1) {
    const matched = input[i] === target;
    steps.push({
      index: steps.length,
      action: matched ? 'found' : 'compare',
      title: matched ? `Found ${target} at [${i}]` : `Check index ${i}`,
      explanation: matched
        ? `arr[${i}] equals target ${target}. Search complete.`
        : `arr[${i}] = ${input[i]} ≠ ${target}; moving to next index.`,
      scene: {
        kind: 'array',
        values: [...input],
        activeIndices: [i],
        compareIndices: matched ? [] : [i],
        swappedIndices: [],
        sortedIndices: [],
        foundIndex: matched ? i : null,
        pivotIndex: null,
      },
    });
    if (matched) {
      return {
        operation: `Linear Search(${target})`,
        summary: `Found ${target} at index ${i} (${i + 1} comparison(s)).`,
        steps,
      };
    }
  }

  steps.push({
    index: steps.length,
    action: 'not_found',
    title: `${target} not found`,
    explanation: `Scanned all ${input.length} elements without matching ${target}.`,
    scene: {
      kind: 'array',
      values: [...input],
      activeIndices: [],
      compareIndices: [],
      swappedIndices: [],
      sortedIndices: [],
      foundIndex: null,
      pivotIndex: null,
    },
  });
  return {
    operation: `Linear Search(${target})`,
    summary: `${target} was not found.`,
    steps,
  };
}

export function isSortedAscending(input: number[]): boolean {
  for (let i = 1; i < input.length; i += 1) {
    if (input[i] < input[i - 1]) {
      return false;
    }
  }
  return true;
}

export function runBinarySearch(input: number[], target: number): DsaTrace {
  if (input.length === 0) {
    return {
      operation: `Binary Search(${target})`,
      summary: 'Cannot search an empty array.',
      steps: [],
      error: 'Array is empty.',
    };
  }
  if (!isSortedAscending(input)) {
    return {
      operation: `Binary Search(${target})`,
      summary: 'Binary Search requires ascending sorted input.',
      steps: [],
      error:
        'Input array must be sorted ascending for Binary Search. Click "Sort & Run" first or enter sorted values.',
    };
  }

  const steps: DsaStep[] = [];
  let low = 0;
  let high = input.length - 1;
  let comparisons = 0;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    comparisons += 1;
    const matched = input[mid] === target;
    steps.push({
      index: steps.length,
      action: matched ? 'found' : 'compare',
      title: matched
        ? `Found ${target} at [${mid}]`
        : `Check mid=${mid} (${input[mid]})`,
      explanation: matched
        ? `arr[${mid}] equals target ${target}.`
        : target < input[mid]
          ? `${target} < ${input[mid]} → discard right half [${mid}..${high}].`
          : `${target} > ${input[mid]} → discard left half [${low}..${mid}].`,
      scene: {
        kind: 'array',
        values: [...input],
        activeIndices: [mid],
        compareIndices: matched ? [] : [low, high],
        swappedIndices: [],
        sortedIndices: [],
        foundIndex: matched ? mid : null,
        pivotIndex: null,
        range: { low, mid, high },
      },
    });
    if (matched) {
      return {
        operation: `Binary Search(${target})`,
        summary: `Found ${target} at index ${mid} (${comparisons} comparison(s)).`,
        steps,
      };
    }
    if (target < input[mid]) {
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  steps.push({
    index: steps.length,
    action: 'not_found',
    title: `${target} not found`,
    explanation: `Search window collapsed (low=${low} > high=${high}).`,
    scene: {
      kind: 'array',
      values: [...input],
      activeIndices: [],
      compareIndices: [],
      swappedIndices: [],
      sortedIndices: [],
      foundIndex: null,
      pivotIndex: null,
    },
  });
  return {
    operation: `Binary Search(${target})`,
    summary: `${target} was not found (${comparisons} comparison(s)).`,
    steps,
  };
}
