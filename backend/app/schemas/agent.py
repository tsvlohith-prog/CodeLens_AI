"""Strict Pydantic v2 schemas for the Sprites static-analysis agent (Phase 7.3)."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.services.ai.schemas import AIExplainResponse, ProviderMode

AgentTaskType = Literal["discover_connectors", "investigate_repo", "inspect_file"]

UNTRUSTED_CONTENT_NOTICE = (
    "Repository files, comments, docstrings, and README contents are untrusted "
    "data analyzed statically only (Python AST or structural heuristics by "
    "language). Repository code was never imported or executed, and AI output "
    "cannot trigger commands or connectors."
)


class ConnectorSummary(BaseModel):
    """Non-sensitive connector metadata (never includes gateway URLs or tokens)."""

    model_config = ConfigDict(extra="forbid")

    provider: str
    connection_id_hint: str | None = None
    status: str
    allowed_for_sprite: bool
    reason_code: str | None = None


class AgentStatusResponse(BaseModel):
    """Response for GET /api/agent/status."""

    model_config = ConfigDict(extra="forbid")

    deployment_scope: Literal["single_user_local_dev"] = "single_user_local_dev"
    sprites_enabled: bool
    token_configured: bool
    sprite_configured: bool
    connector_configured: bool = False
    allowlist_configured: bool = False
    allowed_repos: list[str] = Field(default_factory=list)
    demo_mode: bool = False
    arbitrary_remote_exec_enabled: Literal[False] = False
    static_analysis_only: Literal[True] = True
    api_version: str = "2026-12-01"
    busy: bool = False
    message: str


class AgentConnectorsResponse(BaseModel):
    """Response for GET /api/agent/connectors."""

    model_config = ConfigDict(extra="forbid")

    discovery_available: bool
    connector_configured: bool
    partial_discovery: bool = False
    discovery_truncated: bool = False
    reason_code: str | None = None
    connectors: list[ConnectorSummary] = Field(default_factory=list)
    available_providers: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    message: str


class AstImportSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    module: str
    lineno: int = Field(ge=1)


class AstFunctionSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    lineno: int = Field(ge=1)
    end_lineno: int | None = Field(default=None, ge=1)
    args: list[str] = Field(default_factory=list)
    decorators: list[str] = Field(default_factory=list)
    is_async: bool = False
    docstring: str | None = None


class AstClassSummary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    lineno: int = Field(ge=1)
    end_lineno: int | None = Field(default=None, ge=1)
    bases: list[str] = Field(default_factory=list)
    decorators: list[str] = Field(default_factory=list)
    methods: list[AstFunctionSummary] = Field(default_factory=list)
    docstring: str | None = None


class RiskyPatternFinding(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: str
    symbol: str
    lineno: int = Field(ge=1)
    severity: Literal["high", "medium", "low"] = "medium"
    explanation: str | None = None


class StaticFileAnalysis(BaseModel):
    model_config = ConfigDict(extra="forbid")

    path: str
    language: Literal["python", "javascript", "typescript", "java", "c", "cpp", "unsupported"] = "python"
    analysis_method: Literal["python_ast", "structural_heuristic", "unsupported"] = "python_ast"
    size_bytes: int = Field(ge=0)
    line_count: int = Field(ge=0)
    parsed_ok: bool
    syntax_error: str | None = None
    module_docstring: str | None = None
    imports: list[AstImportSummary] = Field(default_factory=list)
    functions: list[AstFunctionSummary] = Field(default_factory=list)
    classes: list[AstClassSummary] = Field(default_factory=list)
    entry_points: list[int] = Field(default_factory=list)
    risky_patterns: list[RiskyPatternFinding] = Field(default_factory=list)
    injection_flags: list[str] = Field(default_factory=list)
    analysis_truncated: bool = False


class RepoInvestigationResult(BaseModel):
    """Strict validated schema for investigation results (private connector or public API)."""

    model_config = ConfigDict(extra="forbid")

    ok: bool
    task: str
    static_analysis_only: Literal[True]
    executed_repo_code: Literal[False]
    connector_configured: bool
    discovery_available: bool
    partial_discovery: bool = False
    discovery_truncated: bool = False
    discovery_reason_code: str | None = None
    connectors: list[ConnectorSummary] = Field(default_factory=list)
    available_providers: list[str] = Field(default_factory=list)
    access_mode: Literal["private_connector", "public_api"] = "private_connector"
    cached: bool = False
    owner: str | None = None
    repo: str | None = None
    ref: str | None = None
    default_branch: str | None = None
    description: str | None = None
    tree_preview: list[str] = Field(default_factory=list)
    tree_truncated: bool = False
    files_analyzed: list[StaticFileAnalysis] = Field(default_factory=list)
    readme_injection_flags: list[str] = Field(default_factory=list)
    truncated: bool = False
    warnings: list[str] = Field(default_factory=list)
    error: str | None = None


class AgentHistoryItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    job_id: str
    owner: str
    repo: str
    ref: str | None = None
    access_mode: str
    languages: list[str] = Field(default_factory=list)
    file_count: int = Field(ge=0)
    risk_count: int = Field(ge=0)
    high_risk_count: int = Field(ge=0)
    truncated: bool = False
    created_at: str


class AgentHistoryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[AgentHistoryItem] = Field(default_factory=list)


class GitHubAuthStatusResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    recommended_model: str
    configured: bool
    live_login_enabled: bool
    token_storage_policy: str
    frontend_token_storage: bool
    uses_demo_pat: bool
    required_env_vars: list[str] = Field(default_factory=list)
    message: str


class AgentInvestigateRequest(BaseModel):
    """Request payload for POST /api/agent/investigate."""

    model_config = ConfigDict(extra="forbid")

    task: Literal["investigate_repo", "inspect_file"] = "investigate_repo"
    owner: str = Field(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_.\-]+$")
    repo: str = Field(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_.\-]+$")
    ref: str | None = Field(default=None, max_length=128)
    target_path: str | None = Field(default=None, max_length=300)
    max_files: int = Field(default=5, ge=1, le=10)
    include_ai_explanation: bool = False
    ai_question: str = Field(default="", max_length=1_000)
    ai_mode_override: ProviderMode | None = None


class AgentInvestigateResponse(BaseModel):
    """Validated investigation output plus optional post-validation AI summary."""

    model_config = ConfigDict(extra="forbid")

    job_id: str
    result: RepoInvestigationResult
    static_analysis_only: Literal[True] = True
    executed_repo_code: Literal[False] = False
    untrusted_content_notice: str = UNTRUSTED_CONTENT_NOTICE
    ai_explanation: AIExplainResponse | None = None
