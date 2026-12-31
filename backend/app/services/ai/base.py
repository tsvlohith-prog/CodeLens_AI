"""Abstract AI provider contracts, error types, key masking, and redaction."""

from abc import ABC, abstractmethod
from collections.abc import Iterable
from dataclasses import dataclass, field
import logging
import re

from app.services.ai.schemas import AIUsageStats, ProviderId

_API_KEY_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"(?<![A-Za-z0-9_])fm2_[A-Za-z0-9_\-]{12,}"),
    re.compile(r"github_pat_[A-Za-z0-9_]{12,}"),
    re.compile(r"gh[opusr]_[A-Za-z0-9]{12,}"),
    re.compile(r"AIza[0-9A-Za-z_\-]{12,}"),
    re.compile(r"gsk_[0-9A-Za-z_\-]{12,}"),
    re.compile(r"sk-or-v1-[0-9A-Za-z_\-]{12,}"),
    re.compile(r"sk-[0-9A-Za-z_\-]{20,}"),
    re.compile(r"(?i)(authorization\s*[:=]\s*bearer\s+)\S+"),
    re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._\-+/=]{12,}"),
    re.compile(r"(?i)(x-goog-api-key\s*[:=]\s*)\S+"),
    re.compile(r"(?i)(api[_-]?key\s*[:=]\s*['\"]?)[A-Za-z0-9._\-]{10,}"),
)

_ACTIVE_SECRET_REGISTRY: set[str] = set()


def register_secret_for_redaction(secret: str) -> None:
    """Register an in-memory secret so logs/errors automatically scrub it."""
    cleaned = secret.strip()
    if len(cleaned) >= 6:
        _ACTIVE_SECRET_REGISTRY.add(cleaned)


def unregister_secret_for_redaction(secret: str) -> None:
    """Remove a secret from the redaction registry after deletion."""
    _ACTIVE_SECRET_REGISTRY.discard(secret.strip())


def mask_api_key(api_key: str | None) -> str | None:
    """Return a non-reversible masked hint showing at most the last 4 chars."""
    if not api_key:
        return None
    cleaned = api_key.strip()
    if not cleaned:
        return None
    if len(cleaned) < 12:
        return "****"
    return f"****{cleaned[-4:]}"


def redact_secrets(
    text: str,
    known_secrets: Iterable[str] = (),
) -> str:
    """Scrub exact known secrets and common API-key/auth-header patterns."""
    if not text:
        return text
    sanitized = text
    for secret in (*_ACTIVE_SECRET_REGISTRY, *known_secrets):
        if secret and len(secret) >= 6 and secret in sanitized:
            sanitized = sanitized.replace(secret, "[REDACTED]")
    for pattern in _API_KEY_PATTERNS:
        if pattern.groups == 1:
            sanitized = pattern.sub(r"\1[REDACTED]", sanitized)
        else:
            sanitized = pattern.sub("[REDACTED]", sanitized)
    return sanitized


class SecretRedactingFilter(logging.Filter):
    """Logging filter that guarantees keys/auth headers are never logged."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact_secrets(record.msg)
        if record.args:
            if isinstance(record.args, tuple):
                record.args = tuple(
                    redact_secrets(arg) if isinstance(arg, str) else arg
                    for arg in record.args
                )
            elif isinstance(record.args, dict):
                record.args = {
                    k: redact_secrets(v) if isinstance(v, str) else v
                    for k, v in record.args.items()
                }
        return True


def get_ai_logger(name: str = "app.services.ai") -> logging.Logger:
    """Return a logger pre-attached with secret redaction."""
    logger = logging.getLogger(name)
    if not any(isinstance(f, SecretRedactingFilter) for f in logger.filters):
        logger.addFilter(SecretRedactingFilter())
    return logger


class AIProviderError(Exception):
    """Normalized, secret-scrubbed error raised by AI providers and manager."""

    def __init__(
        self,
        message: str,
        *,
        code: str = "ai_provider_error",
        status_code: int = 502,
        provider: ProviderId | None = None,
        retryable: bool = False,
        retry_after_sec: float | None = None,
    ) -> None:
        clean_message = redact_secrets(message)
        super().__init__(clean_message)
        self.message = clean_message
        self.code = code
        self.status_code = status_code
        self.provider = provider
        self.retryable = retryable
        self.retry_after_sec = retry_after_sec


@dataclass(frozen=True)
class ProviderGenerateRequest:
    """Normalized prompt request passed to a concrete AI provider."""

    model: str
    system_instruction: str
    user_prompt: str
    timeout_sec: float = 25.0
    max_output_tokens: int = 1024
    max_retries: int = 1
    store_interactions: bool = False


@dataclass(frozen=True)
class ProviderGenerateResult:
    """Normalized raw output returned by an upstream LLM provider."""

    text: str
    model: str
    usage: AIUsageStats | None = None
    warnings: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class ProviderValidationResult:
    """Normalized result of validating an API key against a provider."""

    valid: bool
    message: str
    error_code: str | None = None
    available_models: list[str] = field(default_factory=list)
    free_models: list[str] = field(default_factory=list)
    model_available: bool | None = None


class AIProvider(ABC):
    """Abstract interface shared by Gemini, OpenAI-compatible, and local providers."""

    @property
    @abstractmethod
    def provider_id(self) -> ProviderId:
        """Unique identifier for this provider."""

    @abstractmethod
    def generate(
        self,
        request: ProviderGenerateRequest,
        *,
        api_key: str,
    ) -> ProviderGenerateResult:
        """Execute one text/JSON generation call using strictly `api_key`."""

    @abstractmethod
    def validate_key(
        self,
        *,
        api_key: str,
        model: str | None = None,
        timeout_sec: float = 8.0,
    ) -> ProviderValidationResult:
        """Verify key validity (and model catalog membership where required)."""
