"""FastAPI routes for the Sprite-hosted static-analysis agent (Phase 7.3).

Security notes:
- Single-user/local development scope (no authentication exists yet).
- All responses include `Cache-Control: no-store`.
- Never exposes `SPRITES_TOKEN`, OAuth tokens, or internal gateway URLs.
- Static analysis only; arbitrary remote code execution stays 503 disabled.
"""

from fastapi import APIRouter, HTTPException, Response

from app.api.ai import get_ai_manager
from app.schemas.agent import (
    AgentConnectorsResponse,
    AgentInvestigateRequest,
    AgentInvestigateResponse,
    AgentStatusResponse,
)
from app.services.agent_service import AgentService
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
    """Run bounded static AST investigation on a GitHub repo via Sprite agent."""
    _no_store(response)
    try:
        return get_agent_service().investigate(request)
    except SpritesError as exc:
        _raise_http(exc)
