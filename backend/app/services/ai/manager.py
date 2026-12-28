"""Backend-only AI provider manager with memory-only BYOK (Phase 6, Step 2).

Key policies enforced here:
- Default mode is `platform_gemini` (uses backend `GEMINI_API_KEY`, default `gemini-helium`).
- No platform-funded Groq or OpenRouter backups exist.
- BYOK keys are stored in process memory ONLY (never SQLite, disk, or browser storage).
- User-selected BYOK providers take priority and NEVER silently fall back to
  `platform_gemini` or any paid provider.
- `platform_gemini` failure may fall back to the offline deterministic analyzer
  when `allow_deterministic_fallback` is enabled, transparently labelled.
- Scoped to single-user/local development until authentication is implemented.
"""

from collections import deque
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
import threading
import time

from app.config import get_ai_runtime_config
from app.schemas.trace import TraceSession
from app.services.ai.base import (
    AIProvider,
    AIProviderError,
    ProviderGenerateRequest,
    get_ai_logger,
    mask_api_key,
    redact_secrets,
    register_secret_for_redaction,
    unregister_secret_for_redaction,
)
from app.services.ai.deterministic_provider import explain_deterministically
from app.services.ai.gemini_provider import (
    GeminiProvider,
    validate_gemini_model_id,
)
from app.services.ai.openai_compat_provider import (
    GROQ_BASE_URL,
    OPENROUTER_BASE_URL,
    OpenAICompatProvider,
    is_explicit_openrouter_free_model,
)
from app.services.ai.prompt_builder import (
    SYSTEM_INSTRUCTION,
    build_trace_prompt,
    parse_structured_explanation,
)
from app.services.ai.schemas import (
    AIExplainRequest,
    AIExplainResponse,
    AIProvidersResponse,
    AISettingsResponse,
    AISettingsUpdateRequest,
    AIStatusResponse,
    BYOKProviderId,
    BillingScope,
    DEFAULT_GEMINI_MODEL,
    DEFAULT_GROQ_MODEL,
    DEFAULT_OPENROUTER_MODEL,
    DETERMINISTIC_MODEL,
    KeyDeleteResponse,
    KeyStoreRequest,
    KeyStoreResponse,
    KeyValidateRequest,
    KeyValidateResponse,
    ModelDescriptor,
    PRIVACY_NOTICE_GENERAL,
    ProviderId,
    ProviderInfo,
    ProviderMode,
    SINGLE_USER_SECURITY_NOTICE,
    StoredKeyPublicState,
    ValidationStatus,
)
from app.services.tracing.engine import trace_trusted_fixture
from app.services.tracing.fixtures import get_trusted_fixture

_logger = get_ai_logger()

_PRIVACY_BY_PROVIDER: dict[ProviderId, str] = {
    "gemini": (
        "Gemini Free Tier prompts/outputs may be reviewed and used by Google "
        "to improve products and models; Paid Tier is not used for training. "
        "CodeLens sends `store=False` so Interactions API turns are not stored."
    ),
    "groq": (
        "Groq defaults to no retention and no model training for inference "
        "requests (exceptions apply to Batch/Fine-tuning and rare abuse logs). "
        "Verify current settings in console.groq.com."
    ),
    "openrouter": (
        "OpenRouter states it does not retain or train on prompts, but upstream "
        "third-party `:free` model hosts have independent logging and training "
        "policies. Avoid submitting sensitive code."
    ),
    "deterministic": (
        "Runs completely offline inside this backend process; code and traces "
        "never leave your machine."
    ),
}

_DEFAULT_MODELS: dict[BYOKProviderId, str] = {
    "gemini": DEFAULT_GEMINI_MODEL,
    "groq": DEFAULT_GROQ_MODEL,
    "openrouter": DEFAULT_OPENROUTER_MODEL,
}

