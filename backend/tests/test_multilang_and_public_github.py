"""Offline tests for Phases 11-14: public GitHub, 6-language analysis, history, OAuth."""

import base64
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from app import config as app_config
from app.services.analysis.history_store import (
    MAX_HISTORY_RECORDS,
    delete_investigation,
    get_investigation,
    list_investigations,
    save_investigation,
)
from app.services.analysis.multilang import analyze_source, detect_language
from app.services.analysis.public_github import (
    MAX_ANALYSIS_BYTES,
    PublicGitHubAnalyzer,
    _validate_github_api_url,
)
from app.services.auth.github_oauth import (
    OAuthStateManager,
    generate_pkce_pair,
    get_github_auth_status,
)
from app.services.execution.sprites_errors import SpritesError


def _b64(text: str) -> str:
    return base64.b64encode(text.encode("utf-8")).decode("ascii")


class MultiLanguageAnalysisTests(unittest.TestCase):
    def test_all_six_languages_plus_malformed_and_unsupported(self) -> None:
        # 1. Python (real AST)
        py = analyze_source(
            "import subprocess\ndef run(cmd):\n    return eval(cmd)\nif __name__ == '__main__':\n    run('1')\n",
            "app.py",
        )
        self.assertEqual(py["language"], "python")
        self.assertEqual(py["analysis_method"], "python_ast")
        self.assertTrue(py["parsed_ok"])
        self.assertEqual(py["functions"][0]["name"], "run")
        self.assertEqual(py["entry_points"], [4])
        self.assertTrue(any(r["symbol"] == "eval" and r["severity"] == "high" for r in py["risky_patterns"]))

        # 2. JavaScript (structural heuristic)
        js = analyze_source(
            "import fs from 'fs';\nexport async function loadUser(id) {\n  el.innerHTML = id;\n  return eval(id);\n}\nexport default loadUser;\n",
            "src/app.js",
        )
        self.assertEqual(js["language"], "javascript")
        self.assertEqual(js["analysis_method"], "structural_heuristic")
        self.assertTrue(js["parsed_ok"])
        self.assertEqual(js["imports"][0]["module"], "fs")
        self.assertEqual(js["functions"][0]["name"], "loadUser")
        self.assertTrue(js["functions"][0]["is_async"])
        self.assertTrue(any(r["symbol"] == "innerHTML" for r in js["risky_patterns"]))

        # 3. TypeScript
        ts = analyze_source(
            "import { z } from 'zod';\nexport class Service extends Base {}\nexport const parse = (raw: string) => {\n  return new Function(raw);\n};\n",
            "src/service.ts",
        )
        self.assertEqual(ts["language"], "typescript")
        self.assertTrue(ts["parsed_ok"])
        self.assertEqual(ts["classes"][0]["name"], "Service")
        self.assertEqual(ts["classes"][0]["bases"], ["Base"])
        self.assertEqual(ts["functions"][0]["name"], "parse")
        self.assertTrue(any(r["symbol"] == "new Function" for r in ts["risky_patterns"]))

        # 4. Java
        java = analyze_source(
            "import java.io.*;\npublic class Demo {\n  public static void main(String[] args) {\n    new ProcessBuilder(args);\n  }\n}\n",
            "Demo.java",
        )
        self.assertEqual(java["language"], "java")
        self.assertTrue(java["parsed_ok"])
        self.assertEqual(java["classes"][0]["name"], "Demo")
        self.assertEqual(java["functions"][0]["name"], "main")
        self.assertEqual(java["entry_points"], [3])
        self.assertTrue(any(r["symbol"] == "ProcessBuilder" for r in java["risky_patterns"]))

        # 5. C
        c_res = analyze_source(
            "#include <stdio.h>\n#include <string.h>\nint main(void) {\n  char buf[16];\n  gets(buf);\n  return 0;\n}\n",
            "main.c",
        )
        self.assertEqual(c_res["language"], "c")
        self.assertTrue(c_res["parsed_ok"])
        self.assertEqual(len(c_res["imports"]), 2)
        self.assertEqual(c_res["functions"][0]["name"], "main")
        self.assertEqual(c_res["entry_points"], [3])
        self.assertTrue(any(r["symbol"] == "gets" and r["severity"] == "high" for r in c_res["risky_patterns"]))

        # 6. C++ (including .h heuristic detection)
        self.assertEqual(detect_language("vec.h", "class Vec {}; namespace std;"), "cpp")
        cpp = analyze_source(
            "#include <iostream>\nclass Greeter {\n};\nint main() {\n  system(\"ls\");\n  return 0;\n}\n",
            "main.cpp",
        )
        self.assertEqual(cpp["language"], "cpp")
        self.assertTrue(cpp["parsed_ok"])
        self.assertEqual(cpp["classes"][0]["name"], "Greeter")
        self.assertTrue(any(r["symbol"] == "system" for r in cpp["risky_patterns"]))

        # Comments/strings must NOT trigger false risky findings
        clean_js = analyze_source("// eval('nope')\nconst msg = 'innerHTML = x';\nfunction ok() { return 1; }\n", "safe.js")
        self.assertTrue(clean_js["parsed_ok"])
        self.assertEqual(clean_js["risky_patterns"], [])

        # Malformed syntax distinguished cleanly from risky findings
        bad_py = analyze_source("def broken(:\n  pass", "broken.py")
        self.assertFalse(bad_py["parsed_ok"])
        self.assertIn("SyntaxError", bad_py["syntax_error"])

        bad_js = analyze_source("function broken() { if (true) { ", "broken.js")
        self.assertFalse(bad_js["parsed_ok"])
        self.assertIn("Unclosed", bad_js["syntax_error"])

        # Unsupported file extension honestly reported
        unsup = analyze_source("fn main() {}", "main.rs")
        self.assertEqual(unsup["language"], "unsupported")
        self.assertEqual(unsup["analysis_method"], "unsupported")
        self.assertFalse(unsup["parsed_ok"])


