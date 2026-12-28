"""Pydantic v2 schemas for the backend-only AI provider manager (Phase 6)."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.trace import HARD_MAX_CODE_CHARS, TraceSession

BYOKProviderId = Literal["gemini", "groq", "openrouter"]
ProviderId = Literal["gemini", "groq", "openrouter", "deterministic"]
ProviderMode = Literal[
    "platform_gemini",
    "byok_gemini",
    "byok_groq",
    "byok_openrouter",
    "deterministic",
]
BillingScope = Literal["platform", "byok", "none"]
ExplainTask = Literal[
    "explain_trace",
    "explain_variable",
    "explain_call",
    "explain_exception",
    "explain_diff",
    "estimate_complexity",
    "question",
]
ValidationStatus = Literal["unvalidated", "valid", "invalid", "unavailable"]

DEFAULT_GEMINI_MODEL = "gemini-helium"
DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b"
DEFAULT_OPENROUTER_MODEL = "openrouter/free"
DETERMINISTIC_MODEL = "codelens-deterministic-v1"

# Hard upper bounds for AI requests
HARD_MAX_QUESTION_CHARS = 2_000
HARD_MAX_VARIABLE_NAME_CHARS = 128
HARD_MAX_API_KEY_CHARS = 512
HARD_MAX_MODEL_ID_CHARS = 160
HARD_MAX_EXPLANATION_EVENTS = 120
HARD_MAX_INPUT_CHARS = 40_000
HARD_MAX_OUTPUT_TOKENS = 2_048

SINGLE_USER_SECURITY_NOTICE = (
    "Memory-only BYOK is scoped to single-user/local development. "
    "Do not expose this server as a multi-user hosted app until real "
    "authentication and per-user isolation are implemented."
)

PRIVACY_NOTICE_GENERAL = (
    "Provider privacy, retention, and training policies apply to any source "
    "code, trace data, and questions sent to external AI providers. Do not "
    "submit secrets, credentials, or sensitive proprietary code."
)


class ModelDescriptor(BaseModel):
    """Non-secret metadata describing a selectable model."""

    model_config = ConfigDict(extra="forbid")

    model_id: str
    display_name: str
    provider: ProviderId
    is_default: bool = False
    is_free_explicit: bool = False
    pricing_note: str
    context_note: str | None = None


class ProviderInfo(BaseModel):
    """Public capability and policy summary for one provider."""

    model_config = ConfigDict(extra="forbid")

    provider: ProviderId
    display_name: str
    supports_byok: bool
    platform_funded_supported: bool
    platform_configured: bool = False
    byok_configured: bool = False
    default_model: str
    free_models_only: bool = False
    requires_catalog_validation: bool = False
    privacy_notice: str
    pricing_note: str
    models: list[ModelDescriptor] = Field(default_factory=list)


class StoredKeyPublicState(BaseModel):
    """Masked, non-secret status for an in-memory BYOK key."""

    model_config = ConfigDict(extra="forbid")

    provider: BYOKProviderId
    configured: bool = False
    masked_hint: str | None = None
    storage_mode: Literal["memory_only"] = "memory_only"
    validation_status: ValidationStatus = "unvalidated"
    last_validated_at: str | None = None
    validated_model_count: int | None = None
    last_error: str | None = None


class AIStatusResponse(BaseModel):
    """Current runtime status returned by GET /api/ai/status."""

    model_config = ConfigDict(extra="forbid")

    deployment_scope: Literal["single_user_local_dev"] = "single_user_local_dev"
    storage_mode: Literal["memory_only"] = "memory_only"
    active_mode: ProviderMode
    effective_provider: ProviderId
    effective_model: str
    billing_scope: BillingScope
    platform_gemini_configured: bool
    platform_gemini_available: bool
    platform_gemini_unavailable_reason: str | None = None
    platform_gemini_model: str
    platform_requests_used_today: int = Field(ge=0)
    platform_daily_limit: int = Field(ge=0)
    platform_per_minute_limit: int = Field(ge=0)
    allow_deterministic_fallback: bool
    paid_models_allowed: bool = False
    byok_configured_providers: list[BYOKProviderId] = Field(default_factory=list)
    deterministic_available: bool = True
    security_notice: str = SINGLE_USER_SECURITY_NOTICE
    privacy_notice: str = PRIVACY_NOTICE_GENERAL


class AIProvidersResponse(BaseModel):
    """Response for GET /api/ai/providers."""

    model_config = ConfigDict(extra="forbid")

    deployment_scope: Literal["single_user_local_dev"] = "single_user_local_dev"
    storage_mode: Literal["memory_only"] = "memory_only"
    paid_models_allowed: bool = False
    providers: list[ProviderInfo]
    privacy_notice: str = PRIVACY_NOTICE_GENERAL


class AISettingsResponse(BaseModel):
    """Public settings state returned by GET/PUT /api/ai/settings."""

    model_config = ConfigDict(extra="forbid")

    deployment_scope: Literal["single_user_local_dev"] = "single_user_local_dev"
    storage_mode: Literal["memory_only"] = "memory_only"
    active_mode: ProviderMode
    selected_models: dict[BYOKProviderId, str]
    allow_deterministic_fallback: bool
    paid_models_allowed: bool = False
    keys: dict[BYOKProviderId, StoredKeyPublicState]
    security_notice: str = SINGLE_USER_SECURITY_NOTICE
    privacy_notice: str = PRIVACY_NOTICE_GENERAL


class AISettingsUpdateRequest(BaseModel):
    """Request payload for PUT /api/ai/settings."""

    model_config = ConfigDict(extra="forbid")

    active_mode: ProviderMode | None = None
    selected_models: dict[BYOKProviderId, str] | None = None
    allow_deterministic_fallback: bool | None = None


class KeyValidateRequest(BaseModel):
    """Request payload for POST /api/ai/keys/validate (does not save key)."""

    model_config = ConfigDict(extra="forbid")

    provider: BYOKProviderId
    api_key: str | None = Field(default=None, max_length=HARD_MAX_API_KEY_CHARS)
    model: str | None = Field(default=None, max_length=HARD_MAX_MODEL_ID_CHARS)


class KeyValidateResponse(BaseModel):
    """Non-secret result of validating a provider API key."""

    model_config = ConfigDict(extra="forbid")

    provider: BYOKProviderId
    valid: bool
    masked_hint: str | None = None
    checked_model: str | None = None
    model_available: bool | None = None
    available_models: list[str] = Field(default_factory=list)
    message: str
    error_code: str | None = None
    saved: bool = False
    privacy_notice: str


class KeyStoreRequest(BaseModel):
    """Request payload for PUT /api/ai/keys/{provider} (memory-only)."""

    model_config = ConfigDict(extra="forbid")

    api_key: str = Field(min_length=1, max_length=HARD_MAX_API_KEY_CHARS)
    model: str | None = Field(default=None, max_length=HARD_MAX_MODEL_ID_CHARS)
    validate_before_save: bool = True


class KeyStoreResponse(BaseModel):
    """Non-secret result of saving a BYOK key in memory."""

    model_config = ConfigDict(extra="forbid")

    provider: BYOKProviderId
    saved: bool
    storage_mode: Literal["memory_only"] = "memory_only"
    masked_hint: str
    validation_status: ValidationStatus
    selected_model: str
    message: str
    security_notice: str = SINGLE_USER_SECURITY_NOTICE
    privacy_notice: str


class KeyDeleteResponse(BaseModel):
    """Result of removing an in-memory BYOK key."""

    model_config = ConfigDict(extra="forbid")

    provider: BYOKProviderId
    removed: bool
    active_mode: ProviderMode
    message: str


class AIExplainRequest(BaseModel):
    """Request payload for POST /api/ai/explain.

    NOTE: This endpoint NEVER executes submitted source code. To ground
    explanations in real execution data, pass either a hardcoded `fixture_id`
    (which runs through Phase 3's trusted fixture engine) or an already
    captured `trace_session` snapshot.
    """

    model_config = ConfigDict(extra="forbid")

    task: ExplainTask = "explain_trace"
    question: str = Field(default="", max_length=HARD_MAX_QUESTION_CHARS)
    fixture_id: str | None = Field(
        default=None,
        min_length=1,
        max_length=64,
        pattern=r"^[a-z0-9_]+$",
    )
    trace_session: TraceSession | None = None
    comparison_fixture_id: str | None = Field(
        default=None,
        min_length=1,
        max_length=64,
        pattern=r"^[a-z0-9_]+$",
    )
    comparison_trace_session: TraceSession | None = None
    source_code: str | None = Field(default=None, max_length=HARD_MAX_CODE_CHARS)
    focus_step: int | None = Field(default=None, ge=0)
    variable_name: str | None = Field(
        default=None, min_length=1, max_length=HARD_MAX_VARIABLE_NAME_CHARS
    )
    mode_override: ProviderMode | None = None
    model_override: str | None = Field(
        default=None, max_length=HARD_MAX_MODEL_ID_CHARS
    )


class ObservedFact(BaseModel):
    """Fact grounded strictly in an observed TraceSession event."""

    model_config = ConfigDict(extra="forbid")

    text: str
    seq: int | None = Field(default=None, ge=1)
    line: int | None = Field(default=None, ge=1)


class AIUsageStats(BaseModel):
    """Optional token usage reported by an upstream AI provider."""

    model_config = ConfigDict(extra="forbid")

    input_tokens: int | None = Field(default=None, ge=0)
    output_tokens: int | None = Field(default=None, ge=0)
    total_tokens: int | None = Field(default=None, ge=0)


class AIExplainResponse(BaseModel):
    """Structured explanation keeping observed facts separate from inferences."""

    model_config = ConfigDict(extra="forbid")

    summary: str
    observed_facts: list[ObservedFact] = Field(default_factory=list)
    inferences: list[str] = Field(default_factory=list)
    suggestions: list[str] = Field(default_factory=list)
    requested_mode: ProviderMode
    active_provider: ProviderId
    provider_mode: ProviderMode
    billing_scope: BillingScope
    model: str
    is_llm: bool
    fallback_used: bool = False
    fallback_reason: str | None = None
    trace_grounded: bool = False
    trace_source_mode: str | None = None
    trace_session_id: str | None = None
    latency_ms: float = Field(ge=0.0)
    usage: AIUsageStats | None = None
    warnings: list[str] = Field(default_factory=list)
    privacy_notice: str