_CURATED_GEMINI_MODELS: tuple[ModelDescriptor, ...] = (
    ModelDescriptor(
        model_id="gemini-helium",
        display_name="Gemini Helium (Default)",
        provider="gemini",
        is_default=True,
        is_free_explicit=False,
        pricing_note="Free tier available with project quotas; Paid tier billed per token. Verify in AI Studio.",
        context_note="1M context, fast token-efficient coding default",
    ),
    ModelDescriptor(
        model_id="gemini-3.5-flash-lite",
        display_name="Gemini 3.5 Flash-Lite",
        provider="gemini",
        is_free_explicit=False,
        pricing_note="Lower-cost paid tier and project-scoped free tier. Verify in AI Studio.",
        context_note="1M context, fast high-throughput option",
    ),
    ModelDescriptor(
        model_id="gemini-3.1-flash-lite",
        display_name="Gemini 3.1 Flash-Lite",
        provider="gemini",
        is_free_explicit=False,
        pricing_note="Low-cost paid tier and project-scoped free tier. Verify in AI Studio.",
        context_note="Lightweight high-frequency option",
    ),
)

_CURATED_GROQ_MODELS: tuple[ModelDescriptor, ...] = (
    ModelDescriptor(
        model_id="openai/gpt-oss-20b",
        display_name="GPT-OSS 20B (Groq)",
        provider="groq",
        is_default=True,
        is_free_explicit=False,
        pricing_note="Not all Groq models are free; free quota and pricing vary by model/org. Verify in console.groq.com.",
    ),
    ModelDescriptor(
        model_id="openai/gpt-oss-120b",
        display_name="GPT-OSS 120B (Groq)",
        provider="groq",
        is_free_explicit=False,
        pricing_note="Higher reasoning tier; verify live catalog availability and pricing in console.groq.com.",
    ),
    ModelDescriptor(
        model_id="qwen/qwen3.8-27b",
        display_name="Qwen 3.8 27B (Groq)",
        provider="groq",
        is_free_explicit=False,
        pricing_note="Preview/model availability and pricing vary; verified against live GET /models catalog.",
    ),
)

_CURATED_OPENROUTER_MODELS: tuple[ModelDescriptor, ...] = (
    ModelDescriptor(
        model_id="openrouter/free",
        display_name="OpenRouter Free Auto-Router",
        provider="openrouter",
        is_default=True,
        is_free_explicit=True,
        pricing_note="Zero-cost router (20 RPM; 50 RPD default, 1,000 RPD after $10 lifetime credits).",
        context_note="Selects an available free model automatically",
    ),
)


@dataclass
class _MemoryKeyEntry:
    provider: BYOKProviderId
    secret_key: str
    masked_hint: str
    validation_status: ValidationStatus
    last_validated_at: str | None = None
    validated_model_count: int | None = None
    last_error: str | None = None


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _utc_day() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def _mode_to_byok_provider(mode: ProviderMode) -> BYOKProviderId | None:
    if mode == "byok_gemini":
        return "gemini"
    if mode == "byok_groq":
        return "groq"
    if mode == "byok_openrouter":
        return "openrouter"
    return None


