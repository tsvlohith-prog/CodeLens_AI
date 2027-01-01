import { useEffect, useState } from 'react';
import { AiChatPanel } from '../components/AiChatPanel';
import { IconShield } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import type { EditorLanguageId } from '../editor/languages';
import type { CodeChangeProposal } from '../engines/aiChatCopilot';
import { runBrowserLocalTrace } from '../engines/liveTracer';
import { fetchAiStatus, type AiStatusSnapshot } from '../services/aiApi';

interface AiAssistantPageProps {
  code: string;
  language: EditorLanguageId;
  onApplyCode: (nextCode: string, nextLang: EditorLanguageId) => void;
}

const PROVIDER_CHAIN = [
  'Gemini API (primary)',
  'Groq (BYOK)',
  'OpenRouter (BYOK)',
  'Deterministic fallback',
];

export function AiAssistantPage({
  code,
  language,
  onApplyCode,
}: AiAssistantPageProps) {
  const [aiStatus, setAiStatus] = useState<AiStatusSnapshot | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchAiStatus(controller.signal)
      .then((snap) => {
        if (!controller.signal.aborted) setAiStatus(snap);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setStatusError(err instanceof Error ? err.message : 'Unavailable');
        }
      });
    return () => controller.abort();
  }, []);

  const currentSession = runBrowserLocalTrace(code, language).session;

  const providerLabel = aiStatus
    ? `${aiStatus.effective_provider} · ${aiStatus.effective_model}`
    : statusError
      ? 'Local Copilot Fallback'
      : 'Connecting…';

  const handleApply = (proposal: CodeChangeProposal) => {
    onApplyCode(proposal.proposedCode, proposal.proposedLanguage);
  };

  return (
    <div className="stack">
      <PageHeader
        title="AI Assistant"
        badge="Voice + Visual Copilot"
        subtitle="Speak or type commands to inspect your code, preview changes on the live trace first, and apply edits to Code Studio only with explicit approval."
      />

      <div className="grid-split-aside">
        <AiChatPanel
          currentCode={code}
          language={language}
          currentSession={currentSession}
          providerLabel={providerLabel}
          onApplyProposal={handleApply}
        />

        <aside className="stack">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Live Backend AI Status</h2>
              <span className={aiStatus ? 'pill pill--ok' : 'pill pill--warn'}>
                {aiStatus ? aiStatus.active_mode : statusError ? 'Offline' : 'Checking'}
              </span>
            </div>
            {aiStatus ? (
              <dl className="details-list">
                <div className="details-row">
                  <dt>Effective Provider</dt>
                  <dd className="mono">{aiStatus.effective_provider}</dd>
                </div>
                <div className="details-row">
                  <dt>Model</dt>
                  <dd className="mono">{aiStatus.effective_model}</dd>
                </div>
                <div className="details-row">
                  <dt>Platform Gemini</dt>
                  <dd>{aiStatus.platform_gemini_available ? 'Ready' : 'Fallback active'}</dd>
                </div>
                <div className="details-row">
                  <dt>Requests Today</dt>
                  <dd className="mono">
                    {aiStatus.platform_requests_used_today} / {aiStatus.platform_daily_limit}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="subtle-text">
                {statusError
                  ? `Backend AI status unavailable (${statusError}). Local voice & preview copilot still works.`
                  : 'Checking backend provider status…'}
              </p>
            )}
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Provider Fallback Chain</h2>
              <span className="pill">Backend Only</span>
            </div>
            <div className="chain-row">
              {PROVIDER_CHAIN.map((provider, index) => (
                <span
                  key={provider}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                >
                  <span className={index === 0 ? 'pill pill--blue' : 'pill'}>
                    {provider}
                  </span>
                  {index < PROVIDER_CHAIN.length - 1 ? (
                    <span className="chain-arrow" aria-hidden="true">
                      →
                    </span>
                  ) : null}
                </span>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Permission &amp; Safety Rules</h2>
              <IconShield size={17} />
            </div>
            <ul className="stack subtle-text" style={{ gap: 8 }}>
              <li>• Changes are previewed on the visualization before touching code.</li>
              <li>• Code Studio edits only apply after you click Apply to Program.</li>
              <li>• Voice capture uses browser Web Speech API (zero server audio upload).</li>
              <li>• API keys stay strictly in backend memory; never stored in browser.</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
