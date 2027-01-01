import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmptyState } from '../components/EmptyState';
import {
  IconFlowchart,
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
  fetchGithubAuthStatus,
  investigatePublicRepository,
  investigateRepository,
} from '../services/agentApi';
import {
  isPartialInvestigation,
  parseGithubRepoInput,
  validateGitRefInput,
  type AgentConnectorsResponse,
  type AgentInvestigateResponse,
  type AgentStatusResponse,
  type GitHubAuthStatusResponse,
  type RiskSeverity,
  type StaticFileAnalysis,
} from '../types/agent';

type RepoSourceMode = 'public' | 'connector';

interface SavedInvestigationBookmark {
  jobId: string;
  slug: string;
  ref: string | null;
  accessMode: 'public_api' | 'private_connector';
  savedAt: string;
  languages: string[];
  fileCount: number;
  riskCount: number;
}

const SAVED_STORAGE_KEY = 'codelens.savedInvestigations.v1';

function readSavedBookmarks(): SavedInvestigationBookmark[] {
  try {
    const raw = localStorage.getItem(SAVED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

function writeSavedBookmarks(items: SavedInvestigationBookmark[]): void {
  try {
    localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(items.slice(0, 20)));
  } catch {
    // Ignore storage errors
  }
}

function severityPillClass(severity: RiskSeverity): string {
  if (severity === 'high') return 'pill pill--err';
  if (severity === 'medium') return 'pill pill--warn';
  return 'pill';
}

function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function describeStatusBadge(
  sourceMode: RepoSourceMode,
  loading: boolean,
  status: AgentStatusResponse | null,
  error: string | null,
): { className: string; label: string } {
  if (sourceMode === 'public') {
    return error
      ? { className: 'pill pill--err', label: 'Backend unreachable' }
      : { className: 'pill pill--ok', label: 'Public API · no PAT' };
  }
  if (loading && !status) {
    return { className: 'pill', label: 'Checking agent status…' };
  }
  if (error || !status) {
    return { className: 'pill pill--err', label: 'Backend agent unreachable' };
  }
  if (!status.sprites_enabled) {
    return { className: 'pill pill--warn', label: 'Connector disabled' };
  }
  if (!(status.token_configured || status.demo_mode) || !status.sprite_configured) {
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
        return 'Live Sprite connector is disabled on the backend (SPRITES_ENABLED=false). Use "Public GitHub" mode for public repos.';
      case 'repository_not_allowed':
        return 'Repository rejected: it is outside the backend SPRITES_ALLOWED_REPOS allowlist. Switch to "Public GitHub" mode for public repositories.';
      case 'repository_allowlist_not_configured':
        return 'Repository allowlist is not configured on the backend (SPRITES_ALLOWED_REPOS).';
      case 'repository_not_found_or_private':
        return 'Repository or ref not found, or it is private. Public GitHub mode reads public repositories only.';
      case 'private_repository_denied':
        return 'This repository is private and cannot be analyzed without per-user GitHub authentication.';
      case 'github_rate_limited':
        return 'Public GitHub API rate limit reached (60 unauthenticated requests/hour). Wait and retry later.';
      case 'demo_rate_limited':
        return 'Demo rate limit reached. Please wait a moment and try again.';
      case 'connector_not_configured':
        return 'No authorized pinned GitHub connector is available for this Sprite.';
      case 'agent_busy':
        return 'Another repository investigation is currently running. Try again shortly.';
      case 'request_timeout':
      case 'sprites_request_timeout':
      case 'github_timeout':
      case 'exec_timeout':
        return 'The investigation timed out before finishing. Try a smaller file limit or retry.';
      default:
        return err.status > 0 ? `HTTP ${err.status}: ${err.message}` : err.message;
    }
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'An unexpected error occurred.';
}

function FileAnalysisDetail({
  file,
  onOpenFlowchart,
}: {
  file: StaticFileAnalysis;
  onOpenFlowchart?: (file: StaticFileAnalysis) => void;
}) {
  const methodLabel =
    file.analysis_method === 'python_ast'
      ? 'Python AST'
      : file.analysis_method === 'structural_heuristic'
        ? 'Structural heuristic'
        : 'Unsupported';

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
          <span className="stat-label">Language / Parser</span>
          <div className="toolbar-group">
            <span className="pill pill--cyan mono">{file.language}</span>
            <span className={file.parsed_ok ? 'pill pill--ok' : 'pill pill--err'}>
              {file.parsed_ok ? methodLabel : 'Parse/Balance error'}
            </span>
          </div>
        </div>
        <div className="repo-meta-tile">
          <span className="stat-label">Lines / Size</span>
          <span className="mono" style={{ fontSize: '0.82rem' }}>
            {file.line_count} lines · {file.size_bytes} B
          </span>
        </div>
        <div className="repo-meta-tile">
          <span className="stat-label">Entry Points</span>
          <div className="toolbar-group">
            <span className="mono" style={{ fontSize: '0.82rem' }}>
              {file.entry_points.length > 0
                ? file.entry_points.map((l) => `L${l}`).join(', ')
                : 'None'}
            </span>
            {onOpenFlowchart ? (
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => onOpenFlowchart(file)}
              >
                <IconFlowchart size={13} />
                <span>Flowchart</span>
              </button>
            ) : null}
          </div>
        </div>
      </div>

      {file.analysis_truncated ? (
        <div className="viz-warning-box" role="status">
          Static analysis reached its node/size limit for this file; findings may be partial.
        </div>
      ) : null}

      {file.syntax_error ? (
        <div className="notice notice--error" role="alert">
          <strong>Syntax / parser issue:</strong> {file.syntax_error}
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
          <h3 className="panel-title">Imports / Includes</h3>
          <span className="pill">{file.imports.length}</span>
        </div>
        {file.imports.length === 0 ? (
          <p className="subtle-text">No imports or includes detected.</p>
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
          <h3 className="panel-title">Functions / Methods</h3>
          <span className="pill">{file.functions.length}</span>
        </div>
        {file.functions.length === 0 ? (
          <p className="subtle-text">No functions or methods detected.</p>
        ) : (
          <div className="viz-var-list">
            {file.functions.map((fn) => (
              <div key={`${fn.name}-${fn.lineno}`} className="viz-var-row">
                <div className="viz-var-head">
                  <span className="mono viz-var-name">
                    {fn.is_async ? 'async ' : ''}
                    {fn.name}({fn.args.join(', ')})
                  </span>
                  <span className="pill">
                    L{fn.lineno}
                    {fn.end_lineno ? `–${fn.end_lineno}` : ''}
                  </span>
                </div>
                {fn.decorators.length > 0 ? (
                  <div className="subtle-text mono">@{fn.decorators.join(', @')}</div>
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
          <h3 className="panel-title">Classes / Structs / Interfaces</h3>
          <span className="pill">{file.classes.length}</span>
        </div>
        {file.classes.length === 0 ? (
          <p className="subtle-text">No classes, structs, or interfaces detected.</p>
        ) : (
          <div className="viz-var-list">
            {file.classes.map((cls) => (
              <div key={`${cls.name}-${cls.lineno}`} className="viz-var-row">
                <div className="viz-var-head">
                  <span className="mono viz-var-name">
                    {cls.name}
                    {cls.bases.length > 0 ? ` : ${cls.bases.join(', ')}` : ''}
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
          <p className="subtle-text">No risky coding patterns flagged by static inspection.</p>
        ) : (
          <div className="viz-var-list">
            {file.risky_patterns.map((finding, idx) => (
              <div
                key={`${finding.kind}-${finding.symbol}-${finding.lineno}-${idx}`}
                className="viz-var-row"
              >
                <div className="viz-var-head">
                  <span className="mono viz-var-name">
                    {finding.symbol} ({finding.kind})
                  </span>
                  <div className="toolbar-group">
                    <span className={severityPillClass(finding.severity)}>
                      {finding.severity.toUpperCase()}
                    </span>
                    <span className="pill mono">L{finding.lineno}</span>
                  </div>
                </div>
                {finding.explanation ? (
                  <p className="subtle-text">{finding.explanation}</p>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface ProjectExplorerPageProps {
  externalInvestigation?: AgentInvestigateResponse | null;
  onInvestigationChange?: (inv: AgentInvestigateResponse) => void;
  onOpenFlowchart?: (file: StaticFileAnalysis) => void;
}

export function ProjectExplorerPage({
  externalInvestigation = null,
  onInvestigationChange,
  onOpenFlowchart,
}: ProjectExplorerPageProps) {
  const [agentStatus, setAgentStatus] = useState<AgentStatusResponse | null>(null);
  const [authStatus, setAuthStatus] = useState<GitHubAuthStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [sourceMode, setSourceMode] = useState<RepoSourceMode>('public');
  const [connectorCheck, setConnectorCheck] = useState<AgentConnectorsResponse | null>(null);
  const [connectorLoading, setConnectorLoading] = useState(false);

  const [repoInput, setRepoInput] = useState('');
  const [refInput, setRefInput] = useState('');
  const [maxFiles, setMaxFiles] = useState(5);
  const [includeAi, setIncludeAi] = useState(true);

  const [investigating, setInvestigating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const [investigation, setInvestigation] = useState<AgentInvestigateResponse | null>(
    externalInvestigation,
  );
  const [selectedFilePath, setSelectedFilePath] = useState<string | null>(
    externalInvestigation?.result.files_analyzed[0]?.path ?? null,
  );
  const [savedBookmarks, setSavedBookmarks] = useState<SavedInvestigationBookmark[]>(
    readSavedBookmarks,
  );

  useEffect(() => {
    if (externalInvestigation && externalInvestigation.job_id !== investigation?.job_id) {
      setInvestigation(externalInvestigation);
      setSelectedFilePath(externalInvestigation.result.files_analyzed[0]?.path ?? null);
    }
  }, [externalInvestigation, investigation?.job_id]);

  const loadStatus = useCallback(async (signal?: AbortSignal) => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const [next, auth] = await Promise.all([
        fetchAgentStatus(signal),
        fetchGithubAuthStatus(signal).catch(() => null),
      ]);
      setAgentStatus(next);
      setAuthStatus(auth);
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

  const canUseConnector = Boolean(
    agentStatus?.sprites_enabled &&
      (agentStatus.token_configured || agentStatus.demo_mode) &&
      agentStatus.sprite_configured,
  );
  const canSubmit =
    !investigating &&
    (sourceMode === 'public'
      ? !statusError
      : Boolean(canUseConnector && agentStatus?.allowlist_configured && !agentStatus.busy));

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
    setSaveNote(null);

    if (sourceMode === 'connector' && !agentStatus?.sprites_enabled) {
      setErrorMessage(
        'Live Sprite connector is disabled on the backend (SPRITES_ENABLED=false). Switch to "Public GitHub" mode.',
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
      const req = {
        task: 'investigate_repo' as const,
        owner: parsedRepo.owner,
        repo: parsedRepo.repo,
        ref: validatedRef,
        max_files: maxFiles,
        include_ai_explanation: includeAi,
        ai_mode_override: 'deterministic' as const,
      };
      const response =
        sourceMode === 'public'
          ? await investigatePublicRepository(req)
          : await investigateRepository(req);
      setInvestigation(response);
      onInvestigationChange?.(response);
      setSelectedFilePath(response.result.files_analyzed[0]?.path ?? null);
    } catch (err) {
      setErrorMessage(formatErrorForUi(err));
    } finally {
      setInvestigating(false);
      void loadStatus();
    }
  };

  const handleSaveBookmark = () => {
    if (!investigation?.result.owner || !investigation.result.repo) return;
    const r = investigation.result;
    const langs = Array.from(new Set(r.files_analyzed.map((f) => f.language)));
    const riskCount = r.files_analyzed.reduce((acc, f) => acc + f.risky_patterns.length, 0);
    const entry: SavedInvestigationBookmark = {
      jobId: investigation.job_id,
      slug: `${r.owner}/${r.repo}`,
      ref: r.ref,
      accessMode: r.access_mode,
      savedAt: new Date().toISOString(),
      languages: langs,
      fileCount: r.files_analyzed.length,
      riskCount,
    };
    const next = [entry, ...savedBookmarks.filter((b) => b.jobId !== entry.jobId)].slice(0, 20);
    setSavedBookmarks(next);
    writeSavedBookmarks(next);
    setSaveNote('Saved to local bookmarks.');
  };

  const statusBadge = describeStatusBadge(sourceMode, statusLoading, agentStatus, statusError);
  const result = investigation?.result ?? null;
  const analyzedByPath = new Map(
    (result?.files_analyzed ?? []).map((file) => [file.path, file]),
  );
  const selectedFile =
    (selectedFilePath ? analyzedByPath.get(selectedFilePath) : undefined) ??
    result?.files_analyzed[0] ??
    null;
  const partialNotice = result ? isPartialInvestigation(result) : false;

  const totalLines = (result?.files_analyzed ?? []).reduce((a, f) => a + f.line_count, 0);
  const totalFuncs = (result?.files_analyzed ?? []).reduce((a, f) => a + f.functions.length, 0);
  const allRisks = (result?.files_analyzed ?? []).flatMap((f) => f.risky_patterns);
  const highRisks = allRisks.filter((r) => r.severity === 'high').length;
  const medRisks = allRisks.filter((r) => r.severity === 'medium').length;
  const lowRisks = allRisks.filter((r) => r.severity === 'low').length;
  const languagesFound = Array.from(new Set((result?.files_analyzed ?? []).map((f) => f.language)));

  return (
    <div className="stack">
      <PageHeader
        title="Project Explorer"
        badge="Multi-Language Static"
        subtitle="Investigate any public GitHub repository (Python, JS, TS, Java, C, C++) or the approved read-only Sprite connector repo. Code is never executed."
        actions={
          <div className="toolbar-group">
            {investigation ? (
              <>
                <button type="button" className="btn btn--sm" onClick={handleSaveBookmark}>
                  Save
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() =>
                    downloadJson(
                      `codelens-${result?.owner ?? 'repo'}-${result?.repo ?? 'scan'}.json`,
                      investigation,
                    )
                  }
                >
                  Export JSON
                </button>
              </>
            ) : null}
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => void loadStatus()}
              disabled={statusLoading || investigating}
            >
              <IconRefresh size={14} />
              <span>Refresh Status</span>
            </button>
          </div>
        }
      />

      {statusError ? (
        <div className="notice notice--error" role="alert">
          <IconInfo size={16} />
          <span>{statusError}</span>
        </div>
      ) : null}

      {saveNote ? (
        <div className="notice notice--info" role="status">
          <span>{saveNote}</span>
        </div>
      ) : null}

      <form
        className="studio-toolbar"
        aria-label="Repository investigation controls"
        onSubmit={(e) => void handleInvestigate(e)}
      >
        <div className="toolbar-group" style={{ flex: 1, minWidth: 260 }}>
          <div className="viz-mode-switch" role="group" aria-label="Repository access mode">
            <button
              type="button"
              className={sourceMode === 'public' ? 'tab-btn tab-btn--active' : 'tab-btn'}
              onClick={() => setSourceMode('public')}
            >
              Public GitHub
            </button>
            <button
              type="button"
              className={sourceMode === 'connector' ? 'tab-btn tab-btn--active' : 'tab-btn'}
              onClick={() => setSourceMode('connector')}
            >
              Approved Connector
            </button>
          </div>
          <input
            type="text"
            className="input-control"
            style={{ width: '100%', maxWidth: 320 }}
            placeholder={
              sourceMode === 'public'
                ? 'Any public owner/repo (e.g. pallets/click)'
                : 'Approved repo (tsvlohith-eng/test-repo)'
            }
            value={repoInput}
            onChange={(e) => setRepoInput(e.target.value)}
            disabled={investigating}
            aria-label="GitHub repository"
          />
          <input
            type="text"
            className="input-control"
            style={{ width: 120 }}
            placeholder="branch (opt)"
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
            aria-label="Maximum files to analyze"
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
          <button type="submit" className="btn btn--primary btn--sm" disabled={!canSubmit}>
            {investigating ? 'Investigating…' : 'Investigate Repository'}
          </button>
          {sourceMode === 'connector' ? (
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => void handleCheckConnector()}
              disabled={!canUseConnector || connectorLoading || investigating}
            >
              {connectorLoading ? 'Checking…' : 'Check Connector'}
            </button>
          ) : null}
        </div>
        <span className={statusBadge.className}>{statusBadge.label}</span>
      </form>

      {sourceMode === 'connector' && agentStatus && agentStatus.allowed_repos.length > 0 ? (
        <div className="notice notice--info" role="status">
          <IconShield size={16} />
          <span>
            {agentStatus.demo_mode
              ? 'Pinned connector (read-only) · approved repository: '
              : 'Approved repositories: '}
            <span className="mono">{agentStatus.allowed_repos.join(', ')}</span>
          </span>
        </div>
      ) : null}

      {sourceMode === 'public' ? (
        <div className="notice notice--info" role="status">
          <IconShield size={16} />
          <span>
            Unauthenticated HTTPS <span className="mono">GET</span>-only requests via the backend
            to GitHub&apos;s public REST API (zero PAT used; 60 req/hr public quota; cached 5 min).
            Supports Python, JavaScript, TypeScript, Java, C, and C++.
            {authStatus && !authStatus.live_login_enabled
              ? ' Private user repos require GitHub App OAuth (architected in Phase 13).'
              : ''}
          </span>
        </div>
      ) : null}

      {investigating ? (
        <div className="notice notice--info" role="status">
          <span>
            Fetching repository metadata and running static multi-language analysis (no code
            executed)…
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
          </span>
        </div>
      ) : null}

      {result ? (
        <section className="panel" aria-label="Repository metadata and overview">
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
              <span
                className={
                  result.access_mode === 'public_api' ? 'pill pill--blue' : 'pill pill--ok'
                }
              >
                {result.access_mode === 'public_api'
                  ? 'Public API · no PAT'
                  : 'Pinned Connector'}
              </span>
              {result.cached ? <span className="pill">Cached</span> : null}
              <span className="pill pill--cyan">No code executed</span>
              <span className="pill">
                Branch: {result.ref ?? result.default_branch ?? 'default'}
              </span>
            </div>
          </div>

          <div className="grid-4" style={{ marginBottom: 10 }}>
            <div className="repo-meta-tile">
              <span className="stat-label">Files / Lines</span>
              <span className="mono">
                {result.files_analyzed.length} files · {totalLines} lines
              </span>
            </div>
            <div className="repo-meta-tile">
              <span className="stat-label">Functions / Methods</span>
              <span className="mono">{totalFuncs}</span>
            </div>
            <div className="repo-meta-tile">
              <span className="stat-label">Risk Severity</span>
              <div className="toolbar-group">
                <span className={highRisks > 0 ? 'pill pill--err' : 'pill'}>H:{highRisks}</span>
                <span className={medRisks > 0 ? 'pill pill--warn' : 'pill'}>M:{medRisks}</span>
                <span className="pill">L:{lowRisks}</span>
              </div>
            </div>
            <div className="repo-meta-tile">
              <span className="stat-label">Languages</span>
              <div className="toolbar-group">
                {languagesFound.length > 0 ? (
                  languagesFound.map((l) => (
                    <span key={l} className="pill pill--cyan mono">
                      {l}
                    </span>
                  ))
                ) : (
                  <span className="subtle-text">None analyzed</span>
                )}
              </div>
            </div>
          </div>

          <p className="subtle-text">{investigation?.untrusted_content_notice}</p>

          {partialNotice ? (
            <div className="viz-warning-box" role="status" style={{ marginTop: 10 }}>
              <strong>Partial result notice:</strong>{' '}
              {[
                result.tree_truncated ? 'repository tree truncated' : null,
                result.truncated ? 'file/size limit reached' : null,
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
              description="Enter any public GitHub repository (owner/repo) above, or switch to Approved Connector for tsvlohith-eng/test-repo."
            />
          ) : result.tree_preview.length === 0 ? (
            <EmptyState
              compact
              title="Empty repository tree"
              description="No file or directory entries were returned for this branch."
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
                      <span
                        className="mono"
                        style={{
                          fontSize: '0.78rem',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {entryPath}
                      </span>
                      <span className={analyzed.parsed_ok ? 'pill pill--ok' : 'pill pill--err'}>
                        {analyzed.language === 'python' ? 'AST' : analyzed.language.slice(0, 3)}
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
              title="Ready for multi-language inspection"
              description="Analyzes Python (full AST), JavaScript, TypeScript, Java, C, and C++ (structural heuristics) without executing repository code."
            />
          ) : selectedFile ? (
            <FileAnalysisDetail file={selectedFile} onOpenFlowchart={onOpenFlowchart} />
          ) : (
            <EmptyState
              compact
              title="No supported source files analyzed"
              description="Try another branch or repository containing Python, JS, TS, Java, C, or C++ files."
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
            <span className={investigation.ai_explanation.is_llm ? 'pill pill--cyan' : 'pill'}>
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

      {savedBookmarks.length > 0 ? (
        <section className="panel" aria-label="Saved investigations">
          <div className="panel-header">
            <h2 className="panel-title">Saved Investigations (Local Browser)</h2>
            <span className="pill">{savedBookmarks.length}</span>
          </div>
          <div className="viz-nested-chips">
            {savedBookmarks.map((b) => (
              <span key={b.jobId} className="viz-chip mono">
                {b.slug} ({b.fileCount}f · {b.riskCount}r)
              </span>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
