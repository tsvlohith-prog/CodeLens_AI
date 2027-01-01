import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import {
  IconFolder,
  IconInfo,
  IconRefresh,
  IconShield,
  IconSpark,
} from '../components/Icons';
import { PageHeader } from '../components/PageHeader';
import {
  AgentApiError,
  fetchAgentConnectors,
  fetchAgentStatus,
  investigateRepository,
} from '../services/agentApi';
import {
  isPartialInvestigation,
  parseGithubRepoInput,
  validateGitRefInput,
  type AgentConnectorsResponse,
  type AgentInvestigateResponse,
  type AgentStatusResponse,
  type StaticFileAnalysis,
} from '../types/agent';

function describeStatusBadge(
  loading: boolean,
  status: AgentStatusResponse | null,
  error: string | null,
): { className: string; label: string } {
  if (loading && !status) {
    return { className: 'pill', label: 'Checking agent status…' };
  }
  if (error || !status) {
    return { className: 'pill pill--err', label: 'Backend agent unreachable' };
  }
  if (!status.sprites_enabled) {
    return { className: 'pill pill--warn', label: 'Sprite agent disabled' };
  }
  if (!status.token_configured || !status.sprite_configured) {
    return { className: 'pill pill--warn', label: 'Sprite config incomplete' };
  }
  if (!status.allowlist_configured) {
    return { className: 'pill pill--warn', label: 'Allowlist not configured' };
  }
  if (status.busy) {
    return { className: 'pill pill--blue', label: 'Investigation running' };
  }
  return { className: 'pill pill--ok', label: 'Agent ready · read-only' };
}

