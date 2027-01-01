"""Google Gemini provider using the official `google-genai` SDK (>= 3.8.0).

Uses the stable `v1` Interactions API with `store=False` by default so user
code/traces are not persisted server-side. Deprecated models (`gemini-2.5-*`,
`gemini-2.0-*`, `gemini-1.5-*`, `gemini-4-argon`) are explicitly rejected.
"""

from collections.abc import Callable
import re
import time
from typing import Any

from app.services.ai.base import (
    AIProvider,
    AIProviderError,
    ProviderGenerateRequest,
    ProviderGenerateResult,
    ProviderValidationResult,
    get_ai_logger,
    redact_secrets,
)
from app.services.ai.schemas import (
    AIUsageStats,
    DEFAULT_GEMINI_MODEL,
    ProviderId,
)

_logger = get_ai_logger()

DEPRECATED_GEMINI_PREFIXES = (
    "gemini-2.5-",
    "gemini-2.0-",
    "gemini-1.5-",
    "gemini-4-argon",
)
DEPRECATED_GEMINI_EXACT = frozenset(
    {"gemini-2.5", "gemini-2.0", "gemini-1.5", "gemini-4-argon"}
)
_GEMINI_MODEL_PATTERN = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._\-]{1,120}$")
_MAX_RETRY_AFTER_WAIT_SEC = 3.0

ClientFactory = Callable[[str, float], Any]


def is_deprecated_gemini_model(model_id: str) -> bool:
    normalized = model_id.strip().removeprefix("models/").lower()
    if normalized in DEPRECATED_GEMINI_EXACT:
        return True
    return any(normalized.startswith(prefix) for prefix in DEPRECATED_GEMINI_PREFIXES)


def validate_gemini_model_id(model_id: str) -> str:
    cleaned = model_id.strip().removeprefix("models/")
    if not _GEMINI_MODEL_PATTERN.match(cleaned):
        raise AIProviderError(
            f"Invalid Gemini model identifier: '{cleaned}'.",
            code="invalid_model_id",
            status_code=400,
            provider="gemini",
        )
    if is_deprecated_gemini_model(cleaned):
        raise AIProviderError(
            f"Gemini model '{cleaned}' is deprecated and disabled. "
            f"Use '{DEFAULT_GEMINI_MODEL}' or another current Gemini model.",
            code="deprecated_model_blocked",
            status_code=400,
            provider="gemini",
        )
    return cleaned


def _default_client_factory(api_key: str, timeout_sec: float) -> Any:
    from google import genai

    return genai.Client(
        api_key=api_key,
        http_options={
            "api_version": "v1",
            "timeout": max(1_000, int(timeout_sec * 1000)),
        },
    )


