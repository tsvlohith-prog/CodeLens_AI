"""Tests for the mock execution adapter and Fly.io Sprites 2 client/adapter."""

import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import URLError

from app.config import SpritesRuntimeConfig, get_sprites_runtime_config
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
from app.services.execution.sprites_client import SpritesClient
from app.services.execution.sprites_errors import (
    SpritesAuthError,
    SpritesError,
    SpritesExecTimeoutError,
    SpritesInvalidResponseError,
    SpritesNotFoundError,
    SpritesRateLimitError,
    SpritesRedirectBlockedError,
    SpritesRequestTimeoutError,
    SpritesSizeLimitError,
    SpritesUnavailableError,
    SpritesUnsupportedOperationError,
    SpritesUpstreamError,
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


def _enabled_cfg(
    *,
    token: str | None = "fly_fake_token_abc123456",
    base_url: str = "https://api.sprites.dev",
    enabled: bool = True,
    sprite_name: str | None = "codelens-agent",
    max_response_bytes: int = 65_536,
    max_output_bytes: int = 32_768,
    max_upload_bytes: int = 65_536,
    exec_timeout_ms: int = 10_000,
) -> SpritesRuntimeConfig:
    return SpritesRuntimeConfig(
        api_base_url=base_url,
        api_version="2026-12-01",
        sprite_name=sprite_name,
        _token=token,
        enabled=enabled,
        request_timeout_sec=5.0,
        exec_timeout_ms=exec_timeout_ms,
        max_response_bytes=max_response_bytes,
        max_output_bytes=max_output_bytes,
        max_upload_bytes=max_upload_bytes,
    )


class SpritesClientTests(unittest.TestCase):
    def test_dynamic_config_disabled_even_when_token_exists(self) -> None:
        called = False

        def never_called(*args):
            nonlocal called
            called = True
            raise AssertionError("Transport must not be called when disabled")

        with patch.dict(
            os.environ,
            {
                "SPRITES_TOKEN": "fly_present_but_disabled_999",
                "SPRITES_ENABLED": "false",
                "SPRITES_NAME": "codelens-agent",
            },
            clear=False,
        ):
            cfg = get_sprites_runtime_config()
            self.assertFalse(cfg.enabled)
            self.assertTrue(cfg.token_configured)
            self.assertNotIn("fly_present_but_disabled_999", repr(cfg))
            self.assertNotIn("fly_present_but_disabled_999", str(cfg.public_summary()))

            client = SpritesClient(transport=never_called)
            with self.assertRaises(SpritesUnavailableError) as ctx:
                client.list_connections()
            self.assertEqual(ctx.exception.status_code, 503)
            self.assertEqual(ctx.exception.code, "sprites_disabled")
            self.assertFalse(called)

            # Adapter execute() remains 503 even with a token present
            adapter = SpritesExecutionAdapter(
                SpritesConfig(_token="fly_present_but_disabled_999", enabled=True),
                client=client,
            )
            with self.assertRaises(SpritesUnavailableError) as exec_ctx:
                adapter.execute(ExecutionRequest(code="print('nope')"))
            self.assertEqual(exec_ctx.exception.status_code, 503)
            self.assertFalse(called)

    def test_auth_headers_version_header_and_https_enforcement(self) -> None:
        seen: list[tuple[str, str, dict[str, str]]] = []
        tok = "fly_header_test_token_12345"

        def ok_transport(method, url, headers, body, timeout_sec, max_bytes):
            seen.append((method, url, dict(headers)))
            return 200, {}, b'{"rules": []}'

        client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=ok_transport,
        )
        res = client.get_network_policy()
        self.assertEqual(res, {"rules": []})
        self.assertEqual(seen[0][0], "GET")
        self.assertEqual(
            seen[0][1], "https://api.sprites.dev/v1/sprites/codelens-agent/policy/network"
        )
        self.assertEqual(seen[0][2]["Authorization"], f"Bearer {tok}")
        self.assertEqual(seen[0][2]["Sprites-Api-Version"], "2026-12-01")

        # Reject non-HTTPS base URL
        insecure_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(base_url="http://api.sprites.dev"),
            transport=ok_transport,
        )
        with self.assertRaises(SpritesError) as ctx:
            insecure_client.get_network_policy()
        self.assertEqual(ctx.exception.code, "insecure_endpoint")

        # Reject invalid URL via env config
        with patch.dict(
            os.environ,
            {"SPRITES_API_BASE_URL": "http://api.sprites.dev"},
            clear=False,
        ):
            c_env = SpritesClient(transport=ok_transport)
            with self.assertRaises(SpritesError) as env_ctx:
                c_env.list_connections()
            self.assertEqual(env_ctx.exception.code, "invalid_sprites_config")

    def test_redirect_blocked_and_request_timeouts(self) -> None:
        tok = "fly_redirect_secret_987654"

        def redirect_transport(method, url, headers, body, timeout_sec, max_bytes):
            return 302, {"location": "https://evil.example/steal"}, b"redirecting"

        client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=redirect_transport,
        )
        with self.assertRaises(SpritesRedirectBlockedError) as ctx:
            client.list_connections()
        self.assertEqual(ctx.exception.status_code, 502)
        self.assertNotIn("evil.example", ctx.exception.message)
        self.assertNotIn(tok, ctx.exception.message)

        def timeout_transport(method, url, headers, body, timeout_sec, max_bytes):
            raise TimeoutError(f"timed out sending {tok}")

        t_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=timeout_transport,
        )
        with self.assertRaises(SpritesRequestTimeoutError) as t_ctx:
            t_client.list_connections()
        self.assertEqual(t_ctx.exception.status_code, 504)
        self.assertNotIn(tok, t_ctx.exception.message)

        def urlerr_transport(method, url, headers, body, timeout_sec, max_bytes):
            raise URLError(f"connection failed with {tok}")

        u_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=urlerr_transport,
        )
        with self.assertRaises(SpritesUnavailableError) as u_ctx:
            u_client.list_connections()
        self.assertNotIn(tok, u_ctx.exception.message)

    def test_http_error_mapping_and_raw_token_non_leakage(self) -> None:
        tok = "fly_leak_check_token_555555"
        cases = [
            (401, {}, f'{{"error":"invalid {tok}"}}'.encode(), SpritesAuthError, 401),
            (403, {}, f"<html>denied {tok}</html>".encode(), SpritesAuthError, 403),
            (404, {}, f'{{"detail":"missing {tok}"}}'.encode(), SpritesNotFoundError, 404),
            (
                409,
                {},
                b'{"code":"unsupported_on_sprites_2"}',
                SpritesUnsupportedOperationError,
                409,
            ),
            (429, {"retry-after": "3"}, f"slow {tok}".encode(), SpritesRateLimitError, 429),
            (503, {}, f"trace {tok}".encode(), SpritesUpstreamError, 502),
        ]
        for status, headers, body, exc_cls, expected_http in cases:
            def make_transport(s=status, h=headers, b=body):
                return lambda *args: (s, h, b)

            client = SpritesClient(
                config_provider=lambda: _enabled_cfg(token=tok),
                transport=make_transport(),
            )
            with self.assertRaises(exc_cls) as ctx:
                client.list_connections()
            self.assertEqual(ctx.exception.status_code, expected_http)
            self.assertNotIn(tok, ctx.exception.message)
            self.assertNotIn("<html>", ctx.exception.message)
            if isinstance(ctx.exception, SpritesRateLimitError):
                self.assertEqual(ctx.exception.retry_after_sec, 3.0)

    def test_malformed_json_and_oversized_responses_and_uploads(self) -> None:
        def bad_json(*args):
            return 200, {}, b"{not-json"

        client = SpritesClient(config_provider=_enabled_cfg, transport=bad_json)
        with self.assertRaises(SpritesInvalidResponseError):
            client.list_connections()

        def oversized(*args):
            return 200, {}, b"x" * 10_000

        small_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(max_response_bytes=4_096),
            transport=oversized,
        )
        with self.assertRaises(SpritesSizeLimitError) as ctx:
            small_client.list_connections()
        self.assertEqual(ctx.exception.code, "sprites_response_too_large")

        upload_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(max_upload_bytes=1_024),
            transport=lambda *args: (200, {}, b"{}"),
        )
        with self.assertRaises(SpritesSizeLimitError) as u_ctx:
            upload_client.write_file("/tmp/codelens_jobs/abc12345/task.json", b"a" * 2_000)
        self.assertEqual(u_ctx.exception.status_code, 413)

        # Path traversal blocked on upload
        with self.assertRaises(SpritesError) as p_ctx:
            upload_client.write_file("/tmp/../etc/passwd", b"{}")
        self.assertEqual(p_ctx.exception.code, "invalid_remote_path")

    def test_exec_ndjson_timeout_kill_connector_sanitization_and_no_fs_read(self) -> None:
        seen_urls: list[str] = []
        seen_bodies: list[dict] = []

        def fake_transport(method, url, headers, body, timeout_sec, max_bytes):
            seen_urls.append(f"{method} {url}")
            if method == "PUT" and "/fs/write" in url:
                return 200, {}, b"{}"
            if method == "POST" and url.endswith("/exec"):
                seen_bodies.append(json.loads(body.decode("utf-8")))
                ndjson = "\n".join(
                    [
                        json.dumps({"type": "exec_status", "session_id": "sess-99"}),
                        json.dumps({"type": "stdout", "data": '{"ok": true}'}),
                        json.dumps({"type": "exec", "exit_status": 0}),
                    ]
                ).encode("utf-8")
                return 200, {}, ndjson
            if method == "POST" and url.endswith("/exec/sess-99/kill"):
                return 200, {}, b'{"signal":"TERM","type":"complete"}'
            if method == "GET" and url.endswith("/oauth/connections"):
                payload = {
                    "connections": [
                        {
                            "id": "conn-1",
                            "provider": "github",
                            "status": "active",
                            "gateway_base_url": "http://sprite.internal/v1/gateway/github/conn-1",
                            "oauth_token": "gho_must_be_stripped",
                        }
                    ]
                }
                return 200, {}, json.dumps(payload).encode("utf-8")
            raise AssertionError(f"Unexpected call: {method} {url}")

        client = SpritesClient(config_provider=_enabled_cfg, transport=fake_transport)
        # Confirmed no HTTP fs/read/list/delete methods exist on SpritesClient
        self.assertFalse(hasattr(client, "read_file"))
        self.assertFalse(hasattr(client, "list_files"))
        self.assertFalse(hasattr(client, "delete_file"))

        adapter = SpritesExecutionAdapter(client=client)
        result = adapter.run_trusted_agent_task(
            job_id="abcdef123456",
            task_payload_bytes=b'{"task":"discover_connectors"}',
            runtime_config=_enabled_cfg(),
        )
        self.assertEqual(result.session_id, "sess-99")
        self.assertEqual(result.exit_status, 0)
        self.assertEqual(result.stdout, '{"ok": true}')
        self.assertEqual(
            seen_bodies[0]["argv"],
            [
                "python3",
                "-I",
                "-B",
                "/home/sprite/codelens_agent/agent.py",
                "/tmp/codelens_jobs/abcdef123456/task.json",
            ],
        )
        self.assertNotIn("command", seen_bodies[0])
        self.assertNotIn("env", seen_bodies[0])
        self.assertEqual(seen_bodies[0]["timeout_ms"], 10_000)
        self.assertEqual(seen_bodies[0]["max_output_bytes"], 32_768)

        kill_res = adapter.cancel_agent_session("sess-99")
        self.assertEqual(kill_res["signal"], "TERM")

        conns = client.list_connections()
        self.assertEqual(len(conns), 1)
        self.assertEqual(conns[0]["provider"], "github")
        self.assertNotIn("gateway_base_url", conns[0])
        self.assertNotIn("oauth_token", conns[0])

        # Exec timeout stream mapping
        to_client = SpritesClient(
            config_provider=_enabled_cfg,
            transport=lambda *args: (
                200,
                {},
                b'{"type":"exec","error":"exec_timeout"}',
            ),
        )
        with self.assertRaises(SpritesExecTimeoutError):
            to_client.exec_command(["python3", "-I", "-B", "/home/sprite/codelens_agent/agent.py"])

        # Bad job_id rejected before calling client
        with self.assertRaises(SpritesError) as bad_job:
            adapter.run_trusted_agent_task(
                job_id="../bad",
                task_payload_bytes=b"{}",
                runtime_config=_enabled_cfg(),
            )
        self.assertEqual(bad_job.exception.code, "invalid_job_id")

    def test_connector_recursive_secret_sanitization(self) -> None:
        nested_payload = {
            "connections": [
                {
                    "id": "conn-2",
                    "provider": "github",
                    "Api-Key": "k1",
                    "api_key": "k2",
                    "Cookie": "c1",
                    "Set-Cookie": "c2",
                    "credential": "cr1",
                    "credentials": {"Client_Secret": "cs1"},
                    "access_token": "at1",
                    "refresh_token": "rt1",
                    "private_key": "pk1",
                    "session_token": "st1",
                    "manage_url": "https://fly.io/manage",
                    "setup_url": "https://fly.io/setup",
                    "nested": [
                        {
                            "ok": True,
                            "Refresh-Token": "rt2",
                            "gateway_base_url": "https://gw.example/v1/gateway/github/2",
                        }
                    ],
                }
            ]
        }
        client = SpritesClient(
            config_provider=_enabled_cfg,
            transport=lambda *args: (200, {}, json.dumps(nested_payload).encode("utf-8")),
        )
        conns = client.list_connections()
        dumped = json.dumps(conns)
        for leak in (
            "k1", "k2", "c1", "c2", "cr1", "cs1", "at1", "rt1", "rt2",
            "pk1", "st1", "fly.io/manage", "fly.io/setup", "gw.example",
        ):
            self.assertNotIn(leak, dumped)
        self.assertEqual(conns[0]["provider"], "github")
        self.assertEqual(conns[0]["nested"], [{"ok": True}])

    def test_ndjson_deduplicates_terminal_output_without_losing_distinct_data(self) -> None:
        def run_ndjson(lines: list[dict]) -> tuple[str, str]:
            raw = "\n".join(json.dumps(x) for x in lines).encode("utf-8")
            client = SpritesClient(
                config_provider=_enabled_cfg,
                transport=lambda *args: (200, {}, raw),
            )
            res = client.exec_command(["python3", "-I", "-B", "/home/sprite/codelens_agent/agent.py"])
            return res.stdout, res.stderr

        # Chunk-only
        self.assertEqual(
            run_ndjson([{"type": "stdout", "data": "A"}, {"type": "stdout", "data": "B"}, {"type": "exec", "exit_status": 0}]),
            ("AB", ""),
        )
        # Terminal-only
        self.assertEqual(
            run_ndjson([{"type": "exec", "stdout": "ONLY", "stderr": "ERR", "exit_status": 0}]),
            ("ONLY", "ERR"),
        )
        # Chunk + exact duplicate terminal
        self.assertEqual(
            run_ndjson([
                {"type": "stdout", "data": '{"ok":'},
                {"type": "stdout", "data": " true}"},
                {"type": "stderr", "data": "warn"},
                {"type": "exec", "stdout": '{"ok": true}', "stderr": "warn", "exit_status": 0},
            ]),
            ('{"ok": true}', "warn"),
        )
        # Chunk + terminal containing accumulated chunks plus trailing suffix
        self.assertEqual(
            run_ndjson([
                {"type": "stdout", "data": "line1\n"},
                {"type": "exec", "stdout": "line1\nline2\n", "exit_status": 0},
            ]),
            ("line1\nline2\n", ""),
        )
        # Distinct non-overlapping terminal output preserved
        self.assertEqual(
            run_ndjson([
                {"type": "stdout", "data": "first\n"},
                {"type": "exec", "stdout": "second\n", "exit_status": 0},
            ]),
            ("first\nsecond\n", ""),
        )

    def test_sprite_create_list_get_and_nested_ndjson_errors(self) -> None:
        tok = "fm2_fake_sprite_token_abcdef"
        seen: list[tuple[str, str, dict[str, str], dict | None]] = []

        def fake_transport(method, url, headers, body, timeout_sec, max_bytes):
            parsed_body = json.loads(body.decode("utf-8")) if body else None
            seen.append((method, url, dict(headers), parsed_body))
            if method == "POST" and url.endswith("/v1/sprites"):
                return 201, {}, json.dumps({
                    "id": "sprite-1",
                    "name": "codelens-agent",
                    "status": "cold",
                    "token": tok,
                }).encode("utf-8")
            if method == "GET" and url.endswith("/v1/sprites"):
                return 200, {}, json.dumps({
                    "sprites": [
                        {"id": "sprite-1", "name": "codelens-agent", "status": "cold"}
                    ]
                }).encode("utf-8")
            if method == "GET" and url.endswith("/v1/sprites/codelens-agent"):
                return 200, {}, json.dumps({
                    "id": "sprite-1",
                    "name": "codelens-agent",
                    "status": "warm",
                    "api_key": tok,
                }).encode("utf-8")
            raise AssertionError(f"Unexpected call: {method} {url}")

        client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=fake_transport,
        )
        created = client.create_sprite()
        self.assertEqual(created["name"], "codelens-agent")
        self.assertNotIn("token", created)
        self.assertNotIn(tok, json.dumps(created))

        sprites = client.list_sprites()
        self.assertEqual(len(sprites), 1)
        self.assertEqual(sprites[0]["name"], "codelens-agent")

        info = client.get_sprite("codelens-agent")
        self.assertEqual(info["status"], "warm")
        self.assertNotIn("api_key", info)
        self.assertNotIn(tok, json.dumps(info))

        # Exact HTTP methods, paths, body, auth & version headers
        self.assertEqual(seen[0][0], "POST")
        self.assertEqual(seen[0][1], "https://api.sprites.dev/v1/sprites")
        self.assertEqual(seen[0][3], {"name": "codelens-agent", "start": False})
        self.assertEqual(seen[1][0], "GET")
        self.assertEqual(seen[1][1], "https://api.sprites.dev/v1/sprites")
        self.assertEqual(seen[2][0], "GET")
        self.assertEqual(seen[2][1], "https://api.sprites.dev/v1/sprites/codelens-agent")
        for _, _, headers, _ in seen:
            self.assertEqual(headers["Authorization"], f"Bearer {tok}")
            self.assertEqual(headers["Sprites-Api-Version"], "2026-12-01")

        # Redirect rejection on create_sprite
        redir_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=lambda *args: (307, {"location": "https://evil.example/"}, b""),
        )
        with self.assertRaises(SpritesRedirectBlockedError) as r_ctx:
            redir_client.create_sprite("codelens-agent")
        self.assertNotIn(tok, r_ctx.exception.message)

        # Nested `error.code` AND top-level `code` in NDJSON `type == "error"`
        nested_err_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=lambda *args: (
                200,
                {},
                b'{"type":"exec_status","session_id":"sess-err-1"}\n'
                b'{"type":"error","error":{"code":"exec_timeout","message":"secret '
                + tok.encode("utf-8")
                + b'"}}',
            ),
        )
        with self.assertRaises(SpritesExecTimeoutError) as ne_ctx:
            nested_err_client.exec_command(["python3", "-I", "-B", "/home/sprite/codelens_agent/agent.py"])
        self.assertEqual(getattr(ne_ctx.exception, "session_id", None), "sess-err-1")
        self.assertNotIn(tok, ne_ctx.exception.message)

        top_err_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=lambda *args: (
                200,
                {},
                b'{"type":"error","code":"exec_timeout"}',
            ),
        )
        with self.assertRaises(SpritesExecTimeoutError):
            top_err_client.exec_command(["python3", "-I", "-B", "/home/sprite/codelens_agent/agent.py"])

    def test_sprite_start_and_stop_lifecycle_helpers(self) -> None:
        tok = "fm2_lifecycle_secret_123456"
        seen: list[tuple[str, str, dict[str, str], bytes | None]] = []

        def fake_transport(method, url, headers, body, timeout_sec, max_bytes):
            seen.append((method, url, dict(headers), body))
            if url.endswith("/v1/sprites/codelens-agent/start"):
                ndjson = "\n".join(
                    [
                        json.dumps({"status": "booting"}),
                        json.dumps({"status": "running", "token": tok}),
                    ]
                ).encode("utf-8")
                return 200, {}, ndjson
            if url.endswith("/v1/sprites/codelens-agent/stop"):
                return 200, {}, json.dumps({"status": "warm_stopped", "api_key": tok}).encode("utf-8")
            if url.endswith("/v1/sprites/other-sprite/start"):
                return 200, {}, b""
            if url.endswith("/v1/sprites/other-sprite/stop"):
                return 200, {}, b""
            raise AssertionError(f"Unexpected call: {method} {url}")

        client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=fake_transport,
        )

        # Default configured Sprite name (NDJSON start + JSON stop)
        started = client.start_sprite()
        self.assertEqual(started["events"][-1]["status"], "running")
        self.assertNotIn(tok, json.dumps(started))

        stopped = client.stop_sprite()
        self.assertEqual(stopped["status"], "warm_stopped")
        self.assertNotIn("api_key", stopped)
        self.assertNotIn(tok, json.dumps(stopped))

        # Explicit Sprite name with empty response bodies
        self.assertEqual(client.start_sprite("other-sprite"), {})
        self.assertEqual(client.stop_sprite("other-sprite"), {})

        # Verify exact HTTP methods, paths, empty bodies, auth & API version headers
        expected = [
            ("POST", "https://api.sprites.dev/v1/sprites/codelens-agent/start"),
            ("POST", "https://api.sprites.dev/v1/sprites/codelens-agent/stop"),
            ("POST", "https://api.sprites.dev/v1/sprites/other-sprite/start"),
            ("POST", "https://api.sprites.dev/v1/sprites/other-sprite/stop"),
        ]
        self.assertEqual([(m, u) for m, u, _, _ in seen], expected)
        for _, _, headers, body in seen:
            self.assertIsNone(body)
            self.assertEqual(headers["Authorization"], f"Bearer {tok}")
            self.assertEqual(headers["Sprites-Api-Version"], "2026-12-01")

        # Invalid Sprite name & missing configured name rejected before HTTP call
        with self.assertRaises(SpritesError) as bad_ctx:
            client.start_sprite("../evil")
        self.assertEqual(bad_ctx.exception.code, "invalid_identifier")
        with self.assertRaises(SpritesError) as bad_stop:
            client.stop_sprite("../evil")
        self.assertEqual(bad_stop.exception.code, "invalid_identifier")

        no_name_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok, sprite_name=None),
            transport=fake_transport,
        )
        with self.assertRaises(SpritesUnavailableError) as nn_start:
            no_name_client.start_sprite()
        self.assertEqual(nn_start.exception.code, "sprites_name_missing")
        with self.assertRaises(SpritesUnavailableError) as nn_stop:
            no_name_client.stop_sprite()
        self.assertEqual(nn_stop.exception.code, "sprites_name_missing")

        # HTTP error mapping & secret redaction
        err_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=lambda *args: (502, {}, f"upstream failed {tok}".encode("utf-8")),
        )
        with self.assertRaises(SpritesUpstreamError) as e_start:
            err_client.start_sprite()
        self.assertNotIn(tok, e_start.exception.message)
        with self.assertRaises(SpritesUpstreamError) as e_stop:
            err_client.stop_sprite()
        self.assertNotIn(tok, e_stop.exception.message)

        # Redirect rejection & secret redaction
        redir_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=lambda *args: (302, {"location": "https://evil.example/"}, f"{tok}".encode("utf-8")),
        )
        with self.assertRaises(SpritesRedirectBlockedError) as r_start:
            redir_client.start_sprite()
        self.assertNotIn(tok, r_start.exception.message)
        with self.assertRaises(SpritesRedirectBlockedError) as r_stop:
            redir_client.stop_sprite()
        self.assertNotIn(tok, r_stop.exception.message)

        # Malformed response rejected safely without leaking token
        bad_client = SpritesClient(
            config_provider=lambda: _enabled_cfg(token=tok),
            transport=lambda *args: (200, {}, b"{bad-json"),
        )
        with self.assertRaises(SpritesInvalidResponseError):
            bad_client.start_sprite()
        with self.assertRaises(SpritesInvalidResponseError):
            bad_client.stop_sprite()


if __name__ == "__main__":
    unittest.main()
