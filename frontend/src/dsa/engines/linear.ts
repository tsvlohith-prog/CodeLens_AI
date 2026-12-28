import type {
  DsaAction,
  DsaStep,
  DsaTrace,
  LinkedListNodeData,
} from '../types.ts';

let nodeSeq = 1;
export function nextLinearNodeId(prefix: string): string {
  const id = `${prefix}-${nodeSeq}`;
  nodeSeq += 1;
  return id;
}

function makeErrorTrace(operation: string, message: string): DsaTrace {
  return {
    operation,
    summary: message,
    steps: [],
    error: message,
  };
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

/* ---- Arrays ---- */

export const DEFAULT_ARRAY = [12, 24, 7, 35, 19];
const MAX_ARRAY_SIZE = 12;

export function arrayInsert(
  current: number[],
  value: number,
  index: number,
): { next: number[]; trace: DsaTrace } {
  if (current.length >= MAX_ARRAY_SIZE) {
    return {
      next: current,
      trace: makeErrorTrace(
        'Array Insert',
        `Array is capped at ${MAX_ARRAY_SIZE} items to keep the SVG readable.`,
      ),
    };
  }
  if (index < 0 || index > current.length) {
    return {
      next: current,
      trace: makeErrorTrace(
        'Array Insert',
        `Index ${index} is out of bounds (valid: 0 to ${current.length}).`,
      ),
    };
  }

  const steps: DsaStep[] = [];
  const arr = [...current];
  pushStep(
    steps,
    'init',
    'Start Insert',
    `Preparing to insert ${value} at index ${index}.`,
    {
      kind: 'array',
      values: [...arr],
      activeIndices: [],
      compareIndices: [],
      swappedIndices: [],
      sortedIndices: [],
      foundIndex: null,
      pivotIndex: null,
    },
  );

  arr.push(0);
  for (let i = arr.length - 1; i > index; i -= 1) {
    arr[i] = arr[i - 1];
    pushStep(
      steps,
      'swap',
      `Shift index ${i - 1} → ${i}`,
      `Shifted ${arr[i]} right by one slot to make room at index ${index}.`,
      {
        kind: 'array',
        values: [...arr],
        activeIndices: [i - 1],
        compareIndices: [],
        swappedIndices: [i],
        sortedIndices: [],
        foundIndex: null,
        pivotIndex: null,
      },
    );
  }

  arr[index] = value;
  pushStep(
    steps,
    'insert',
    `Inserted ${value}`,
    `Placed ${value} into slot ${index}. New length is ${arr.length}.`,
    {
      kind: 'array',
      values: [...arr],
      activeIndices: [],
      compareIndices: [],
      swappedIndices: [],
      sortedIndices: [],
      foundIndex: index,
      pivotIndex: null,
    },
  );

  return {
    next: arr,
    trace: {
      operation: `Insert ${value} @ [${index}]`,
      summary: `Inserted ${value} at index ${index} (shifted ${current.length - index} element(s)).`,
      steps,
    },
  };
}

export function arrayDelete(
  current: number[],
  index: number,
): { next: number[]; trace: DsaTrace } {
  if (current.length === 0) {
    return {
      next: current,
      trace: makeErrorTrace('Array Delete', 'Cannot delete from an empty array.'),
    };
  }
  if (index < 0 || index >= current.length) {
    return {
      next: current,
      trace: makeErrorTrace(
        'Array Delete',
        `Index ${index} is out of bounds (valid: 0 to ${current.length - 1}).`,
      ),
    };
  }

  const steps: DsaStep[] = [];
  const arr = [...current];
  const removed = arr[index];

  pushStep(
    steps,
    'delete',
    `Target slot ${index}`,
    `Removing value ${removed} at index ${index}.`,
    {
      kind: 'array',
      values: [...arr],
      activeIndices: [index],
      compareIndices: [],
      swappedIndices: [],
      sortedIndices: [],
      foundIndex: null,
      pivotIndex: null,
    },
  );

  for (let i = index; i < arr.length - 1; i += 1) {
    arr[i] = arr[i + 1];
    pushStep(
      steps,
      'swap',
      `Shift index ${i + 1} → ${i}`,
      `Moved ${arr[i]} left to close the gap.`,
      {
        kind: 'array',
        values: [...arr],
        activeIndices: [i],
        compareIndices: [],
        swappedIndices: [i + 1],
        sortedIndices: [],
        foundIndex: null,
        pivotIndex: null,
      },
    );
  }

  arr.pop();
  pushStep(
    steps,
    'done',
    `Deleted ${removed}`,
    `Removed ${removed}. Array now has ${arr.length} item(s).`,
    {
      kind: 'array',
      values: [...arr],
      activeIndices: [],
      compareIndices: [],
      swappedIndices: [],
      sortedIndices: [],
      foundIndex: null,
      pivotIndex: null,
    },
  );

  return {
    next: arr,
    trace: {
      operation: `Delete @ [${index}]`,
      summary: `Removed ${removed} from index ${index}.`,
      steps,
    },
  };
}

export function arrayUpdate(
  current: number[],
  index: number,
  value: number,
): { next: number[]; trace: DsaTrace } {
  if (current.length === 0) {
    return {
      next: current,
      trace: makeErrorTrace('Array Update', 'Array is empty.'),
    };
  }
  if (index < 0 || index >= current.length) {
    return {
      next: current,
      trace: makeErrorTrace(
        'Array Update',
        `Index ${index} is out of bounds (valid: 0 to ${current.length - 1}).`,
      ),
    };
  }

  const arr = [...current];
  const prev = arr[index];
  const steps: DsaStep[] = [];
  pushStep(
    steps,
    'init',
    `Access index ${index}`,
    `O(1) direct lookup at index ${index} (current value: ${prev}).`,
    {
      kind: 'array',
      values: [...arr],
      activeIndices: [index],
      compareIndices: [],
      swappedIndices: [],
      sortedIndices: [],
      foundIndex: null,
      pivotIndex: null,
    },
  );
  arr[index] = value;
  pushStep(
    steps,
    'update',
    `Updated [${index}]`,
    `Replaced ${prev} with ${value} at index ${index}.`,
    {
      kind: 'array',
      values: [...arr],
      activeIndices: [],
      compareIndices: [],
      swappedIndices: [],
      sortedIndices: [],
      foundIndex: index,
      pivotIndex: null,
    },
  );

  return {
    next: arr,
    trace: {
      operation: `Update [${index}] = ${value}`,
      summary: `Changed slot ${index} from ${prev} to ${value} in O(1).`,
      steps,
    },
  };
}

/* ---- Singly & Doubly Linked Lists ---- */

export function createInitialList(prefix: string): LinkedListNodeData[] {
  return [10, 20, 30].map((value) => ({ id: nextLinearNodeId(prefix), value }));
}

const MAX_LIST_SIZE = 8;

export function listInsertHead(
  variant: 'singly' | 'doubly',
  current: LinkedListNodeData[],
  value: number,
): { next: LinkedListNodeData[]; trace: DsaTrace } {
  if (current.length >= MAX_LIST_SIZE) {
    return {
      next: current,
      trace: makeErrorTrace(
        'Insert Head',
        `List is capped at ${MAX_LIST_SIZE} nodes to keep links clear.`,
      ),
    };
  }
  const steps: DsaStep[] = [];
  const newNode: LinkedListNodeData = {
    id: nextLinearNodeId(variant === 'singly' ? 'sll' : 'dll'),
    value,
  };
  pushStep(
    steps,
    'init',
    'Create node',
    `Allocated new node with value ${value}.`,
    {
      kind: 'linked_list',
      variant,
      nodes: current.map((n) => ({ ...n })),
      activeIds: current[0] ? [current[0].id] : [],
      foundId: null,
    },
  );

  const next = [newNode, ...current];
  pushStep(
    steps,
    'insert',
    'Link at HEAD',
    variant === 'doubly'
      ? `Set new.next → old HEAD, old HEAD.prev → new, and moved HEAD to ${value}.`
      : `Set new.next → old HEAD and moved HEAD to ${value}.`,
    {
      kind: 'linked_list',
      variant,
      nodes: next.map((n) => ({ ...n })),
      activeIds: [newNode.id],
      foundId: newNode.id,
    },
  );

  return {
    next,
    trace: {
      operation: `Insert Head (${value})`,
      summary: `Inserted ${value} at HEAD in O(1).`,
      steps,
    },
  };
}

export function listInsertTail(
  variant: 'singly' | 'doubly',
  current: LinkedListNodeData[],
  value: number,
): { next: LinkedListNodeData[]; trace: DsaTrace } {
  if (current.length >= MAX_LIST_SIZE) {
    return {
      next: current,
      trace: makeErrorTrace(
        'Insert Tail',
        `List is capped at ${MAX_LIST_SIZE} nodes to keep links clear.`,
      ),
    };
  }
  const steps: DsaStep[] = [];
  const newNode: LinkedListNodeData = {
    id: nextLinearNodeId(variant === 'singly' ? 'sll' : 'dll'),
    value,
  };

  if (variant === 'singly') {
    for (const node of current) {
      pushStep(
        steps,
        'visit',
        `Walk node ${node.value}`,
        `Following next pointers to reach the tail (currently at ${node.value}).`,
        {
          kind: 'linked_list',
          variant,
          nodes: current.map((n) => ({ ...n })),
          activeIds: [node.id],
          foundId: null,
        },
      );
    }
  } else if (current.length > 0) {
    pushStep(
      steps,
      'visit',
      'Jump to TAIL',
      `Using the TAIL pointer directly at node ${current[current.length - 1].value}.`,
      {
        kind: 'linked_list',
        variant,
        nodes: current.map((n) => ({ ...n })),
        activeIds: [current[current.length - 1].id],
        foundId: null,
      },
    );
  }

  const next = [...current, newNode];
  pushStep(
    steps,
    'insert',
    `Appended ${value}`,
    variant === 'doubly'
      ? `Linked old TAIL.next → ${value} and new.prev → old TAIL.`
      : `Linked last node's next pointer to ${value}.`,
    {
      kind: 'linked_list',
      variant,
      nodes: next.map((n) => ({ ...n })),
      activeIds: [newNode.id],
      foundId: newNode.id,
    },
  );

  return {
    next,
    trace: {
      operation: `Insert Tail (${value})`,
      summary: `Appended ${value} at TAIL.`,
      steps,
    },
  };
}

export function listSearch(
  variant: 'singly' | 'doubly',
  current: LinkedListNodeData[],
  target: number,
): DsaTrace {
  if (current.length === 0) {
    return makeErrorTrace('Search', 'List is empty — nothing to search.');
  }
  const steps: DsaStep[] = [];
  for (const node of current) {
    const matched = node.value === target;
    pushStep(
      steps,
      matched ? 'found' : 'compare',
      matched ? `Found ${target}` : `Check ${node.value}`,
      matched
        ? `Node value ${node.value} matches target ${target}.`
        : `${node.value} ≠ ${target}; moving to next node.`,
      {
        kind: 'linked_list',
        variant,
        nodes: current.map((n) => ({ ...n })),
        activeIds: [node.id],
        foundId: matched ? node.id : null,
      },
    );
    if (matched) {
      return {
        operation: `Search ${target}`,
        summary: `Found ${target} in the list.`,
        steps,
      };
    }
  }

  pushStep(
    steps,
    'not_found',
    `${target} not found`,
    `Reached NULL after checking all ${current.length} node(s).`,
    {
      kind: 'linked_list',
      variant,
      nodes: current.map((n) => ({ ...n })),
      activeIds: [],
      foundId: null,
    },
  );
  return {
    operation: `Search ${target}`,
    summary: `${target} was not found.`,
    steps,
  };
}

export function listDeleteValue(
  variant: 'singly' | 'doubly',
  current: LinkedListNodeData[],
  target: number,
): { next: LinkedListNodeData[]; trace: DsaTrace } {
  if (current.length === 0) {
    return {
      next: current,
      trace: makeErrorTrace('Delete', 'Cannot delete from an empty list.'),
    };
  }
  const steps: DsaStep[] = [];
  let foundIndex = -1;
  for (let i = 0; i < current.length; i += 1) {
    const node = current[i];
    const matched = node.value === target;
    pushStep(
      steps,
      matched ? 'delete' : 'compare',
      matched ? `Match ${target}` : `Check ${node.value}`,
      matched
        ? variant === 'doubly'
          ? `Relinking prev and next pointers around ${target}.`
          : `Updating predecessor's next pointer to skip ${target}.`
        : `${node.value} ≠ ${target}; advancing forward.`,
      {
        kind: 'linked_list',
        variant,
        nodes: current.map((n) => ({ ...n })),
        activeIds: [node.id],
        foundId: null,
      },
    );
    if (matched) {
      foundIndex = i;
      break;
    }
  }

  if (foundIndex < 0) {
    pushStep(
      steps,
      'not_found',
      `${target} not found`,
      `Value ${target} does not exist in the list.`,
      {
        kind: 'linked_list',
        variant,
        nodes: current.map((n) => ({ ...n })),
        activeIds: [],
        foundId: null,
      },
    );
    return {
      next: current,
      trace: {
        operation: `Delete ${target}`,
        summary: `${target} not found — list unchanged.`,
        steps,
      },
    };
  }

  const next = current.filter((_, idx) => idx !== foundIndex);
  pushStep(
    steps,
    'done',
    `Deleted ${target}`,
    `Removed node ${target}. Remaining nodes: ${next.length}.`,
    {
      kind: 'linked_list',
      variant,
      nodes: next.map((n) => ({ ...n })),
      activeIds: [],
      foundId: null,
    },
  );

  return {
    next,
    trace: {
      operation: `Delete ${target}`,
      summary: `Deleted ${target}.`,
      steps,
    },
  };
}

/* ---- Stack & Queue ---- */

const MAX_SQ_SIZE = 10;

export function stackPush(
  current: number[],
  value: number,
): { next: number[]; trace: DsaTrace } {
  if (current.length >= MAX_SQ_SIZE) {
    return {
      next: current,
      trace: makeErrorTrace('Push', `Stack is capped at ${MAX_SQ_SIZE} items.`),
    };
  }
  const steps: DsaStep[] = [];
  pushStep(
    steps,
    'init',
    'Prepare Push',
    `Adding ${value} to the top of the LIFO stack.`,
    {
      kind: 'stack_queue',
      variant: 'stack',
      values: [...current],
      activeIndex: current.length > 0 ? current.length - 1 : null,
    },
  );
  const next = [...current, value];
  pushStep(
    steps,
    'insert',
    `Pushed ${value}`,
    `${value} is now at TOP (size: ${next.length}).`,
    {
      kind: 'stack_queue',
      variant: 'stack',
      values: [...next],
      activeIndex: next.length - 1,
    },
  );
  return {
    next,
    trace: {
      operation: `Push(${value})`,
      summary: `Pushed ${value} onto the stack.`,
      steps,
    },
  };
}

export function stackPop(current: number[]): { next: number[]; trace: DsaTrace } {
  if (current.length === 0) {
    return {
      next: current,
      trace: makeErrorTrace('Pop', 'Stack underflow: cannot pop from an empty stack.'),
    };
  }
  const popped = current[current.length - 1];
  const steps: DsaStep[] = [];
  pushStep(
    steps,
    'delete',
    `Pop TOP (${popped})`,
    `Removing the most recently pushed value: ${popped}.`,
    {
      kind: 'stack_queue',
      variant: 'stack',
      values: [...current],
      activeIndex: current.length - 1,
    },
  );
  const next = current.slice(0, -1);
  pushStep(
    steps,
    'done',
    `Popped ${popped}`,
    `Returned ${popped}. Remaining items: ${next.length}.`,
    {
      kind: 'stack_queue',
      variant: 'stack',
      values: [...next],
      activeIndex: next.length > 0 ? next.length - 1 : null,
    },
  );
  return {
    next,
    trace: {
      operation: `Pop() → ${popped}`,
      summary: `Popped ${popped} from TOP.`,
      steps,
    },
  };
}

export function queueEnqueue(
  current: number[],
  value: number,
): { next: number[]; trace: DsaTrace } {
  if (current.length >= MAX_SQ_SIZE) {
    return {
      next: current,
      trace: makeErrorTrace('Enqueue', `Queue is capped at ${MAX_SQ_SIZE} items.`),
    };
  }
  const steps: DsaStep[] = [];
  pushStep(
    steps,
    'init',
    'Prepare Enqueue',
    `Appending ${value} at the REAR of the FIFO queue.`,
    {
      kind: 'stack_queue',
      variant: 'queue',
      values: [...current],
      activeIndex: current.length > 0 ? current.length - 1 : null,
    },
  );
  const next = [...current, value];
  pushStep(
    steps,
    'enqueue',
    `Enqueued ${value}`,
    `${value} joined the rear (size: ${next.length}).`,
    {
      kind: 'stack_queue',
      variant: 'queue',
      values: [...next],
      activeIndex: next.length - 1,
    },
  );
  return {
    next,
    trace: {
      operation: `Enqueue(${value})`,
      summary: `Enqueued ${value} at REAR.`,
      steps,
    },
  };
}

export function queueDequeue(
  current: number[],
): { next: number[]; trace: DsaTrace } {
  if (current.length === 0) {
    return {
      next: current,
      trace: makeErrorTrace(
        'Dequeue',
        'Queue underflow: cannot dequeue from an empty queue.',
      ),
    };
  }
  const removed = current[0];
  const steps: DsaStep[] = [];
  pushStep(
    steps,
    'dequeue',
    `Dequeue FRONT (${removed})`,
    `Removing the oldest queued value: ${removed}.`,
    {
      kind: 'stack_queue',
      variant: 'queue',
      values: [...current],
      activeIndex: 0,
    },
  );
  const next = current.slice(1);
  pushStep(
    steps,
    'done',
    `Dequeued ${removed}`,
    `Served ${removed}. Remaining items: ${next.length}.`,
    {
      kind: 'stack_queue',
      variant: 'queue',
      values: [...next],
      activeIndex: next.length > 0 ? 0 : null,
    },
  );
  return {
    next,
    trace: {
      operation: `Dequeue() → ${removed}`,
      summary: `Dequeued ${removed} from FRONT.`,
      steps,
    },
  };
}

export function stackQueuePeek(
  variant: 'stack' | 'queue',
  current: number[],
): DsaTrace {
  if (current.length === 0) {
    return makeErrorTrace('Peek', `${variant === 'stack' ? 'Stack' : 'Queue'} is empty.`);
  }
  const idx = variant === 'stack' ? current.length - 1 : 0;
  const val = current[idx];
  return {
    operation: `Peek() → ${val}`,
    summary: `Next value out is ${val}.`,
    steps: [
      {
        index: 0,
        action: 'found',
        title: `Peek: ${val}`,
        explanation:
          variant === 'stack'
            ? `TOP element is ${val} (unchanged).`
            : `FRONT element is ${val} (unchanged).`,
        scene: {
          kind: 'stack_queue',
          variant,
          values: [...current],
          activeIndex: idx,
        },
      },
    ],
  };
}
