import type { RouteId } from '../types/navigation';

export interface SampleProgram {
  id: string;
  title: string;
  category: string;
  filename: string;
  description: string;
  code: string;
}

/**
 * Starter Python sample library.
 * Code is editable in Monaco Editor but is NOT executed locally yet.
 */
export const SAMPLE_PROGRAMS: SampleProgram[] = [
  {
    id: 'recursion-factorial',
    title: 'Recursive Factorial',
    category: 'Recursion',
    filename: 'factorial.py',
    description:
      'Classic recursive call-stack example ideal for future frame inspection.',
    code: `def factorial(n: int) -> int:
    if n <= 1:
        return 1
    return n * factorial(n - 1)


result = factorial(4)
print(f"4! = {result}")`,
  },
  {
    id: 'variables-arithmetic',
    title: 'Variables & State',
    category: 'Variables',
    filename: 'variables.py',
    description:
      'Simple assignments and arithmetic for observing variable updates.',
    code: `x = 10
y = 20
z = x + y
x = z * 2
swapped_a, swapped_b = y, z
print(x, y, z, swapped_a, swapped_b)`,
  },
  {
    id: 'conditions-grading',
    title: 'Grade Classifier',
    category: 'Conditions',
    filename: 'conditions.py',
    description:
      'Multi-branch if/elif/else decision flow for tracing conditional paths.',
    code: `def classify_score(score: int) -> str:
    if score >= 90:
        return "A"
    elif score >= 75:
        return "B"
    elif score >= 60:
        return "C"
    elif score >= 40:
        return "D"
    return "F"


for marks in [94, 78, 52, 31]:
    print(marks, "->", classify_score(marks))`,
  },
  {
    id: 'loop-accumulation',
    title: 'For Loop Sum',
    category: 'Loops',
    filename: 'loop_sum.py',
    description:
      'Tracks an accumulator across iterations to inspect loop behavior.',
    code: `numbers = [3, 7, 2, 9, 4]
total = 0

for index, value in enumerate(numbers):
    total += value
    print(f"step {index}: added {value}, total={total}")

print("Final total:", total)`,
  },
  {
    id: 'functions-defaults',
    title: 'Functions & Defaults',
    category: 'Functions',
    filename: 'functions.py',
    description:
      'Shows parameter passing, default arguments, and composed return values.',
    code: `def apply_discount(price: float, percent: float = 10.0) -> float:
    discount = price * (percent / 100)
    return round(price - discount, 2)


def checkout_total(prices: list[float], tax_rate: float = 0.18) -> float:
    subtotal = sum(apply_discount(item) for item in prices)
    return round(subtotal * (1 + tax_rate), 2)


print("Payable:", checkout_total([199.0, 349.0, 120.0]))`,
  },
  {
    id: 'lists-slicing',
    title: 'Lists & Slicing',
    category: 'Arrays & Lists',
    filename: 'lists.py',
    description:
      'Mutates lists in place and compares references with shallow slices.',
    code: `items = [10, 20, 30, 40]
alias = items
copy_slice = items[:]

items.append(50)
copy_slice[0] = 99

print("items:", items)
print("alias:", alias)
print("copy_slice:", copy_slice)
print("reversed:", items[::-1])`,
  },
  {
    id: 'bubble-sort',
    title: 'Bubble Sort',
    category: 'Sorting',
    filename: 'bubble_sort.py',
    description:
      'Nested loop sorting with adjacent swaps and an early-exit optimization.',
    code: `def bubble_sort(nums: list[int]) -> list[int]:
    arr = nums[:]
    n = len(arr)
    for i in range(n):
        swapped = False
        for j in range(0, n - i - 1):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
                swapped = True
        if not swapped:
            break
    return arr


data = [64, 34, 25, 12, 22, 11]
print("Sorted:", bubble_sort(data))`,
  },
  {
    id: 'binary-search',
    title: 'Binary Search',
    category: 'Searching',
    filename: 'binary_search.py',
    description:
      'Divides a sorted list in half each step using low, mid, and high pointers.',
    code: `def binary_search(nums: list[int], target: int) -> int:
    low, high = 0, len(nums) - 1
    while low <= high:
        mid = (low + high) // 2
        if nums[mid] == target:
            return mid
        if nums[mid] < target:
            low = mid + 1
        else:
            high = mid - 1
    return -1


sorted_nums = [2, 5, 8, 12, 16, 23, 38]
print("Index of 16:", binary_search(sorted_nums, 16))`,
  },
  {
    id: 'bst-traversal',
    title: 'BST Traversal',
    category: 'Trees',
    filename: 'bst_traversal.py',
    description:
      'Builds a minimal binary search tree and returns its sorted in-order walk.',
    code: `class Node:
    def __init__(self, value: int) -> None:
        self.value = value
        self.left: Node | None = None
        self.right: Node | None = None


def insert(root: Node | None, value: int) -> Node:
    if root is None:
        return Node(value)
    if value < root.value:
        root.left = insert(root.left, value)
    else:
        root.right = insert(root.right, value)
    return root


def inorder(root: Node | None, out: list[int]) -> list[int]:
    if root is not None:
        inorder(root.left, out)
        out.append(root.value)
        inorder(root.right, out)
    return out


tree: Node | None = None
for key in [8, 3, 10, 1, 6, 14]:
    tree = insert(tree, key)

print("In-order:", inorder(tree, []))`,
  },
];

