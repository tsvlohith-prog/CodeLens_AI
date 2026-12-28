import type {
  BinaryTreeNode,
  BTreeNodeData,
  DsaAction,
  DsaStep,
  DsaTrace,
} from '../types.ts';

let treeNodeSeq = 1;
function nextTreeId(prefix: string): string {
  const id = `${prefix}-${treeNodeSeq}`;
  treeNodeSeq += 1;
  return id;
}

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

/* ---- Binary Tree Helpers ---- */

export function cloneBinaryTree(
  node: BinaryTreeNode | null,
): BinaryTreeNode | null {
  if (!node) {
    return null;
  }
  return {
    id: node.id,
    value: node.value,
    height: node.height,
    balance: node.balance,
    left: cloneBinaryTree(node.left),
    right: cloneBinaryTree(node.right),
  };
}

function heightOf(node: BinaryTreeNode | null): number {
  return node?.height ?? 0;
}

function updateHeightAndBalance(node: BinaryTreeNode): void {
  const lh = heightOf(node.left);
  const rh = heightOf(node.right);
  node.height = 1 + Math.max(lh, rh);
  node.balance = lh - rh;
}

function countBinaryNodes(node: BinaryTreeNode | null): number {
  if (!node) {
    return 0;
  }
  return 1 + countBinaryNodes(node.left) + countBinaryNodes(node.right);
}

export function validateBstInvariants(
  root: BinaryTreeNode | null,
  min = -Infinity,
  max = Infinity,
): boolean {
  if (!root) {
    return true;
  }
  if (root.value <= min || root.value >= max) {
    return false;
  }
  return (
    validateBstInvariants(root.left, min, root.value) &&
    validateBstInvariants(root.right, root.value, max)
  );
}

export function validateAvlInvariants(root: BinaryTreeNode | null): boolean {
  if (!validateBstInvariants(root)) {
    return false;
  }
  const check = (node: BinaryTreeNode | null): { ok: boolean; h: number } => {
    if (!node) {
      return { ok: true, h: 0 };
    }
    const left = check(node.left);
    const right = check(node.right);
    const expectedH = 1 + Math.max(left.h, right.h);
    const bf = left.h - right.h;
    const ok =
      left.ok &&
      right.ok &&
      Math.abs(bf) <= 1 &&
      (node.height === undefined || node.height === expectedH);
    return { ok, h: expectedH };
  };
  return check(root).ok;
}

/* ---- Plain BST ---- */

function findMinNode(node: BinaryTreeNode): BinaryTreeNode {
  let curr = node;
  while (curr.left) {
    curr = curr.left;
  }
  return curr;
}

export function bstInsert(
  current: BinaryTreeNode | null,
  value: number,
): { next: BinaryTreeNode | null; trace: DsaTrace } {
  if (countBinaryNodes(current) >= 15) {
    return {
      next: current,
      trace: makeErrorTrace('BST Insert', 'Tree is capped at 15 nodes for clarity.'),
    };
  }
  const root = cloneBinaryTree(current);
  const steps: DsaStep[] = [];
  let inserted = false;

  const insertRec = (node: BinaryTreeNode | null): BinaryTreeNode => {
    if (!node) {
      const created: BinaryTreeNode = {
        id: nextTreeId('bst'),
        value,
        left: null,
        right: null,
      };
      inserted = true;
      return created;
    }
    pushStep(
      steps,
      'compare',
      `Compare ${value} vs ${node.value}`,
      value === node.value
        ? `${value} already exists in this BST (duplicates skipped).`
        : value < node.value
          ? `${value} < ${node.value}, so descend to the left subtree.`
          : `${value} > ${node.value}, so descend to the right subtree.`,
      {
        kind: 'binary_tree',
        variant: 'bst',
        root: cloneBinaryTree(root),
        activeIds: [node.id],
        compareIds: [node.id],
        rotateIds: [],
        foundId: value === node.value ? node.id : null,
      },
    );
    if (value < node.value) {
      node.left = insertRec(node.left);
    } else if (value > node.value) {
      node.right = insertRec(node.right);
    }
    return node;
  };

  const next = insertRec(root);
  pushStep(
    steps,
    inserted ? 'insert' : 'found',
    inserted ? `Inserted ${value}` : `${value} already present`,
    inserted
      ? `Placed ${value} as a new leaf maintaining left < parent < right.`
      : `BST keeps unique keys; no new node was added.`,
    {
      kind: 'binary_tree',
      variant: 'bst',
      root: cloneBinaryTree(next),
      activeIds: [],
      compareIds: [],
      rotateIds: [],
      foundId: null,
    },
  );

  return {
    next,
    trace: {
      operation: `BST Insert(${value})`,
      summary: inserted ? `Inserted ${value}.` : `${value} already in BST.`,
      steps,
    },
  };
}

