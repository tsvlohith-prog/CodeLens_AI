export type AgentTaskType = 'discover_connectors' | 'investigate_repo' | 'inspect_file';

export type AgentProviderMode =
  | 'platform_gemini'
  | 'byok_gemini'
  | 'byok_groq'
  | 'byok_openrouter'
  | 'deterministic';

export interface ConnectorSummary {
  provider: string;
  connection_id_hint: string | null;
  status: string;
  allowed_for_sprite: boolean;
  reason_code: string | null;
}

export interface AgentStatusResponse {
  deployment_scope: 'single_user_local_dev';
  sprites_enabled: boolean;
  token_configured: boolean;
  sprite_configured: boolean;
  connector_configured: boolean;
  allowlist_configured: boolean;
  allowed_repos: string[];
  demo_mode: boolean;
  arbitrary_remote_exec_enabled: false;
  static_analysis_only: true;
  api_version: string;
  busy: boolean;
  message: string;
}

export interface AgentConnectorsResponse {
  discovery_available: boolean;
  connector_configured: boolean;
  partial_discovery: boolean;
  discovery_truncated: boolean;
  reason_code: string | null;
  connectors: ConnectorSummary[];
  available_providers: string[];
  warnings: string[];
  message: string;
}

export interface AstImportSummary {
  module: string;
  lineno: number;
}

export interface AstFunctionSummary {
  name: string;
  lineno: number;
  end_lineno: number | null;
  args: string[];
  decorators: string[];
  is_async: boolean;
  docstring: string | null;
}

export interface AstClassSummary {
  name: string;
  lineno: number;
  end_lineno: number | null;
  bases: string[];
  decorators: string[];
  methods: AstFunctionSummary[];
  docstring: string | null;
}

export type SupportedAnalysisLanguage =
  | 'python'
  | 'javascript'
  | 'typescript'
  | 'java'
  | 'c'
  | 'cpp'
  | 'unsupported';

export type AnalysisMethod = 'python_ast' | 'structural_heuristic' | 'unsupported';

export type RiskSeverity = 'high' | 'medium' | 'low';

export interface RiskyPatternFinding {
  kind: string;
  symbol: string;
  lineno: number;
  severity: RiskSeverity;
  explanation: string | null;
}

export interface StaticFileAnalysis {
  path: string;
  language: SupportedAnalysisLanguage;
  analysis_method: AnalysisMethod;
  size_bytes: number;
  line_count: number;
  parsed_ok: boolean;
  syntax_error: string | null;
  module_docstring: string | null;
  imports: AstImportSummary[];
  functions: AstFunctionSummary[];
  classes: AstClassSummary[];
  entry_points: number[];
  risky_patterns: RiskyPatternFinding[];
  injection_flags: string[];
  analysis_truncated: boolean;
}

export interface RepoInvestigationResult {
  ok: boolean;
  task: string;
  static_analysis_only: true;
  executed_repo_code: false;
  connector_configured: boolean;
  discovery_available: boolean;
  partial_discovery: boolean;
  discovery_truncated: boolean;
  discovery_reason_code: string | null;
  connectors: ConnectorSummary[];
  available_providers: string[];
  access_mode: 'private_connector' | 'public_api';
  cached: boolean;
  owner: string | null;
  repo: string | null;
  ref: string | null;
  default_branch: string | null;
  description: string | null;
  tree_preview: string[];
  tree_truncated: boolean;
  files_analyzed: StaticFileAnalysis[];
  readme_injection_flags: string[];
  truncated: boolean;
  warnings: string[];
  error: string | null;
}

export interface AgentHistoryItem {
  job_id: string;
  owner: string;
  repo: string;
  ref: string | null;
  access_mode: string;
  languages: string[];
  file_count: number;
  risk_count: number;
  high_risk_count: number;
  truncated: boolean;
  created_at: string;
}

export interface AgentHistoryResponse {
  items: AgentHistoryItem[];
}

export interface GitHubAuthStatusResponse {
  recommended_model: string;
  configured: boolean;
  live_login_enabled: boolean;
  token_storage_policy: string;
  frontend_token_storage: boolean;
  uses_demo_pat: boolean;
  required_env_vars: string[];
  message: string;
}

export interface ObservedFactSummary {
  text: string;
  seq: number | null;
  line: number | null;
}

