"""OpenAI-compatible HTTP adapter for Groq and OpenRouter (stdlib urllib).

Avoids adding extra HTTP dependencies while supporting:
- Strict HTTPS endpoints (no redirects exposing Authorization headers).
- Model catalog lookup (`GET /models`) and free-only OpenRouter enforcement.
- Timeouts and bounded retries on transient 429/5xx errors.
- Zero logging of API keys, authorization headers, or raw upstream bodies.
"""

from collections.abc import Callable
from decimal import Decimal, InvalidOperation
import hashlib
import json
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

from app.services.ai.base import (
    AIProvider,
    AIProviderError,
    ProviderGenerateRequest,
    ProviderGenerateResult,
    ProviderValidationResult,
    get_ai_logger,
    redact_secrets,
)
from app.services.ai.schemas import AIUsageStats, ProviderId

_logger = get_ai_logger()

GROQ_BASE_URL = "https://api.groq.com/openai/v1"
OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
CATALOG_CACHE_TTL_SEC = 300.0
MAX_RETRY_AFTER_WAIT_SEC = 3.0
MAX_RESPONSE_BYTES = 2_097_152

HttpTransport = Callable[
    [str, str, dict[str, str], bytes | None, float],
    tuple[int, dict[str, str], bytes],
]


class _NoRedirectHandler(HTTPRedirectHandler):
    """Prevent HTTP redirects from forwarding Authorization headers elsewhere."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[override]
        return None


def _default_transport(
    method: str,
    url: str,
    headers: dict[str, str],
    body: bytes | None,
    timeout_sec: float,
) -> tuple[int, dict[str, str], bytes]:
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise AIProviderError(
            "Upstream AI endpoint must use HTTPS.",
            code="insecure_endpoint",
            status_code=500,
        )
    req = Request(url=url, data=body, headers=headers, method=method)
    opener = build_opener(_NoRedirectHandler)
    try:
        with opener.open(req, timeout=timeout_sec) as resp:
            status = getattr(resp, "status", resp.getcode())
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            data = resp.read(MAX_RESPONSE_BYTES)
            return int(status), resp_headers, data
    except HTTPError as exc:
        resp_headers = {k.lower(): v for k, v in (exc.headers.items() if exc.headers else [])}
        data = exc.read(MAX_RESPONSE_BYTES) if hasattr(exc, "read") else b""
        return int(exc.code), resp_headers, data


def is_explicit_openrouter_free_model(model_id: str) -> bool:
    """Return True only for `openrouter/free` or explicit `:free` variants."""
    normalized = model_id.strip()
    return normalized == "openrouter/free" or normalized.endswith(":free")


def _is_zero_cost_pricing(pricing: Any) -> bool:
    if not isinstance(pricing, dict):
        return False
    for field in ("prompt", "completion"):
        raw = pricing.get(field)
        if raw is None:
            return False
        try:
            if Decimal(str(raw)) != Decimal("0"):
                return False
        except InvalidOperation:
            return False
    return True


def _parse_retry_after(headers: dict[str, str]) -> float | None:
    raw = headers.get("retry-after")
    if not raw:
        return None
    try:
        val = float(raw.strip())
        return max(0.0, val)
    except ValueError:
        return None


def _key_cache_id(api_key: str) -> str:
    return hashlib.sha256(api_key.encode("utf-8")).hexdigest()


class OpenAICompatProvider(AIProvider):
    """Shared OpenAI-compatible adapter for Groq and OpenRouter."""

    def __init__(
        self,
        provider_id: ProviderId,
        base_url: str,
        *,
        enforce_free_models_only: bool = False,
        transport: HttpTransport | None = None,
        extra_headers: dict[str, str] | None = None,
        sleep_fn: Callable[[float], None] = time.sleep,
        clock_fn: Callable[[], float] = time.monotonic,
    ) -> None:
        self._provider_id = provider_id
        self._base_url = base_url.rstrip("/")
        self._enforce_free_models_only = enforce_free_models_only
        self._transport = transport or _default_transport
        self._extra_headers = dict(extra_headers or {})
        self._sleep = sleep_fn
        self._clock = clock_fn
        # Cache holds ONLY catalog IDs and free-flags keyed by SHA-256 of the key.
        self._catalog_cache: dict[str, tuple[float, list[str], list[str]]] = {}

    @property
    def provider_id(self) -> ProviderId:
        return self._provider_id

    def clear_catalog_cache(self, api_key: str | None = None) -> None:
        if api_key is None:
            self._catalog_cache.clear()
        else:
            self._catalog_cache.pop(_key_cache_id(api_key), None)

    def _build_headers(self, api_key: str) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "CodeLens-AI/0.6",
        }
        headers.update(self._extra_headers)
        return headers

    def fetch_model_catalog(
        self,
        *,
        api_key: str,
        timeout_sec: float = 8.0,
        force_refresh: bool = False,
    ) -> tuple[list[str], list[str]]:
        """Return `(all_model_ids, explicit_free_model_ids)` from `GET /models`."""
        cache_key = _key_cache_id(api_key)
        now = self._clock()
        if not force_refresh and cache_key in self._catalog_cache:
            cached_at, all_ids, free_ids = self._catalog_cache[cache_key]
            if now - cached_at < CATALOG_CACHE_TTL_SEC:
                return list(all_ids), list(free_ids)

        status, resp_headers, raw = self._send_with_retry(
            method="GET",
            url=f"{self._base_url}/models",
            api_key=api_key,
            body=None,
            timeout_sec=timeout_sec,
            max_retries=0,
        )
        if status != 200:
            raise self._map_http_error(status, resp_headers, raw, known_key=api_key)

        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise AIProviderError(
                f"{self._provider_id} returned an invalid model catalog response.",
                code="invalid_upstream_response",
                status_code=502,
                provider=self._provider_id,
            ) from exc

        data = payload.get("data")
        if not isinstance(data, list):
            raise AIProviderError(
                f"{self._provider_id} model catalog is missing the `data` list.",
                code="invalid_upstream_response",
                status_code=502,
                provider=self._provider_id,
            )

        all_ids: list[str] = []
        free_ids: list[str] = []
        for item in data:
            if not isinstance(item, dict):
                continue
            model_id = item.get("id")
            if not isinstance(model_id, str) or not model_id.strip():
                continue
            model_id = model_id.strip()
            all_ids.append(model_id)
            if self._provider_id == "openrouter":
                if is_explicit_openrouter_free_model(model_id) and (
                    model_id == "openrouter/free"
                    or _is_zero_cost_pricing(item.get("pricing"))
                ):
                    free_ids.append(model_id)

        all_ids = sorted(set(all_ids))
        free_ids = sorted(set(free_ids))
        if self._provider_id == "openrouter" and "openrouter/free" not in free_ids:
            if "openrouter/free" in all_ids:
                free_ids.insert(0, "openrouter/free")

        self._catalog_cache[cache_key] = (now, all_ids, free_ids)
        return list(all_ids), list(free_ids)

    def validate_key(
        self,
        *,
        api_key: str,
        model: str | None = None,
        timeout_sec: float = 8.0,
    ) -> ProviderValidationResult:
        if self._enforce_free_models_only and model and not is_explicit_openrouter_free_model(model):
            return ProviderValidationResult(
                valid=False,
                message=(
                    f"Model '{model}' is blocked by free-only policy. Use "
                    "`openrouter/free` or an explicit `:free` model ID."
                ),
                error_code="paid_model_blocked",
                model_available=False,
            )

        try:
            all_ids, free_ids = self.fetch_model_catalog(
                api_key=api_key,
                timeout_sec=timeout_sec,
                force_refresh=True,
            )
        except AIProviderError as exc:
            return ProviderValidationResult(
                valid=False,
                message=exc.message,
                error_code=exc.code,
                model_available=False if model else None,
            )

        if self._provider_id == "openrouter":
            exposed_models = free_ids[:50]
            if model:
                if model == "openrouter/free":
                    available = True
                else:
                    available = model in free_ids
                if not available:
                    return ProviderValidationResult(
                        valid=True,
                        message=(
                            f"OpenRouter key is valid, but '{model}' is not "
                            "currently listed as an explicit zero-cost `:free` model."
                        ),
                        error_code="model_not_free_or_unavailable",
                        available_models=exposed_models,
                        free_models=free_ids,
                        model_available=False,
                    )
            return ProviderValidationResult(
                valid=True,
                message=(
                    f"OpenRouter key validated ({len(free_ids)} free model(s) "
                    "currently listed in catalog)."
                ),
                available_models=exposed_models,
                free_models=free_ids,
                model_available=True if model else None,
            )

        # Groq: validate requested model directly against current live catalog
        if model:
            available = model in all_ids
            if not available:
                return ProviderValidationResult(
                    valid=True,
                    message=(
                        f"Groq key is valid, but model '{model}' was not found "
                        "in Groq's current model catalog."
                    ),
                    error_code="model_unavailable",
                    available_models=all_ids[:50],
                    model_available=False,
                )
        return ProviderValidationResult(
            valid=True,
            message=(
                f"Groq key validated against live catalog ({len(all_ids)} "
                "model(s) available; note that not all Groq models are free)."
            ),
            available_models=all_ids[:50],
            model_available=True if model else None,
        )

    def generate(
        self,
        request: ProviderGenerateRequest,
        *,
        api_key: str,
    ) -> ProviderGenerateResult:
        model = request.model.strip()
        if self._enforce_free_models_only and not is_explicit_openrouter_free_model(model):
            raise AIProviderError(
                f"Model '{model}' is blocked because OpenRouter paid models "
                "are disabled. Choose `openrouter/free` or a `:free` variant.",
                code="paid_model_blocked",
                status_code=400,
                provider=self._provider_id,
            )

        # Always verify model catalog availability before issuing generation
        all_ids, free_ids = self.fetch_model_catalog(
            api_key=api_key,
            timeout_sec=min(8.0, request.timeout_sec),
        )
        if self._provider_id == "openrouter":
            if model != "openrouter/free" and model not in free_ids:
                raise AIProviderError(
                    f"Model '{model}' is not currently confirmed as a zero-cost "
                    "`:free` model in OpenRouter's live catalog.",
                    code="model_not_free_or_unavailable",
                    status_code=400,
                    provider=self._provider_id,
                )
        elif model not in all_ids:
            raise AIProviderError(
                f"Model '{model}' is not available in Groq's current catalog.",
                code="model_unavailable",
                status_code=400,
                provider=self._provider_id,
            )

        payload: dict[str, Any] = {
            "model": model,
            "messages": [
                {"role": "system", "content": request.system_instruction},
                {"role": "user", "content": request.user_prompt},
            ],
            "max_tokens": request.max_output_tokens,
            "temperature": 0.2,
        }
        if self._provider_id == "openrouter":
            # Prevent silent fallback routing to non-free models
            payload["provider"] = {"allow_fallbacks": False}

        body = json.dumps(payload).encode("utf-8")
        status, resp_headers, raw = self._send_with_retry(
            method="POST",
            url=f"{self._base_url}/chat/completions",
            api_key=api_key,
            body=body,
            timeout_sec=request.timeout_sec,
            max_retries=request.max_retries,
        )
        if status != 200:
            raise self._map_http_error(status, resp_headers, raw, known_key=api_key)

        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise AIProviderError(
                f"{self._provider_id} returned malformed JSON.",
                code="invalid_upstream_response",
                status_code=502,
                provider=self._provider_id,
            ) from exc

        choices = data.get("choices")
        if not isinstance(choices, list) or not choices:
            raise AIProviderError(
                f"{self._provider_id} returned no completion choices.",
                code="empty_upstream_response",
                status_code=502,
                provider=self._provider_id,
            )

        first = choices[0]
        message = first.get("message") if isinstance(first, dict) else None
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, str) or not content.strip():
            raise AIProviderError(
                f"{self._provider_id} returned empty text content.",
                code="empty_upstream_response",
                status_code=502,
                provider=self._provider_id,
            )

        usage_raw = data.get("usage")
        usage = None
        if isinstance(usage_raw, dict):
            usage = AIUsageStats(
                input_tokens=_as_non_neg_int(usage_raw.get("prompt_tokens")),
                output_tokens=_as_non_neg_int(usage_raw.get("completion_tokens")),
                total_tokens=_as_non_neg_int(usage_raw.get("total_tokens")),
            )

        served_model = data.get("model")
        if not isinstance(served_model, str) or not served_model.strip():
            served_model = model

        warnings: list[str] = []
        if self._provider_id == "openrouter" and model == "openrouter/free":
            if served_model != "openrouter/free" and not served_model.endswith(":free"):
                warnings.append(
                    "OpenRouter router reported an upstream model identifier "
                    "without a `:free` suffix; verify billing in OpenRouter dashboard."
                )

        return ProviderGenerateResult(
            text=content,
            model=served_model,
            usage=usage,
            warnings=warnings,
        )

    def _send_with_retry(
        self,
        *,
        method: str,
        url: str,
        api_key: str,
        body: bytes | None,
        timeout_sec: float,
        max_retries: int,
    ) -> tuple[int, dict[str, str], bytes]:
        headers = self._build_headers(api_key)
        attempts = max(0, min(2, max_retries)) + 1
        last_error: AIProviderError | None = None

        for attempt in range(attempts):
            try:
                status, resp_headers, raw = self._transport(
                    method, url, headers, body, timeout_sec
                )
            except TimeoutError as exc:
                last_error = AIProviderError(
                    f"{self._provider_id} request timed out after {timeout_sec:.0f}s.",
                    code="provider_timeout",
                    status_code=504,
                    provider=self._provider_id,
                    retryable=True,
                )
                if attempt + 1 < attempts:
                    self._sleep(0.25 * (attempt + 1))
                    continue
                raise last_error from exc
            except URLError as exc:
                reason = redact_secrets(str(exc.reason), (api_key,))
                is_timeout = "timed out" in reason.lower()
                last_error = AIProviderError(
                    (
                        f"{self._provider_id} request timed out."
                        if is_timeout
                        else f"Could not reach {self._provider_id}: {reason}"
                    ),
                    code="provider_timeout" if is_timeout else "provider_network_error",
                    status_code=504 if is_timeout else 502,
                    provider=self._provider_id,
                    retryable=True,
                )
                if attempt + 1 < attempts:
                    self._sleep(0.25 * (attempt + 1))
                    continue
                raise last_error from exc

            if status in (429, 500, 502, 503, 504) and attempt + 1 < attempts:
                retry_after = _parse_retry_after(resp_headers)
                wait_sec = min(
                    MAX_RETRY_AFTER_WAIT_SEC,
                    retry_after if retry_after is not None else 0.3 * (attempt + 1),
                )
                _logger.warning(
                    "Transient HTTP %s from %s; retrying attempt %s/%s.",
                    status,
                    self._provider_id,
                    attempt + 2,
                    attempts,
                )
                if wait_sec > 0:
                    self._sleep(wait_sec)
                continue

            return status, resp_headers, raw

        raise last_error or AIProviderError(
            f"{self._provider_id} request failed.",
            provider=self._provider_id,
        )

    def _map_http_error(
        self,
        status: int,
        headers: dict[str, str],
        raw: bytes,
        *,
        known_key: str,
    ) -> AIProviderError:
        upstream_msg = ""
        try:
            parsed = json.loads(raw.decode("utf-8"))
            err = parsed.get("error")
            if isinstance(err, dict) and err.get("message"):
                upstream_msg = str(err["message"])
            elif isinstance(err, str):
                upstream_msg = err
        except (UnicodeDecodeError, json.JSONDecodeError):
            upstream_msg = ""

        safe_detail = redact_secrets(upstream_msg[:240], (known_key,))
        suffix = f" ({safe_detail})" if safe_detail else ""

        if status in (401, 403):
            return AIProviderError(
                f"{self._provider_id} rejected the API key (HTTP {status}).",
                code="provider_auth_error",
                status_code=401,
                provider=self._provider_id,
            )
        if status == 429:
            return AIProviderError(
                f"{self._provider_id} rate limit or quota exceeded (HTTP 429){suffix}.",
                code="provider_rate_limited",
                status_code=429,
                provider=self._provider_id,
                retryable=True,
                retry_after_sec=_parse_retry_after(headers),
            )
        if status == 404:
            return AIProviderError(
                f"{self._provider_id} endpoint or model was not found (HTTP 404){suffix}.",
                code="model_unavailable",
                status_code=400,
                provider=self._provider_id,
            )
        if status == 402:
            return AIProviderError(
                f"{self._provider_id} requires credits or paid access (HTTP 402). "
                "Paid fallback is disabled.",
                code="provider_payment_required",
                status_code=402,
                provider=self._provider_id,
            )
        if 500 <= status <= 599:
            return AIProviderError(
                f"{self._provider_id} upstream service error (HTTP {status}).",
                code="provider_upstream_error",
                status_code=502,
                provider=self._provider_id,
                retryable=True,
            )
        return AIProviderError(
            f"{self._provider_id} returned HTTP {status}{suffix}.",
            code="provider_request_error",
            status_code=502,
            provider=self._provider_id,
        )


def _as_non_neg_int(val: Any) -> int | None:
    if isinstance(val, int) and not isinstance(val, bool) and val >= 0:
        return val
    return None