export function bstSearch(
  variant: 'bst' | 'avl',
  current: BinaryTreeNode | null,
  target: number,
): DsaTrace {
  if (!current) {
    return makeErrorTrace('Search', 'Tree is empty.');
  }
  const steps: DsaStep[] = [];
  let node: BinaryTreeNode | null = current;
  while (node) {
    const matched = node.value === target;
    pushStep(
      steps,
      matched ? 'found' : 'compare',
      matched ? `Found ${target}` : `Check ${node.value}`,
      matched
        ? `Matched ${target}!`
        : target < node.value
          ? `${target} < ${node.value} → go left.`
          : `${target} > ${node.value} → go right.`,
      {
        kind: 'binary_tree',
        variant,
        root: cloneBinaryTree(current),
        activeIds: [node.id],
        compareIds: [node.id],
        rotateIds: [],
        foundId: matched ? node.id : null,
      },
    );
    if (matched) {
      return {
        operation: `Search ${target}`,
        summary: `Found ${target}.`,
        steps,
      };
    }
    node = target < node.value ? node.left : node.right;
  }

  pushStep(
    steps,
    'not_found',
    `${target} not found`,
    `Reached NULL without finding ${target}.`,
    {
      kind: 'binary_tree',
      variant,
      root: cloneBinaryTree(current),
      activeIds: [],
      compareIds: [],
      rotateIds: [],
      foundId: null,
    },
  );
  return {
    operation: `Search ${target}`,
    summary: `${target} not in tree.`,
    steps,
  };
}

export function bstDelete(
  current: BinaryTreeNode | null,
  target: number,
): { next: BinaryTreeNode | null; trace: DsaTrace } {
  if (!current) {
    return {
      next: null,
      trace: makeErrorTrace('BST Delete', 'Tree is empty.'),
    };
  }
  const root = cloneBinaryTree(current);
  const steps: DsaStep[] = [];
  let deleted = false;

  const delRec = (node: BinaryTreeNode | null): BinaryTreeNode | null => {
    if (!node) {
      return null;
    }
    pushStep(
      steps,
      'compare',
      `Visit ${node.value}`,
      target === node.value
        ? `Located ${target} for deletion.`
        : target < node.value
          ? `${target} < ${node.value} → search left.`
          : `${target} > ${node.value} → search right.`,
      {
        kind: 'binary_tree',
        variant: 'bst',
        root: cloneBinaryTree(root),
        activeIds: [node.id],
        compareIds: [],
        rotateIds: [],
        foundId: null,
      },
    );

    if (target < node.value) {
      node.left = delRec(node.left);
      return node;
    }
    if (target > node.value) {
      node.right = delRec(node.right);
      return node;
    }

    deleted = true;
    if (!node.left) {
      return node.right;
    }
    if (!node.right) {
      return node.left;
    }
    const successor = findMinNode(node.right);
    pushStep(
      steps,
      'update',
      `Replace with successor ${successor.value}`,
      `Node ${node.value} has two children, so copy inorder successor ${successor.value} and delete duplicate.`,
      {
        kind: 'binary_tree',
        variant: 'bst',
        root: cloneBinaryTree(root),
        activeIds: [node.id, successor.id],
        compareIds: [],
        rotateIds: [],
        foundId: null,
      },
    );
    node.value = successor.value;
    node.right = deleteExact(node.right, successor.value);
    return node;
  };

  const deleteExact = (
    node: BinaryTreeNode | null,
    val: number,
  ): BinaryTreeNode | null => {
    if (!node) {
      return null;
    }
    if (val < node.value) {
      node.left = deleteExact(node.left, val);
    } else if (val > node.value) {
      node.right = deleteExact(node.right, val);
    } else {
      return node.right;
    }
    return node;
  };

  const next = delRec(root);
  pushStep(
    steps,
    deleted ? 'delete' : 'not_found',
    deleted ? `Deleted ${target}` : `${target} not found`,
    deleted
      ? `Removed ${target} while keeping BST order valid.`
      : `Value ${target} was not in the tree.`,
    {
      kind: 'binary_tree',
      variant: 'bst',
      root: cloneBinaryTree(next),
      activeIds: [],
      compareIds: [],
      rotateIds: [],
      foundId: null,
    },
  );

  return {
    next,
    trace: {
      operation: `BST Delete(${target})`,
      summary: deleted ? `Deleted ${target}.` : `${target} not found.`,
      steps,
    },
  };
}