export interface PlatformToolSummary {
  id: string;
  title: string;
  description: string;
  phase: string;
  route: RouteId;
  availableNow: boolean;
}

export const PLATFORM_TOOLS: PlatformToolSummary[] = [
  {
    id: 'studio',
    title: 'Code Studio',
    description: 'Monaco editor workspace ready for trace timeline and console.',
    phase: 'Phase 2 Ready',
    route: 'studio',
    availableNow: true,
  },
  {
    id: 'dsa',
    title: 'DSA Laboratory',
    description: 'Interactive SVG trees, heaps, graphs, sorting, and search.',
    phase: 'Phase 5',
    route: 'dsa',
    availableNow: false,
  },
  {
    id: 'ai',
    title: 'AI Assistant',
    description: 'Trace-grounded explanations with Gemini primary backend.',
    phase: 'Phase 6',
    route: 'ai',
    availableNow: false,
  },
  {
    id: 'explorer',
    title: 'Project Explorer',
    description: 'Repository investigation via Fly.io Sprites Connector.',
    phase: 'Phase 7–8',
    route: 'explorer',
    availableNow: false,
  },
  {
    id: 'flowchart',
    title: 'Flowchart Studio',
    description: 'Control-flow SVG diagrams linked to source code lines.',
    phase: 'Phase 8',
    route: 'flowchart',
    availableNow: false,
  },
  {
    id: 'history',
    title: 'Execution History',
    description: 'Browse, reopen, and compare recorded execution traces.',
    phase: 'Phase 8',
    route: 'history',
    availableNow: false,
  },
];

export interface DsaCatalogItem {
  id: string;
  name: string;
  kind: 'structure' | 'algorithm';
  complexity: string;
  summary: string;
}

