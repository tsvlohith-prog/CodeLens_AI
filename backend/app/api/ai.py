"""FastAPI endpoints for the backend-only AI provider manager (Phase 6, Step 2).

Security notes:
- Single-user/local development scope (no authentication exists yet).
- BYOK keys stay exclusively in backend memory; never persisted or returned.
- All responses include `Cache-Control: no-store`.
- Submitted source code is NEVER executed by `/api/ai/explain`.
"""

from fastapi import APIRouter, HTTPException, Response

from app.config import is_demo_mode
from app.services.ai.base import AIProviderError
from app.services.ai.manager import AIProviderManager
from app.services.ai.schemas import (
    AIExplainRequest,
    AIExplainResponse,
    AIProvidersResponse,
    AISettingsResponse,
    AISettingsUpdateRequest,
    AIStatusResponse,
    BYOKProviderId,
    KeyDeleteResponse,
    KeyStoreRequest,
    KeyStoreResponse,
    KeyValidateRequest,
    KeyValidateResponse,
)

router = APIRouter(prefix="/api/ai", tags=["ai"])

_default_manager = AIProviderManager()


def get_ai_manager() -> AIProviderManager:
    """Return the process-scoped AIProviderManager singleton."""
    return _default_manager


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


def _raise_http(exc: AIProviderError) -> None:
    detail: dict[str, str | None] = {
        "code": exc.code,
        "message": exc.message,
        "provider": exc.provider,
    }
    raise HTTPException(
        status_code=exc.status_code,
        detail=detail,
        headers={"Cache-Control": "no-store"},
    ) from exc


def _reject_in_demo_mode() -> None:
    if is_demo_mode():
        raise HTTPException(
            status_code=403,
            detail={
                "code": "demo_mode_read_only",
                "message": "AI settings and BYOK key changes are disabled in the public demo.",
                "provider": None,
            },
            headers={"Cache-Control": "no-store"},
        )


@router.get("/status", response_model=AIStatusResponse)
def get_ai_status(response: Response) -> AIStatusResponse:
    """Report active AI mode, platform readiness, limits, and billing scope."""
    _no_store(response)
    return get_ai_manager().get_status()


@router.get("/providers", response_model=AIProvidersResponse)
def get_ai_providers(response: Response) -> AIProvidersResponse:
    """List supported providers, curated models, privacy, and pricing notes."""
    _no_store(response)
    return get_ai_manager().get_providers()


@router.get("/settings", response_model=AISettingsResponse)
def get_ai_settings(response: Response) -> AISettingsResponse:
    """Return current AI preferences and masked BYOK key state."""
    _no_store(response)
    return get_ai_manager().get_settings()


@router.put("/settings", response_model=AISettingsResponse)
def update_ai_settings(
    request: AISettingsUpdateRequest,
    response: Response,
) -> AISettingsResponse:
    """Update active provider mode, selected models, or deterministic fallback."""
    _no_store(response)
    _reject_in_demo_mode()
    try:
        return get_ai_manager().update_settings(request)
    except AIProviderError as exc:
        _raise_http(exc)


@router.post("/keys/validate", response_model=KeyValidateResponse)
def validate_provider_key(
    request: KeyValidateRequest,
    response: Response,
) -> KeyValidateResponse:
    """Validate a BYOK key against its provider without persisting it."""
    _no_store(response)
    _reject_in_demo_mode()
    try:
        return get_ai_manager().validate_key(request)
    except AIProviderError as exc:
        _raise_http(exc)


@router.put("/keys/{provider}", response_model=KeyStoreResponse)
def store_provider_key(
    provider: BYOKProviderId,
    request: KeyStoreRequest,
    response: Response,
) -> KeyStoreResponse:
    """Validate (optional) and store a BYOK key in backend memory only."""
    _no_store(response)
    _reject_in_demo_mode()
    try:
        return get_ai_manager().store_key(provider, request)
    except AIProviderError as exc:
        _raise_http(exc)


@router.delete("/keys/{provider}", response_model=KeyDeleteResponse)
def delete_provider_key(
    provider: BYOKProviderId,
    response: Response,
) -> KeyDeleteResponse:
    """Remove an in-memory BYOK key and safely reset active mode if needed."""
    _no_store(response)
    _reject_in_demo_mode()
    return get_ai_manager().delete_key(provider)


@router.post("/explain", response_model=AIExplainResponse)
def explain_trace(
    request: AIExplainRequest,
    response: Response,
) -> AIExplainResponse:
    """Explain a trusted fixture trace or captured TraceSession."""
    _no_store(response)
    effective_req = (
        request.model_copy(
            update={"mode_override": "deterministic", "model_override": None}
        )
        if is_demo_mode()
        else request
    )
    try:
        return get_ai_manager().explain(effective_req)
    except AIProviderError as exc:
        _raise_http(exc)