/* ---- AVL Tree (LL, RR, LR, RL rotations) ---- */

function rotateRight(y: BinaryTreeNode): BinaryTreeNode {
  const x = y.left as BinaryTreeNode;
  const t2 = x.right;
  x.right = y;
  y.left = t2;
  updateHeightAndBalance(y);
  updateHeightAndBalance(x);
  return x;
}

function rotateLeft(x: BinaryTreeNode): BinaryTreeNode {
  const y = x.right as BinaryTreeNode;
  const t2 = y.left;
  y.left = x;
  x.right = t2;
  updateHeightAndBalance(x);
  updateHeightAndBalance(y);
  return y;
}

function rebalanceAvlNode(
  node: BinaryTreeNode,
  rotations: string[],
  steps: DsaStep[],
  getFullRoot: () => BinaryTreeNode | null,
): BinaryTreeNode {
  updateHeightAndBalance(node);
  const bf = node.balance ?? 0;

  if (bf > 1) {
    const leftBf = node.left?.balance ?? 0;
    if (leftBf >= 0) {
      rotations.push(`LL @ ${node.value}`);
      pushStep(
        steps,
        'rotate',
        `LL Rotation @ ${node.value}`,
        `Node ${node.value} is left-heavy (bf=+${bf}) with left child bf=${leftBf}. Performing single Right Rotation.`,
        {
          kind: 'binary_tree',
          variant: 'avl',
          root: cloneBinaryTree(getFullRoot()),
          activeIds: [],
          compareIds: [],
          rotateIds: [node.id, node.left?.id ?? ''],
          foundId: null,
        },
      );
      return rotateRight(node);
    }
    rotations.push(`LR @ ${node.value}`);
    pushStep(
      steps,
      'rotate',
      `LR Rotation @ ${node.value}`,
      `Node ${node.value} is left-heavy (bf=+${bf}) and left child ${node.left?.value} is right-heavy (bf=${leftBf}). Performing Left Rotation then Right Rotation.`,
      {
        kind: 'binary_tree',
        variant: 'avl',
        root: cloneBinaryTree(getFullRoot()),
        activeIds: [],
        compareIds: [],
        rotateIds: [node.id, node.left?.id ?? ''],
        foundId: null,
      },
    );
    node.left = rotateLeft(node.left as BinaryTreeNode);
    return rotateRight(node);
  }

  if (bf < -1) {
    const rightBf = node.right?.balance ?? 0;
    if (rightBf <= 0) {
      rotations.push(`RR @ ${node.value}`);
      pushStep(
        steps,
        'rotate',
        `RR Rotation @ ${node.value}`,
        `Node ${node.value} is right-heavy (bf=${bf}) with right child bf=${rightBf}. Performing single Left Rotation.`,
        {
          kind: 'binary_tree',
          variant: 'avl',
          root: cloneBinaryTree(getFullRoot()),
          activeIds: [],
          compareIds: [],
          rotateIds: [node.id, node.right?.id ?? ''],
          foundId: null,
        },
      );
      return rotateLeft(node);
    }
    rotations.push(`RL @ ${node.value}`);
    pushStep(
      steps,
      'rotate',
      `RL Rotation @ ${node.value}`,
      `Node ${node.value} is right-heavy (bf=${bf}) and right child ${node.right?.value} is left-heavy (bf=+${rightBf}). Performing Right Rotation then Left Rotation.`,
      {
        kind: 'binary_tree',
        variant: 'avl',
        root: cloneBinaryTree(getFullRoot()),
        activeIds: [],
        compareIds: [],
        rotateIds: [node.id, node.right?.id ?? ''],
        foundId: null,
      },
    );
    node.right = rotateRight(node.right as BinaryTreeNode);
    return rotateLeft(node);
  }

  return node;
}