export const DSA_CATALOG: DsaCatalogItem[] = [
  {
    id: 'array',
    name: 'Arrays',
    kind: 'structure',
    complexity: 'Access O(1)',
    summary: 'Contiguous indexed collection operations.',
  },
  {
    id: 'sll',
    name: 'Singly Linked List',
    kind: 'structure',
    complexity: 'Insert head O(1)',
    summary: 'Pointer-linked nodes with single forward reference.',
  },
  {
    id: 'dll',
    name: 'Doubly Linked List',
    kind: 'structure',
    complexity: 'Delete node O(1)',
    summary: 'Bidirectional node links for forward and backward traversal.',
  },
  {
    id: 'stack',
    name: 'Stack',
    kind: 'structure',
    complexity: 'Push / Pop O(1)',
    summary: 'Last-in, first-out frame and state storage.',
  },
  {
    id: 'queue',
    name: 'Queue',
    kind: 'structure',
    complexity: 'Enqueue / Dequeue O(1)',
    summary: 'First-in, first-out buffer used in BFS and scheduling.',
  },
  {
    id: 'bst',
    name: 'Binary Search Tree',
    kind: 'structure',
    complexity: 'Avg O(log n)',
    summary: 'Ordered hierarchical tree with left/right branching.',
  },
  {
    id: 'avl',
    name: 'AVL Tree',
    kind: 'structure',
    complexity: 'Worst O(log n)',
    summary: 'Self-balancing BST using single and double rotations.',
  },
  {
    id: 'btree',
    name: 'B-Tree',
    kind: 'structure',
    complexity: 'Worst O(log n)',
    summary: 'Multi-way balanced search tree designed for block storage.',
  },
  {
    id: 'min-heap',
    name: 'Min Heap',
    kind: 'structure',
    complexity: 'Peek O(1)',
    summary: 'Complete binary tree keeping the smallest key at root.',
  },
  {
    id: 'max-heap',
    name: 'Max Heap',
    kind: 'structure',
    complexity: 'Peek O(1)',
    summary: 'Complete binary tree keeping the largest key at root.',
  },
  {
    id: 'graph',
    name: 'Graph',
    kind: 'structure',
    complexity: 'V + E space',
    summary: 'Nodes and directed or undirected weighted edges.',
  },
  {
    id: 'hash-table',
    name: 'Hash Table',
    kind: 'structure',
    complexity: 'Avg O(1)',
    summary: 'Key-value buckets with collision handling.',
  },
  {
    id: 'bubble-sort',
    name: 'Bubble Sort',
    kind: 'algorithm',
    complexity: 'O(n²)',
    summary: 'Adjacent swaps moving larger items rightward each pass.',
  },
  {
    id: 'selection-sort',
    name: 'Selection Sort',
    kind: 'algorithm',
    complexity: 'O(n²)',
    summary: 'Repeatedly selects the minimum unsorted element.',
  },
  {
    id: 'insertion-sort',
    name: 'Insertion Sort',
    kind: 'algorithm',
    complexity: 'O(n²)',
    summary: 'Inserts each item into its sorted prefix.',
  },
  {
    id: 'merge-sort',
    name: 'Merge Sort',
    kind: 'algorithm',
    complexity: 'O(n log n)',
    summary: 'Divide-and-conquer split and linear sorted merge.',
  },
  {
    id: 'quick-sort',
    name: 'Quick Sort',
    kind: 'algorithm',
    complexity: 'Avg O(n log n)',
    summary: 'Pivot partitioning with recursive sub-arrays.',
  },
  {
    id: 'linear-search',
    name: 'Linear Search',
    kind: 'algorithm',
    complexity: 'O(n)',
    summary: 'Sequential scan checking each element until matched.',
  },
  {
    id: 'binary-search-algo',
    name: 'Binary Search',
    kind: 'algorithm',
    complexity: 'O(log n)',
    summary: 'Halves the search interval on sorted input.',
  },
  {
    id: 'tree-traversals',
    name: 'Tree Traversals',
    kind: 'algorithm',
    complexity: 'O(n)',
    summary: 'In-order, pre-order, post-order, and level-order walks.',
  },
  {
    id: 'bfs',
    name: 'BFS',
    kind: 'algorithm',
    complexity: 'O(V + E)',
    summary: 'Queue-driven breadth-first graph exploration.',
  },
  {
    id: 'dfs',
    name: 'DFS',
    kind: 'algorithm',
    complexity: 'O(V + E)',
    summary: 'Stack/recursion depth-first graph exploration.',
  },
  {
    id: 'dijkstra',
    name: "Dijkstra's Algorithm",
    kind: 'algorithm',
    complexity: 'O((V + E) log V)',
    summary: 'Shortest paths on graphs with non-negative edge weights.',
  },
];