class GeminiProvider(AIProvider):
    """Gemini Interactions API adapter backed by `google-genai`."""

    def __init__(
        self,
        *,
        client_factory: ClientFactory | None = None,
        sleep_fn: Callable[[float], None] = time.sleep,
    ) -> None:
        self._client_factory = client_factory or _default_client_factory
        self._sleep = sleep_fn

    @property
    def provider_id(self) -> ProviderId:
        return "gemini"

    def validate_key(
        self,
        *,
        api_key: str,
        model: str | None = None,
        timeout_sec: float = 8.0,
    ) -> ProviderValidationResult:
        checked_model: str | None = None
        if model:
            try:
                checked_model = validate_gemini_model_id(model)
            except AIProviderError as exc:
                return ProviderValidationResult(
                    valid=False,
                    message=exc.message,
                    error_code=exc.code,
                    model_available=False,
                )

        try:
            client = self._client_factory(api_key, timeout_sec)
            models_pager = client.models.list()
            available: list[str] = []
            for item in models_pager:
                name = getattr(item, "name", None)
                if isinstance(name, str) and name.strip():
                    clean_name = name.strip().removeprefix("models/")
                    if not is_deprecated_gemini_model(clean_name):
                        available.append(clean_name)
                if len(available) >= 100:
                    break
            available = sorted(set(available))
        except Exception as exc:
            mapped = self._map_exception(exc, known_key=api_key, timeout_sec=timeout_sec)
            return ProviderValidationResult(
                valid=False,
                message=mapped.message,
                error_code=mapped.code,
                model_available=False if checked_model else None,
            )

        if checked_model:
            if available and checked_model not in available:
                return ProviderValidationResult(
                    valid=True,
                    message=(
                        f"Gemini key is valid, but model '{checked_model}' was "
                        "not listed in this project's accessible Gemini models."
                    ),
                    error_code="model_unavailable",
                    available_models=available[:50],
                    model_available=False,
                )

        return ProviderValidationResult(
            valid=True,
            message=(
                f"Gemini API key validated ({len(available)} current model(s) "
                "visible to this project)."
            ),
            available_models=available[:50],
            model_available=True if checked_model else None,
        )

    def generate(
        self,
        request: ProviderGenerateRequest,
        *,
        api_key: str,
    ) -> ProviderGenerateResult:
        model = validate_gemini_model_id(request.model)
        attempts = max(0, min(2, request.max_retries)) + 1
        last_error: AIProviderError | None = None

        for attempt in range(attempts):
            try:
                client = self._client_factory(api_key, request.timeout_sec)
                interaction = client.interactions.create(
                    model=model,
                    input=request.user_prompt,
                    system_instruction=request.system_instruction,
                    generation_config={
                        "max_output_tokens": request.max_output_tokens,
                    },
                    store=request.store_interactions,
                    timeout=request.timeout_sec,
                )
            except Exception as exc:
                mapped = self._map_exception(
                    exc,
                    known_key=api_key,
                    timeout_sec=request.timeout_sec,
                )
                last_error = mapped
                if mapped.retryable and attempt + 1 < attempts:
                    wait_sec = min(
                        _MAX_RETRY_AFTER_WAIT_SEC,
                        mapped.retry_after_sec
                        if mapped.retry_after_sec is not None
                        else 0.3 * (attempt + 1),
                    )
                    _logger.warning(
                        "Transient Gemini error (%s); retrying attempt %s/%s.",
                        mapped.code,
                        attempt + 2,
                        attempts,
                    )
                    if wait_sec > 0:
                        self._sleep(wait_sec)
                    continue
                raise mapped from exc

            text = getattr(interaction, "output_text", None)
            if not isinstance(text, str) or not text.strip():
                raise AIProviderError(
                    "Gemini returned an empty response.",
                    code="empty_upstream_response",
                    status_code=502,
                    provider="gemini",
                )

            usage_obj = getattr(interaction, "usage", None)
            usage = None
            if usage_obj is not None:
                usage = AIUsageStats(
                    input_tokens=_as_non_neg_int(
                        getattr(usage_obj, "total_input_tokens", None)
                    ),
                    output_tokens=_as_non_neg_int(
                        getattr(usage_obj, "total_output_tokens", None)
                    ),
                    total_tokens=_as_non_neg_int(
                        getattr(usage_obj, "total_tokens", None)
                    ),
                )

            return ProviderGenerateResult(
                text=text,
                model=model,
                usage=usage,
            )

        raise last_error or AIProviderError(
            "Gemini request failed.",
            provider="gemini",
        )

    def _map_exception(
        self,
        exc: Exception,
        *,
        known_key: str,
        timeout_sec: float,
    ) -> AIProviderError:
        if isinstance(exc, AIProviderError):
            return exc

        if isinstance(exc, TimeoutError) or "timeout" in type(exc).__name__.lower():
            return AIProviderError(
                f"Gemini request timed out after {timeout_sec:.0f}s.",
                code="provider_timeout",
                status_code=504,
                provider="gemini",
                retryable=True,
            )

        try:
            from google.genai import errors as genai_errors
        except ImportError:
            genai_errors = None

        if genai_errors is not None and isinstance(exc, genai_errors.APIError):
            status = getattr(exc, "code", None)
            if not isinstance(status, int):
                status = 502
            raw_msg = str(getattr(exc, "message", "") or str(exc))
            safe_detail = redact_secrets(raw_msg[:220], (known_key,))
            if status in (401, 403):
                return AIProviderError(
                    f"Gemini rejected the API key (HTTP {status}).",
                    code="provider_auth_error",
                    status_code=401,
                    provider="gemini",
                )
            if status == 429:
                return AIProviderError(
                    f"Gemini rate limit or quota exceeded (HTTP 429).",
                    code="provider_rate_limited",
                    status_code=429,
                    provider="gemini",
                    retryable=True,
                )
            if status == 404:
                return AIProviderError(
                    f"Requested Gemini model was not found (HTTP 404).",
                    code="model_unavailable",
                    status_code=400,
                    provider="gemini",
                )
            if 500 <= status <= 599:
                return AIProviderError(
                    f"Gemini upstream service error (HTTP {status}).",
                    code="provider_upstream_error",
                    status_code=502,
                    provider="gemini",
                    retryable=True,
                )
            suffix = f" ({safe_detail})" if safe_detail else ""
            return AIProviderError(
                f"Gemini request failed (HTTP {status}){suffix}.",
                code="provider_request_error",
                status_code=502,
                provider="gemini",
            )

        safe_msg = redact_secrets(str(exc)[:200], (known_key,))
        if "timed out" in safe_msg.lower():
            return AIProviderError(
                f"Gemini request timed out after {timeout_sec:.0f}s.",
                code="provider_timeout",
                status_code=504,
                provider="gemini",
                retryable=True,
            )
        return AIProviderError(
            f"Gemini client error: {safe_msg or type(exc).__name__}",
            code="provider_network_error",
            status_code=502,
            provider="gemini",
            retryable=False,
        )


def _as_non_neg_int(value: Any) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
        return value
    return None