export function avlInsert(
  current: BinaryTreeNode | null,
  value: number,
): { next: BinaryTreeNode | null; trace: DsaTrace; rotations: string[] } {
  if (countBinaryNodes(current) >= 15) {
    return {
      next: current,
      rotations: [],
      trace: makeErrorTrace('AVL Insert', 'AVL tree is capped at 15 nodes.'),
    };
  }
  let rootRef = cloneBinaryTree(current);
  const steps: DsaStep[] = [];
  const rotations: string[] = [];
  let inserted = false;

  const ins = (node: BinaryTreeNode | null): BinaryTreeNode => {
    if (!node) {
      inserted = true;
      return {
        id: nextTreeId('avl'),
        value,
        height: 1,
        balance: 0,
        left: null,
        right: null,
      };
    }
    pushStep(
      steps,
      'compare',
      `Compare ${value} vs ${node.value}`,
      value === node.value
        ? `${value} already exists (duplicates skipped).`
        : value < node.value
          ? `${value} < ${node.value} → go left.`
          : `${value} > ${node.value} → go right.`,
      {
        kind: 'binary_tree',
        variant: 'avl',
        root: cloneBinaryTree(rootRef),
        activeIds: [node.id],
        compareIds: [node.id],
        rotateIds: [],
        foundId: null,
      },
    );
    if (value < node.value) {
      node.left = ins(node.left);
    } else if (value > node.value) {
      node.right = ins(node.right);
    } else {
      return node;
    }
    return rebalanceAvlNode(node, rotations, steps, () => rootRef);
  };

  rootRef = ins(rootRef);
  pushStep(
    steps,
    rotations.length > 0 ? 'done' : inserted ? 'insert' : 'found',
    rotations.length > 0
      ? `Balanced (${rotations.join(', ')})`
      : inserted
        ? `Inserted ${value}`
        : `${value} already exists`,
    rotations.length > 0
      ? `AVL invariants restored with ${rotations.join(', ')}. Every node has |bf| ≤ 1.`
      : inserted
        ? `Inserted ${value}; tree remained balanced with no rotation needed.`
        : `Duplicate key skipped.`,
    {
      kind: 'binary_tree',
      variant: 'avl',
      root: cloneBinaryTree(rootRef),
      activeIds: [],
      compareIds: [],
      rotateIds: [],
      foundId: null,
    },
  );

  return {
    next: rootRef,
    rotations,
    trace: {
      operation: `AVL Insert(${value})`,
      summary:
        rotations.length > 0
          ? `Inserted ${value} → ${rotations.join(', ')}.`
          : `Inserted ${value} (no rotation).`,
      steps,
    },
  };
}

export function avlDelete(
  current: BinaryTreeNode | null,
  target: number,
): { next: BinaryTreeNode | null; trace: DsaTrace; rotations: string[] } {
  if (!current) {
    return {
      next: null,
      rotations: [],
      trace: makeErrorTrace('AVL Delete', 'AVL tree is empty.'),
    };
  }
  let rootRef = cloneBinaryTree(current);
  const steps: DsaStep[] = [];
  const rotations: string[] = [];
  let deleted = false;

  const del = (node: BinaryTreeNode | null): BinaryTreeNode | null => {
    if (!node) {
      return null;
    }
    if (target < node.value) {
      node.left = del(node.left);
    } else if (target > node.value) {
      node.right = del(node.right);
    } else {
      deleted = true;
      if (!node.left || !node.right) {
        return node.left ?? node.right;
      }
      const successor = findMinNode(node.right);
      node.value = successor.value;
      const removeSucc = (sub: BinaryTreeNode | null): BinaryTreeNode | null => {
        if (!sub) {
          return null;
        }
        if (successor.value < sub.value) {
          sub.left = removeSucc(sub.left);
        } else if (successor.value > sub.value) {
          sub.right = removeSucc(sub.right);
        } else {
          return sub.right;
        }
        return rebalanceAvlNode(sub, rotations, steps, () => rootRef);
      };
      node.right = removeSucc(node.right);
    }
    return rebalanceAvlNode(node, rotations, steps, () => rootRef);
  };

  rootRef = del(rootRef);
  pushStep(
    steps,
    deleted ? 'delete' : 'not_found',
    deleted ? `Deleted ${target}` : `${target} not found`,
    deleted
      ? rotations.length > 0
        ? `Removed ${target} and rebalanced via ${rotations.join(', ')}.`
        : `Removed ${target}; tree stayed balanced.`
      : `${target} was not in the AVL tree.`,
    {
      kind: 'binary_tree',
      variant: 'avl',
      root: cloneBinaryTree(rootRef),
      activeIds: [],
      compareIds: [],
      rotateIds: [],
      foundId: null,
    },
  );

  return {
    next: rootRef,
    rotations,
    trace: {
      operation: `AVL Delete(${target})`,
      summary: deleted ? `Deleted ${target}.` : `${target} not found.`,
      steps,
    },
  };
}

