"""FastAPI routes for the Sprite-hosted static-analysis agent (Phase 7.3).

Security notes:
- Single-user/local development scope (no authentication exists yet).
- All responses include `Cache-Control: no-store`.
- Never exposes `SPRITES_TOKEN`, OAuth tokens, or internal gateway URLs.
- Static analysis only; arbitrary remote code execution stays 503 disabled.
"""

from fastapi import APIRouter, HTTPException, Response

from app.api.ai import get_ai_manager
from app.config import is_demo_mode
from app.schemas.agent import (
    AgentConnectorsResponse,
    AgentHistoryResponse,
    AgentInvestigateRequest,
    AgentInvestigateResponse,
    AgentStatusResponse,
    GitHubAuthStatusResponse,
)
from app.services.agent_service import AgentService
from app.services.analysis.history_store import (
    delete_investigation,
    get_investigation,
    list_investigations,
)
from app.services.auth.github_oauth import get_github_auth_status
from app.services.execution.sprites_errors import SpritesError

router = APIRouter(prefix="/api/agent", tags=["agent"])

_default_agent_service = AgentService(ai_manager=get_ai_manager())


def get_agent_service() -> AgentService:
    """Return the process-scoped AgentService singleton."""
    return _default_agent_service


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


def _raise_http(exc: SpritesError) -> None:
    raise HTTPException(
        status_code=exc.status_code,
        detail={"code": exc.code, "message": exc.message},
        headers={"Cache-Control": "no-store"},
    ) from exc


@router.get("/status", response_model=AgentStatusResponse)
def get_agent_status(response: Response) -> AgentStatusResponse:
    """Report honest Sprites & static-analysis agent readiness."""
    _no_store(response)
    return get_agent_service().get_status()


@router.get("/connectors", response_model=AgentConnectorsResponse)
def get_agent_connectors(response: Response) -> AgentConnectorsResponse:
    """Discover connectors inside the Sprite (no gateway URLs or secrets)."""
    _no_store(response)
    try:
        return get_agent_service().list_connectors()
    except SpritesError as exc:
        _raise_http(exc)


@router.post("/investigate", response_model=AgentInvestigateResponse)
def investigate_repository(
    request: AgentInvestigateRequest,
    response: Response,
) -> AgentInvestigateResponse:
    """Run bounded static AST investigation on an allowlisted repo via Sprite connector."""
    _no_store(response)
    try:
        return get_agent_service().investigate(request)
    except SpritesError as exc:
        _raise_http(exc)


@router.post("/investigate/public", response_model=AgentInvestigateResponse)
def investigate_public_repository(
    request: AgentInvestigateRequest,
    response: Response,
) -> AgentInvestigateResponse:
    """Analyze any accessible PUBLIC GitHub repository (unauthenticated HTTPS GET only)."""
    _no_store(response)
    try:
        return get_agent_service().investigate_public(request)
    except SpritesError as exc:
        _raise_http(exc)


@router.get("/history", response_model=AgentHistoryResponse)
def get_investigation_history(response: Response) -> AgentHistoryResponse:
    """Return recent sanitized investigation metadata from SQLite."""
    _no_store(response)
    return AgentHistoryResponse(items=list_investigations())


@router.get("/history/{job_id}", response_model=AgentInvestigateResponse)
def get_investigation_detail(job_id: str, response: Response) -> AgentInvestigateResponse:
    """Return one stored sanitized investigation snapshot."""
    _no_store(response)
    item = get_investigation(job_id)
    if item is None:
        raise HTTPException(
            status_code=404,
            detail={"code": "investigation_not_found", "message": "Investigation record not found."},
            headers={"Cache-Control": "no-store"},
        )
    return AgentInvestigateResponse.model_validate(item)


@router.delete("/history/{job_id}")
def remove_investigation(job_id: str, response: Response) -> dict[str, bool]:
    """Delete a stored investigation (disabled in public demo mode)."""
    _no_store(response)
    if is_demo_mode():
        raise HTTPException(
            status_code=403,
            detail={
                "code": "demo_mode_read_only",
                "message": "Deleting shared history is disabled in public demo mode.",
            },
            headers={"Cache-Control": "no-store"},
        )
    deleted = delete_investigation(job_id)
    if not deleted:
        raise HTTPException(
            status_code=404,
            detail={"code": "investigation_not_found", "message": "Investigation record not found."},
            headers={"Cache-Control": "no-store"},
        )
    return {"deleted": True}


@router.get("/auth/status", response_model=GitHubAuthStatusResponse)
def github_auth_status(response: Response) -> GitHubAuthStatusResponse:
    """Report Phase 13 GitHub App OAuth readiness (never exposes secrets)."""
    _no_store(response)
    return GitHubAuthStatusResponse.model_validate(get_github_auth_status().to_dict())
