import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  planCopilotResponse,
  type CodeChangeProposal,
  type VisualizationAction,
} from '../engines/aiChatCopilot';
import type { EditorLanguageId } from '../editor/languages';
import { askAiExplain } from '../services/aiApi';
import type { TraceSession } from '../types/trace';
import { IconCheck, IconClose, IconMic, IconSend, IconSpark } from './Icons';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  proposal?: CodeChangeProposal;
  proposalState?: 'previewing' | 'applied' | 'rejected';
  meta?: string;
}

interface AiChatPanelProps {
  currentCode: string;
  language: EditorLanguageId;
  currentSession: TraceSession | null;
  onVisualActions?: (actions: VisualizationAction[]) => void;
  onPreviewProposal?: (proposal: CodeChangeProposal) => void;
  onApplyProposal?: (proposal: CodeChangeProposal) => void;
  onRejectProposal?: (proposalId: string) => void;
  compact?: boolean;
  providerLabel?: string;
}

const QUICK_PROMPTS = [
  'Play 0.5x',
  'Next step',
  'Set n to 6',
  'Change array to [9, 3, 7, 1]',
  'Explain what this code does',
];

export function AiChatPanel({
  currentCode,
  language,
  currentSession,
  onVisualActions,
  onPreviewProposal,
  onApplyProposal,
  onRejectProposal,
  compact = false,
  providerLabel,
}: AiChatPanelProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Speak or type commands to control the visualization first (e.g. "Play 0.5x", "Highlight total", "Jump to step 4") or preview code edits (e.g. "Set n to 6", "Change array to [9, 3, 7, 1]"). I never modify your code until you click Apply.',
      meta: 'Visualization-First Copilot',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [voiceNote, setVoiceNote] = useState<string | null>(null);

  const speakIfEnabled = (text: string) => {
    if (!ttsEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text.replace(/[*`#]/g, '').slice(0, 260));
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore synthesis unavailability
    }
  };

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const speechSupported = getSpeechRecognitionCtor() !== null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, sending]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore teardown stop error
      }
    };
  }, []);

  const submitPrompt = async (rawPrompt: string) => {
    const prompt = rawPrompt.trim();
    if (!prompt || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now().toString(36)}`,
      role: 'user',
      text: prompt,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setInterimText('');

    const plan = planCopilotResponse(prompt, currentCode, language, currentSession);

    if (plan.actions.length > 0 && onVisualActions) {
      onVisualActions(plan.actions);
    }

    if (plan.proposal) {
      onPreviewProposal?.(plan.proposal);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now().toString(36)}`,
          role: 'assistant',
          text: plan.reply,
          proposal: plan.proposal!,
          proposalState: 'previewing',
          meta: 'Previewing on Visualizer · Approval Required',
        },
      ]);
      return;
    }

    if (!plan.shouldAskBackendAi) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now().toString(36)}`,
          role: 'assistant',
          text: plan.reply,
          meta: 'Instant Visualization Action',
        },
      ]);
      return;
    }

    setSending(true);
    try {
      const explain = await askAiExplain(prompt, currentCode);
      const extras: string[] = [];
      if (explain.observed_facts.length > 0) {
        extras.push(
          `Key details: ${explain.observed_facts.slice(0, 3).map((f) => f.text).join(' • ')}`,
        );
      }
      if (explain.suggestions.length > 0) {
        extras.push(`Tip: ${explain.suggestions[0]}`);
      }
      const replyText = [explain.summary, ...extras].join('\n\n');
      speakIfEnabled(explain.summary);
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now().toString(36)}`,
          role: 'assistant',
          text: replyText,
          meta: `${explain.active_provider} · ${explain.model} (${explain.latency_ms.toFixed(0)} ms)`,
        },
      ]);
    } catch {
      const stepCount = currentSession?.events.length ?? 0;
      const outText = currentSession?.stdout.trim();
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now().toString(36)}`,
          role: 'assistant',
          text:
            stepCount > 0
              ? `Current ${language} trace captured ${stepCount} events (${currentSession?.status}).${outText ? ` Output: ${outText}` : ''} Try asking "Highlight <var>", "Set n to 6", or "Add print for <var>" to preview visual changes first.`
              : 'No active trace loaded yet. Click "Trace Code" above, or ask me to switch to a sample like "Set n to 6".',
          meta: 'Local Trace Helper (backend AI offline)',
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitPrompt(input);
  };

  const handleToggleVoice = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceNote(
        'Voice input uses the browser Web Speech API (supported in Chrome/Edge). Type your prompt below instead.',
      );
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    setVoiceNote(null);
    setInterimText('');
    const recog = new Ctor();
    recog.lang = 'en-US';
    recog.continuous = false;
    recog.interimResults = true;
    recognitionRef.current = recog;

    let finalTranscript = '';
    recog.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalTranscript += chunk;
        } else {
          interim += chunk;
        }
      }
      setInterimText(interim || finalTranscript);
      if (finalTranscript.trim()) {
        setInput(finalTranscript.trim());
      }
    };
    recog.onerror = (event) => {
      setListening(false);
      setVoiceNote(
        event.error === 'not-allowed'
          ? 'Microphone permission denied. Allow mic access in your browser to use voice input.'
          : `Voice capture stopped (${event.error ?? 'unknown'}).`,
      );
    };
    recog.onend = () => {
      setListening(false);
      if (finalTranscript.trim()) {
        void submitPrompt(finalTranscript.trim());
      }
    };

    try {
      setListening(true);
      recog.start();
    } catch {
      setListening(false);
      setVoiceNote('Could not start microphone recognition.');
    }
  };

  const handleApply = (msgId: string, proposal: CodeChangeProposal) => {
    onApplyProposal?.(proposal);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, proposalState: 'applied' } : m,
      ),
    );
  };

  const handleReject = (msgId: string, proposalId: string) => {
    onRejectProposal?.(proposalId);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, proposalState: 'rejected' } : m,
      ),
    );
  };

  return (
    <section
      className={`panel panel--flush ai-chat-panel${compact ? ' ai-chat-panel--compact' : ''}`}
      aria-label="AI Voice and Visualization Chat"
    >
      <div className="panel-header panel-header--bordered">
        <div className="toolbar-group">
          <span className="icon-box" style={{ width: 28, height: 28 }}>
            <IconSpark size={14} />
          </span>
          <div>
            <h2 className="panel-title">AI Visual Copilot</h2>
            <p className="panel-subtitle">
              Audio + text · Updates visualization first, edits code only with your permission
            </p>
          </div>
        </div>
        <div className="toolbar-group">
          <button
            type="button"
            className={`btn btn--sm${ttsEnabled ? ' btn--primary' : ''}`}
            onClick={() => setTtsEnabled((v) => !v)}
            title="Toggle browser voice output (SpeechSynthesis)"
          >
            {ttsEnabled ? 'Voice Out: On' : 'Voice Out: Off'}
          </button>
          <span className="pill pill--cyan">
            {providerLabel ?? 'Deterministic + Live Local'}
          </span>
          {listening ? (
            <span className="pill pill--err mic-live-pill" role="status">
              Listening…
            </span>
          ) : null}
        </div>
      </div>

      <div className="chat-messages" role="log" aria-live="polite">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`chat-bubble chat-bubble--${msg.role === 'user' ? 'user' : 'ai'}`}
          >
            <div className="chat-bubble-text">{msg.text}</div>
            {msg.proposal ? (
              <div className="proposal-card">
                <div className="proposal-head">
                  <span className="mono" style={{ fontWeight: 600 }}>
                    {msg.proposal.summary}
                  </span>
                  <span
                    className={
                      msg.proposalState === 'applied'
                        ? 'pill pill--ok'
                        : msg.proposalState === 'rejected'
                          ? 'pill'
                          : 'pill pill--warn'
                    }
                  >
                    {msg.proposalState === 'applied'
                      ? 'Applied to Program'
                      : msg.proposalState === 'rejected'
                        ? 'Rejected'
                        : 'Previewing First'}
                  </span>
                </div>
                <div className="proposal-stats mono">
                  <span>
                    Steps: {msg.proposal.originalSteps} → {msg.proposal.proposedSteps}
                  </span>
                  <span>
                    Output:{' '}
                    {msg.proposal.proposedStdout
                      ? msg.proposal.proposedStdout.replace(/\n/g, ' · ').slice(0, 60)
                      : '(none)'}
                  </span>
                </div>
                <div className="diff-box mono" aria-label="Proposed code diff">
                  {msg.proposal.diffLines.map((line, idx) => (
                    <div
                      key={`${msg.proposal!.id}-${idx}`}
                      className={`diff-line diff-line--${line.kind}`}
                    >
                      <span className="diff-sign">
                        {line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}
                      </span>
                      <span>{line.text || ' '}</span>
                    </div>
                  ))}
                </div>
                {msg.proposalState === 'previewing' ? (
                  <div className="toolbar-group" style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => handleApply(msg.id, msg.proposal!)}
                    >
                      <IconCheck size={13} />
                      <span>Apply to Program</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => handleReject(msg.id, msg.proposal!.id)}
                    >
                      <IconClose size={13} />
                      <span>Reject Preview</span>
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {msg.meta ? <div className="chat-bubble-meta">{msg.meta}</div> : null}
          </div>
        ))}
        {sending ? (
          <div className="chat-bubble chat-bubble--ai">
            <span className="subtle-text">Thinking with trace context…</span>
          </div>
        ) : null}
        <div ref={endRef} />
      </div>

      <div className="chat-quick-chips" role="group" aria-label="Quick AI commands">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            className="chip-btn"
            onClick={() => void submitPrompt(q)}
            disabled={sending}
          >
            {q}
          </button>
        ))}
      </div>

      {voiceNote ? (
        <div className="viz-warning-box" style={{ margin: '0 14px 8px' }} role="status">
          {voiceNote}
        </div>
      ) : null}

      {interimText && listening ? (
        <div className="chat-interim mono" role="status">
          Heard: &ldquo;{interimText}&rdquo;
        </div>
      ) : null}

      <form className="chat-composer" onSubmit={handleSubmit}>
        <button
          type="button"
          className={`btn btn--icon mic-btn${listening ? ' mic-btn--listening' : ''}`}
          onClick={handleToggleVoice}
          aria-label={listening ? 'Stop voice input' : 'Start voice input'}
          title={
            speechSupported
              ? listening
                ? 'Stop listening'
                : 'Speak a command (Web Speech API)'
              : 'Voice input requires Chrome/Edge Web Speech API'
          }
        >
          <IconMic size={16} />
        </button>
        <input
          type="text"
          className="input-control"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder='Ask or command: "Set n to 6", "Highlight total", "Play 0.5x"…'
          aria-label="AI voice and chat prompt input"
        />
        <button
          type="submit"
          className="btn btn--primary"
          disabled={sending || !input.trim()}
        >
          <IconSend size={14} />
          <span>Send</span>
        </button>
      </form>
    </section>
  );
}