class PublicGitHubAnalyzerTests(unittest.TestCase):
    def test_public_repo_success_limits_and_caching(self) -> None:
        calls: list[str] = []

        def fake_get(url: str, timeout: float, max_bytes: int):
            calls.append(url)
            if url.endswith("/repos/octo/demo"):
                return 200, {}, json.dumps({"private": False, "default_branch": "main", "description": "Multi lang demo"}).encode()
            if "/git/trees/main" in url:
                return 200, {}, json.dumps({
                    "tree": [
                        {"path": "README.md", "type": "blob", "size": 50},
                        {"path": "main.py", "type": "blob", "size": 80},
                        {"path": "web/index.ts", "type": "blob", "size": 80},
                        {"path": "node_modules/skip.js", "type": "blob", "size": 80},
                        {"path": "huge.c", "type": "blob", "size": MAX_ANALYSIS_BYTES + 100},
                        {"path": "extra.java", "type": "blob", "size": 80},
                    ],
                    "truncated": False,
                }).encode()
            if "/contents/README.md" in url:
                return 200, {}, json.dumps({"encoding": "base64", "size": 20, "content": _b64("Demo README")}).encode()
            if "/contents/main.py" in url:
                return 200, {}, json.dumps({"encoding": "base64", "size": 30, "content": _b64("def hi():\n    return 1\n")}).encode()
            if "/contents/web/index.ts" in url:
                return 200, {}, json.dumps({"encoding": "base64", "size": 40, "content": _b64("export const run = () => 1;\n")}).encode()
            if "/contents/extra.java" in url:
                return 200, {}, json.dumps({"encoding": "base64", "size": 40, "content": _b64("public class Extra { public static void main(String[] a) {} }\n")}).encode()
            if "/contents/huge.c" in url:
                return 200, {}, json.dumps({"encoding": "base64", "size": MAX_ANALYSIS_BYTES + 100, "content": ""}).encode()
            raise AssertionError(f"Unexpected URL: {url}")

        analyzer = PublicGitHubAnalyzer(http_get=fake_get, cache_ttl_sec=60.0)
        res = analyzer.investigate("octo", "demo", max_files=2)
        self.assertTrue(res["ok"])
        self.assertEqual(res["access_mode"], "public_api")
        self.assertFalse(res["cached"])
        self.assertTrue(res["truncated"])  # >2 files detected + huge.c skipped
        self.assertEqual([f["language"] for f in res["files_analyzed"]], ["python", "java"])
        self.assertTrue(all(u.startswith("https://api.github.com/repos/octo/demo") for u in calls))

        # Cached second call performs zero extra HTTP calls
        before_n = len(calls)
        res2 = analyzer.investigate("octo", "demo", max_files=2)
        self.assertTrue(res2["cached"])
        self.assertEqual(len(calls), before_n)

    def test_security_ssrf_redirects_rate_limits_errors_and_private_repo(self) -> None:
        # Strict URL allowlisting blocks SSRF / non-HTTPS / wrong host / traversal
        for bad_url in (
            "http://api.github.com/repos/a/b",
            "https://evil.example/repos/a/b",
            "https://api.github.com:8443/repos/a/b",
            "https://user:pass@api.github.com/repos/a/b",
            "https://api.github.com/user/repos",
            "https://api.github.com/repos/a/../b",
        ):
            with self.assertRaises(SpritesError):
                _validate_github_api_url(bad_url)

        # Invalid owner / repo / ref rejected
        a_bad = PublicGitHubAnalyzer(http_get=lambda u, t, m: (200, {}, b"{}"))
        for o, r in (("../evil", "demo"), ("a", ".."), ("", "demo"), ("bad space", "repo")):
            with self.assertRaises(SpritesError):
                a_bad.investigate(o, r)

        # Private repo flag -> 403
        a_priv = PublicGitHubAnalyzer(http_get=lambda u, t, m: (200, {}, json.dumps({"private": True}).encode()))
        with self.assertRaises(SpritesError) as ctx_p:
            a_priv.investigate("octo", "secret")
        self.assertEqual(ctx_p.exception.status_code, 403)

        # Missing / private 404
        a_404 = PublicGitHubAnalyzer(http_get=lambda u, t, m: (404, {}, b"{}"))
        with self.assertRaises(SpritesError) as ctx_404:
            a_404.investigate("octo", "missing")
        self.assertEqual(ctx_404.exception.status_code, 404)

        # Rate limit via 429 or 403 x-ratelimit-remaining=0
        for st, hdrs in ((429, {}), (403, {"x-ratelimit-remaining": "0"})):
            a_rl = PublicGitHubAnalyzer(http_get=lambda u, t, m, s=st, h=hdrs: (s, h, b"{}"))
            with self.assertRaises(SpritesError) as ctx_rl:
                a_rl.investigate("octo", "demo")
            self.assertEqual(ctx_rl.exception.status_code, 429)

        # Redirect -> 502 blocked
        a_redir = PublicGitHubAnalyzer(http_get=lambda u, t, m: (302, {"location": "https://evil.example"}, b""))
        with self.assertRaises(SpritesError) as ctx_rd:
            a_redir.investigate("octo", "demo")
        self.assertEqual(ctx_rd.exception.code, "github_redirect_blocked")

        # Timeout -> 504
        def _timeout(u, t, m):
            raise TimeoutError("timed out")
        a_to = PublicGitHubAnalyzer(http_get=_timeout)
        with self.assertRaises(SpritesError) as ctx_to:
            a_to.investigate("octo", "demo")
        self.assertEqual(ctx_to.exception.status_code, 504)

        # Malformed JSON -> 502
        a_mj = PublicGitHubAnalyzer(http_get=lambda u, t, m: (200, {}, b"{bad"))
        with self.assertRaises(SpritesError) as ctx_mj:
            a_mj.investigate("octo", "demo")
        self.assertEqual(ctx_mj.exception.code, "github_malformed_response")


