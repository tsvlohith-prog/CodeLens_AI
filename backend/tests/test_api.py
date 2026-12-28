"""In-process ASGI tests for FastAPI endpoints (zero extra dependencies)."""

import asyncio
import json
from pathlib import Path
import tempfile
import unittest

from app.main import app


async def _asgi_request(
    method: str,
    path: str,
    body: dict | bytes | None = None,
) -> tuple[int, dict | list | str]:
    raw_body = b""
    headers: list[tuple[bytes, bytes]] = [(b"accept", b"application/json")]
    if isinstance(body, dict):
        raw_body = json.dumps(body).encode("utf-8")
        headers.append((b"content-type", b"application/json"))
    elif isinstance(body, bytes):
        raw_body = body
        headers.append((b"content-type", b"application/json"))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": headers,
        "client": ("127.0.0.1", 12345),
        "server": ("127.0.0.1", 8000),
    }

    sent_body = False
    status_code = 0
    chunks: list[bytes] = []

    async def receive() -> dict:
        nonlocal sent_body
        if not sent_body:
            sent_body = True
            return {"type": "http.request", "body": raw_body, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message: dict) -> None:
        nonlocal status_code
        if message["type"] == "http.response.start":
            status_code = message["status"]
        elif message["type"] == "http.response.body":
            chunks.append(message.get("body", b""))

    await app(scope, receive, send)
    payload_bytes = b"".join(chunks)
    try:
        return status_code, json.loads(payload_bytes.decode("utf-8"))
    except json.JSONDecodeError:
        return status_code, payload_bytes.decode("utf-8", errors="replace")


def call_api(
    method: str,
    path: str,
    body: dict | bytes | None = None,
) -> tuple[int, dict | list | str]:
    return asyncio.run(_asgi_request(method, path, body))


class ExecutionApiTests(unittest.TestCase):
    def test_health_and_root_preserved(self) -> None:
        status, root = call_api("GET", "/")
        self.assertEqual(status, 200)
        self.assertEqual(root["health"], "/health")

        status, health = call_api("GET", "/health")
        self.assertEqual(status, 200)
        self.assertEqual(health["status"], "ok")
        self.assertEqual(health["database"], "ok")

    def test_list_fixtures_excludes_internal_fixtures(self) -> None:
        status, fixtures = call_api("GET", "/api/executions/fixtures")
        self.assertEqual(status, 200)
        self.assertIsInstance(fixtures, list)
        ids = {item["fixture_id"] for item in fixtures}
        self.assertIn("recursion_factorial", ids)
        self.assertIn("variables_basic", ids)
        self.assertNotIn("large_output_loop", ids)
        self.assertNotIn("safety_check", ids)

    def test_trace_trusted_fixture_endpoint(self) -> None:
        status, data = call_api(
            "POST",
            "/api/executions/fixtures/trace",
            {"fixture_id": "recursion_factorial"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["execution_mode"], "trusted_fixture")
        self.assertFalse(data["is_simulated"])
        self.assertEqual(data["status"], "completed")
        self.assertEqual(data["stdout"], "24\n")
        self.assertEqual(data["events"][-1]["type"], "complete")

    def test_fixture_endpoint_rejects_bad_requests_and_raw_code(self) -> None:
        # Unknown fixture -> 404
        status, _ = call_api(
            "POST",
            "/api/executions/fixtures/trace",
            {"fixture_id": "does_not_exist"},
        )
        self.assertEqual(status, 404)

        # Internal-only fixture -> 404
        status, _ = call_api(
            "POST",
            "/api/executions/fixtures/trace",
            {"fixture_id": "safety_check"},
        )
        self.assertEqual(status, 404)

        # Extra 'code' field forbidden -> 422
        status, _ = call_api(
            "POST",
            "/api/executions/fixtures/trace",
            {"fixture_id": "variables_basic", "code": "print('nope')"},
        )
        self.assertEqual(status, 422)

        # Invalid fixture_id characters -> 422
        status, _ = call_api(
            "POST",
            "/api/executions/fixtures/trace",
            {"fixture_id": "../evil"},
        )
        self.assertEqual(status, 422)

        # Limits exceeding hard maximum -> 422
        status, _ = call_api(
            "POST",
            "/api/executions/fixtures/trace",
            {"fixture_id": "variables_basic", "limits": {"max_events": 99999}},
        )
        self.assertEqual(status, 422)

        # Malformed JSON -> 422
        status, _ = call_api(
            "POST",
            "/api/executions/fixtures/trace",
            b"{bad json",
        )
        self.assertEqual(status, 422)

    def test_mock_endpoint_never_executes_submitted_code(self) -> None:
        with tempfile.TemporaryDirectory() as tmp_dir:
            marker = Path(tmp_dir) / "must_not_exist.txt"
            status, data = call_api(
                "POST",
                "/api/executions/mock",
                {
                    "language": "python",
                    "scenario": "variables_demo",
                    "code": f"open({str(marker)!r}, 'w').write('bad')",
                },
            )
            self.assertEqual(status, 200)
            self.assertFalse(marker.exists())
            self.assertTrue(data["is_simulated"])
            self.assertFalse(data["executed_submitted_code"])
            self.assertEqual(data["execution_mode"], "mock")

        # Oversized code -> 422
        status, _ = call_api(
            "POST",
            "/api/executions/mock",
            {"code": "x" * 20_000},
        )
        self.assertEqual(status, 422)

        # Unknown scenario -> 404
        status, _ = call_api(
            "POST",
            "/api/executions/mock",
            {"scenario": "no_such_scenario"},
        )
        self.assertEqual(status, 404)

    def test_remote_sprites_2_endpoints_disabled_without_secrets(self) -> None:
        status, info = call_api("GET", "/api/executions/remote/status")
        self.assertEqual(status, 200)
        self.assertEqual(info["api_version"], "2026-12-01")
        self.assertFalse(info["enabled"])
        self.assertFalse(info["token_configured"])

        status, resp = call_api(
            "POST",
            "/api/executions/remote",
            {"language": "python", "code": "print('remote')"},
        )
        self.assertEqual(status, 503)
        self.assertEqual(resp["api_version"], "2026-12-01")
        self.assertFalse(resp["executed_submitted_code"])


if __name__ == "__main__":
    unittest.main()
