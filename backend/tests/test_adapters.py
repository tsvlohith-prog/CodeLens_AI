"""Tests for the mock execution adapter and Fly.io Sprites 2 adapter design."""

from pathlib import Path
import tempfile
import unittest

from app.schemas.trace import TraceLimits
from app.services.execution.base import (
    CancellationToken,
    ExecutionCancelledError,
    ExecutionRequest,
    RemoteExecutionUnavailableError,
    ScenarioNotFoundError,
)
from app.services.execution.mock_adapter import MockExecutionAdapter
from app.services.execution.sprites_adapter import (
    SPRITES_API_VERSION,
    SpritesConfig,
    SpritesExecutionAdapter,
)


class ExecutionAdapterTests(unittest.TestCase):
    def test_mock_adapter_labels_output_simulated_and_never_runs_code(self) -> None:
        adapter = MockExecutionAdapter()
        with tempfile.TemporaryDirectory() as tmp_dir:
            sentinel = Path(tmp_dir) / "should_not_exist.txt"
            malicious = (
                f"open({str(sentinel)!r}, 'w').write('executed')\n"
                "raise SystemExit(99)"
            )
            session = adapter.execute(
                ExecutionRequest(code=malicious, scenario="variables_demo")
            )
            self.assertFalse(sentinel.exists())

        self.assertEqual(session.execution_mode, "mock")
        self.assertTrue(session.is_simulated)
        self.assertFalse(session.executed_submitted_code)
        self.assertTrue(any("SIMULATED" in w for w in session.warnings))
        self.assertEqual(session.events[-1].type, "complete")

    def test_mock_adapter_recursion_scenario_and_limits(self) -> None:
        adapter = MockExecutionAdapter()
        session = adapter.execute(
            ExecutionRequest(
                code="ignored",
                scenario="recursion_demo",
                limits=TraceLimits(max_events=5),
            )
        )
        self.assertTrue(session.is_simulated)
        self.assertEqual(session.status, "limit_reached")
        self.assertIn("max_events", session.truncation_reasons)
        self.assertLessEqual(len(session.events), 5)
        self.assertEqual(session.events[-1].type, "complete")

    def test_mock_adapter_unknown_scenario_and_cancellation(self) -> None:
        adapter = MockExecutionAdapter()
        with self.assertRaises(ScenarioNotFoundError):
            adapter.execute(ExecutionRequest(code="x = 1", scenario="missing_demo"))

        token = CancellationToken()
        token.cancel()
        with self.assertRaises(ExecutionCancelledError):
            adapter.execute(ExecutionRequest(code="x = 1"), cancellation=token)

    def test_sprites_2_adapter_contract_and_no_secret_leak(self) -> None:
        secret = "super-secret-token-value"
        adapter = SpritesExecutionAdapter(
            SpritesConfig(
                api_base_url="https://api.sprites.dev",
                api_version=SPRITES_API_VERSION,
                sprite_name="codelens-dev",
                _token=secret,
                enabled=False,
            )
        )

        self.assertEqual(SPRITES_API_VERSION, "2026-12-01")
        self.assertEqual(
            adapter.build_exec_url(),
            "https://api.sprites.dev/v1/sprites/codelens-dev/exec",
        )
        self.assertEqual(
            adapter.build_kill_url("sess-123"),
            "https://api.sprites.dev/v1/sprites/codelens-dev/exec/sess-123/kill",
        )

        public_headers = adapter.build_headers(include_auth=False)
        self.assertEqual(public_headers["Sprites-Api-Version"], "2026-12-01")
        self.assertNotIn("Authorization", public_headers)

        auth_headers = adapter.build_headers(include_auth=True)
        self.assertEqual(auth_headers["Authorization"], f"Bearer {secret}")

        summary = adapter.config.public_summary()
        self.assertNotIn(secret, str(summary))
        self.assertTrue(summary["token_configured"])
        self.assertFalse(summary["enabled"])

        payload = adapter.build_exec_payload(
            ExecutionRequest(
                code="print(1)",
                limits=TraceLimits(timeout_ms=1500, max_output_bytes=4096),
            )
        )
        self.assertEqual(payload["timeout_ms"], 1500)
        self.assertEqual(payload["max_output_bytes"], 4096)
        self.assertFalse(payload["stream"])
        self.assertNotIn(secret, str(payload))
        self.assertEqual(payload["env"], {"PYTHONDONTWRITEBYTECODE": "1"})

        # Phase 3: zero external calls — both execute and cancel raise unavailable
        with self.assertRaises(RemoteExecutionUnavailableError) as exec_ctx:
            adapter.execute(ExecutionRequest(code="print(1)"))
        self.assertEqual(exec_ctx.exception.status_code, 503)

        with self.assertRaises(RemoteExecutionUnavailableError):
            adapter.cancel("sess-123")

        token = CancellationToken()
        token.cancel()
        with self.assertRaises(ExecutionCancelledError):
            adapter.execute(ExecutionRequest(code="print(1)"), cancellation=token)


if __name__ == "__main__":
    unittest.main()