export function buildAvlPreset(
  preset: 'LL' | 'RR' | 'LR' | 'RL',
): { root: BinaryTreeNode | null; trace: DsaTrace } {
  const sequence =
    preset === 'LL'
      ? [30, 20, 10]
      : preset === 'RR'
        ? [10, 20, 30]
        : preset === 'LR'
          ? [30, 10, 20]
          : [10, 30, 20];

  let root: BinaryTreeNode | null = null;
  const combinedSteps: DsaStep[] = [];
  for (const val of sequence) {
    const result = avlInsert(root, val);
    root = result.next;
    for (const step of result.trace.steps) {
      combinedSteps.push({ ...step, index: combinedSteps.length });
    }
  }
  return {
    root,
    trace: {
      operation: `AVL ${preset} Rotation Demo`,
      summary: `Inserted ${sequence.join(', ')} demonstrating ${preset} rebalancing.`,
      steps: combinedSteps,
    },
  };
}

/* ---- B-Tree (CLRS minimum degree t = 2 -> max 3 keys, min 1 non-root key) ---- */

export const BTREE_T = 2;

export function cloneBTree(node: BTreeNodeData | null): BTreeNodeData | null {
  if (!node) {
    return null;
  }
  return {
    id: node.id,
    keys: [...node.keys],
    children: node.children.map((child) => cloneBTree(child) as BTreeNodeData),
  };
}

function isBTreeLeaf(node: BTreeNodeData): boolean {
  return node.children.length === 0;
}

export function validateBTreeInvariants(
  root: BTreeNodeData | null,
  t = BTREE_T,
): boolean {
  if (!root) {
    return true;
  }
  let leafDepth: number | null = null;

  const check = (
    node: BTreeNodeData,
    depth: number,
    isRoot: boolean,
    min: number,
    max: number,
  ): boolean => {
    const minKeys = isRoot ? 1 : t - 1;
    const maxKeys = 2 * t - 1;
    if (node.keys.length < minKeys || node.keys.length > maxKeys) {
      return false;
    }
    for (let i = 0; i < node.keys.length; i += 1) {
      if (node.keys[i] <= min || node.keys[i] >= max) {
        return false;
      }
      if (i > 0 && node.keys[i] <= node.keys[i - 1]) {
        return false;
      }
    }
    if (isBTreeLeaf(node)) {
      if (leafDepth === null) {
        leafDepth = depth;
      }
      return leafDepth === depth;
    }
    if (node.children.length !== node.keys.length + 1) {
      return false;
    }
    for (let i = 0; i < node.children.length; i += 1) {
      const childMin = i === 0 ? min : node.keys[i - 1];
      const childMax = i === node.keys.length ? max : node.keys[i];
      if (!check(node.children[i], depth + 1, false, childMin, childMax)) {
        return false;
      }
    }
    return true;
  };

  return check(root, 0, true, -Infinity, Infinity);
}

function countBTreeKeys(node: BTreeNodeData | null): number {
  if (!node) {
    return 0;
  }
  return (
    node.keys.length +
    node.children.reduce((sum, child) => sum + countBTreeKeys(child), 0)
  );
}

function splitChild(
  parent: BTreeNodeData,
  index: number,
  t: number,
): number {
  const fullChild = parent.children[index];
  const median = fullChild.keys[t - 1];
  const rightNode: BTreeNodeData = {
    id: nextTreeId('bt'),
    keys: fullChild.keys.slice(t),
    children: isBTreeLeaf(fullChild) ? [] : fullChild.children.slice(t),
  };
  fullChild.keys = fullChild.keys.slice(0, t - 1);
  fullChild.children = isBTreeLeaf(fullChild)
    ? []
    : fullChild.children.slice(0, t);

  parent.keys.splice(index, 0, median);
  parent.children.splice(index + 1, 0, rightNode);
  return median;
}

