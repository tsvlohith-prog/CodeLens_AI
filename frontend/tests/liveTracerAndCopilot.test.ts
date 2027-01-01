import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { planCopilotResponse } from '../src/engines/aiChatCopilot.ts';
import { buildCodeFlowchart } from '../src/engines/flowchartBuilder.ts';
import { runBrowserLocalTrace } from '../src/engines/liveTracer.ts';
import { buildStepSnapshots } from '../src/visualizer/traceState.ts';

test('Python live tracer executes recursion, lists, loops, and f-strings without eval', () => {
  const src = `def factorial(n: int) -> int:
    if n <= 1:
        return 1
    return n * factorial(n - 1)

result = factorial(4)
print(f"4! = {result}")`;
  const { session } = runBrowserLocalTrace(src, 'python');
  assert.equal(session.execution_mode, 'browser_local');
  assert.equal(session.language, 'python');
  assert.equal(session.status, 'completed');
  assert.equal(session.stdout.trim(), '4! = 24');
  assert.ok(session.events.some((e) => e.type === 'call' && e.function === 'factorial'));
  const snaps = buildStepSnapshots(session);
  assert.ok(snaps.length > 10);
});

test('JavaScript live tracer sorts array with Bubble Sort and logs output', () => {
  const src = `function bubbleSort(arr) {
  let n = arr.length;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n - i - 1; j++) {
      if (arr[j] > arr[j + 1]) {
        let tmp = arr[j];
        arr[j] = arr[j + 1];
        arr[j + 1] = tmp;
      }
    }
  }
  return arr;
}
let nums = [5, 2, 9, 1, 4];
let sorted = bubbleSort(nums);
console.log("Sorted:", sorted);`;
  const { session } = runBrowserLocalTrace(src, 'javascript');
  assert.equal(session.status, 'completed');
  assert.equal(session.stdout.trim(), 'Sorted: [1,2,4,5,9]');
});

test('TypeScript, Java, C, and C++ all trace cleanly in browser-local engine', () => {
  const ts = runBrowserLocalTrace(
    `function fib(n: number): number {
  if (n <= 1) { return n; }
  return fib(n - 1) + fib(n - 2);
}
const n: number = 5;
const answer: number = fib(n);
console.log("fib=" + answer);`,
    'typescript',
  );
  assert.equal(ts.session.status, 'completed');
  assert.equal(ts.session.stdout.trim(), 'fib=5');

  const java = runBrowserLocalTrace(
    `public class SumDemo {
  public static int sumArray(int[] nums) {
    int total = 0;
    for (int i = 0; i < nums.length; i++) {
      total += nums[i];
    }
    return total;
  }
  public static void main(String[] args) {
    int[] values = {3, 7, 2, 9, 4};
    int result = sumArray(values);
    System.out.println("Total = " + result);
  }
}`,
    'java',
  );
  assert.equal(java.session.status, 'completed');
  assert.equal(java.session.stdout.trim(), 'Total = 25');

  const c = runBrowserLocalTrace(
    `#include <stdio.h>
int factorial(int n) {
  if (n <= 1) { return 1; }
  return n * factorial(n - 1);
}
int main() {
  int n = 4;
  int ans = factorial(n);
  printf("%d! = %d\\n", n, ans);
  return 0;
}`,
    'c',
  );
  assert.equal(c.session.status, 'completed');
  assert.equal(c.session.stdout.trim(), '4! = 24');

  const cpp = runBrowserLocalTrace(
    `#include <iostream>
int binarySearch(int nums[], int n, int target) {
  int low = 0;
  int high = n - 1;
  while (low <= high) {
    int mid = (low + high) / 2;
    if (nums[mid] == target) { return mid; }
    if (nums[mid] < target) { low = mid + 1; }
    else { high = mid - 1; }
  }
  return -1;
}
int main() {
  int arr[] = {2, 5, 8, 12, 16, 23, 38};
  int target = 16;
  int idx = binarySearch(arr, 7, target);
  std::cout << "Index = " << idx << std::endl;
  return 0;
}`,
    'cpp',
  );
  assert.equal(cpp.session.status, 'completed');
  assert.equal(cpp.session.stdout.trim(), 'Index = 4');
});

test('browser tracer enforces step limit and catches division by zero', () => {
  const inf = runBrowserLocalTrace('x = 0\nwhile True:\n    x += 1\n', 'python');
  assert.equal(inf.session.status, 'limit_reached');
  assert.equal(inf.session.truncated, true);

  const div0 = runBrowserLocalTrace('x = 1 / 0\n', 'python');
  assert.equal(div0.session.status, 'exception');
  assert.ok(div0.session.events.some((e) => e.type === 'exception' && e.exception_type === 'ZeroDivisionError'));
});