class HistoryAndOAuthTests(unittest.TestCase):
    def test_sqlite_history_roundtrip_and_pruning(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_file = Path(tmp) / "test.db"
            with patch("app.db.DATABASE_PATH", db_file):
                for i in range(MAX_HISTORY_RECORDS + 3):
                    save_investigation(
                        job_id=f"job-{i:03d}",
                        response_dict={
                            "job_id": f"job-{i:03d}",
                            "static_analysis_only": True,
                            "executed_repo_code": False,
                            "untrusted_content_notice": "notice",
                            "result": {
                                "ok": True,
                                "task": "investigate_repo",
                                "static_analysis_only": True,
                                "executed_repo_code": False,
                                "connector_configured": False,
                                "discovery_available": False,
                                "access_mode": "public_api",
                                "owner": "octo",
                                "repo": f"repo-{i}",
                                "ref": "main",
                                "tree_preview": [],
                                "tree_truncated": False,
                                "files_analyzed": [{"language": "python", "risky_patterns": [{"severity": "high"}]}],
                                "readme_injection_flags": [],
                                "truncated": False,
                                "warnings": [],
                            },
                            "ai_explanation": None,
                        },
                    )
                items = list_investigations(limit=50)
                self.assertEqual(len(items), MAX_HISTORY_RECORDS)
                latest = items[0]["job_id"]
                self.assertIsNotNone(get_investigation(latest))
                self.assertTrue(delete_investigation(latest))
                self.assertIsNone(get_investigation(latest))

    def test_oauth_pkce_state_expiry_isolation_and_replay(self) -> None:
        st = get_github_auth_status()
        self.assertFalse(st.live_login_enabled)
        self.assertFalse(st.frontend_token_storage)
        self.assertFalse(st.uses_demo_pat)

        verifier, challenge = generate_pkce_pair()
        self.assertGreater(len(verifier), 32)
        self.assertNotEqual(verifier, challenge)

        mgr = OAuthStateManager("test-signing-secret-0123456789", ttl_sec=60.0)
        token = mgr.issue("user-a", now=1_000.0)
        self.assertFalse(mgr.verify_and_consume(token, expected_user_session_id="user-b", now=1_010.0))
        self.assertFalse(mgr.verify_and_consume(token, expected_user_session_id="user-a", now=1_100.0))
        self.assertTrue(mgr.verify_and_consume(token, expected_user_session_id="user-a", now=1_010.0))
        # Replay rejected!
        self.assertFalse(mgr.verify_and_consume(token, expected_user_session_id="user-a", now=1_011.0))


if __name__ == "__main__":
    unittest.main()