export function btreeContains(
  root: BTreeNodeData | null,
  key: number,
): boolean {
  let node = root;
  while (node) {
    let i = 0;
    while (i < node.keys.length && key > node.keys[i]) {
      i += 1;
    }
    if (i < node.keys.length && key === node.keys[i]) {
      return true;
    }
    if (isBTreeLeaf(node)) {
      return false;
    }
    node = node.children[i];
  }
  return false;
}

export function btreeInsert(
  current: BTreeNodeData | null,
  key: number,
  t = BTREE_T,
): { next: BTreeNodeData | null; trace: DsaTrace } {
  if (countBTreeKeys(current) >= 18) {
    return {
      next: current,
      trace: makeErrorTrace('B-Tree Insert', 'B-Tree capped at 18 keys for display.'),
    };
  }
  if (btreeContains(current, key)) {
    return {
      next: current,
      trace: makeErrorTrace('B-Tree Insert', `Key ${key} already exists.`),
    };
  }

  let root = cloneBTree(current);
  const steps: DsaStep[] = [];

  if (!root) {
    root = { id: nextTreeId('bt'), keys: [key], children: [] };
    pushStep(
      steps,
      'insert',
      `Created root [${key}]`,
      `Inserted first key ${key} into the root node.`,
      {
        kind: 'btree',
        root: cloneBTree(root),
        minDegree: t,
        activeIds: [root.id],
        highlightKeys: [key],
        foundKey: key,
      },
    );
    return {
      next: root,
      trace: {
        operation: `B-Tree Insert(${key})`,
        summary: `Inserted ${key}.`,
        steps,
      },
    };
  }

  if (root.keys.length === 2 * t - 1) {
    const newRoot: BTreeNodeData = {
      id: nextTreeId('bt'),
      keys: [],
      children: [root],
    };
    const median = splitChild(newRoot, 0, t);
    root = newRoot;
    pushStep(
      steps,
      'split',
      `Split root → promote ${median}`,
      `Root was full (3 keys). Split into two nodes and promoted median ${median} upward.`,
      {
        kind: 'btree',
        root: cloneBTree(root),
        minDegree: t,
        activeIds: [root.id],
        highlightKeys: [median],
        foundKey: null,
      },
    );
  }

  const insertNonFull = (node: BTreeNodeData): void => {
    let i = node.keys.length - 1;
    if (isBTreeLeaf(node)) {
      while (i >= 0 && key < node.keys[i]) {
        i -= 1;
      }
      node.keys.splice(i + 1, 0, key);
      pushStep(
        steps,
        'insert',
        `Inserted ${key}`,
        `Placed ${key} into leaf node [${node.keys.join(', ')}].`,
        {
          kind: 'btree',
          root: cloneBTree(root),
          minDegree: t,
          activeIds: [node.id],
          highlightKeys: [key],
          foundKey: key,
        },
      );
      return;
    }

    while (i >= 0 && key < node.keys[i]) {
      i -= 1;
    }
    i += 1;
    pushStep(
      steps,
      'compare',
      `Descend child #${i}`,
      `Choosing branch in [${node.keys.join(', ')}] for key ${key}.`,
      {
        kind: 'btree',
        root: cloneBTree(root),
        minDegree: t,
        activeIds: [node.id],
        highlightKeys: [],
        foundKey: null,
      },
    );
    if (node.children[i].keys.length === 2 * t - 1) {
      const median = splitChild(node, i, t);
      pushStep(
        steps,
        'split',
        `Split child → promote ${median}`,
        `Child was full (3 keys). Split child and promoted median ${median}.`,
        {
          kind: 'btree',
          root: cloneBTree(root),
          minDegree: t,
          activeIds: [node.id],
          highlightKeys: [median],
          foundKey: null,
        },
      );
      if (key > node.keys[i]) {
        i += 1;
      }
    }
    insertNonFull(node.children[i]);
  };

  insertNonFull(root);
  return {
    next: root,
    trace: {
      operation: `B-Tree Insert(${key})`,
      summary: `Inserted ${key} keeping all B-Tree invariants valid.`,
      steps,
    },
  };
}