function formatErrorForUi(err: unknown): string {
  if (err instanceof AgentApiError) {
    switch (err.code) {
      case 'sprites_disabled':
        return 'Live Sprite investigation is disabled on the backend (SPRITES_ENABLED=false). No Sprite was started.';
      case 'repository_not_allowed':
        return 'Repository rejected: it is outside the backend SPRITES_ALLOWED_REPOS allowlist.';
      case 'repository_allowlist_not_configured':
        return 'Repository allowlist is not configured on the backend (SPRITES_ALLOWED_REPOS).';
      case 'connector_not_configured':
        return 'No authorized pinned GitHub connector is available for this Sprite.';
      case 'connector_discovery_unavailable':
        return 'Connector discovery is unavailable on the configured Sprite.';
      case 'agent_busy':
        return 'Another repository investigation is currently running. Try again once it finishes.';
      case 'request_timeout':
      case 'sprites_request_timeout':
      case 'exec_timeout':
        return 'The investigation timed out before finishing. Try a smaller file limit or retry later.';
      default:
        return err.status > 0 ? `HTTP ${err.status}: ${err.message}` : err.message;
    }
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'An unexpected error occurred.';
}

function FileAnalysisDetail({ file }: { file: StaticFileAnalysis }) {
  return (
    <div className="stack">
      <div className="repo-meta-grid">
        <div className="repo-meta-tile">
          <span className="stat-label">File</span>
          <span className="mono" style={{ fontSize: '0.84rem', wordBreak: 'break-all' }}>
            {file.path}
          </span>
        </div>
        <div className="repo-meta-tile">
          <span className="stat-label">Parse Status</span>
          <span className={file.parsed_ok ? 'pill pill--ok' : 'pill pill--err'}>
            {file.parsed_ok ? 'Valid Python AST' : 'Syntax error'}
          </span>
        </div>
        <div className="repo-meta-tile">
          <span className="stat-label">Lines / Size</span>
          <span className="mono" style={{ fontSize: '0.82rem' }}>
            {file.line_count} lines · {file.size_bytes} B
          </span>
        </div>
        <div className="repo-meta-tile">
          <span className="stat-label">Entry Points</span>
          <span className="mono" style={{ fontSize: '0.82rem' }}>
            {file.entry_points.length > 0
              ? file.entry_points.map((l) => `L${l}`).join(', ')
              : 'None'}
          </span>
        </div>
      </div>

      {file.analysis_truncated ? (
        <div className="viz-warning-box" role="status">
          Static AST analysis reached its node/depth cap for this file; findings may be partial.
        </div>
      ) : null}

      {file.syntax_error ? (
        <div className="notice notice--error" role="alert">
          {file.syntax_error}
        </div>
      ) : null}

      {file.module_docstring ? (
        <div className="repo-finding-card">
          <div className="stat-label">Module Docstring (untrusted text)</div>
          <p className="subtle-text" style={{ whiteSpace: 'pre-wrap' }}>
            {file.module_docstring}
          </p>
        </div>
      ) : null}

      {file.injection_flags.length > 0 ? (
        <div className="viz-warning-box" role="status">
          Prompt-injection markers detected (treated as inert data):{' '}
          <span className="mono">{file.injection_flags.join(', ')}</span>
        </div>
      ) : null}

      <div className="repo-finding-card">
        <div className="panel-header" style={{ marginBottom: 8 }}>
          <h3 className="panel-title">Imports</h3>
          <span className="pill">{file.imports.length}</span>
        </div>
        {file.imports.length === 0 ? (
          <p className="subtle-text">No imports detected.</p>
        ) : (
          <div className="viz-nested-chips">
            {file.imports.map((imp, idx) => (
              <span key={`${imp.module}-${imp.lineno}-${idx}`} className="viz-chip mono">
                {imp.module}
                <span className="viz-chip-idx">L{imp.lineno}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="repo-finding-card">
        <div className="panel-header" style={{ marginBottom: 8 }}>
          <h3 className="panel-title">Functions</h3>
          <span className="pill">{file.functions.length}</span>
        </div>
        {file.functions.length === 0 ? (
          <p className="subtle-text">No top-level functions detected.</p>
        ) : (
          <div className="viz-var-list">
            {file.functions.map((fn) => (
              <div key={`${fn.name}-${fn.lineno}`} className="viz-var-row">
                <div className="viz-var-head">
                  <span className="mono viz-var-name">
                    {fn.is_async ? 'async ' : ''}def {fn.name}({fn.args.join(', ')})
                  </span>
                  <span className="pill">
                    L{fn.lineno}
                    {fn.end_lineno ? `–${fn.end_lineno}` : ''}
                  </span>
                </div>
                {fn.decorators.length > 0 ? (
                  <div className="subtle-text mono">
                    @{fn.decorators.join(', @')}
                  </div>
                ) : null}
                {fn.docstring ? (
                  <p className="subtle-text" style={{ whiteSpace: 'pre-wrap' }}>
                    {fn.docstring}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="repo-finding-card">
        <div className="panel-header" style={{ marginBottom: 8 }}>
          <h3 className="panel-title">Classes</h3>
          <span className="pill">{file.classes.length}</span>
        </div>
        {file.classes.length === 0 ? (
          <p className="subtle-text">No classes detected.</p>
        ) : (
          <div className="viz-var-list">
            {file.classes.map((cls) => (
              <div key={`${cls.name}-${cls.lineno}`} className="viz-var-row">
                <div className="viz-var-head">
                  <span className="mono viz-var-name">
                    class {cls.name}
                    {cls.bases.length > 0 ? `(${cls.bases.join(', ')})` : ''}
                  </span>
                  <span className="pill">
                    L{cls.lineno}
                    {cls.end_lineno ? `–${cls.end_lineno}` : ''}
                  </span>
                </div>
                {cls.docstring ? (
                  <p className="subtle-text" style={{ whiteSpace: 'pre-wrap' }}>
                    {cls.docstring}
                  </p>
                ) : null}
                {cls.methods.length > 0 ? (
                  <div className="viz-nested-chips">
                    {cls.methods.map((m) => (
                      <span key={`${cls.name}.${m.name}-${m.lineno}`} className="viz-chip mono">
                        {m.name}({m.args.join(', ')})
                        <span className="viz-chip-idx">L{m.lineno}</span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="repo-finding-card">
        <div className="panel-header" style={{ marginBottom: 8 }}>
          <h3 className="panel-title">Static Risk Findings</h3>
          <span className={file.risky_patterns.length > 0 ? 'pill pill--warn' : 'pill pill--ok'}>
            {file.risky_patterns.length}
          </span>
        </div>
        {file.risky_patterns.length === 0 ? (
          <p className="subtle-text">No risky API patterns flagged by static AST inspection.</p>
        ) : (
          <div className="viz-nested-chips">
            {file.risky_patterns.map((finding, idx) => (
              <span
                key={`${finding.kind}-${finding.symbol}-${finding.lineno}-${idx}`}
                className="pill pill--warn mono"
              >
                {finding.kind}: {finding.symbol} @ L{finding.lineno}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ProjectExplorerPage() {
  const [agentStatus, setAgentStatus] = useState<AgentStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [connectorCheck, setConnectorCheck] = useState<AgentConnectorsResponse | null>(null);
  const [connectorLoading, setConnectorLoading] = useState(false);

  const [repoInput, setRepoInput] = useState('');
  const [refInput, setRefInput] = useState('');
  const [maxFiles, setMaxFiles] = useState(5);
  const [includeAi, setIncludeAi] = useState(true);

  const [investigating, setInvestigating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [investigation, setInvestigation] = useState<AgentInvestigateResponse | null>(null);
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(null);

  const loadStatus = useCallback(async (signal?: AbortSignal) => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const next = await fetchAgentStatus(signal);
      setAgentStatus(next);
    } catch (err) {
      if (err instanceof AgentApiError && err.code === 'cancelled') {
        return;
      }
      setAgentStatus(null);
      setStatusError(formatErrorForUi(err));
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadStatus(controller.signal);
    return () => controller.abort();
  }, [loadStatus]);

  const canUseRemoteAgent = Boolean(
    agentStatus?.sprites_enabled &&
      (agentStatus.token_configured || agentStatus.demo_mode) &&
      agentStatus.sprite_configured,
  );
  const canInvestigate = Boolean(
    canUseRemoteAgent && agentStatus?.allowlist_configured && !agentStatus.busy && !investigating,
  );

  const handleCheckConnector = async () => {
    setConnectorLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetchAgentConnectors();
      setConnectorCheck(res);
    } catch (err) {
      setConnectorCheck(null);
      setErrorMessage(formatErrorForUi(err));
    } finally {
      setConnectorLoading(false);
    }
  };

  const handleInvestigate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    if (!agentStatus?.sprites_enabled) {
      setErrorMessage(
        'Live Sprite investigation is disabled on the backend (SPRITES_ENABLED=false). No Sprite was started.',
      );
      return;
    }

    let parsedRepo;
    let validatedRef: string | null = null;
    try {
      parsedRepo = parseGithubRepoInput(repoInput);
      validatedRef = validateGitRefInput(refInput);
    } catch (err) {
      setErrorMessage(formatErrorForUi(err));
      return;
    }

    setInvestigating(true);
    try {
      const response = await investigateRepository({
        task: 'investigate_repo',
        owner: parsedRepo.owner,
        repo: parsedRepo.repo,
        ref: validatedRef,
        max_files: maxFiles,
        include_ai_explanation: includeAi,
        ai_mode_override: 'deterministic',
      });
      setInvestigation(response);
      const firstFile = response.result.files_analyzed[0]?.path ?? null;
      setSelectedFilePath(firstFile);
    } catch (err) {
      setErrorMessage(formatErrorForUi(err));
    } finally {
      setInvestigating(false);
      void loadStatus();
    }
  };

  const statusBadge = describeStatusBadge(statusLoading, agentStatus, statusError);
  const result = investigation?.result ?? null;
  const analyzedByPath = new Map(
    (result?.files_analyzed ?? []).map((file) => [file.path, file]),
  );
  const selectedFile =
    (selectedFilePath ? analyzedByPath.get(selectedFilePath) : undefined) ??
    result?.files_analyzed[0] ??
    null;
  const partialNotice = result ? isPartialInvestigation(result) : false;

  return (
    <div className="stack">
      <PageHeader
        title="Project Explorer"
        badge="Read-Only AST"
        subtitle="Inspect approved GitHub repositories statically through the Fly.io Sprites read-only connector. Repository code is never executed."
        actions={
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => void loadStatus()}
            disabled={statusLoading || investigating}
          >
            <IconRefresh size={14} />
            <span>Refresh Status</span>
          </button>
        }
      />

      {statusError ? (
        <div className="notice notice--error" role="alert">
          <IconInfo size={16} />
          <span>{statusError}</span>
        </div>
      ) : null}

      {agentStatus && !agentStatus.sprites_enabled ? (
        <div className="notice notice--info" role="status">
          <IconShield size={16} />
          <span>
            Live Sprite execution is currently <strong>disabled</strong> on the backend
            (<span className="mono">SPRITES_ENABLED=false</span>). No Sprite will be started
            automatically. All requests remain read-only (<span className="mono">GET</span>-only)
            and server-allowlist protected.
          </span>
        </div>
      ) : null}

      {agentStatus &&
      agentStatus.sprites_enabled &&
      agentStatus.allowlist_configured &&
      agentStatus.allowed_repos.length > 0 ? (
        <div className="notice notice--info" role="status">
          <IconShield size={16} />
          <span>
            {agentStatus.demo_mode ? 'Public read-only demo · approved repository: ' : 'Approved repositories: '}
            <span className="mono">{agentStatus.allowed_repos.join(', ')}</span>
          </span>
        </div>
      ) : null}

      <form
        className="studio-toolbar"
        aria-label="Repository investigation controls"
        onSubmit={(e) => void handleInvestigate(e)}
      >
        <div className="toolbar-group" style={{ flex: 1, minWidth: 260 }}>
          <input
            type="text"
            className="input-control"
            style={{ width: '100%', maxWidth: 340 }}
            placeholder="owner/repo or https://github.com/owner/repo"
            value={repoInput}
            onChange={(e) => setRepoInput(e.target.value)}
            disabled={investigating}
            aria-label="GitHub repository"
          />
          <input
            type="text"
            className="input-control"
            style={{ width: 130 }}
            placeholder="branch (optional)"
            value={refInput}
            onChange={(e) => setRefInput(e.target.value)}
            disabled={investigating}
            aria-label="Git branch or ref"
          />
          <select
            className="select-control"
            value={maxFiles}
            onChange={(e) => setMaxFiles(Number(e.target.value))}
            disabled={investigating}
            aria-label="Maximum Python files to analyze"
          >
            {[1, 2, 3, 5, 8, 10].map((count) => (
              <option key={count} value={count}>
                Max {count} {count === 1 ? 'file' : 'files'}
              </option>
            ))}
          </select>
          <label className="repo-checkbox-label">
            <input
              type="checkbox"
              checked={includeAi}
              onChange={(e) => setIncludeAi(e.target.checked)}
              disabled={investigating}
            />
            <span>AI summary</span>
          </label>
          <button
            type="submit"
            className="btn btn--primary btn--sm"
            disabled={!canInvestigate}
          >
            {investigating ? 'Investigating…' : 'Investigate Repository'}
          </button>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => void handleCheckConnector()}
            disabled={!canUseRemoteAgent || connectorLoading || investigating}
          >
            {connectorLoading ? 'Checking…' : 'Check Connector'}
          </button>
        </div>
        <span className={statusBadge.className}>{statusBadge.label}</span>
      </form>

      {investigating ? (
        <div className="notice notice--info" role="status">
          <span>
            Running bounded read-only AST investigation through the backend Sprite agent. Waiting
            for structured analysis response…
          </span>
        </div>
      ) : null}

      {errorMessage ? (
        <div className="notice notice--error" role="alert">
          <IconInfo size={16} />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {connectorCheck ? (
        <div
          className={
            connectorCheck.connector_configured ? 'notice notice--info' : 'viz-warning-box'
          }
          role="status"
        >
          <span>
            <strong>Connector check:</strong> {connectorCheck.message}
            {connectorCheck.connectors.length > 0
              ? ` (${connectorCheck.connectors
                  .map((c) => `${c.provider}: ${c.status}`)
                  .join(', ')})`
              : ''}
            {connectorCheck.partial_discovery ? ' — partial discovery reported.' : ''}
          </span>
        </div>
      ) : null}

      {result ? (
        <section className="panel" aria-label="Repository metadata">
          <div className="panel-header" style={{ marginBottom: 10 }}>
            <div>
              <h2 className="panel-title mono">
                {result.owner}/{result.repo}
              </h2>
              <p className="panel-subtitle">
                {result.description ?? 'No repository description returned.'}
              </p>
            </div>
            <div className="toolbar-group">
              <span className="pill pill--ok">Static AST only</span>
              <span className="pill pill--cyan">No code executed</span>
              <span className="pill">
                Branch: {result.ref ?? result.default_branch ?? 'default'}
              </span>
            </div>
          </div>

          <p className="subtle-text">{investigation?.untrusted_content_notice}</p>

          {partialNotice ? (
            <div className="viz-warning-box" role="status" style={{ marginTop: 10 }}>
              <strong>Partial result notice:</strong>{' '}
              {[
                result.tree_truncated ? 'repository tree was truncated' : null,
                result.truncated ? 'analysis reached size/file limits' : null,
                result.partial_discovery || result.discovery_truncated
                  ? 'connector discovery was partial'
                  : null,
                ...result.warnings,
              ]
                .filter((x): x is string => Boolean(x))
                .join('; ')}
            </div>
          ) : null}

          {result.readme_injection_flags.length > 0 ? (
            <div className="viz-warning-box" role="status" style={{ marginTop: 10 }}>
              <strong>README safety note:</strong> Prompt-injection markers detected as inert
              data (<span className="mono">{result.readme_injection_flags.join(', ')}</span>).
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="grid-sidebar-stage">
        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Repository Files</h2>
            <span className="pill">
              {result ? `${result.tree_preview.length} entries` : '0 files'}
            </span>
          </div>

          {!result ? (
            <EmptyState
              compact
              title="No repository investigated"
              description={
                agentStatus && !agentStatus.sprites_enabled
                  ? 'Enable SPRITES_ENABLED on the backend only when ready to inspect an allowlisted GitHub repository.'
                  : 'Enter an allowlisted GitHub repository above and run a read-only static investigation.'
              }
            />
          ) : result.tree_preview.length === 0 ? (
            <EmptyState
              compact
              title="Empty repository tree"
              description="The backend returned no file or folder entries for this ref."
            />
          ) : (
            <div className="repo-tree-list" role="list" aria-label="Repository tree preview">
              {result.tree_preview.map((entryPath) => {
                const analyzed = analyzedByPath.get(entryPath);
                const isActive = selectedFile?.path === entryPath;
                if (analyzed) {
                  return (
                    <button
                      key={entryPath}
                      type="button"
                      className={
                        isActive ? 'catalog-item catalog-item--active' : 'catalog-item'
                      }
                      onClick={() => setSelectedFilePath(entryPath)}
                    >
                      <span className="mono" style={{ fontSize: '0.78rem', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {entryPath}
                      </span>
                      <span className={analyzed.parsed_ok ? 'pill pill--ok' : 'pill pill--err'}>
                        {analyzed.parsed_ok ? 'AST' : 'ERR'}
                      </span>
                    </button>
                  );
                }
                return (
                  <div key={entryPath} className="repo-tree-entry mono" role="listitem">
                    {entryPath}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="panel-header">
            <h2 className="panel-title">Code Structure &amp; Findings</h2>
            <span className="pill">
              {result ? `${result.files_analyzed.length} analyzed` : 'Read-only'}
            </span>
          </div>

          {!result ? (
            <EmptyState
              icon={<IconFolder size={20} />}
              badge="Static Analysis Only"
              title={
                agentStatus && !agentStatus.sprites_enabled
                  ? 'Sprite agent disabled'
                  : 'Ready for an approved repository'
              }
              description="Results show repository metadata, file listings, imports, functions, classes, entry points, and static risk findings parsed from Python AST without executing repository code."
            />
          ) : selectedFile ? (
            <FileAnalysisDetail file={selectedFile} />
          ) : (
            <EmptyState
              compact
              title="No Python files analyzed"
              description="The investigation succeeded, but no Python files were analyzed within the selected limit."
            />
          )}
        </section>
      </div>

      {investigation?.ai_explanation ? (
        <section className="panel" aria-label="AI static-analysis summary">
          <div className="panel-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="icon-box">
                <IconSpark size={16} />
              </span>
              <div>
                <h2 className="panel-title">Static-Analysis Explanation</h2>
                <p className="panel-subtitle mono">
                  {investigation.ai_explanation.active_provider} ·{' '}
                  {investigation.ai_explanation.model}
                </p>
              </div>
            </div>
            <span
              className={
                investigation.ai_explanation.is_llm ? 'pill pill--cyan' : 'pill'
              }
            >
              {investigation.ai_explanation.is_llm ? 'LLM summary' : 'Deterministic summary'}
            </span>
          </div>
          <div className="stack">
            <p style={{ fontSize: '0.9rem' }}>{investigation.ai_explanation.summary}</p>
            {investigation.ai_explanation.observed_facts.length > 0 ? (
              <div className="repo-finding-card">
                <div className="stat-label" style={{ marginBottom: 6 }}>
                  Observed Facts
                </div>
                <ul className="repo-bullet-list">
                  {investigation.ai_explanation.observed_facts.map((fact, idx) => (
                    <li key={idx}>{fact.text}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {investigation.ai_explanation.inferences.length > 0 ? (
              <div className="repo-finding-card">
                <div className="stat-label" style={{ marginBottom: 6 }}>
                  Inferences
                </div>
                <ul className="repo-bullet-list">
                  {investigation.ai_explanation.inferences.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {investigation.ai_explanation.suggestions.length > 0 ? (
              <div className="repo-finding-card">
                <div className="stat-label" style={{ marginBottom: 6 }}>
                  Suggestions
                </div>
                <ul className="repo-bullet-list">
                  {investigation.ai_explanation.suggestions.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
