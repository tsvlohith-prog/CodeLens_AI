/**
 * Visualization-first AI Copilot engine.
 *
 * Contract:
 * 1. Visualization / playback commands execute immediately (no code modified).
 * 2. Code-modifying requests NEVER overwrite the editor silently:
 *    - Generates a proposed code transform deterministically.
 *    - Pre-traces the proposed code in the browser-local safe tracer FIRST so
 *      the user sees the exact visualization impact (steps, vars, stdout, diff).
 *    - Requires explicit user permission ("Apply to Program") before editing code.
 */

import type { EditorLanguageId } from '../editor/languages';
import type { TraceSession } from '../types/trace';
import type { PlaybackSpeed } from '../visualizer/ExecutionTimeline';
import { runBrowserLocalTrace } from './liveTracer.ts';

export type InspectorTabId = 'variables' | 'stack' | 'memory' | 'console';

export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  text: string;
}

export interface CodeChangeProposal {
  id: string;
  summary: string;
  proposedCode: string;
  proposedLanguage: EditorLanguageId;
  diffLines: DiffLine[];
  previewSession: TraceSession;
  previewWarnings: string[];
  originalSteps: number;
  proposedSteps: number;
  originalStdout: string;
  proposedStdout: string;
}

export type VisualizationAction =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'reset' }
  | { type: 'prev' }
  | { type: 'next' }
  | { type: 'seek'; stepIndex: number }
  | { type: 'speed'; speed: PlaybackSpeed }
  | { type: 'focus_variable'; name: string | null }
  | { type: 'tab'; tab: InspectorTabId };

export interface CopilotPlanResult {
  reply: string;
  actions: VisualizationAction[];
  proposal: CodeChangeProposal | null;
  shouldAskBackendAi: boolean;
}

export function buildLineDiff(before: string, after: string): DiffLine[] {
  const a = before.replace(/\r\n/g, '\n').split('\n');
  const b = after.replace(/\r\n/g, '\n').split('\n');
  const out: DiffLine[] = [];
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i += 1) {
    const la = a[i];
    const lb = b[i];
    if (la === lb) {
      if (la !== undefined) out.push({ kind: 'same', text: la });
    } else {
      if (la !== undefined) out.push({ kind: 'del', text: la });
      if (lb !== undefined) out.push({ kind: 'add', text: lb });
    }
  }
  // Keep diff readable by trimming long runs of unchanged lines
  const compact: DiffLine[] = [];
  for (let i = 0; i < out.length; i += 1) {
    const cur = out[i];
    if (cur.kind !== 'same') {
      compact.push(cur);
    } else if (
      out[i - 1]?.kind !== 'same' ||
      out[i + 1]?.kind !== 'same'
    ) {
      compact.push(cur);
    }
  }
  return compact.slice(0, 24);
}