class AIProviderManager:
    """Thread-safe, single-user/local-dev AI orchestrator (memory-only BYOK)."""

    def __init__(
        self,
        *,
        gemini_provider: AIProvider | None = None,
        groq_provider: AIProvider | None = None,
        openrouter_provider: AIProvider | None = None,
        clock_fn: Callable[[], float] = time.monotonic,
        day_fn: Callable[[], str] = _utc_day,
    ) -> None:
        self._lock = threading.RLock()
        self._gemini = gemini_provider or GeminiProvider()
        self._groq = groq_provider or OpenAICompatProvider(
            "groq",
            GROQ_BASE_URL,
            enforce_free_models_only=False,
        )
        self._openrouter = openrouter_provider or OpenAICompatProvider(
            "openrouter",
            OPENROUTER_BASE_URL,
            enforce_free_models_only=True,
            extra_headers={"X-Title": "CodeLens AI"},
        )
        self._clock = clock_fn
        self._day_fn = day_fn

        cfg = get_ai_runtime_config()
        self._active_mode: ProviderMode = "platform_gemini"
        self._selected_models: dict[BYOKProviderId, str] = {
            "gemini": cfg.gemini_default_model or DEFAULT_GEMINI_MODEL,
            "groq": DEFAULT_GROQ_MODEL,
            "openrouter": DEFAULT_OPENROUTER_MODEL,
        }
        self._allow_deterministic_fallback: bool = cfg.allow_deterministic_fallback
        self._byok_keys: dict[BYOKProviderId, _MemoryKeyEntry] = {}

        # Platform rate-limit tracking (in-memory per process)
        self._platform_day: str = self._day_fn()
        self._platform_daily_count: int = 0
        self._platform_minute_hits: deque[float] = deque()

    def _provider_for(self, provider: BYOKProviderId) -> AIProvider:
        if provider == "gemini":
            return self._gemini
        if provider == "groq":
            return self._groq
        return self._openrouter

    def _roll_platform_window_locked(self) -> None:
        today = self._day_fn()
        if today != self._platform_day:
            self._platform_day = today
            self._platform_daily_count = 0
        now = self._clock()
        while self._platform_minute_hits and now - self._platform_minute_hits[0] >= 60.0:
            self._platform_minute_hits.popleft()

    def _platform_availability_locked(self) -> tuple[bool, bool, str | None, str]:
        cfg = get_ai_runtime_config()
        configured = bool(cfg.gemini_api_key)
        model = cfg.gemini_default_model or DEFAULT_GEMINI_MODEL
        if not configured:
            return False, False, "GEMINI_API_KEY is not configured on the backend.", model
        self._roll_platform_window_locked()
        if self._platform_daily_count >= cfg.platform_daily_req_limit:
            return (
                True,
                False,
                (
                    "Platform Gemini daily request limit reached "
                    f"({cfg.platform_daily_req_limit}/day)."
                ),
                model,
            )
        if len(self._platform_minute_hits) >= cfg.platform_per_minute_limit:
            return (
                True,
                False,
                (
                    "Platform Gemini per-minute request limit reached "
                    f"({cfg.platform_per_minute_limit}/min)."
                ),
                model,
            )
        return True, True, None, model

    def get_status(self) -> AIStatusResponse:
        cfg = get_ai_runtime_config()
        with self._lock:
            plat_cfg, plat_avail, plat_reason, plat_model = (
                self._platform_availability_locked()
            )
            byok_list = sorted(self._byok_keys.keys())
            mode = self._active_mode
            byok_provider = _mode_to_byok_provider(mode)

            if mode == "deterministic":
                eff_provider: ProviderId = "deterministic"
                eff_model = DETERMINISTIC_MODEL
                billing: BillingScope = "none"
            elif byok_provider is not None:
                eff_provider = byok_provider
                eff_model = self._selected_models[byok_provider]
                billing = "byok"
            elif plat_avail:
                eff_provider = "gemini"
                eff_model = plat_model
                billing = "platform"
            elif self._allow_deterministic_fallback:
                eff_provider = "deterministic"
                eff_model = DETERMINISTIC_MODEL
                billing = "none"
            else:
                eff_provider = "gemini"
                eff_model = plat_model
                billing = "platform"

            return AIStatusResponse(
                active_mode=mode,
                effective_provider=eff_provider,
                effective_model=eff_model,
                billing_scope=billing,
                platform_gemini_configured=plat_cfg,
                platform_gemini_available=plat_avail,
                platform_gemini_unavailable_reason=plat_reason,
                platform_gemini_model=plat_model,
                platform_requests_used_today=self._platform_daily_count,
                platform_daily_limit=cfg.platform_daily_req_limit,
                platform_per_minute_limit=cfg.platform_per_minute_limit,
                allow_deterministic_fallback=self._allow_deterministic_fallback,
                paid_models_allowed=False,
                byok_configured_providers=byok_list,
            )

    def get_providers(self) -> AIProvidersResponse:
        cfg = get_ai_runtime_config()
        with self._lock:
            gemini_byok = "gemini" in self._byok_keys
            groq_byok = "groq" in self._byok_keys
            openrouter_byok = "openrouter" in self._byok_keys

        providers = [
            ProviderInfo(
                provider="gemini",
                display_name="Google Gemini",
                supports_byok=True,
                platform_funded_supported=True,
                platform_configured=bool(cfg.gemini_api_key),
                byok_configured=gemini_byok,
                default_model=cfg.gemini_default_model or DEFAULT_GEMINI_MODEL,
                free_models_only=False,
                requires_catalog_validation=False,
                privacy_notice=_PRIVACY_BY_PROVIDER["gemini"],
                pricing_note=(
                    "Default platform mode uses backend GEMINI_API_KEY (subject "
                    "to platform project quotas). BYOK uses your own Google AI "
                    "Studio quota/billing."
                ),
                models=list(_CURATED_GEMINI_MODELS),
            ),
            ProviderInfo(
                provider="groq",
                display_name="Groq (BYOK Only)",
                supports_byok=True,
                platform_funded_supported=False,
                platform_configured=False,
                byok_configured=groq_byok,
                default_model=DEFAULT_GROQ_MODEL,
                free_models_only=False,
                requires_catalog_validation=True,
                privacy_notice=_PRIVACY_BY_PROVIDER["groq"],
                pricing_note=(
                    "BYOK only (no platform-funded Groq backup). Not all Groq "
                    "models are free; availability and rate limits are checked "
                    "against Groq's live /models catalog."
                ),
                models=list(_CURATED_GROQ_MODELS),
            ),
            ProviderInfo(
                provider="openrouter",
                display_name="OpenRouter Free (BYOK Only)",
                supports_byok=True,
                platform_funded_supported=False,
                platform_configured=False,
                byok_configured=openrouter_byok,
                default_model=DEFAULT_OPENROUTER_MODEL,
                free_models_only=True,
                requires_catalog_validation=True,
                privacy_notice=_PRIVACY_BY_PROVIDER["openrouter"],
                pricing_note=(
                    "BYOK only (no platform-funded OpenRouter backup). Locked "
                    "to `openrouter/free` and explicit zero-cost `:free` models; "
                    "paid routing is disabled."
                ),
                models=list(_CURATED_OPENROUTER_MODELS),
            ),
            ProviderInfo(
                provider="deterministic",
                display_name="Deterministic Local Analyzer",
                supports_byok=False,
                platform_funded_supported=False,
                platform_configured=True,
                byok_configured=False,
                default_model=DETERMINISTIC_MODEL,
                free_models_only=True,
                requires_catalog_validation=False,
                privacy_notice=_PRIVACY_BY_PROVIDER["deterministic"],
                pricing_note="Always free (₹0), offline, rule-based trace inspection (not an LLM).",
                models=[
                    ModelDescriptor(
                        model_id=DETERMINISTIC_MODEL,
                        display_name="CodeLens Deterministic v1",
                        provider="deterministic",
                        is_default=True,
                        is_free_explicit=True,
                        pricing_note="Free offline analyzer.",
                    )
                ],
            ),
        ]
        return AIProvidersResponse(
            paid_models_allowed=False,
            providers=providers,
            privacy_notice=PRIVACY_NOTICE_GENERAL,
        )

    def get_settings(self) -> AISettingsResponse:
        with self._lock:
            keys_state: dict[BYOKProviderId, StoredKeyPublicState] = {}
            for provider_id in ("gemini", "groq", "openrouter"):
                entry = self._byok_keys.get(provider_id)
                if entry is None:
                    keys_state[provider_id] = StoredKeyPublicState(provider=provider_id)
                else:
                    keys_state[provider_id] = StoredKeyPublicState(
                        provider=provider_id,
                        configured=True,
                        masked_hint=entry.masked_hint,
                        validation_status=entry.validation_status,
                        last_validated_at=entry.last_validated_at,
                        validated_model_count=entry.validated_model_count,
                        last_error=entry.last_error,
                    )
            return AISettingsResponse(
                active_mode=self._active_mode,
                selected_models=dict(self._selected_models),
                allow_deterministic_fallback=self._allow_deterministic_fallback,
                paid_models_allowed=False,
                keys=keys_state,
            )

    def update_settings(self, request: AISettingsUpdateRequest) -> AISettingsResponse:
        with self._lock:
            if request.selected_models:
                for provider_id, raw_model in request.selected_models.items():
                    model = raw_model.strip()
                    if not model:
                        raise AIProviderError(
                            f"Model ID for '{provider_id}' cannot be empty.",
                            code="invalid_model_id",
                            status_code=400,
                            provider=provider_id,
                        )
                    self._check_model_policy(provider_id, model)
                    self._selected_models[provider_id] = model

            if request.active_mode is not None:
                self._active_mode = request.active_mode

            if request.allow_deterministic_fallback is not None:
                self._allow_deterministic_fallback = request.allow_deterministic_fallback

        return self.get_settings()

    def _check_model_policy(self, provider: BYOKProviderId, model: str) -> None:
        if provider == "gemini":
            validate_gemini_model_id(model)
        elif provider == "openrouter":
            if not is_explicit_openrouter_free_model(model):
                raise AIProviderError(
                    f"Model '{model}' is blocked. OpenRouter paid models are "
                    "disabled; select `openrouter/free` or a `:free` model ID.",
                    code="paid_model_blocked",
                    status_code=400,
                    provider="openrouter",
                )

    def validate_key(self, request: KeyValidateRequest) -> KeyValidateResponse:
        provider = request.provider
        cfg = get_ai_runtime_config()
        raw_key = (request.api_key or "").strip()

        if not raw_key:
            with self._lock:
                existing = self._byok_keys.get(provider)
                if existing is None:
                    raise AIProviderError(
                        f"No API key provided and no in-memory key is saved for '{provider}'.",
                        code="byok_key_missing",
                        status_code=400,
                        provider=provider,
                    )
                raw_key = existing.secret_key

        checked_model = (request.model or self._selected_models[provider]).strip()
        if provider in ("gemini", "openrouter"):
            try:
                self._check_model_policy(provider, checked_model)
            except AIProviderError as exc:
                return KeyValidateResponse(
                    provider=provider,
                    valid=False,
                    masked_hint=mask_api_key(raw_key),
                    checked_model=checked_model,
                    model_available=False,
                    message=exc.message,
                    error_code=exc.code,
                    saved=False,
                    privacy_notice=_PRIVACY_BY_PROVIDER[provider],
                )

        register_secret_for_redaction(raw_key)
        was_saved = self._is_secret_saved(provider, raw_key)
        try:
            result = self._provider_for(provider).validate_key(
                api_key=raw_key,
                model=checked_model,
                timeout_sec=min(8.0, cfg.request_timeout_sec),
            )
        finally:
            if not was_saved:
                unregister_secret_for_redaction(raw_key)

        return KeyValidateResponse(
            provider=provider,
            valid=result.valid,
            masked_hint=mask_api_key(raw_key),
            checked_model=checked_model,
            model_available=result.model_available,
            available_models=result.available_models,
            message=redact_secrets(result.message, (raw_key,)),
            error_code=result.error_code,
            saved=False,
            privacy_notice=_PRIVACY_BY_PROVIDER[provider],
        )

    def store_key(
        self,
        provider: BYOKProviderId,
        request: KeyStoreRequest,
    ) -> KeyStoreResponse:
        raw_key = request.api_key.strip()
        if not raw_key:
            raise AIProviderError(
                "API key cannot be blank.",
                code="invalid_api_key",
                status_code=400,
                provider=provider,
            )

        with self._lock:
            target_model = (request.model or self._selected_models[provider]).strip()
        self._check_model_policy(provider, target_model)

        validation_status: ValidationStatus = "unvalidated"
        validated_count: int | None = None
        last_validated_at: str | None = None

        if request.validate_before_save:
            register_secret_for_redaction(raw_key)
            val_res = self._provider_for(provider).validate_key(
                api_key=raw_key,
                model=target_model,
                timeout_sec=min(8.0, get_ai_runtime_config().request_timeout_sec),
            )
            if not val_res.valid:
                if not self._is_secret_saved(provider, raw_key):
                    unregister_secret_for_redaction(raw_key)
                raise AIProviderError(
                    redact_secrets(val_res.message, (raw_key,)),
                    code=val_res.error_code or "invalid_api_key",
                    status_code=400 if val_res.error_code == "paid_model_blocked" else 401,
                    provider=provider,
                )
            if val_res.model_available is False:
                if not self._is_secret_saved(provider, raw_key):
                    unregister_secret_for_redaction(raw_key)
                raise AIProviderError(
                    redact_secrets(val_res.message, (raw_key,)),
                    code=val_res.error_code or "model_unavailable",
                    status_code=400,
                    provider=provider,
                )
            validation_status = "valid"
            validated_count = len(val_res.available_models)
            last_validated_at = _utc_now_iso()

        hint = mask_api_key(raw_key) or "****"
        with self._lock:
            previous = self._byok_keys.get(provider)
            if previous is not None and previous.secret_key != raw_key:
                unregister_secret_for_redaction(previous.secret_key)
                self._clear_provider_cache(provider, previous.secret_key)
            register_secret_for_redaction(raw_key)
            self._byok_keys[provider] = _MemoryKeyEntry(
                provider=provider,
                secret_key=raw_key,
                masked_hint=hint,
                validation_status=validation_status,
                last_validated_at=last_validated_at,
                validated_model_count=validated_count,
                last_error=None,
            )
            self._selected_models[provider] = target_model

        _logger.info("Stored memory-only BYOK key for provider '%s'.", provider)
        return KeyStoreResponse(
            provider=provider,
            saved=True,
            masked_hint=hint,
            validation_status=validation_status,
            selected_model=target_model,
            message=(
                f"Saved {provider} key in backend memory only ({hint}). "
                "It will be cleared when the backend restarts."
            ),
            privacy_notice=_PRIVACY_BY_PROVIDER[provider],
        )

    def delete_key(self, provider: BYOKProviderId) -> KeyDeleteResponse:
        with self._lock:
            entry = self._byok_keys.pop(provider, None)
            if entry is not None:
                unregister_secret_for_redaction(entry.secret_key)
                self._clear_provider_cache(provider, entry.secret_key)
            reset_note = ""
            if self._active_mode == f"byok_{provider}":
                self._active_mode = "platform_gemini"
                reset_note = " Active mode was reset to 'platform_gemini'."

        if entry is None:
            return KeyDeleteResponse(
                provider=provider,
                removed=False,
                active_mode=self._active_mode,
                message=f"No in-memory key was stored for '{provider}'.{reset_note}",
            )

        _logger.info("Removed memory-only BYOK key for provider '%s'.", provider)
        return KeyDeleteResponse(
            provider=provider,
            removed=True,
            active_mode=self._active_mode,
            message=f"Removed in-memory key for '{provider}'.{reset_note}",
        )

    def explain(self, request: AIExplainRequest) -> AIExplainResponse:
        start = self._clock()
        cfg = get_ai_runtime_config()

        primary_trace = self._resolve_trace(
            request.trace_session,
            request.fixture_id,
            label="primary",
        )
        comparison_trace = self._resolve_trace(
            request.comparison_trace_session,
            request.comparison_fixture_id,
            label="comparison",
        )

        with self._lock:
            requested_mode = request.mode_override or self._active_mode
            allow_fallback = self._allow_deterministic_fallback
            selected_models = dict(self._selected_models)

        if requested_mode == "deterministic":
            return self._run_deterministic(
                request=request,
                trace=primary_trace,
                comparison_trace=comparison_trace,
                requested_mode="deterministic",
                fallback_used=False,
                fallback_reason=None,
                start=start,
            )

        byok_provider = _mode_to_byok_provider(requested_mode)
        if byok_provider is not None:
            return self._run_byok(
                provider_id=byok_provider,
                requested_mode=requested_mode,
                request=request,
                trace=primary_trace,
                comparison_trace=comparison_trace,
                default_model=selected_models[byok_provider],
                cfg=cfg,
                start=start,
            )

        # Default: platform_gemini (may fall back to deterministic only)
        return self._run_platform_gemini(
            request=request,
            trace=primary_trace,
            comparison_trace=comparison_trace,
            allow_fallback=allow_fallback,
            cfg=cfg,
            start=start,
        )

    def _run_platform_gemini(
        self,
        *,
        request: AIExplainRequest,
        trace: TraceSession | None,
        comparison_trace: TraceSession | None,
        allow_fallback: bool,
        cfg,
        start: float,
    ) -> AIExplainResponse:
        with self._lock:
            plat_cfg, plat_avail, plat_reason, plat_model = (
                self._platform_availability_locked()
            )
            if not plat_avail:
                reason = plat_reason or "Platform Gemini is unavailable."
                if allow_fallback:
                    return self._run_deterministic(
                        request=request,
                        trace=trace,
                        comparison_trace=comparison_trace,
                        requested_mode="platform_gemini",
                        fallback_used=True,
                        fallback_reason=reason,
                        start=start,
                    )
                status = 429 if plat_cfg else 503
                raise AIProviderError(
                    reason,
                    code="platform_rate_limited" if plat_cfg else "platform_unavailable",
                    status_code=status,
                    provider="gemini",
                )

            model = (request.model_override or plat_model).strip()
            validate_gemini_model_id(model)

            # Reserve quota slot before calling upstream
            self._platform_daily_count += 1
            self._platform_minute_hits.append(self._clock())

        api_key = cfg.gemini_api_key or ""
        register_secret_for_redaction(api_key)
        prompt, prompt_warnings = build_trace_prompt(
            task=request.task,
            question=request.question,
            trace=trace,
            comparison_trace=comparison_trace,
            source_code=request.source_code,
            focus_step=request.focus_step,
            variable_name=request.variable_name,
            max_input_chars=cfg.max_input_chars,
        )

        try:
            result = self._gemini.generate(
                ProviderGenerateRequest(
                    model=model,
                    system_instruction=SYSTEM_INSTRUCTION,
                    user_prompt=prompt,
                    timeout_sec=cfg.request_timeout_sec,
                    max_output_tokens=cfg.max_output_tokens,
                    max_retries=cfg.max_retries,
                    store_interactions=cfg.gemini_store_interactions,
                ),
                api_key=api_key,
            )
        except AIProviderError as exc:
            _logger.warning("Platform Gemini failed (%s): %s", exc.code, exc.message)
            if allow_fallback:
                return self._run_deterministic(
                    request=request,
                    trace=trace,
                    comparison_trace=comparison_trace,
                    requested_mode="platform_gemini",
                    fallback_used=True,
                    fallback_reason=exc.message,
                    start=start,
                )
            raise

        summary, facts, inferences, suggestions, parse_warnings = (
            parse_structured_explanation(result.text)
        )
        return AIExplainResponse(
            summary=summary,
            observed_facts=facts,
            inferences=inferences,
            suggestions=suggestions,
            requested_mode="platform_gemini",
            active_provider="gemini",
            provider_mode="platform_gemini",
            billing_scope="platform",
            model=result.model,
            is_llm=True,
            fallback_used=False,
            trace_grounded=trace is not None,
            trace_source_mode=trace.execution_mode if trace else None,
            trace_session_id=trace.session_id if trace else None,
            latency_ms=round(max(0.0, (self._clock() - start) * 1000.0), 2),
            usage=result.usage,
            warnings=[*prompt_warnings, *result.warnings, *parse_warnings],
            privacy_notice=_PRIVACY_BY_PROVIDER["gemini"],
        )

    def _run_byok(
        self,
        *,
        provider_id: BYOKProviderId,
        requested_mode: ProviderMode,
        request: AIExplainRequest,
        trace: TraceSession | None,
        comparison_trace: TraceSession | None,
        default_model: str,
        cfg,
        start: float,
    ) -> AIExplainResponse:
        with self._lock:
            entry = self._byok_keys.get(provider_id)
        if entry is None:
            raise AIProviderError(
                f"No BYOK API key is stored in memory for '{provider_id}'. "
                "Add a key via PUT /api/ai/keys/{provider} or switch to "
                "`platform_gemini` or `deterministic`.",
                code="byok_key_missing",
                status_code=400,
                provider=provider_id,
            )

        model = (request.model_override or default_model).strip()
        self._check_model_policy(provider_id, model)

        prompt, prompt_warnings = build_trace_prompt(
            task=request.task,
            question=request.question,
            trace=trace,
            comparison_trace=comparison_trace,
            source_code=request.source_code,
            focus_step=request.focus_step,
            variable_name=request.variable_name,
            max_input_chars=cfg.max_input_chars,
        )

        try:
            result = self._provider_for(provider_id).generate(
                ProviderGenerateRequest(
                    model=model,
                    system_instruction=SYSTEM_INSTRUCTION,
                    user_prompt=prompt,
                    timeout_sec=cfg.request_timeout_sec,
                    max_output_tokens=cfg.max_output_tokens,
                    max_retries=cfg.max_retries,
                    store_interactions=cfg.gemini_store_interactions,
                ),
                api_key=entry.secret_key,
            )
        except AIProviderError as exc:
            with self._lock:
                current = self._byok_keys.get(provider_id)
                if current is not None and current.secret_key == entry.secret_key:
                    current.last_error = exc.message
                    if exc.code == "provider_auth_error":
                        current.validation_status = "invalid"
            # STRICT: Never silently fall back from BYOK to platform_gemini or paid providers.
            raise

        summary, facts, inferences, suggestions, parse_warnings = (
            parse_structured_explanation(result.text)
        )
        return AIExplainResponse(
            summary=summary,
            observed_facts=facts,
            inferences=inferences,
            suggestions=suggestions,
            requested_mode=requested_mode,
            active_provider=provider_id,
            provider_mode=requested_mode,
            billing_scope="byok",
            model=result.model,
            is_llm=True,
            fallback_used=False,
            trace_grounded=trace is not None,
            trace_source_mode=trace.execution_mode if trace else None,
            trace_session_id=trace.session_id if trace else None,
            latency_ms=round(max(0.0, (self._clock() - start) * 1000.0), 2),
            usage=result.usage,
            warnings=[*prompt_warnings, *result.warnings, *parse_warnings],
            privacy_notice=_PRIVACY_BY_PROVIDER[provider_id],
        )

    def _run_deterministic(
        self,
        *,
        request: AIExplainRequest,
        trace: TraceSession | None,
        comparison_trace: TraceSession | None,
        requested_mode: ProviderMode,
        fallback_used: bool,
        fallback_reason: str | None,
        start: float,
    ) -> AIExplainResponse:
        summary, facts, inferences, suggestions = explain_deterministically(
            task=request.task,
            question=request.question,
            trace=trace,
            comparison_trace=comparison_trace,
            focus_step=request.focus_step,
            variable_name=request.variable_name,
        )
        warnings: list[str] = []
        if fallback_used and fallback_reason:
            warnings.append(
                f"Used offline deterministic fallback because: {fallback_reason}"
            )
        return AIExplainResponse(
            summary=summary,
            observed_facts=facts,
            inferences=inferences,
            suggestions=suggestions,
            requested_mode=requested_mode,
            active_provider="deterministic",
            provider_mode="deterministic",
            billing_scope="none",
            model=DETERMINISTIC_MODEL,
            is_llm=False,
            fallback_used=fallback_used,
            fallback_reason=fallback_reason,
            trace_grounded=trace is not None,
            trace_source_mode=trace.execution_mode if trace else None,
            trace_session_id=trace.session_id if trace else None,
            latency_ms=round(max(0.0, (self._clock() - start) * 1000.0), 2),
            usage=None,
            warnings=warnings,
            privacy_notice=_PRIVACY_BY_PROVIDER["deterministic"],
        )

    def _resolve_trace(
        self,
        supplied_session: TraceSession | None,
        fixture_id: str | None,
        *,
        label: str,
    ) -> TraceSession | None:
        if supplied_session is not None:
            # Return a defensive copy so AI code can never mutate caller state.
            return supplied_session.model_copy(deep=True)
        if fixture_id is None:
            return None
        fixture = get_trusted_fixture(fixture_id)
        if fixture is None:
            raise AIProviderError(
                f"Unknown {label} trusted fixture: '{fixture_id}'.",
                code="fixture_not_found",
                status_code=404,
            )
        return trace_trusted_fixture(fixture)

    def _is_secret_saved(self, provider: BYOKProviderId, secret: str) -> bool:
        with self._lock:
            entry = self._byok_keys.get(provider)
            return entry is not None and entry.secret_key == secret

    def _clear_provider_cache(self, provider: BYOKProviderId, secret: str) -> None:
        prov = self._provider_for(provider)
        clear_fn = getattr(prov, "clear_catalog_cache", None)
        if callable(clear_fn):
            clear_fn(secret)
