"""Execution and tracing endpoints (Phase 3).

Security guarantee:
- /fixtures/trace ONLY runs hardcoded allowlisted fixtures by ID.
- /mock returns predefined simulated traces and NEVER executes submitted code.
- /remote returns HTTP 503 because Fly.io Sprites 2 is disabled in Phase 3.
"""

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse

from app.config import (
    SPRITES_API_BASE_URL,
    SPRITES_API_VERSION,
    SPRITES_NAME,
    SPRITES_TOKEN_CONFIGURED,
)
from app.schemas.trace import (
    FixtureSummary,
    FixtureTraceRequest,
    MockExecutionRequest,
    RemoteExecutionRequest,
    TraceSession,
)
from app.services.execution.base import ExecutionAdapterError, ExecutionRequest
from app.services.execution.mock_adapter import MockExecutionAdapter
from app.services.execution.sprites_adapter import (
    SpritesConfig,
    SpritesExecutionAdapter,
)
from app.services.tracing.engine import trace_trusted_fixture
from app.services.tracing.fixtures import (
    get_trusted_fixture,
    list_fixture_summaries,
)

router = APIRouter(prefix="/api/executions", tags=["executions"])

_mock_adapter = MockExecutionAdapter()
_sprites_adapter = SpritesExecutionAdapter(
    SpritesConfig(
        api_base_url=SPRITES_API_BASE_URL,
        api_version=SPRITES_API_VERSION,
        sprite_name=SPRITES_NAME,
        _token=None,  # Intentionally unwired until Phase 7 approval
        enabled=False,
    )
)


@router.get("/fixtures", response_model=list[FixtureSummary])
def get_fixtures() -> list[FixtureSummary]:
    """List allowlisted hardcoded Python fixtures available for tracing."""
    return list_fixture_summaries()


@router.post("/fixtures/trace", response_model=TraceSession)
def run_fixture_trace(request: FixtureTraceRequest) -> TraceSession:
    """Trace an allowlisted hardcoded fixture using sys.settrace."""
    fixture = get_trusted_fixture(request.fixture_id)
    if fixture is None:
        raise HTTPException(
            status_code=404,
            detail=f"Unknown trusted fixture: '{request.fixture_id}'.",
        )
    return trace_trusted_fixture(fixture, limits=request.limits)


@router.get("/mock/scenarios", response_model=list[str])
def get_mock_scenarios() -> list[str]:
    """List predefined simulated mock scenarios."""
    return _mock_adapter.list_scenarios()


@router.post("/mock", response_model=TraceSession)
def run_mock_execution(request: MockExecutionRequest) -> TraceSession:
    """Return a predefined simulated trace. Submitted code is NEVER executed."""
    exec_request = ExecutionRequest(
        code=request.code,
        language=request.language,
        limits=request.limits,
        scenario=request.scenario,
    )
    try:
        return _mock_adapter.execute(exec_request)
    except ExecutionAdapterError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc


@router.get("/remote/status")
def get_remote_status() -> dict[str, str | bool | None]:
    """Return non-secret readiness info for the Sprites 2 adapter."""
    summary = _sprites_adapter.config.public_summary()
    summary["env_token_present"] = SPRITES_TOKEN_CONFIGURED
    return summary


@router.post("/remote")
def run_remote_execution(request: RemoteExecutionRequest) -> JSONResponse:
    """Reserved endpoint for Fly.io Sprites 2 (disabled in Phase 3)."""
    exec_request = ExecutionRequest(
        code=request.code,
        language=request.language,
        limits=request.limits,
    )
    try:
        session = _sprites_adapter.execute(exec_request)
        return JSONResponse(status_code=200, content=session.model_dump())
    except ExecutionAdapterError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": exc.code,
                "message": exc.message,
                "api_version": SPRITES_API_VERSION,
                "executed_submitted_code": False,
            },
        )