export function btreeSearch(
  current: BTreeNodeData | null,
  target: number,
  t = BTREE_T,
): DsaTrace {
  if (!current) {
    return makeErrorTrace('B-Tree Search', 'B-Tree is empty.');
  }
  const steps: DsaStep[] = [];
  let node: BTreeNodeData | null = current;
  while (node) {
    let i = 0;
    while (i < node.keys.length && target > node.keys[i]) {
      i += 1;
    }
    const matched = i < node.keys.length && target === node.keys[i];
    pushStep(
      steps,
      matched ? 'found' : 'compare',
      matched ? `Found ${target}` : `Scan [${node.keys.join(', ')}]`,
      matched
        ? `Located key ${target} inside node [${node.keys.join(', ')}].`
        : isBTreeLeaf(node)
          ? `Reached leaf without finding ${target}.`
          : `Descending to child #${i} for ${target}.`,
      {
        kind: 'btree',
        root: cloneBTree(current),
        minDegree: t,
        activeIds: [node.id],
        highlightKeys: matched ? [target] : [],
        foundKey: matched ? target : null,
      },
    );
    if (matched) {
      return {
        operation: `B-Tree Search(${target})`,
        summary: `Found ${target}.`,
        steps,
      };
    }
    if (isBTreeLeaf(node)) {
      break;
    }
    node = node.children[i];
  }

  pushStep(
    steps,
    'not_found',
    `${target} not found`,
    `Key ${target} is not present in the B-Tree.`,
    {
      kind: 'btree',
      root: cloneBTree(current),
      minDegree: t,
      activeIds: [],
      highlightKeys: [],
      foundKey: null,
    },
  );
  return {
    operation: `B-Tree Search(${target})`,
    summary: `${target} not found.`,
    steps,
  };
}

function getBTreePredecessor(node: BTreeNodeData): number {
  let curr = node;
  while (!isBTreeLeaf(curr)) {
    curr = curr.children[curr.children.length - 1];
  }
  return curr.keys[curr.keys.length - 1];
}

function getBTreeSuccessor(node: BTreeNodeData): number {
  let curr = node;
  while (!isBTreeLeaf(curr)) {
    curr = curr.children[0];
  }
  return curr.keys[0];
}