export interface AIExplanationSummary {
  summary: string;
  observed_facts: ObservedFactSummary[];
  inferences: string[];
  suggestions: string[];
  requested_mode: AgentProviderMode;
  active_provider: string;
  provider_mode: AgentProviderMode;
  billing_scope: string;
  model: string;
  is_llm: boolean;
  fallback_used: boolean;
  fallback_reason: string | null;
  trace_grounded: boolean;
  trace_source_mode: string | null;
  trace_session_id: string | null;
  latency_ms: number;
  usage: {
    input_tokens: number | null;
    output_tokens: number | null;
    total_tokens: number | null;
  } | null;
  warnings: string[];
  privacy_notice: string;
}

export interface AgentInvestigateRequest {
  task?: 'investigate_repo' | 'inspect_file';
  owner: string;
  repo: string;
  ref?: string | null;
  target_path?: string | null;
  max_files?: number;
  include_ai_explanation?: boolean;
  ai_question?: string;
  ai_mode_override?: AgentProviderMode | null;
}

export interface AgentInvestigateResponse {
  job_id: string;
  result: RepoInvestigationResult;
  static_analysis_only: true;
  executed_repo_code: false;
  untrusted_content_notice: string;
  ai_explanation: AIExplanationSummary | null;
}

export interface ParsedGithubRepo {
  owner: string;
  repo: string;
  slug: string;
}

const OWNER_REPO_SEGMENT_RE = /^[A-Za-z0-9_.\-]{1,100}$/;
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9_.\-/]{0,127}$/;

function isValidRepoSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    segment !== '.' &&
    segment !== '..' &&
    !segment.includes('..') &&
    OWNER_REPO_SEGMENT_RE.test(segment)
  );
}

/**
 * Strictly parses either `owner/repo` or `https://github.com/owner/repo`.
 * Rejects non-GitHub hosts, userinfo, queries, fragments, traversal, and extra paths.
 */
export function parseGithubRepoInput(raw: string): ParsedGithubRepo {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Enter a GitHub repository as owner/repo or https://github.com/owner/repo.');
  }
  if (trimmed.includes('\\') || /[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new Error('Repository identifier contains invalid characters.');
  }

  let owner = '';
  let repo = '';

  if (/^[A-Za-z][A-Za-z0-9+.\-]*:\/\//.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error('Enter a valid https://github.com/owner/repo URL.');
    }
    if (
      parsed.protocol !== 'https:' ||
      parsed.hostname.toLowerCase() !== 'github.com' ||
      parsed.port !== '' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.search !== '' ||
      parsed.hash !== ''
    ) {
      throw new Error('Only clean https://github.com/owner/repo URLs are supported.');
    }
    const parts = parsed.pathname.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length !== 2) {
      throw new Error('GitHub URL must point to a repository root (owner/repo).');
    }
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');
  } else {
    if (trimmed.includes('?') || trimmed.includes('#') || trimmed.includes('%') || /\s/.test(trimmed)) {
      throw new Error('Use exact owner/repo format without spaces, queries, or fragments.');
    }
    const parts = trimmed.replace(/^\/+|\/+$/g, '').split('/');
    if (parts.length !== 2) {
      throw new Error('Use exact owner/repo format (for example, owner/repository).');
    }
    owner = parts[0];
    repo = parts[1].replace(/\.git$/i, '');
  }

  if (!isValidRepoSegment(owner) || !isValidRepoSegment(repo)) {
    throw new Error('Owner and repository names may contain only letters, numbers, _, ., and - (no ..).');
  }

  return { owner, repo, slug: `${owner}/${repo}` };
}

export function validateGitRefInput(raw: string): string | null {
  const cleaned = raw.trim();
  if (!cleaned) {
    return null;
  }
  if (
    cleaned.includes('..') ||
    cleaned.includes('\\') ||
    cleaned.includes('?') ||
    cleaned.includes('#') ||
    cleaned.includes('%') ||
    cleaned.includes('//') ||
    cleaned.endsWith('/') ||
    !REF_RE.test(cleaned)
  ) {
    throw new Error('Invalid branch or Git ref name.');
  }
  return cleaned;
}