test('liveTracer never uses eval or new Function', () => {
  const srcPath = path.resolve(import.meta.dirname, '../src/engines/liveTracer.ts');
  const code = fs.readFileSync(srcPath, 'utf-8');
  assert.doesNotMatch(code, /\beval\s*\(/);
  assert.doesNotMatch(code, /new\s+Function\s*\(/);
});

test('AI copilot runs visual commands immediately and gates code edits behind preview + approval', () => {
  const py = `n = 4\ndef fact(k):\n    if k <= 1:\n        return 1\n    return k * fact(k - 1)\nans = fact(n)\nprint(ans)\n`;
  const baseSession = runBrowserLocalTrace(py, 'python').session;

  const viz = planCopilotResponse('highlight ans and play 0.5x', py, 'python', baseSession);
  assert.equal(viz.proposal, null);
  assert.ok(viz.actions.some((a) => a.type === 'focus_variable' && a.name === 'ans'));
  assert.ok(viz.actions.some((a) => a.type === 'speed' && a.speed === 0.5));
  assert.ok(viz.actions.some((a) => a.type === 'play'));

  const edit = planCopilotResponse('set n to 6', py, 'python', baseSession);
  assert.ok(edit.proposal !== null);
  assert.match(edit.proposal!.proposedCode, /n = 6/);
  assert.equal(edit.proposal!.originalStdout, '24');
  assert.equal(edit.proposal!.proposedStdout, '720');
  assert.ok(edit.proposal!.diffLines.some((d) => d.kind === 'del'));
  assert.ok(edit.proposal!.diffLines.some((d) => d.kind === 'add'));

  const arrPy = 'nums = [3, 1, 2]\nprint(sum(nums))\n';
  const arrEdit = planCopilotResponse('change array to [10, 20, 30]', arrPy, 'python', null);
  assert.ok(arrEdit.proposal !== null);
  assert.equal(arrEdit.proposal!.proposedStdout, '60');

  const logEdit = planCopilotResponse('add print for ans', py, 'python', baseSession);
  assert.ok(logEdit.proposal !== null);
  assert.match(logEdit.proposal!.proposedCode, /print\("ans =", ans\)/);
});

test('U1: stdin, aliasing object_id, comprehensions, dict methods, cin/scanf/swap', () => {
  const py = `items = [1, 2, 3]
alias = items
name = input()
nums = list(map(int, input().split()))
doubled = [x * 2 for x in nums if x > 2]
meta = {'a': 10, 'b': 20}
print(name, doubled, meta.get('a'), len(meta.keys()))`;
  const pyRes = runBrowserLocalTrace(py, 'python', { stdin: 'Ada\n1 3 5' });
  assert.equal(pyRes.session.status, 'completed');
  assert.equal(pyRes.session.stdout.trim(), 'Ada [6, 10] 10 2');
  const itemsEv = pyRes.session.events.find((e) => e.type === 'variable_change' && e.name === 'items');
  const aliasEv = pyRes.session.events.find((e) => e.type === 'variable_change' && e.name === 'alias');
  assert.ok(itemsEv && itemsEv.type === 'variable_change' && itemsEv.value.object_id);
  assert.ok(aliasEv && aliasEv.type === 'variable_change' && aliasEv.value.object_id);
  assert.equal(itemsEv.value.object_id, aliasEv.value.object_id);

  const cppRes = runBrowserLocalTrace(
    `int main() {
  int a = 0;
  int b = 0;
  std::cin >> a >> b;
  swap(a, b);
  std::cout << a << "," << b << std::endl;
  return 0;
}`,
    'cpp',
    { stdin: '7\n9' },
  );
  assert.equal(cppRes.session.status, 'completed');
  assert.equal(cppRes.session.stdout.trim(), '9,7');

  const cRes = runBrowserLocalTrace(
    `int main() {
  int x = 0;
  scanf("%d", &x);
  printf("x=%d\\n", x * 3);
  return 0;
}`,
    'c',
    { stdin: '14' },
  );
  assert.equal(cRes.session.status, 'completed');
  assert.equal(cRes.session.stdout.trim(), 'x=42');
});

test('U2/U3: CFG flowchart builder and AI f-string label sync', () => {
  const cfg = buildCodeFlowchart(
    `def solve(nums):
    for x in nums:
        if x > 0:
            print(x)
    return 0`,
    'python',
  );
  assert.ok(cfg.nodes.some((n) => n.kind === 'fn' && n.line === 1));
  assert.ok(cfg.nodes.some((n) => n.kind === 'loop' && n.line === 2));
  assert.ok(cfg.nodes.some((n) => n.kind === 'cond' && n.line === 3));
  assert.ok(cfg.nodes.some((n) => n.kind === 'output' && n.line === 4));
  assert.ok(cfg.edges.some((e) => e.isBackEdge));

  const fact = `def factorial(n: int) -> int:\n    if n <= 1:\n        return 1\n    return n * factorial(n - 1)\nresult = factorial(4)\nprint(f"4! = {result}")`;
  const prop = planCopilotResponse('Set n to 6', fact, 'python', null);
  assert.ok(prop.proposal !== null);
  assert.equal(prop.proposal!.proposedStdout, '6! = 720');
});
