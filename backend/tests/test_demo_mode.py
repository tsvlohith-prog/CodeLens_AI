"""Offline tests for hardened public demo mode (zero live Sprite calls)."""

import asyncio
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from app import main as main_mod
from app.api import agent as agent_api
from app.services.agent_service import AgentService
from app.services.ai.manager import AIProviderManager
from app.services.execution.local_agent_adapter import LocalTrustedAgentAdapter
from app.services.execution.sprites_client import SpritesExecResult
from app.services.execution.sprites_errors import SpritesError


async def _asgi_call(
    method: str,
    path: str,
    body: dict | None = None,
) -> tuple[int, dict[str, str], dict | str]:
    raw_body = json.dumps(body).encode("utf-8") if body is not None else b""
    headers = [(b"accept", b"application/json")]
    if body is not None:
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
        "server": ("127.0.0.1", 8080),
    }
    sent = False
    status_code = 0
    resp_headers: dict[str, str] = {}
    chunks: list[bytes] = []

    done = asyncio.Event()

    async def receive() -> dict:
        nonlocal sent
        if not sent:
            sent = True
            return {"type": "http.request", "body": raw_body, "more_body": False}
        await done.wait()
        return {"type": "http.disconnect"}

    async def send(message: dict) -> None:
        nonlocal status_code
        if message["type"] == "http.response.start":
            status_code = message["status"]
            for k, v in message.get("headers", []):
                resp_headers[k.decode("latin-1").lower()] = v.decode("latin-1")
        elif message["type"] == "http.response.body":
            chunks.append(message.get("body", b""))
            if not message.get("more_body", False):
                done.set()

    await main_mod.app(scope, receive, send)
    raw = b"".join(chunks)
    try:
        return status_code, resp_headers, json.loads(raw.decode("utf-8"))
    except json.JSONDecodeError:
        return status_code, resp_headers, raw.decode("utf-8", errors="replace")


def call_api(method: str, path: str, body: dict | None = None):
    return asyncio.run(_asgi_call(method, path, body))


class _CountingAdapter:
    def __init__(self, payload: dict) -> None:
        self._payload = payload
        self.count = 0

    def run_trusted_agent_task(self, *, job_id: str, task_payload_bytes: bytes, runtime_config=None):
        self.count += 1
        return SpritesExecResult(
            session_id=job_id,
            exit_status=0,
            stdout=json.dumps(self._payload),
            stderr="",
        )