export function isPartialInvestigation(result: RepoInvestigationResult): boolean {
  return (
    result.truncated ||
    result.tree_truncated ||
    result.partial_discovery ||
    result.discovery_truncated ||
    result.warnings.length > 0
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function validateConnectorSummary(value: unknown): ConnectorSummary {
  if (!isRecord(value)) {
    throw new Error('Invalid connector summary entry.');
  }
  if (
    typeof value.provider !== 'string' ||
    !isNullableString(value.connection_id_hint ?? null) ||
    typeof value.status !== 'string' ||
    typeof value.allowed_for_sprite !== 'boolean' ||
    !isNullableString(value.reason_code ?? null)
  ) {
    throw new Error('Connector summary payload failed validation.');
  }
  return {
    provider: value.provider,
    connection_id_hint: (value.connection_id_hint as string | null) ?? null,
    status: value.status,
    allowed_for_sprite: value.allowed_for_sprite,
    reason_code: (value.reason_code as string | null) ?? null,
  };
}

function validateFunctionSummary(value: unknown): AstFunctionSummary {
  if (!isRecord(value)) {
    throw new Error('Invalid AST function entry.');
  }
  if (
    typeof value.name !== 'string' ||
    typeof value.lineno !== 'number' ||
    !isStringArray(value.args) ||
    !isStringArray(value.decorators) ||
    typeof value.is_async !== 'boolean'
  ) {
    throw new Error('AST function payload failed validation.');
  }
  return {
    name: value.name,
    lineno: value.lineno,
    end_lineno: typeof value.end_lineno === 'number' ? value.end_lineno : null,
    args: value.args,
    decorators: value.decorators,
    is_async: value.is_async,
    docstring: typeof value.docstring === 'string' ? value.docstring : null,
  };
}

function validateClassSummary(value: unknown): AstClassSummary {
  if (!isRecord(value)) {
    throw new Error('Invalid AST class entry.');
  }
  if (
    typeof value.name !== 'string' ||
    typeof value.lineno !== 'number' ||
    !isStringArray(value.bases) ||
    !isStringArray(value.decorators) ||
    !Array.isArray(value.methods)
  ) {
    throw new Error('AST class payload failed validation.');
  }
  return {
    name: value.name,
    lineno: value.lineno,
    end_lineno: typeof value.end_lineno === 'number' ? value.end_lineno : null,
    bases: value.bases,
    decorators: value.decorators,
    methods: value.methods.map(validateFunctionSummary),
    docstring: typeof value.docstring === 'string' ? value.docstring : null,
  };
}

const ALLOWED_LANGUAGES = new Set<string>([
  'python',
  'javascript',
  'typescript',
  'java',
  'c',
  'cpp',
  'unsupported',
]);

const ALLOWED_METHODS = new Set<string>([
  'python_ast',
  'structural_heuristic',
  'unsupported',
]);

const ALLOWED_SEVERITIES = new Set<string>(['high', 'medium', 'low']);

function validateStaticFileAnalysis(value: unknown): StaticFileAnalysis {
  if (!isRecord(value)) {
    throw new Error('Invalid static file analysis entry.');
  }
  const lang = typeof value.language === 'string' && ALLOWED_LANGUAGES.has(value.language)
    ? (value.language as SupportedAnalysisLanguage)
    : null;
  if (
    typeof value.path !== 'string' ||
    lang === null ||
    typeof value.size_bytes !== 'number' ||
    typeof value.line_count !== 'number' ||
    typeof value.parsed_ok !== 'boolean' ||
    !Array.isArray(value.imports) ||
    !Array.isArray(value.functions) ||
    !Array.isArray(value.classes) ||
    !Array.isArray(value.entry_points) ||
    !Array.isArray(value.risky_patterns) ||
    !isStringArray(value.injection_flags) ||
    typeof value.analysis_truncated !== 'boolean'
  ) {
    throw new Error('Static file analysis payload failed validation.');
  }
  const method: AnalysisMethod =
    typeof value.analysis_method === 'string' && ALLOWED_METHODS.has(value.analysis_method)
      ? (value.analysis_method as AnalysisMethod)
      : lang === 'python'
        ? 'python_ast'
        : 'unsupported';
  const imports: AstImportSummary[] = value.imports.map((item) => {
    if (!isRecord(item) || typeof item.module !== 'string' || typeof item.lineno !== 'number') {
      throw new Error('Invalid AST import entry.');
    }
    return { module: item.module, lineno: item.lineno };
  });
  const riskyPatterns: RiskyPatternFinding[] = value.risky_patterns.map((item) => {
    if (
      !isRecord(item) ||
      typeof item.kind !== 'string' ||
      typeof item.symbol !== 'string' ||
      typeof item.lineno !== 'number'
    ) {
      throw new Error('Invalid static risk finding entry.');
    }
    const sev: RiskSeverity =
      typeof item.severity === 'string' && ALLOWED_SEVERITIES.has(item.severity)
        ? (item.severity as RiskSeverity)
        : 'medium';
    return {
      kind: item.kind,
      symbol: item.symbol,
      lineno: item.lineno,
      severity: sev,
      explanation: typeof item.explanation === 'string' ? item.explanation : null,
    };
  });
  const entryPoints = value.entry_points.filter((n): n is number => typeof n === 'number');

  return {
    path: value.path,
    language: lang,
    analysis_method: method,
    size_bytes: value.size_bytes,
    line_count: value.line_count,
    parsed_ok: value.parsed_ok,
    syntax_error: typeof value.syntax_error === 'string' ? value.syntax_error : null,
    module_docstring: typeof value.module_docstring === 'string' ? value.module_docstring : null,
    imports,
    functions: value.functions.map(validateFunctionSummary),
    classes: value.classes.map(validateClassSummary),
    entry_points: entryPoints,
    risky_patterns: riskyPatterns,
    injection_flags: value.injection_flags,
    analysis_truncated: value.analysis_truncated,
  };
}

export function validateAgentStatusResponse(payload: unknown): AgentStatusResponse {
  if (!isRecord(payload)) {
    throw new Error('Agent status response was not an object.');
  }
  if (
    payload.deployment_scope !== 'single_user_local_dev' ||
    typeof payload.sprites_enabled !== 'boolean' ||
    typeof payload.token_configured !== 'boolean' ||
    typeof payload.sprite_configured !== 'boolean' ||
    typeof payload.connector_configured !== 'boolean' ||
    payload.arbitrary_remote_exec_enabled !== false ||
    payload.static_analysis_only !== true ||
    typeof payload.api_version !== 'string' ||
    typeof payload.busy !== 'boolean' ||
    typeof payload.message !== 'string'
  ) {
    throw new Error('Agent status response failed schema validation.');
  }
  const allowlistConfigured =
    typeof payload.allowlist_configured === 'boolean' ? payload.allowlist_configured : false;
  const allowedRepos = isStringArray(payload.allowed_repos) ? payload.allowed_repos : [];
  const demoMode = typeof payload.demo_mode === 'boolean' ? payload.demo_mode : false;
  return {
    deployment_scope: 'single_user_local_dev',
    sprites_enabled: payload.sprites_enabled,
    token_configured: payload.token_configured,
    sprite_configured: payload.sprite_configured,
    connector_configured: payload.connector_configured,
    allowlist_configured: allowlistConfigured,
    allowed_repos: allowedRepos,
    demo_mode: demoMode,
    arbitrary_remote_exec_enabled: false,
    static_analysis_only: true,
    api_version: payload.api_version,
    busy: payload.busy,
    message: payload.message,
  };
}

export function validateAgentConnectorsResponse(payload: unknown): AgentConnectorsResponse {
  if (!isRecord(payload)) {
    throw new Error('Agent connectors response was not an object.');
  }
  if (
    typeof payload.discovery_available !== 'boolean' ||
    typeof payload.connector_configured !== 'boolean' ||
    typeof payload.partial_discovery !== 'boolean' ||
    typeof payload.discovery_truncated !== 'boolean' ||
    !Array.isArray(payload.connectors) ||
    !isStringArray(payload.available_providers) ||
    !isStringArray(payload.warnings) ||
    typeof payload.message !== 'string'
  ) {
    throw new Error('Agent connectors response failed schema validation.');
  }
  return {
    discovery_available: payload.discovery_available,
    connector_configured: payload.connector_configured,
    partial_discovery: payload.partial_discovery,
    discovery_truncated: payload.discovery_truncated,
    reason_code: typeof payload.reason_code === 'string' ? payload.reason_code : null,
    connectors: payload.connectors.map(validateConnectorSummary),
    available_providers: payload.available_providers,
    warnings: payload.warnings,
    message: payload.message,
  };
}

export function validateAgentInvestigateResponse(payload: unknown): AgentInvestigateResponse {
  if (!isRecord(payload)) {
    throw new Error('Investigation response was not an object.');
  }
  if (
    typeof payload.job_id !== 'string' ||
    payload.static_analysis_only !== true ||
    payload.executed_repo_code !== false ||
    typeof payload.untrusted_content_notice !== 'string' ||
    !isRecord(payload.result)
  ) {
    throw new Error('Investigation response failed security or schema validation.');
  }
  const r = payload.result;
  if (
    typeof r.ok !== 'boolean' ||
    typeof r.task !== 'string' ||
    r.static_analysis_only !== true ||
    r.executed_repo_code !== false ||
    typeof r.connector_configured !== 'boolean' ||
    typeof r.discovery_available !== 'boolean' ||
    !Array.isArray(r.connectors) ||
    !isStringArray(r.available_providers) ||
    !isStringArray(r.tree_preview) ||
    typeof r.tree_truncated !== 'boolean' ||
    !Array.isArray(r.files_analyzed) ||
    !isStringArray(r.readme_injection_flags) ||
    typeof r.truncated !== 'boolean' ||
    !isStringArray(r.warnings)
  ) {
    throw new Error('Investigation result payload failed schema validation.');
  }

  let aiExplanation: AIExplanationSummary | null = null;
  if (payload.ai_explanation !== null && payload.ai_explanation !== undefined) {
    const ai = payload.ai_explanation;
    if (
      !isRecord(ai) ||
      typeof ai.summary !== 'string' ||
      !Array.isArray(ai.observed_facts) ||
      !isStringArray(ai.inferences) ||
      !isStringArray(ai.suggestions) ||
      typeof ai.model !== 'string' ||
      typeof ai.is_llm !== 'boolean' ||
      typeof ai.active_provider !== 'string'
    ) {
      throw new Error('AI explanation payload failed schema validation.');
    }
    aiExplanation = {
      summary: ai.summary,
      observed_facts: ai.observed_facts
        .filter((f): f is Record<string, unknown> => isRecord(f) && typeof f.text === 'string')
        .map((f) => ({
          text: f.text as string,
          seq: typeof f.seq === 'number' ? f.seq : null,
          line: typeof f.line === 'number' ? f.line : null,
        })),
      inferences: ai.inferences,
      suggestions: ai.suggestions,
      requested_mode: (ai.requested_mode as AgentProviderMode) ?? 'deterministic',
      active_provider: ai.active_provider,
      provider_mode: (ai.provider_mode as AgentProviderMode) ?? 'deterministic',
      billing_scope: typeof ai.billing_scope === 'string' ? ai.billing_scope : 'none',
      model: ai.model,
      is_llm: ai.is_llm,
      fallback_used: Boolean(ai.fallback_used),
      fallback_reason: typeof ai.fallback_reason === 'string' ? ai.fallback_reason : null,
      trace_grounded: Boolean(ai.trace_grounded),
      trace_source_mode: typeof ai.trace_source_mode === 'string' ? ai.trace_source_mode : null,
      trace_session_id: typeof ai.trace_session_id === 'string' ? ai.trace_session_id : null,
      latency_ms: typeof ai.latency_ms === 'number' ? ai.latency_ms : 0,
      usage: null,
      warnings: isStringArray(ai.warnings) ? ai.warnings : [],
      privacy_notice: typeof ai.privacy_notice === 'string' ? ai.privacy_notice : '',
    };
  }

  return {
    job_id: payload.job_id,
    static_analysis_only: true,
    executed_repo_code: false,
    untrusted_content_notice: payload.untrusted_content_notice,
    ai_explanation: aiExplanation,
    result: {
      ok: r.ok,
      task: r.task,
      static_analysis_only: true,
      executed_repo_code: false,
      connector_configured: r.connector_configured,
      discovery_available: r.discovery_available,
      partial_discovery: Boolean(r.partial_discovery),
      discovery_truncated: Boolean(r.discovery_truncated),
      discovery_reason_code:
        typeof r.discovery_reason_code === 'string' ? r.discovery_reason_code : null,
      connectors: r.connectors.map(validateConnectorSummary),
      available_providers: r.available_providers,
      access_mode: r.access_mode === 'public_api' ? 'public_api' : 'private_connector',
      cached: Boolean(r.cached),
      owner: typeof r.owner === 'string' ? r.owner : null,
      repo: typeof r.repo === 'string' ? r.repo : null,
      ref: typeof r.ref === 'string' ? r.ref : null,
      default_branch: typeof r.default_branch === 'string' ? r.default_branch : null,
      description: typeof r.description === 'string' ? r.description : null,
      tree_preview: r.tree_preview,
      tree_truncated: r.tree_truncated,
      files_analyzed: r.files_analyzed.map(validateStaticFileAnalysis),
      readme_injection_flags: r.readme_injection_flags,
      truncated: r.truncated,
      warnings: r.warnings,
      error: typeof r.error === 'string' ? r.error : null,
    },
  };
}
