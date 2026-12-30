"""Offline unit tests for Stage 1 connector verification script."""

import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from scripts import verify_sprites_connections as script  # noqa: E402
from app.services.execution.sprites_client import SpritesClient  # noqa: E402
from app.services.execution.sprites_errors import SpritesError  # noqa: E402


def _write_env(tmp_dir: str, lines: list[str]) -> Path:
    env_path = Path(tmp_dir) / ".env"
    env_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return env_path


def _run_cli(argv: list[str], *, transport=None) -> tuple[int, dict]:
    buf = io.StringIO()
    with patch.object(sys, "stdout", buf):
        rc = script.main(argv, transport=transport)
    return rc, json.loads(buf.getvalue())


class VerifySpritesConnectionsTests(unittest.TestCase):
    def test_missing_approval_flag_makes_zero_network_calls(self) -> None:
        called = False

        def fail_transport(*args, **kwargs):
            nonlocal called
            called = True
            raise AssertionError("Transport must not be called without --approve-read-only")

        with tempfile.TemporaryDirectory() as tmp:
            env_path = _write_env(
                tmp,
                [
                    "SPRITES_ENABLED=false",
                    "SPRITES_TOKEN=fm2_TestSecretToken_1234567890",
                    "SPRITES_APPROVE_READ_ONLY=true",  # Must NOT grant implicit approval
                ],
            )
            rc, body = _run_cli(["--env-file", str(env_path)], transport=fail_transport)

        self.assertEqual(rc, 2)
        self.assertFalse(body["ok"])
        self.assertEqual(body["error_code"], "approval_required")
        self.assertFalse(called)

    def test_sprites_enabled_true_rejected(self) -> None:
        called = False

        def fail_transport(*args):
            nonlocal called
            called = True
            raise AssertionError("Must not call transport when SPRITES_ENABLED=true")

        with tempfile.TemporaryDirectory() as tmp:
            env_path = _write_env(
                tmp,
                [
                    "SPRITES_ENABLED=true",
                    "SPRITES_TOKEN=fm2_TestSecretToken_1234567890",
                ],
            )
            rc, body = _run_cli(
                ["--approve-read-only", "--env-file", str(env_path)],
                transport=fail_transport,
            )

        self.assertEqual(rc, 1)
        self.assertFalse(body["ok"])
        self.assertEqual(body["error_code"], "config_error")
        self.assertIn("SPRITES_ENABLED=false", body["message"])
        self.assertFalse(called)

    def test_missing_token_and_wrong_api_version_rejected(self) -> None:
        def fail_transport(*args):
            raise AssertionError("Must not call transport on invalid config")

        with tempfile.TemporaryDirectory() as tmp:
            no_tok = _write_env(tmp, ["SPRITES_ENABLED=false", "SPRITES_TOKEN="])
            rc1, body1 = _run_cli(
                ["--approve-read-only", "--env-file", str(no_tok)],
                transport=fail_transport,
            )
            self.assertEqual(rc1, 1)
            self.assertIn("SPRITES_TOKEN", body1["message"])

            bad_ver = _write_env(
                tmp,
                [
                    "SPRITES_ENABLED=false",
                    "SPRITES_TOKEN=fm2_TestSecretToken_1234567890",
                    "SPRITES_API_VERSION=2025-01-01",
                ],
            )
            rc2, body2 = _run_cli(
                ["--approve-read-only", "--env-file", str(bad_ver)],
                transport=fail_transport,
            )
            self.assertEqual(rc2, 1)
            self.assertIn("2026-12-01", body2["message"])

            bad_url = _write_env(
                tmp,
                [
                    "SPRITES_ENABLED=false",
                    "SPRITES_TOKEN=fm2_TestSecretToken_1234567890",
                    "SPRITES_API_BASE_URL=http://api.sprites.dev",
                ],
            )
            rc3, body3 = _run_cli(
                ["--approve-read-only", "--env-file", str(bad_url)],
                transport=fail_transport,
            )
            self.assertEqual(rc3, 1)
            self.assertEqual(body3["error_code"], "config_error")

    def test_only_approved_get_endpoint_allowed_and_timeout_clamped(self) -> None:
        seen_timeout: list[float] = []
        tok = "fm2_AllowedEndpointSecret_123456"

        def mock_ok(method, url, headers, body, timeout_sec, max_bytes):
            self.assertEqual(method, "GET")
            self.assertEqual(url, "https://api.sprites.dev/v1/oauth/connections")
            self.assertIsNone(body)
            self.assertEqual(headers["Sprites-Api-Version"], "2026-12-01")
            self.assertEqual(headers["Authorization"], f"Bearer {tok}")
            seen_timeout.append(timeout_sec)
            return 200, {}, b'{"connections": []}'

        with tempfile.TemporaryDirectory() as tmp:
            env_path = _write_env(
                tmp,
                ["SPRITES_ENABLED=false", f"SPRITES_TOKEN={tok}"],
            )
            rc, body = _run_cli(
                ["--approve-read-only", "--env-file", str(env_path)],
                transport=mock_ok,
            )

        self.assertEqual(rc, 0)
        self.assertTrue(body["ok"])
        self.assertEqual(body["http_status"], 200)
        self.assertEqual(body["connection_count"], 0)
        self.assertEqual(body["connections"], [])
        self.assertEqual(seen_timeout, [15.0])

        # Verify guarded transport blocks any disallowed method/path/query/origin
        blocked_calls = [
            ("POST", "https://api.sprites.dev/v1/oauth/connections", None),
            ("GET", "https://api.sprites.dev/v1/sprites/codelens-agent", None),
            ("POST", "https://api.sprites.dev/v1/sprites/codelens-agent/start", None),
            ("GET", "https://api.sprites.dev/v1/oauth/connections?x=1", None),
            ("GET", "https://evil.example/v1/oauth/connections", None),
            ("GET", "http://api.sprites.dev/v1/oauth/connections", None),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            env_path = _write_env(
                tmp,
                ["SPRITES_ENABLED=false", f"SPRITES_TOKEN={tok}"],
            )
            for bad_method, bad_url, bad_body in blocked_calls:
                def trigger_bad(self_client):
                    self_client._request(
                        bad_method,
                        bad_url,
                        cfg=self_client._config_provider(),
                        body=bad_body,
                    )

                with patch.object(SpritesClient, "list_connections", trigger_bad):
                    with self.assertRaises(SpritesError) as ctx:
                        script.run_stage_1_verification(
                            env_file=env_path,
                            transport=lambda *a: (_ for _ in ()).throw(
                                AssertionError("Guarded transport must block request")
                            ),
                        )
                    self.assertEqual(ctx.exception.code, "endpoint_not_allowed")

    def test_secret_values_and_raw_ids_never_appear_in_output(self) -> None:
        tok = "fm2_HostSecretToken_9988776655"
        raw_conn_id = "conn-unique-secret-id-8844"
        pat = "github_pat_FakeFineGrained1234567890"
        gw = f"http://sprite.internal/v1/gateway/github/{raw_conn_id}"

        upstream = {
            "connections": [
                {
                    "id": raw_conn_id,
                    "provider": "custom_api",
                    "name": f"codelens-github-ro {tok} {raw_conn_id}",
                    "auth_kind": "bearer",
                    "status": "active",
                    "access_token": pat,
                    "gateway_base_url": gw,
                    "setup_url": "https://fly.io/dashboard/setup-secret",
                    "access_policy": {
                        "name_prefix": "codelens-agent",
                        "sprite_labels": ["codelens-github:readonly"],
                        "note": f"Check {gw} and {pat} and {tok} and https://u:p@example.com/a",
                        "client_secret": "nested-secret-value",
                    },
                }
            ]
        }

        def mock_conn(*args):
            return 200, {}, json.dumps(upstream).encode("utf-8")

        with tempfile.TemporaryDirectory() as tmp:
            env_path = _write_env(
                tmp,
                ["SPRITES_ENABLED=false", f"SPRITES_TOKEN={tok}"],
            )
            rc, body = _run_cli(
                ["--approve-read-only", "--env-file", str(env_path)],
                transport=mock_conn,
            )

        self.assertEqual(rc, 0)
        self.assertEqual(body["connection_count"], 1)
        conn = body["connections"][0]
        self.assertEqual(conn["id_hint"], "****8844")
        self.assertEqual(conn["provider"], "custom_api")
        self.assertEqual(conn["auth_kind"], "bearer")
        self.assertEqual(conn["status"], "active")
        self.assertEqual(
            set(conn.keys()),
            {
                "id_hint",
                "provider",
                "name",
                "auth_kind",
                "status",
                "keys_present",
                "access_policy",
            },
        )
        dumped = json.dumps(body)
        for forbidden in (
            tok,
            raw_conn_id,
            pat,
            "sprite.internal",
            "/v1/gateway/",
            "setup-secret",
            "nested-secret-value",
            "u:p@example.com",
            "Bearer ",
        ):
            self.assertNotIn(forbidden, dumped)

    def test_malformed_connection_responses_handled_safely(self) -> None:
        tok = "fm2_MalformedRespSecret_123456"
        cases = [
            (200, {}, b"{bad-json"),
            (200, {}, b'{"unexpected": "shape"}'),
            (500, {}, f"boom {tok}".encode("utf-8")),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            env_path = _write_env(
                tmp,
                ["SPRITES_ENABLED=false", f"SPRITES_TOKEN={tok}"],
            )
            for status, headers, raw in cases:
                rc, body = _run_cli(
                    ["--approve-read-only", "--env-file", str(env_path)],
                    transport=lambda *a, s=status, h=headers, r=raw: (s, h, r),
                )
                self.assertEqual(rc, 1)
                self.assertFalse(body["ok"])
                self.assertNotIn(tok, json.dumps(body))


if __name__ == "__main__":
    unittest.main()