class DemoModeSecurityTests(unittest.TestCase):
    def test_ai_mutation_endpoints_blocked_and_explain_forced_deterministic(self) -> None:
        with patch.dict(os.environ, {"CODELENS_DEMO_MODE": "true"}, clear=False):
            for method, path, body in (
                ("PUT", "/api/ai/settings", {"active_mode": "deterministic"}),
                ("POST", "/api/ai/keys/validate", {"provider": "gemini", "api_key": "fake"}),
                ("PUT", "/api/ai/keys/gemini", {"api_key": "fake-key-123456"}),
                ("DELETE", "/api/ai/keys/gemini", None),
            ):
                status, headers, data = call_api(method, path, body)
                self.assertEqual(status, 403, f"{method} {path}")
                self.assertEqual(data["detail"]["code"], "demo_mode_read_only")
                self.assertEqual(headers.get("cache-control"), "no-store")
                self.assertEqual(headers.get("x-content-type-options"), "nosniff")
                self.assertEqual(headers.get("x-frame-options"), "DENY")
                self.assertEqual(headers.get("referrer-policy"), "no-referrer")

            st, _, exp = call_api(
                "POST",
                "/api/ai/explain",
                {
                    "task": "explain_trace",
                    "fixture_id": "variables_basic",
                    "mode_override": "platform_gemini",
                },
            )
            self.assertEqual(st, 200)
            self.assertEqual(exp["active_provider"], "deterministic")
            self.assertFalse(exp["is_llm"])

    def test_demo_agent_service_no_token_strip_hints_cache_rate_limit_and_allowlist(self) -> None:
        payload = {
            "ok": True,
            "task": "investigate_repo",
            "static_analysis_only": True,
            "executed_repo_code": False,
            "connector_configured": True,
            "discovery_available": True,
            "connectors": [
                {
                    "provider": "custom_api",
                    "connection_id_hint": "****Aoqg",
                    "status": "connected",
                    "allowed_for_sprite": True,
                }
            ],
            "available_providers": ["github"],
            "owner": "tsvlohith-eng",
            "repo": "test-repo",
            "ref": "main",
            "default_branch": "main",
            "description": "Demo repo",
            "tree_preview": ["README.md", "main.py"],
            "tree_truncated": False,
            "files_analyzed": [],
            "readme_injection_flags": [],
            "truncated": False,
            "warnings": [],
            "error": None,
        }
        fake_now = [100.0]
        adapter = _CountingAdapter(payload)
        svc = AgentService(
            adapter=adapter,
            ai_manager=AIProviderManager(),
            demo_mode_provider=lambda: True,
            clock=lambda: fake_now[0],
        )
        env = {
            "CODELENS_DEMO_MODE": "true",
            "SPRITES_ENABLED": "false",
            "SPRITES_TOKEN": "",
            "SPRITES_ALLOWED_REPOS": "tsvlohith-eng/test-repo",
        }
        with patch.dict(os.environ, env, clear=False), patch.object(
            agent_api, "get_agent_service", return_value=svc
        ):
            st_code, _, status = call_api("GET", "/api/agent/status")
            self.assertEqual(st_code, 200)
            self.assertTrue(status["demo_mode"])
            self.assertTrue(status["sprites_enabled"])
            self.assertFalse(status["token_configured"])
            self.assertEqual(status["allowed_repos"], ["tsvlohith-eng/test-repo"])

            # Disallowed repo still rejected with 403
            bad_code, _, bad_body = call_api(
                "POST",
                "/api/agent/investigate",
                {"task": "investigate_repo", "owner": "tsvlohith-eng", "repo": "other-repo"},
            )
            self.assertEqual(bad_code, 403)
            self.assertEqual(bad_body["detail"]["code"], "repository_not_allowed")
            self.assertEqual(adapter.count, 0)

            # Valid request works without SPRITES_TOKEN, forces deterministic AI, strips hint
            ok_code, _, ok_body = call_api(
                "POST",
                "/api/agent/investigate",
                {
                    "task": "investigate_repo",
                    "owner": "tsvlohith-eng",
                    "repo": "test-repo",
                    "ref": "main",
                    "include_ai_explanation": True,
                    "ai_mode_override": "platform_gemini",
                },
            )
            self.assertEqual(ok_code, 200)
            self.assertIsNone(ok_body["result"]["connectors"][0]["connection_id_hint"])
            self.assertNotIn("Aoqg", json.dumps(ok_body))
            self.assertEqual(ok_body["ai_explanation"]["active_provider"], "deterministic")
            self.assertEqual(adapter.count, 1)

            # Repeated identical request within TTL hits cache without re-running agent
            ok2_code, _, _ = call_api(
                "POST",
                "/api/agent/investigate",
                {
                    "task": "investigate_repo",
                    "owner": "tsvlohith-eng",
                    "repo": "test-repo",
                    "ref": "main",
                    "include_ai_explanation": True,
                },
            )
            self.assertEqual(ok2_code, 200)
            self.assertEqual(adapter.count, 1)

            # Uncached calls beyond 6 / 60s return HTTP 429 demo_rate_limited
            for i in range(5):
                c_code, _, _ = call_api(
                    "POST",
                    "/api/agent/investigate",
                    {
                        "task": "investigate_repo",
                        "owner": "tsvlohith-eng",
                        "repo": "test-repo",
                        "ref": f"branch-{i}",
                    },
                )
                self.assertEqual(c_code, 200)
            lim_code, _, lim_body = call_api(
                "POST",
                "/api/agent/investigate",
                {
                    "task": "investigate_repo",
                    "owner": "tsvlohith-eng",
                    "repo": "test-repo",
                    "ref": "branch-extra",
                },
            )
            self.assertEqual(lim_code, 429)
            self.assertEqual(lim_body["detail"]["code"], "demo_rate_limited")

            # Invalid request payload returns HTTP 422; remote exec stays HTTP 503
            inv_code, _, _ = call_api(
                "POST",
                "/api/agent/investigate",
                {"task": "investigate_repo", "owner": "../evil", "repo": "test-repo"},
            )
            self.assertEqual(inv_code, 422)
            rem_code, _, rem_body = call_api(
                "POST",
                "/api/executions/remote",
                {"language": "python", "code": "print(1)"},
            )
            self.assertEqual(rem_code, 503)
            self.assertFalse(rem_body["executed_submitted_code"])

            # /api/agent/connectors also strips connection_id_hint in demo mode
            conn_code, _, conn_body = call_api("GET", "/api/agent/connectors")
            self.assertEqual(conn_code, 200)
            self.assertIsNone(conn_body["connectors"][0]["connection_id_hint"])
            self.assertNotIn("Aoqg", json.dumps(conn_body))

    def test_spa_static_serving_blocks_traversal_dotfiles_and_missing_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp) / "dist"
            assets = dist / "assets"
            assets.mkdir(parents=True)
            (dist / "index.html").write_text("<html><body>CodeLens</body></html>", encoding="utf-8")
            (assets / "app.js").write_text("console.log('ok');", encoding="utf-8")
            secret_file = Path(tmp) / "connector_config.json"
            secret_file.write_text('{"secret":"nope"}', encoding="utf-8")

            with patch.dict(
                os.environ,
                {"FRONTEND_DIST_DIR": str(dist), "CODELENS_DEMO_MODE": "true"},
                clear=False,
            ):
                st_root, hdrs, body_root = call_api("GET", "/")
                self.assertEqual(st_root, 200)
                self.assertIn("CodeLens", str(body_root))
                self.assertEqual(hdrs.get("x-frame-options"), "DENY")

                st_asset, _, body_asset = call_api("GET", "/assets/app.js")
                self.assertEqual(st_asset, 200)
                self.assertIn("console.log", str(body_asset))

                # Extensionless SPA route falls back cleanly
                st_spa, _, body_spa = call_api("GET", "/explorer")
                self.assertEqual(st_spa, 200)
                self.assertIn("CodeLens", str(body_spa))

                # Traversal, dotfiles, config probes, and missing API paths MUST 404
                for blocked in (
                    "/../connector_config.json",
                    "/connector_config.json",
                    "/allowed_repos.json",
                    "/.env",
                    "/agent.py",
                    "/api/does-not-exist",
                ):
                    st_b, _, _ = call_api("GET", blocked)
                    self.assertEqual(st_b, 404, f"Expected 404 for {blocked}")

            # Verify fresh startup under CODELENS_DEMO_MODE=true returns 404 for /docs, /redoc, /openapi.json
            import subprocess

            check_code = (
                "import asyncio, json\n"
                "import app.main as m\n"
                "async def hit(p):\n"
                "    st = 0\n"
                "    done = asyncio.Event()\n"
                "    sent = False\n"
                "    async def recv():\n"
                "        nonlocal sent\n"
                "        if not sent:\n"
                "            sent = True\n"
                "            return {'type': 'http.request', 'body': b'', 'more_body': False}\n"
                "        await done.wait()\n"
                "        return {'type': 'http.disconnect'}\n"
                "    async def send(msg):\n"
                "        nonlocal st\n"
                "        if msg['type'] == 'http.response.start':\n"
                "            st = msg['status']\n"
                "        elif msg['type'] == 'http.response.body' and not msg.get('more_body', False):\n"
                "            done.set()\n"
                "    await m.app({'type':'http','asgi':{'version':'3.0'},'http_version':'1.1','method':'GET','scheme':'http','path':p,'raw_path':p.encode(),'query_string':b'','headers':[],'client':('127.0.0.1',1),'server':('127.0.0.1',8080)}, recv, send)\n"
                "    return st\n"
                "print(json.dumps({p: asyncio.run(hit(p)) for p in ('/docs','/docs/oauth2-redirect','/redoc','/openapi.json')}))\n"
            )
            env = {**os.environ, "CODELENS_DEMO_MODE": "true", "FRONTEND_DIST_DIR": str(dist)}
            proc = subprocess.run(
                [sys.executable, "-c", check_code],
                env=env,
                capture_output=True,
                text=True,
                timeout=15,
                check=True,
            )
            statuses = json.loads(proc.stdout)
            self.assertEqual(
                statuses,
                {"/docs": 404, "/docs/oauth2-redirect": 404, "/redoc": 404, "/openapi.json": 404},
            )

    def test_local_trusted_agent_adapter_runs_and_cleans_up(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            jobs = Path(tmp) / "jobs"
            fake_agent = Path(tmp) / "agent.py"
            fake_agent.write_text(
                "import json, sys\n"
                "from pathlib import Path\n"
                "data = json.loads(Path(sys.argv[1]).read_text(encoding='utf-8'))\n"
                "print(json.dumps({'ok': True, 'task': data['task']}))\n",
                encoding="utf-8",
            )
            adapter = LocalTrustedAgentAdapter(jobs_root=jobs, python_bin=sys.executable)
            with patch.dict(
                os.environ,
                {"SPRITES_AGENT_PATH": str(fake_agent), "SPRITES_EXEC_TIMEOUT_MS": "5000"},
                clear=False,
            ):
                res = adapter.run_trusted_agent_task(
                    job_id="abcdef123456",
                    task_payload_bytes=b'{"task":"discover_connectors"}',
                )
            self.assertEqual(res.exit_status, 0)
            self.assertEqual(json.loads(res.stdout), {"ok": True, "task": "discover_connectors"})
            self.assertFalse((jobs / "abcdef123456").exists())

            with self.assertRaises(SpritesError):
                adapter.run_trusted_agent_task(
                    job_id="../bad",
                    task_payload_bytes=b"{}",
                )


if __name__ == "__main__":
    unittest.main()