export function btreeDelete(
  current: BTreeNodeData | null,
  key: number,
  t = BTREE_T,
): { next: BTreeNodeData | null; trace: DsaTrace } {
  if (!current) {
    return {
      next: null,
      trace: makeErrorTrace('B-Tree Delete', 'B-Tree is empty.'),
    };
  }
  if (!btreeContains(current, key)) {
    return {
      next: current,
      trace: {
        operation: `B-Tree Delete(${key})`,
        summary: `Key ${key} not found — tree unchanged.`,
        steps: [
          {
            index: 0,
            action: 'not_found',
            title: `${key} not found`,
            explanation: `Key ${key} is not in the B-Tree.`,
            scene: {
              kind: 'btree',
              root: cloneBTree(current),
              minDegree: t,
              activeIds: [],
              highlightKeys: [],
              foundKey: null,
            },
          },
        ],
      },
    };
  }

  let root: BTreeNodeData | null = cloneBTree(current);
  const steps: DsaStep[] = [];

  const mergeChildren = (parent: BTreeNodeData, idx: number): void => {
    const left = parent.children[idx];
    const right = parent.children[idx + 1];
    const middleKey = parent.keys[idx];
    left.keys.push(middleKey, ...right.keys);
    if (!isBTreeLeaf(left)) {
      left.children.push(...right.children);
    }
    parent.keys.splice(idx, 1);
    parent.children.splice(idx + 1, 1);
    pushStep(
      steps,
      'merge',
      `Merge around ${middleKey}`,
      `Merged sibling nodes with parent key ${middleKey} into [${left.keys.join(', ')}].`,
      {
        kind: 'btree',
        root: cloneBTree(root),
        minDegree: t,
        activeIds: [left.id],
        highlightKeys: [middleKey],
        foundKey: null,
      },
    );
  };

  const borrowFromPrev = (parent: BTreeNodeData, idx: number): void => {
    const child = parent.children[idx];
    const sibling = parent.children[idx - 1];
    const movedDown = parent.keys[idx - 1];
    child.keys.unshift(movedDown);
    if (!isBTreeLeaf(child)) {
      child.children.unshift(sibling.children.pop() as BTreeNodeData);
    }
    parent.keys[idx - 1] = sibling.keys.pop() as number;
    pushStep(
      steps,
      'rotate',
      'Borrow from left sibling',
      `Moved key ${movedDown} down from parent and promoted ${parent.keys[idx - 1]} from left sibling.`,
      {
        kind: 'btree',
        root: cloneBTree(root),
        minDegree: t,
        activeIds: [child.id, sibling.id],
        highlightKeys: [parent.keys[idx - 1]],
        foundKey: null,
      },
    );
  };

  const borrowFromNext = (parent: BTreeNodeData, idx: number): void => {
    const child = parent.children[idx];
    const sibling = parent.children[idx + 1];
    const movedDown = parent.keys[idx];
    child.keys.push(movedDown);
    if (!isBTreeLeaf(child)) {
      child.children.push(sibling.children.shift() as BTreeNodeData);
    }
    parent.keys[idx] = sibling.keys.shift() as number;
    pushStep(
      steps,
      'rotate',
      'Borrow from right sibling',
      `Moved key ${movedDown} down from parent and promoted ${parent.keys[idx]} from right sibling.`,
      {
        kind: 'btree',
        root: cloneBTree(root),
        minDegree: t,
        activeIds: [child.id, sibling.id],
        highlightKeys: [parent.keys[idx]],
        foundKey: null,
      },
    );
  };

  const fillChild = (parent: BTreeNodeData, idx: number): void => {
    if (idx > 0 && parent.children[idx - 1].keys.length >= t) {
      borrowFromPrev(parent, idx);
    } else if (
      idx < parent.children.length - 1 &&
      parent.children[idx + 1].keys.length >= t
    ) {
      borrowFromNext(parent, idx);
    } else if (idx < parent.children.length - 1) {
      mergeChildren(parent, idx);
    } else {
      mergeChildren(parent, idx - 1);
    }
  };

  const deleteFromNode = (node: BTreeNodeData, target: number): void => {
    let idx = 0;
    while (idx < node.keys.length && node.keys[idx] < target) {
      idx += 1;
    }

    if (idx < node.keys.length && node.keys[idx] === target) {
      if (isBTreeLeaf(node)) {
        node.keys.splice(idx, 1);
        pushStep(
          steps,
          'delete',
          `Removed ${target} from leaf`,
          `Deleted ${target} directly from leaf node.`,
          {
            kind: 'btree',
            root: cloneBTree(root),
            minDegree: t,
            activeIds: [node.id],
            highlightKeys: [],
            foundKey: null,
          },
        );
        return;
      }

      const leftChild = node.children[idx];
      const rightChild = node.children[idx + 1];
      if (leftChild.keys.length >= t) {
        const pred = getBTreePredecessor(leftChild);
        node.keys[idx] = pred;
        pushStep(
          steps,
          'update',
          `Replace ${target} → ${pred}`,
          `Replaced internal key ${target} with predecessor ${pred}.`,
          {
            kind: 'btree',
            root: cloneBTree(root),
            minDegree: t,
            activeIds: [node.id],
            highlightKeys: [pred],
            foundKey: null,
          },
        );
        deleteFromNode(leftChild, pred);
      } else if (rightChild.keys.length >= t) {
        const succ = getBTreeSuccessor(rightChild);
        node.keys[idx] = succ;
        pushStep(
          steps,
          'update',
          `Replace ${target} → ${succ}`,
          `Replaced internal key ${target} with successor ${succ}.`,
          {
            kind: 'btree',
            root: cloneBTree(root),
            minDegree: t,
            activeIds: [node.id],
            highlightKeys: [succ],
            foundKey: null,
          },
        );
        deleteFromNode(rightChild, succ);
      } else {
        mergeChildren(node, idx);
        deleteFromNode(leftChild, target);
      }
      return;
    }

    if (isBTreeLeaf(node)) {
      return;
    }
    const atLast = idx === node.keys.length;
    if (node.children[idx].keys.length < t) {
      fillChild(node, idx);
    }
    if (atLast && idx > node.keys.length) {
      deleteFromNode(node.children[idx - 1], target);
    } else {
      deleteFromNode(node.children[idx], target);
    }
  };

  deleteFromNode(root as BTreeNodeData, key);
  if (root && root.keys.length === 0) {
    root = root.children.length > 0 ? root.children[0] : null;
  }

  pushStep(
    steps,
    'done',
    `Finished Delete(${key})`,
    `B-Tree deletion complete; minimum key bounds preserved.`,
    {
      kind: 'btree',
      root: cloneBTree(root),
      minDegree: t,
      activeIds: [],
      highlightKeys: [],
      foundKey: null,
    },
  );

  return {
    next: root,
    trace: {
      operation: `B-Tree Delete(${key})`,
      summary: `Deleted ${key} while preserving B-Tree invariants.`,
      steps,
    },
  };
}
