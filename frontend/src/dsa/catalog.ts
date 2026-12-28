import type { DsaItemId, DsaItemMeta } from './types.ts';

export const DSA_ITEMS: DsaItemMeta[] = [
  /* ---- Data Structures (12) ---- */
  {
    id: 'array',
    name: 'Arrays',
    category: 'structure',
    subCategory: 'linear',
    shortLabel: 'DS',
    explanation:
      'An array stores items side by side in indexed slots starting at 0, giving instant lookup by position.',
    howItWorks: [
      'Direct access jumps straight to index i in constant time.',
      'Inserting in the middle shifts elements to the right to make room.',
      'Deleting in the middle shifts trailing elements left to close the gap.',
    ],
    complexity: {
      best: 'Access O(1)',
      average: 'Insert/Delete O(n)',
      worst: 'Search/Shift O(n)',
      space: 'O(n)',
    },
    example: 'Storing leaderboard scores or pixel rows for fast index access.',
    challenge: {
      question:
        'Why does inserting at index 0 of a regular array take O(n) time?',
      options: [
        'It must sort the array first',
        'Every existing element shifts right by one slot',
        'It hashes all values again',
      ],
      correctIndex: 1,
      explanation:
        'Because array slots stay contiguous, adding at the front requires moving all n existing elements one position right.',
    },
  },
  {
    id: 'sll',
    name: 'Singly Linked List',
    category: 'structure',
    subCategory: 'linear',
    shortLabel: 'DS',
    explanation:
      'A chain of nodes where each node stores a value and a next pointer to the following node.',
    howItWorks: [
      'Insert at head updates one pointer in O(1) time.',
      'Insert at tail or delete/search walks nodes forward from HEAD.',
      'No elements need to be shifted in contiguous memory.',
    ],
    complexity: {
      best: 'Head insert O(1)',
      average: 'Search/Delete O(n)',
      worst: 'Tail walk O(n)',
      space: 'O(n)',
    },
    example: 'Simple undo stacks or forward-only music queues.',
    challenge: {
      question:
        'Which operation is fastest in a basic singly linked list (with only a HEAD pointer)?',
      options: ['Insert at head', 'Access index k', 'Delete last node'],
      correctIndex: 0,
      explanation:
        'Inserting at the head simply links the new node to the old HEAD in O(1) time without walking the list.',
    },
  },
  {
    id: 'dll',
    name: 'Doubly Linked List',
    category: 'structure',
    subCategory: 'linear',
    shortLabel: 'DS',
    explanation:
      'Each node keeps both next and prev links, allowing traversal in both directions.',
    howItWorks: [
      'Head and tail insertions adjust two neighbor links in O(1) time.',
      'Deleting a known node relinks its prev and next neighbors directly.',
      'Costs one extra pointer per node compared to a singly linked list.',
    ],
    complexity: {
      best: 'Head/Tail O(1)',
      average: 'Search O(n)',
      worst: 'Search O(n)',
      space: 'O(n)',
    },
    example: 'Browser back/forward history or LRU cache eviction lists.',
    challenge: {
      question:
        'What extra field does a doubly linked list node store compared to a singly linked node?',
      options: ['A hash bucket index', 'A prev pointer', 'A subtree height'],
      correctIndex: 1,
      explanation:
        'The prev pointer lets you step backward from any node and unlink neighbors in both directions.',
    },
  },
  {
    id: 'stack',
    name: 'Stack',
    category: 'structure',
    subCategory: 'linear',
    shortLabel: 'DS',
    explanation:
      'A Last-In, First-Out (LIFO) container where items are added and removed from the same top end.',
    howItWorks: [
      'Push places a new value onto the top.',
      'Pop removes and returns the most recently pushed value.',
      'Peek inspects the top value without removing it.',
    ],
    complexity: {
      best: 'O(1)',
      average: 'O(1)',
      worst: 'O(1)',
      space: 'O(n)',
    },
    example: 'Function call stacks, bracket matching, and editor undo history.',
    challenge: {
      question: 'If you push 5, 9, then 2 onto a stack, what does Pop return first?',
      options: ['5', '9', '2'],
      correctIndex: 2,
      explanation: 'Stacks are LIFO: the last value pushed (2) comes off first.',
    },
  },
  {
    id: 'queue',
    name: 'Queue',
    category: 'structure',
    subCategory: 'linear',
    shortLabel: 'DS',
    explanation:
      'A First-In, First-Out (FIFO) line where items enter at the rear and leave from the front.',
    howItWorks: [
      'Enqueue appends a new element at the rear.',
      'Dequeue removes the oldest element at the front.',
      'Peek shows who is next without removing them.',
    ],
    complexity: {
      best: 'O(1)',
      average: 'O(1)',
      worst: 'O(1)',
      space: 'O(n)',
    },
    example: 'Task schedulers, print queues, and Breadth-First Search (BFS).',
    challenge: {
      question: 'Which order does a Queue process elements in?',
      options: ['LIFO', 'FIFO', 'Sorted ascending'],
      correctIndex: 1,
      explanation:
        'Queues are FIFO (First-In, First-Out): items leave in the exact order they arrived.',
    },
  },
  {
    id: 'bst',
    name: 'Binary Search Tree',
    category: 'structure',
    subCategory: 'tree',
    shortLabel: 'DS',
    explanation:
      'A binary tree where every left child is smaller than its parent and every right child is larger.',
    howItWorks: [
      'Search and insert step left when smaller, right when larger.',
      'Deleting a node with 2 children swaps in its inorder successor.',
      'Unbalanced sorted inserts can skew a BST into a tall line (O(n)).',
    ],
    complexity: {
      best: 'O(log n)',
      average: 'O(log n)',
      worst: 'O(n) skewed',
      space: 'O(n)',
    },
    example: 'In-memory ordered sets and dictionary lookups before balancing.',
    challenge: {
      question:
        'What happens if you insert already-sorted numbers 1, 2, 3, 4, 5 into a plain BST?',
      options: [
        'It automatically stays balanced',
        'It skews right like a linked list (O(n) height)',
        'Duplicates are overwritten',
      ],
      correctIndex: 1,
      explanation:
        'Plain BSTs do not rotate, so ascending inserts create a right-leaning chain of height n.',
    },
  },
  {
    id: 'avl',
    name: 'AVL Tree',
    category: 'structure',
    subCategory: 'tree',
    shortLabel: 'DS',
    explanation:
      'A self-balancing BST that keeps every node’s balance factor (left height − right height) within -1, 0, or +1.',
    howItWorks: [
      'LL (left-left heavy): single right rotation restores balance.',
      'RR (right-right heavy): single left rotation restores balance.',
      'LR (left-right zigzag): left-rotate child, then right-rotate node.',
      'RL (right-left zigzag): right-rotate child, then left-rotate node.',
    ],
    complexity: {
      best: 'O(log n)',
      average: 'O(log n)',
      worst: 'O(log n)',
      space: 'O(n)',
    },
    example: 'Read-heavy ordered indexes requiring guaranteed O(log n) height.',
    challenge: {
      question: 'Inserting 30, 10, then 20 into an empty AVL tree triggers which rotation?',
      options: ['LL (single right)', 'LR (double left-right)', 'RR (single left)'],
      correctIndex: 1,
      explanation:
        '30 is left-heavy (bf=+2) while its left child 10 is right-heavy (bf=-1), forming an LR zigzag.',
    },
  },
  {
    id: 'btree',
    name: 'B-Tree',
    category: 'structure',
    subCategory: 'tree',
    shortLabel: 'DS',
    explanation:
      'A multi-way balanced search tree (shown with min degree t=2, max 3 keys per node) built to keep trees very shallow.',
    howItWorks: [
      'Nodes hold multiple sorted keys and split proactively when full (3 keys).',
      'Splitting promotes the median key up to the parent node.',
      'Deletion borrows from a sibling or merges children to preserve key-count bounds.',
    ],
    complexity: {
      best: 'O(log n)',
      average: 'O(log n)',
      worst: 'O(log n)',
      space: 'O(n)',
    },
    example: 'Database table indexes (PostgreSQL, SQLite) and file systems.',
    challenge: {
      question: 'In a B-Tree of minimum degree t=2, when does a node split on insertion?',
      options: ['When it reaches 3 keys (2t - 1)', 'When it has 1 key', 'Only at depth 4'],
      correctIndex: 0,
      explanation:
        'A t=2 (2-3-4) B-Tree allows at most 2t-1 = 3 keys per node, so full nodes split before descending.',
    },
  },
  {
    id: 'min-heap',
    name: 'Min Heap',
    category: 'structure',
    subCategory: 'heap',
    shortLabel: 'DS',
    explanation:
      'A complete binary tree stored inside an array where every parent is less than or equal to its children.',
    howItWorks: [
      'Insert appends at the end and sifts up while smaller than its parent.',
      'Extract Min removes root, moves last element up, and sifts down.',
      'The smallest element is always ready at index 0.',
    ],
    complexity: {
      best: 'Peek O(1)',
      average: 'Insert/Pop O(log n)',
      worst: 'Insert/Pop O(log n)',
      space: 'O(n)',
    },
    example: "Priority queues inside Dijkstra's shortest-path algorithm and task timers.",
    challenge: {
      question: 'Where is the smallest key always located in a Min Heap?',
      options: ['Index 0 (the root)', 'The last array slot', 'The middle index'],
      correctIndex: 0,
      explanation:
        'The min-heap invariant guarantees every parent ≤ its children, so the global minimum sits at the root.',
    },
  },
  {
    id: 'max-heap',
    name: 'Max Heap',
    category: 'structure',
    subCategory: 'heap',
    shortLabel: 'DS',
    explanation:
      'A complete binary tree stored inside an array where every parent is greater than or equal to its children.',
    howItWorks: [
      'Insert appends at the end and sifts up while larger than its parent.',
      'Extract Max pops index 0, replaces it with the last item, and sifts down.',
      'Useful whenever you repeatedly need the largest priority value.',
    ],
    complexity: {
      best: 'Peek O(1)',
      average: 'Insert/Pop O(log n)',
      worst: 'Insert/Pop O(log n)',
      space: 'O(n)',
    },
    example: 'Heap sort and top-k priority scheduling.',
    challenge: {
      question: 'For a node at array index i in a 0-based binary heap, where is its left child?',
      options: ['2*i + 1', 'i + 1', 'i / 2'],
      correctIndex: 0,
      explanation:
        'In a 0-indexed complete binary tree array, left child is at 2*i+1 and right child is at 2*i+2.',
    },
  },
  {
    id: 'hash-table',
    name: 'Hash Table',
    category: 'structure',
    subCategory: 'hash',
    shortLabel: 'DS',
    explanation:
      'Maps keys to bucket indexes using a hash function. This lab uses separate chaining across 7 buckets to visualize collisions.',
    howItWorks: [
      'Numeric keys hash via k mod 7; text keys sum char codes mod 7.',
      'When two different keys land in the same bucket, a collision chain grows.',
      'Search and delete only scan that single bucket’s chain.',
    ],
    complexity: {
      best: 'O(1)',
      average: 'O(1)',
      worst: 'O(n) all collide',
      space: 'O(n + b)',
    },
    example: 'Python dicts, caches, and database equality lookups.',
    challenge: {
      question: 'With hash(k) = k mod 7, which pair of keys collides in bucket 0?',
      options: ['7 and 14', '3 and 4', '8 and 10'],
      correctIndex: 0,
      explanation: 'Both 7 % 7 and 14 % 7 equal 0, so both keys chain inside bucket 0.',
    },
  },
  {
    id: 'graph',
    name: 'Graph',
    category: 'structure',
    subCategory: 'graph',
    shortLabel: 'DS',
    explanation:
      'A collection of vertices (nodes) connected by edges that can be directed or undirected and carry numeric weights.',
    howItWorks: [
      'Add or remove nodes and edges to model networks.',
      'Switch between directed (one-way) and undirected (two-way) edges.',
      'Your edits persist while switching into BFS, DFS, and Dijkstra.',
    ],
    complexity: {
      best: 'Add node O(1)',
      average: 'Edge check O(deg)',
      worst: 'Traverse O(V + E)',
      space: 'O(V + E)',
    },
    example: 'Road maps, social networks, and software dependency graphs.',
    challenge: {
      question: 'What is the difference between a directed and undirected graph edge?',
      options: [
        'Directed edges allow travel only from source to target',
        'Undirected edges cannot have weights',
        'Directed graphs cannot have cycles',
      ],
      correctIndex: 0,
      explanation:
        'A directed edge (u → v) is one-way, whereas an undirected edge (u — v) connects both endpoints equally.',
    },
  },

  /* ---- Algorithms (10) ---- */
  {
    id: 'bubble-sort',
    name: 'Bubble Sort',
    category: 'algorithm',
    subCategory: 'sorting',
    shortLabel: 'Algo',
    explanation:
      'Repeatedly compares adjacent items and swaps them when out of order, bubbling the largest element rightward each pass.',
    howItWorks: [
      'Scan left to right comparing pairs (j, j+1).',
      'Swap whenever arr[j] > arr[j+1].',
      'Stop early if a full pass makes zero swaps.',
    ],
    complexity: {
      best: 'O(n)',
      average: 'O(n²)',
      worst: 'O(n²)',
      space: 'O(1)',
    },
    example: 'Teaching basic loop invariants and detecting already-sorted tiny lists.',
    challenge: {
      question: 'How does Bubble Sort achieve O(n) best-case time on an already-sorted array?',
      options: [
        'By dividing the array in half',
        'With an early-exit flag when zero swaps occur on a pass',
        'By building a heap first',
      ],
      correctIndex: 1,
      explanation:
        'If a complete pass performs no swaps, the list is already sorted and the loop terminates immediately.',
    },
  },
  {
    id: 'selection-sort',
    name: 'Selection Sort',
    category: 'algorithm',
    subCategory: 'sorting',
    shortLabel: 'Algo',
    explanation:
      'Divides the list into a sorted prefix and unsorted suffix, repeatedly selecting the smallest unsorted item and swapping it into place.',
    howItWorks: [
      'Assume index i holds the minimum of the unsorted tail.',
      'Compare against every j > i to find the true minimum.',
      'Perform at most one swap per pass.',
    ],
    complexity: {
      best: 'O(n²)',
      average: 'O(n²)',
      worst: 'O(n²)',
      space: 'O(1)',
    },
    example: 'Situations where write/swap operations are expensive.',
    challenge: {
      question: 'At most how many swaps does Selection Sort perform for an array of length n?',
      options: ['n - 1 swaps', 'n² swaps', 'log n swaps'],
      correctIndex: 0,
      explanation:
        'Each outer iteration places one minimum element into its final slot using at most one swap.',
    },
  },
  {
    id: 'insertion-sort',
    name: 'Insertion Sort',
    category: 'algorithm',
    subCategory: 'sorting',
    shortLabel: 'Algo',
    explanation:
      'Builds a sorted left prefix one element at a time by shifting larger elements right and inserting the current key.',
    howItWorks: [
      'Pick key = arr[i] from the unsorted side.',
      'Compare leftward and shift elements larger than key right.',
      'Drop key into the open slot.',
    ],
    complexity: {
      best: 'O(n)',
      average: 'O(n²)',
      worst: 'O(n²)',
      space: 'O(1)',
    },
    example: 'Sorting playing cards in your hand or tiny partitions inside Timsort.',
    challenge: {
      question: 'When does Insertion Sort perform best?',
      options: [
        'On reverse-sorted arrays',
        'On nearly or already sorted arrays',
        'Only when all values are negative',
      ],
      correctIndex: 1,
      explanation:
        'When elements are already close to sorted, very few shifts occur per step, approaching O(n).',
    },
  },
  {
    id: 'merge-sort',
    name: 'Merge Sort',
    category: 'algorithm',
    subCategory: 'sorting',
    shortLabel: 'Algo',
    explanation:
      'A divide-and-conquer algorithm that recursively halves the list and merges sorted halves back in order.',
    howItWorks: [
      'Split range [l, r] at midpoint until slices have size 1.',
      'Merge two sorted halves by picking the smaller front element each step.',
      'Always guarantees O(n log n) time regardless of input order.',
    ],
    complexity: {
      best: 'O(n log n)',
      average: 'O(n log n)',
      worst: 'O(n log n)',
      space: 'O(n)',
    },
    example: 'Stable sorting of large datasets and linked lists.',
    challenge: {
      question: 'What is the main memory trade-off of standard Merge Sort?',
      options: [
        'It uses O(n) extra space for merging',
        'It degrades to O(n²) on sorted input',
        'It cannot sort duplicate values',
      ],
      correctIndex: 0,
      explanation:
        'Unlike in-place quadratic sorts, classic array Merge Sort requires O(n) temporary buffer space.',
    },
  },
  {
    id: 'quick-sort',
    name: 'Quick Sort',
    category: 'algorithm',
    subCategory: 'sorting',
    shortLabel: 'Algo',
    explanation:
      'Chooses a pivot element, partitions smaller items to its left and larger items to its right, then recurses on each side.',
    howItWorks: [
      'Select the rightmost element in the slice as the pivot (Lomuto scheme).',
      'Sweep left-to-right swapping values ≤ pivot toward the front.',
      'Place the pivot into its final position and recurse on left/right slices.',
    ],
    complexity: {
      best: 'O(n log n)',
      average: 'O(n log n)',
      worst: 'O(n²)',
      space: 'O(log n)',
    },
    example: 'Fast general-purpose in-memory sorting.',
    challenge: {
      question: 'After partitioning around a pivot in Quick Sort, what is true about the pivot?',
      options: [
        'It is always the smallest element',
        'It sits at its final sorted index',
        'All items to its left are equal to it',
      ],
      correctIndex: 1,
      explanation:
        'Partitioning places all ≤ pivot values left and > pivot values right, fixing the pivot’s final index.',
    },
  },
  {
    id: 'linear-search',
    name: 'Linear Search',
    category: 'algorithm',
    subCategory: 'searching',
    shortLabel: 'Algo',
    explanation:
      'Scans each element one by one from left to right until the target is found or the array ends.',
    howItWorks: [
      'Works on both unsorted and sorted arrays.',
      'Compare target against index 0, 1, 2, … in order.',
      'Returns the matching index or reports not found.',
    ],
    complexity: {
      best: 'O(1)',
      average: 'O(n)',
      worst: 'O(n)',
      space: 'O(1)',
    },
    example: 'Scanning a short unsorted checklist or finding the first matching log line.',
    challenge: {
      question: 'Does Linear Search require the input array to be sorted?',
      options: ['No, it works on any order', 'Yes, ascending only', 'Yes, unique values only'],
      correctIndex: 0,
      explanation:
        'Linear Search inspects every slot sequentially, so it works on unsorted data with duplicates.',
    },
  },
  {
    id: 'binary-search-algo',
    name: 'Binary Search',
    category: 'algorithm',
    subCategory: 'searching',
    shortLabel: 'Algo',
    explanation:
      'Repeatedly halves the search range of a sorted array by checking the middle value.',
    howItWorks: [
      'Maintain low and high pointers enclosing the candidate slice.',
      'Inspect mid = floor((low + high) / 2).',
      'Discard the half where the target cannot live.',
    ],
    complexity: {
      best: 'O(1)',
      average: 'O(log n)',
      worst: 'O(log n)',
      space: 'O(1)',
    },
    example: 'Looking up a word in a dictionary or searching sorted database indexes.',
    challenge: {
      question: 'Roughly how many comparisons does Binary Search need for 1,000 sorted items?',
      options: ['~10 comparisons', '~500 comparisons', '~1,000 comparisons'],
      correctIndex: 0,
      explanation: 'Since 2¹⁰ = 1024, halving the range takes at most 10 comparisons.',
    },
  },
  {
    id: 'bfs',
    name: 'BFS',
    category: 'algorithm',
    subCategory: 'graph_algo',
    shortLabel: 'Algo',
    explanation:
      'Breadth-First Search explores a graph wave by wave using a FIFO queue, discovering closest hops first.',
    howItWorks: [
      'Enqueue the start node and mark it visited.',
      'Dequeue the front node and visit all unvisited neighbors.',
      'Guarantees fewest-edge shortest paths in unweighted graphs.',
    ],
    complexity: {
      best: 'O(V + E)',
      average: 'O(V + E)',
      worst: 'O(V + E)',
      space: 'O(V)',
    },
    example: 'Finding shortest hop counts, social distance degrees, and level-order scans.',
    challenge: {
      question: 'Which auxiliary structure powers standard Breadth-First Search?',
      options: ['A Queue (FIFO)', 'A Stack (LIFO)', 'A Hash Table only'],
      correctIndex: 0,
      explanation:
        'A FIFO queue ensures all nodes at distance d are processed before any node at distance d+1.',
    },
  },
  {
    id: 'dfs',
    name: 'DFS',
    category: 'algorithm',
    subCategory: 'graph_algo',
    shortLabel: 'Algo',
    explanation:
      'Depth-First Search follows each branch as deep as possible before backtracking using a stack.',
    howItWorks: [
      'Push the start node onto the stack.',
      'Pop a node; if unvisited, mark it visited and push its neighbors.',
      'Continues deep along one path before exploring sibling branches.',
    ],
    complexity: {
      best: 'O(V + E)',
      average: 'O(V + E)',
      worst: 'O(V + E)',
      space: 'O(V)',
    },
    example: 'Maze solving, cycle detection, and topological sorting.',
    challenge: {
      question: 'Does DFS always find the shortest path (fewest edges) between two nodes?',
      options: ['No, it follows depth first', 'Yes, always', 'Only in cyclic graphs'],
      correctIndex: 0,
      explanation:
        'DFS may wander down a long branch before discovering a shorter adjacent path; use BFS for unweighted shortest hops.',
    },
  },
  {
    id: 'dijkstra',
    name: "Dijkstra's Algorithm",
    category: 'algorithm',
    subCategory: 'graph_algo',
    shortLabel: 'Algo',
    explanation:
      'Finds shortest paths from a start node to all reachable nodes in a graph with non-negative edge weights.',
    howItWorks: [
      'Set start distance to 0 and all other distances to ∞.',
      'Repeatedly settle the unsettled node with the smallest known distance.',
      'Relax outgoing edges: if dist[u] + w < dist[v], update dist[v].',
    ],
    complexity: {
      best: 'O((V + E) log V)',
      average: 'O((V + E) log V)',
      worst: 'O((V + E) log V)',
      space: 'O(V)',
    },
    example: 'GPS navigation and network packet routing with positive costs.',
    challenge: {
      question: "Why does Dijkstra's algorithm reject negative edge weights?",
      options: [
        'A settled node could later get a shorter path through a negative edge',
        'Graphs cannot store negative numbers',
        'It only works on trees',
      ],
      correctIndex: 0,
      explanation:
        'Dijkstra greedily assumes once a node is settled its distance is final—negative weights break that guarantee.',
    },
  },
];

export function getDsaItem(id: DsaItemId): DsaItemMeta {
  return DSA_ITEMS.find((item) => item.id === id) ?? DSA_ITEMS[0];
}