function makeProposal(
  summary: string,
  currentCode: string,
  proposedCode: string,
  language: EditorLanguageId,
  currentSession: TraceSession | null,
): CodeChangeProposal {
  const traced = runBrowserLocalTrace(proposedCode, language);
  return {
    id: `prop-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    summary,
    proposedCode,
    proposedLanguage: language,
    diffLines: buildLineDiff(currentCode, proposedCode),
    previewSession: traced.session,
    previewWarnings: traced.warnings,
    originalSteps: currentSession?.events.length ?? 0,
    proposedSteps: traced.session.events.length,
    originalStdout: currentSession?.stdout.trim() ?? '',
    proposedStdout: traced.session.stdout.trim(),
  };
}

function parseSpeed(text: string): PlaybackSpeed | null {
  if (/0\.5|half|very slow|slower/.test(text)) return 0.5;
  if (/4\s*x|fastest|super fast/.test(text)) return 4;
  if (/2\s*x|double|faster|fast/.test(text)) return 2;
  if (/1\s*x|normal/.test(text)) return 1;
  return null;
}

export function planCopilotResponse(
  promptRaw: string,
  currentCode: string,
  language: EditorLanguageId,
  currentSession: TraceSession | null,
): CopilotPlanResult {
  const prompt = promptRaw.trim();
  const lower = prompt.toLowerCase();
  const actions: VisualizationAction[] = [];
  const messages: string[] = [];

  // 1. Immediate Visualization Controls (no permission required!)
  if (/\b(clear|unhighlight)\s+(focus|highlight|variable)/.test(lower)) {
    actions.push({ type: 'focus_variable', name: null });
    messages.push('Cleared variable highlight.');
  } else {
    const focusM = prompt.match(/\b(?:focus|highlight|watch|track)\s+(?:the\s+)?(?:variable\s+)?([A-Za-z_][A-Za-z0-9_]*)/i);
    if (focusM) {
      actions.push({ type: 'tab', tab: 'variables' });
      actions.push({ type: 'focus_variable', name: focusM[1] });
      messages.push(`Highlighting variable \`${focusM[1]}\` in the live inspector.`);
    }
  }

  const speed = parseSpeed(lower);
  if (speed !== null && /\b(speed|play|slow|fast|x)\b/.test(lower)) {
    actions.push({ type: 'speed', speed });
    messages.push(`Set visualization playback speed to ${speed}×.`);
  }

  const stepM = lower.match(/\b(?:jump|go|skip|move)\s+(?:to\s+)?step\s+(\d+)/);
  if (stepM) {
    const target = Math.max(0, Number(stepM[1]) - 1);
    actions.push({ type: 'seek', stepIndex: target });
    messages.push(`Jumped visualization timeline to step ${Number(stepM[1])}.`);
  } else if (/\b(next\s+step|step\s+forward|advance)\b/.test(lower)) {
    actions.push({ type: 'next' });
    messages.push('Stepped forward one event.');
  } else if (/\b(prev|previous\s+step|step\s+back|go\s+back)\b/.test(lower)) {
    actions.push({ type: 'prev' });
    messages.push('Stepped backward one event.');
  } else if (/\b(reset|restart)\b/.test(lower) && !/\bcode\b/.test(lower)) {
    actions.push({ type: 'reset' });
    messages.push('Reset timeline to step 1.');
  } else if (/\b(pause|stop)\b/.test(lower)) {
    actions.push({ type: 'pause' });
    messages.push('Paused visualization playback.');
  } else if (/\bplay\b/.test(lower)) {
    actions.push({ type: 'play' });
    messages.push('Started visualization playback.');
  }

  if (/\b(show|open)\s+(call\s*)?stack\b/.test(lower)) {
    actions.push({ type: 'tab', tab: 'stack' });
    messages.push('Switched inspector to Call Stack.');
  } else if (/\b(show|open)\s+memory\b/.test(lower)) {
    actions.push({ type: 'tab', tab: 'memory' });
    messages.push('Switched inspector to Memory view.');
  } else if (/\b(show|open)\s+(console|output)\b/.test(lower)) {
    actions.push({ type: 'tab', tab: 'console' });
    messages.push('Switched inspector to Console output.');
  } else if (/\b(show|open)\s+var/.test(lower)) {
    actions.push({ type: 'tab', tab: 'variables' });
    messages.push('Switched inspector to Variables.');
  }

  // 2. Permission-Gated Code Changes (Visualized FIRST!)

  // 2a. Change array / list contents: e.g. "change array to [5, 2, 9, 1]"
  const arrM = prompt.match(/\b(?:change|set|update|make|use)\s+(?:the\s+)?(?:array|list|numbers|nums|data|values|items)(?:\s+to|\s*=)?\s*[\[{]?\s*(-?\d+(?:\s*,\s*-?\d+){1,14})\s*[\]}]?\b/i);
  if (arrM) {
    const nums = arrM[1].split(',').map((s) => s.trim()).join(', ');
    const bracketRe = /\[(-?\d+(?:\s*,\s*-?\d+)+)\]/;
    const braceRe = /\{(-?\d+(?:\s*,\s*-?\d+)+)\}/;
    let proposed = currentCode;
    if (bracketRe.test(currentCode)) {
      proposed = currentCode.replace(bracketRe, `[${nums}]`);
    } else if (braceRe.test(currentCode)) {
      proposed = currentCode.replace(braceRe, `{${nums}}`);
    }
    if (proposed !== currentCode) {
      return {
        reply:
          'I updated the visualization preview first with the new array values. Your editor code has NOT been changed yet — click **Apply to Program** if you want to save this edit.',
        actions,
        proposal: makeProposal(`Update array to [${nums}]`, currentCode, proposed, language, currentSession),
        shouldAskBackendAi: false,
      };
    }
  }

  // 2b. Set numeric variable / call argument: e.g. "set n to 6", "factorial of 5", "change target to 23"
  const varNumM = prompt.match(/\b(?:set|change|update|make)\s+(?:the\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:to|=)\s*(-?\d+(?:\.\d+)?)\b/i);
  if (varNumM) {
    const [, varName, numStr] = varNumM;
    const assignRe = new RegExp(`(\\b${varName}\\s*(?::\\s*[A-Za-z\\[\\]_]+)?\\s*=\\s*)(-?\\d+(?:\\.\\d+)?)`);
    let proposed = currentCode;
    if (assignRe.test(currentCode)) {
      proposed = currentCode.replace(assignRe, `$1${numStr}`);
    } else {
      // Check common call argument like factorial(4) or fib(5) & sync matching f-string label!
      const callRe = new RegExp(`(\\b(?:factorial|fib|fibonacci)\\s*\\(\\s*)(-?\\d+)(\\s*\\))`);
      const callMatch = currentCode.match(callRe);
      if (callMatch) {
        const oldNum = callMatch[2];
        proposed = currentCode.replace(callRe, `$1${numStr}$3`);
        const labelRe = new RegExp(`(f["'])${oldNum}!(\\s*=)`);
        proposed = proposed.replace(labelRe, `$1${numStr}!$2`);
        const fibLabelRe = new RegExp(`(fib\\()${oldNum}(\\))`);
        proposed = proposed.replace(fibLabelRe, `$1${numStr}$2`);
      }
    }
    if (proposed !== currentCode) {
      actions.push({ type: 'focus_variable', name: varName });
      return {
        reply: `Previewing \`${varName} = ${numStr}\` in the live visualization first. Your program is untouched until you click **Apply to Program**.`,
        actions,
        proposal: makeProposal(`Set ${varName} to ${numStr}`, currentCode, proposed, language, currentSession),
        shouldAskBackendAi: false,
      };
    }
  }

  // 2c. Explicit factorial/fibonacci value prompt: e.g. "try factorial 6"
  const factM = prompt.match(/\b(factorial|fib(?:onacci)?)\s+(?:of\s+)?(\d{1,2})\b/i);
  if (factM) {
    const safeN = Math.min(8, Math.max(0, Number(factM[2])));
    const callRe = new RegExp(`(\\b(?:factorial|fib)\\s*\\(\\s*)(\\d+)(\\s*\\))`, 'i');
    const cm = currentCode.match(callRe);
    if (cm) {
      const oldNum = cm[2];
      let proposed = currentCode.replace(callRe, `$1${safeN}$3`);
      proposed = proposed.replace(new RegExp(`(f["'])${oldNum}!(\\s*=)`), `$1${safeN}!$2`);
      proposed = proposed.replace(new RegExp(`(fib\\()${oldNum}(\\))`), `$1${safeN}$2`);
      if (proposed !== currentCode) {
        return {
          reply: `Previewing input \`${safeN}\` on the live visualizer first (capped at 8 to keep traces fast). Approve below to modify your code.`,
          actions,
          proposal: makeProposal(`Run with input ${safeN}`, currentCode, proposed, language, currentSession),
          shouldAskBackendAi: false,
        };
      }
    }
  }

  // 2d. Add a print/log line for a variable: e.g. "add print for total"
  const printM = prompt.match(/\b(?:add|insert)\s+(?:a\s+)?(?:print|log|output)\s+(?:for|of|statement\s+for)?\s*([A-Za-z_][A-Za-z0-9_]*)\b/i);
  if (printM) {
    const v = printM[1];
    const logLine =
      language === 'python'
        ? `print("${v} =", ${v})`
        : language === 'java'
          ? `System.out.println("${v} = " + ${v});`
          : language === 'c'
            ? `printf("${v} = %d\\n", ${v});`
            : language === 'cpp'
              ? `std::cout << "${v} = " << ${v} << std::endl;`
              : `console.log("${v} =", ${v});`;
    const proposed = `${currentCode.trimEnd()}\n${logLine}\n`;
    actions.push({ type: 'tab', tab: 'console' });
    return {
      reply: `Previewing extra output for \`${v}\` first. Approve below to append \`${logLine}\` to your program.`,
      actions,
      proposal: makeProposal(`Print variable ${v}`, currentCode, proposed, language, currentSession),
      shouldAskBackendAi: false,
    };
  }

  // 2e. Replace X with Y: e.g. "replace <= with <"
  const replM = prompt.match(/\breplace\s+["'`]?([^"'`]+?)["'`]?\s+with\s+["'`]?([^"'`]+?)["'`]?$/i);
  if (replM) {
    const [, fromText, toText] = replM;
    if (fromText && currentCode.includes(fromText)) {
      const proposed = currentCode.split(fromText).join(toText);
      return {
        reply: `Previewing replacing \`${fromText}\` with \`${toText}\` on the visualizer first. Approve below to update the editor.`,
        actions,
        proposal: makeProposal(`Replace "${fromText}" → "${toText}"`, currentCode, proposed, language, currentSession),
        shouldAskBackendAi: false,
      };
    }
  }

  if (messages.length > 0) {
    return {
      reply: messages.join(' '),
      actions,
      proposal: null,
      shouldAskBackendAi: false,
    };
  }

  return {
    reply: '',
    actions: [],
    proposal: null,
    shouldAskBackendAi: true,
  };
}
