import { EmptyState } from '../components/EmptyState';
import { IconShield, IconSpark } from '../components/Icons';
import { PageHeader } from '../components/PageHeader';

const PROVIDER_CHAIN = [
  'Gemini API (primary)',
  'Groq (optional)',
  'OpenRouter (optional)',
  'Deterministic fallback',
];

export function AiAssistantPage() {
  return (
    <div className="stack">
      <PageHeader
        title="AI Assistant"
        badge="Coming in Phase 6"
        subtitle="Backend-only AI detective that explains observed execution facts, variable mutations, recursion, and exceptions."
      />

      <div className="grid-split-aside">
        <section
          className="panel panel--flush"
          style={{ display: 'flex', flexDirection: 'column', minHeight: 440 }}
          aria-label="AI conversation area"
        >
          <div className="panel-header panel-header--bordered">
            <div>
              <h2 className="panel-title">Trace-Grounded Q&amp;A</h2>
              <p className="panel-subtitle">
                AI responses will cite observed execution events separately from
                inferences.
              </p>
            </div>
            <span className="pill pill--warn">Not configured</span>
          </div>

          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: 20,
            }}
          >
            <EmptyState
              icon={<IconSpark size={20} />}
              badge="Phase 6"
              title="No AI provider connected yet"
              description="No simulated AI responses are shown here. After Phase 6 adds the modular backend provider manager, you can ask questions grounded in real execution traces."
            />
          </div>

          <div className="chat-composer">
            <input
              type="text"
              className="input-control"
              placeholder="Ask about an execution trace (available in Phase 6)…"
              disabled
              aria-label="AI prompt input"
            />
            <button type="button" className="btn btn--primary" disabled>
              Send
            </button>
          </div>
        </section>

        <aside className="stack">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Planned Fallback Chain</h2>
              <span className="pill">Backend Only</span>
            </div>
            <div className="chain-row">
              {PROVIDER_CHAIN.map((provider, index) => (
                <span
                  key={provider}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                >
                  <span
                    className={
                      index === 0 ? 'pill pill--blue' : 'pill'
                    }
                  >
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
              <h2 className="panel-title">Grounding &amp; Security Rules</h2>
              <IconShield size={17} />
            </div>
            <ul className="stack subtle-text" style={{ gap: 8 }}>
              <li>• API keys stay strictly in backend environment variables.</li>
              <li>• Free-model allowlist prevents accidental paid usage.</li>
              <li>• AI never fabricates or overwrites recorded trace events.</li>
              <li>• Facts, inferences, and suggestions are labeled clearly.</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
