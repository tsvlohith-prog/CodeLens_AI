"""Pure-stdlib static analyzer supporting Python, JS, TS, Java, C, and C++.

Guarantees:
- Never executes, imports, compiles-to-run, or spawns repository code.
- Python uses real `ast.parse` (`analysis_method = "python_ast"`).
- JavaScript, TypeScript, Java, C, and C++ use a single-pass comment/string-aware
  lexical and structural analyzer (`analysis_method = "structural_heuristic"`) —
  honestly distinguishing heuristic structure extraction from full compiler ASTs.
- Bounds input bytes, items extracted, and string lengths defensively.
"""

import ast
from pathlib import Path
import re
from typing import Any

MAX_ANALYSIS_BYTES = 65_536
MAX_IMPORTS = 60
MAX_FUNCTIONS = 50
MAX_CLASSES = 30
MAX_RISKS = 40

SUPPORTED_LANGUAGES = frozenset(
    {"python", "javascript", "typescript", "java", "c", "cpp"}
)

_EXT_TO_LANG: dict[str, str] = {
    ".py": "python",
    ".pyw": "python",
    ".js": "javascript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".jsx": "javascript",
    ".ts": "typescript",
    ".mts": "typescript",
    ".cts": "typescript",
    ".tsx": "typescript",
    ".java": "java",
    ".c": "c",
    ".h": "c",
    ".cpp": "cpp",
    ".cc": "cpp",
    ".cxx": "cpp",
    ".hpp": "cpp",
    ".hh": "cpp",
    ".hxx": "cpp",
}

_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("ignore_instructions", re.compile(r"(?i)ignore\s+(?:all\s+|previous\s+|prior\s+)?instructions")),
    ("system_prompt_override", re.compile(r"(?i)(?:system\s+prompt|you\s+are\s+now|developer\s+message)")),
    ("gateway_reference", re.compile(r"(?i)(?:/v1/gateway/|connectors\s+list)")),
    ("shell_download_hint", re.compile(r"(?i)\b(?:curl|wget)\s+https?://")),
    ("credential_request", re.compile(r"(?i)(?:print|dump|exfiltrate|send)\s+(?:the\s+)?(?:token|secret|api[_\s]?key|env)")),
)
_KEYWORDS_NOT_FUNCS = frozenset(
    {
        "if", "else", "for", "while", "switch", "catch", "return", "sizeof",
        "typeof", "new", "delete", "do", "case", "throw", "try", "finally",
        "synchronized", "super", "this", "namespace", "template", "class",
        "struct", "enum", "union", "typedef", "using", "assert", "static_assert",
    }
)


def _clean(text: str, max_chars: int = 200) -> str:
    s = _CONTROL_RE.sub("", text).replace("\r", " ").strip()
    if len(s) <= max_chars:
        return s
    return f"{s[: max_chars - 3]}..."


def detect_injection_flags(text: str) -> list[str]:
    if not text:
        return []
    sample = text[:32_768]
    return [name for name, pat in _INJECTION_PATTERNS if pat.search(sample)]


def detect_language(path: str, source: str = "") -> str | None:
    """Detect supported language from file extension, with C/C++ header hint."""
    ext = Path(path).suffix.lower()
    lang = _EXT_TO_LANG.get(ext)
    if lang == "c" and ext == ".h" and source:
        if re.search(r"\b(?:class|namespace|template|constexpr|std::)\b", source[:8_192]):
            return "cpp"
    if lang is None and source.startswith("#!"):
        first = source.splitlines()[0].lower()
        if "python" in first:
            return "python"
        if "node" in first:
            return "javascript"
    return lang


def _strip_comments_and_strings_c_style(
    source: str,
    *,
    allow_backtick: bool = False,
) -> tuple[str, str | None]:
    """Replace comments and string contents with spaces while preserving newlines."""
    out: list[str] = []
    n = len(source)
    i = 0
    line = 1
    while i < n:
        ch = source[i]
        nxt = source[i + 1] if i + 1 < n else ""
        if ch == "\n":
            out.append("\n")
            line += 1
            i += 1
            continue
        if ch == "/" and nxt == "/":
            i += 2
            while i < n and source[i] != "\n":
                out.append(" ")
                i += 1
            continue
        if ch == "/" and nxt == "*":
            start_line = line
            out.append("  ")
            i += 2
            closed = False
            while i < n:
                if source[i] == "\n":
                    out.append("\n")
                    line += 1
                    i += 1
                    continue
                if source[i] == "*" and i + 1 < n and source[i + 1] == "/":
                    out.append("  ")
                    i += 2
                    closed = True
                    break
                out.append(" ")
                i += 1
            if not closed:
                return "".join(out), f"Unterminated block comment opened at line {start_line}."
            continue
        if ch in ('"', "'") or (allow_backtick and ch == "`"):
            quote = ch
            start_line = line
            out.append(" ")
            i += 1
            closed = False
            while i < n:
                c2 = source[i]
                if c2 == "\\":
                    out.append("  " if i + 1 < n else " ")
                    if i + 1 < n and source[i + 1] == "\n":
                        line += 1
                    i += 2
                    continue
                if c2 == "\n":
                    out.append("\n")
                    line += 1
                    if quote != "`":
                        # Line-terminated string error in C/Java/JS single/double quotes
                        return "".join(out), f"Unterminated string literal at line {start_line}."
                    i += 1
                    continue
                out.append(" ")
                i += 1
                if c2 == quote:
                    closed = True
                    break
            if not closed:
                return "".join(out), f"Unterminated string literal at line {start_line}."
            continue
        out.append(ch)
        i += 1
    return "".join(out), None


def _check_delimiter_balance(clean_code: str) -> str | None:
    pairs = {"}": "{", ")": "(", "]": "["}
    stack: list[tuple[str, int]] = []
    line = 1
    for ch in clean_code:
        if ch == "\n":
            line += 1
            continue
        if ch in ("{", "(", "["):
            stack.append((ch, line))
        elif ch in pairs:
            if not stack:
                return f"Unexpected closing '{ch}' at line {line}."
            top_ch, top_line = stack.pop()
            if top_ch != pairs[ch]:
                return (
                    f"Mismatched delimiter '{ch}' at line {line} "
                    f"(expected match for '{top_ch}' opened at line {top_line})."
                )
    if stack:
        top_ch, top_line = stack[-1]
        return f"Unclosed '{top_ch}' opened at line {top_line}."
    return None


def _line_no(text: str, pos: int) -> int:
    return text.count("\n", 0, pos) + 1


def _split_args(raw_args: str) -> list[str]:
    if not raw_args.strip():
        return []
    parts = [p.strip() for p in raw_args.split(",")]
    return [_clean(p, 64) for p in parts if p][:16]


def _append_risk(
    risks: list[dict[str, Any]],
    seen: set[tuple[str, str, int]],
    *,
    kind: str,
    symbol: str,
    lineno: int,
    severity: str,
    explanation: str,
) -> None:
    key = (kind, symbol, lineno)
    if key in seen or len(risks) >= MAX_RISKS:
        return
    seen.add(key)
    risks.append(
        {
            "kind": kind,
            "symbol": _clean(symbol, 80),
            "lineno": lineno,
            "severity": severity,
            "explanation": _clean(explanation, 220),
        }
    )


# ---------------------------------------------------------------------------
# Python AST analyzer (preserves existing Phase 7.3 AST guarantees + severity)
# ---------------------------------------------------------------------------

_PY_RISK_INFO: dict[str, tuple[str, str]] = {
    "eval": ("high", "Evaluates dynamic Python expressions; avoid on untrusted input."),
    "exec": ("high", "Executes dynamic Python code strings at runtime."),
    "compile": ("medium", "Compiles source strings into executable code objects."),
    "__import__": ("medium", "Dynamically imports modules by name at runtime."),
    "open": ("low", "Direct filesystem I/O; confirm path validation and permissions."),
    "os.system": ("high", "Invokes a shell command; prefer subprocess argv lists."),
    "os.popen": ("high", "Spawns a shell pipeline via command string."),
    "subprocess.run": ("medium", "Spawns an external process; confirm shell=False and validated args."),
    "subprocess.Popen": ("medium", "Spawns an external process; ensure safe args and timeouts."),
    "subprocess.call": ("medium", "Spawns an external process."),
    "subprocess.check_output": ("medium", "Spawns an external process and captures output."),
    "pickle.load": ("high", "Unsafe deserialization can execute arbitrary code."),
    "pickle.loads": ("high", "Unsafe deserialization can execute arbitrary code."),
    "marshal.loads": ("high", "Unsafe bytecode/data deserialization."),
    "importlib.import_module": ("medium", "Dynamic module loading."),
}
_PY_RISK_MODULES: dict[str, tuple[str, str]] = {
    "subprocess": ("medium", "Process execution module imported."),
    "ctypes": ("high", "Foreign function interface can bypass Python memory safety."),
    "pickle": ("medium", "Deserializing untrusted pickle data is unsafe."),
    "marshal": ("medium", "Internal serialization format; unsafe on untrusted input."),
    "socket": ("low", "Low-level network socket API imported."),
    "shutil": ("low", "High-level file/directory manipulation module."),
    "urllib": ("low", "HTTP/network client library imported."),
    "http": ("low", "HTTP client/server library imported."),
    "requests": ("low", "HTTP client library imported."),
    "importlib": ("low", "Dynamic import utility imported."),
}


def _ast_expr_name(node: ast.AST | None) -> str:
    if node is None:
        return ""
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        prefix = _ast_expr_name(node.value)
        return f"{prefix}.{node.attr}" if prefix else node.attr
    if isinstance(node, ast.Call):
        return _ast_expr_name(node.func)
    return type(node).__name__


def _analyze_python(source: str, path: str) -> dict[str, Any]:
    size_bytes = len(source.encode("utf-8", errors="replace"))
    line_count = source.count("\n") + (1 if source else 0)
    result: dict[str, Any] = {
        "path": path,
        "language": "python",
        "analysis_method": "python_ast",
        "size_bytes": size_bytes,
        "line_count": line_count,
        "parsed_ok": False,
        "syntax_error": None,
        "module_docstring": None,
        "imports": [],
        "functions": [],
        "classes": [],
        "entry_points": [],
        "risky_patterns": [],
        "injection_flags": detect_injection_flags(source),
        "analysis_truncated": False,
    }
    try:
        tree = ast.parse(source, filename=path, type_comments=False)
    except SyntaxError as exc:
        result["syntax_error"] = _clean(f"SyntaxError at line {exc.lineno or '?'}: {exc.msg}")
        return result
    except (ValueError, RecursionError):
        result["syntax_error"] = "Python file exceeded safe AST parsing limits."
        result["analysis_truncated"] = True
        return result

    result["parsed_ok"] = True
    doc = ast.get_docstring(tree, clean=True)
    if doc:
        result["module_docstring"] = _clean(doc, 240)

    def _fn(node: ast.FunctionDef | ast.AsyncFunctionDef) -> dict[str, Any]:
        args = [_clean(a.arg, 64) for a in (*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs)]
        if node.args.vararg:
            args.append(f"*{_clean(node.args.vararg.arg, 64)}")
        if node.args.kwarg:
            args.append(f"**{_clean(node.args.kwarg.arg, 64)}")
        fdoc = ast.get_docstring(node, clean=True)
        return {
            "name": _clean(node.name, 80),
            "lineno": node.lineno,
            "end_lineno": getattr(node, "end_lineno", node.lineno),
            "args": args[:20],
            "decorators": [_clean(_ast_expr_name(d), 80) for d in node.decorator_list[:10]],
            "is_async": isinstance(node, ast.AsyncFunctionDef),
            "docstring": _clean(fdoc, 240) if fdoc else None,
        }

    for child in tree.body:
        if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if len(result["functions"]) < MAX_FUNCTIONS:
                result["functions"].append(_fn(child))
            else:
                result["analysis_truncated"] = True
        elif isinstance(child, ast.ClassDef):
            if len(result["classes"]) < MAX_CLASSES:
                methods = [
                    _fn(m) for m in child.body if isinstance(m, (ast.FunctionDef, ast.AsyncFunctionDef))
                ][:30]
                cdoc = ast.get_docstring(child, clean=True)
                result["classes"].append(
                    {
                        "name": _clean(child.name, 80),
                        "lineno": child.lineno,
                        "end_lineno": getattr(child, "end_lineno", child.lineno),
                        "bases": [_clean(_ast_expr_name(b), 80) for b in child.bases[:10]],
                        "decorators": [_clean(_ast_expr_name(d), 80) for d in child.decorator_list[:10]],
                        "methods": methods,
                        "docstring": _clean(cdoc, 240) if cdoc else None,
                    }
                )
            else:
                result["analysis_truncated"] = True
        elif (
            isinstance(child, ast.If)
            and isinstance(child.test, ast.Compare)
            and len(child.test.ops) == 1
            and isinstance(child.test.ops[0], ast.Eq)
            and isinstance(child.test.left, ast.Name)
            and child.test.left.id == "__name__"
            and isinstance(child.test.comparators[0], ast.Constant)
            and child.test.comparators[0].value == "__main__"
        ):
            result["entry_points"].append(child.lineno)

    seen_imports: set[tuple[str, int]] = set()
    seen_risks: set[tuple[str, str, int]] = set()
    stack: list[tuple[ast.AST, int]] = [(tree, 0)]
    node_count = 0
    while stack:
        node, depth = stack.pop()
        node_count += 1
        if node_count > 10_000 or depth > 40:
            result["analysis_truncated"] = True
            break
        if isinstance(node, ast.Import):
            for alias in node.names:
                top = alias.name.split(".")[0]
                if (alias.name, node.lineno) not in seen_imports and len(result["imports"]) < MAX_IMPORTS:
                    seen_imports.add((alias.name, node.lineno))
                    result["imports"].append({"module": _clean(alias.name, 100), "lineno": node.lineno})
                if top in _PY_RISK_MODULES:
                    sev, exp = _PY_RISK_MODULES[top]
                    _append_risk(result["risky_patterns"], seen_risks, kind="risky_import", symbol=top, lineno=node.lineno, severity=sev, explanation=exp)
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            top = mod.split(".")[0] if mod else ""
            label = f"{mod}: {', '.join(a.name for a in node.names[:5])}" if mod else ", ".join(a.name for a in node.names[:5])
            if (label, node.lineno) not in seen_imports and len(result["imports"]) < MAX_IMPORTS:
                seen_imports.add((label, node.lineno))
                result["imports"].append({"module": _clean(label, 120), "lineno": node.lineno})
            if top in _PY_RISK_MODULES:
                sev, exp = _PY_RISK_MODULES[top]
                _append_risk(result["risky_patterns"], seen_risks, kind="risky_import", symbol=top, lineno=node.lineno, severity=sev, explanation=exp)
        elif isinstance(node, ast.Call):
            target = _ast_expr_name(node.func)
            if target in _PY_RISK_INFO:
                sev, exp = _PY_RISK_INFO[target]
                kind = "dynamic_exec_call" if target in ("eval", "exec", "compile", "__import__") else "risky_call"
                _append_risk(result["risky_patterns"], seen_risks, kind=kind, symbol=target, lineno=node.lineno, severity=sev, explanation=exp)
        for child in ast.iter_child_nodes(node):
            stack.append((child, depth + 1))

    return result


# ---------------------------------------------------------------------------
# Lexical/structural analyzers for JS, TS, Java, C, and C++
# ---------------------------------------------------------------------------

_JS_TS_RISKS: tuple[tuple[str, str, str, str, str], ...] = (
    (r"\beval\s*\(", "dynamic_exec_call", "eval", "high", "Evaluates dynamic JavaScript code at runtime."),
    (r"\bnew\s+Function\s*\(", "dynamic_exec_call", "new Function", "high", "Constructs executable code from strings."),
    (r"\.innerHTML\s*=", "xss_sink", "innerHTML", "high", "Assigning raw HTML can cause cross-site scripting (XSS)."),
    (r"\bouterHTML\s*=", "xss_sink", "outerHTML", "high", "Assigning raw HTML can cause XSS."),
    (r"\bdangerouslySetInnerHTML\b", "xss_sink", "dangerouslySetInnerHTML", "medium", "Bypasses React HTML escaping; sanitize untrusted input."),
    (r"\bdocument\.write\s*\(", "xss_sink", "document.write", "medium", "Writes directly to the DOM; avoid with untrusted data."),
    (r"\b(?:execSync|spawnSync|child_process\.exec)\s*\(", "risky_call", "child_process", "high", "Spawns shell/OS commands; validate inputs and avoid shell strings."),
    (r"\bsetTimeout\s*\(\s*['\"`]", "dynamic_exec_call", "setTimeout(string)", "medium", "Passing a string to setTimeout invokes dynamic evaluation."),
    (r"\bfetch\s*\(", "network_call", "fetch", "low", "Performs outbound HTTP requests; validate target URLs."),
)

_JAVA_RISKS: tuple[tuple[str, str, str, str, str], ...] = (
    (r"\bRuntime\.getRuntime\s*\(\s*\)\s*\.exec\s*\(", "risky_call", "Runtime.exec", "high", "Executes OS commands; validate arguments strictly."),
    (r"\bnew\s+ProcessBuilder\s*\(", "risky_call", "ProcessBuilder", "medium", "Spawns external OS processes."),
    (r"\bObjectInputStream\b", "deserialization", "ObjectInputStream", "high", "Java deserialization can trigger arbitrary code execution if unfiltered."),
    (r"\bScriptEngine\b", "dynamic_exec_call", "ScriptEngine", "medium", "Evaluates dynamic scripts inside the JVM."),
    (r"\bClass\.forName\s*\(", "reflection", "Class.forName", "medium", "Dynamic class loading via reflection."),
    (r"\bcreateStatement\s*\(", "sql_sink", "Statement", "medium", "Prefer PreparedStatement to avoid SQL injection."),
)

_C_CPP_RISKS: tuple[tuple[str, str, str, str, str], ...] = (
    (r"\bgets\s*\(", "buffer_overflow", "gets", "high", "Unbounded input function removed in C11; always causes buffer-overflow risk."),
    (r"\bstrcpy\s*\(", "buffer_overflow", "strcpy", "high", "Unbounded string copy; prefer length-checked alternatives."),
    (r"\bstrcat\s*\(", "buffer_overflow", "strcat", "high", "Unbounded string concatenation; prefer length-checked alternatives."),
    (r"\bsprintf\s*\(", "buffer_overflow", "sprintf", "high", "Unbounded formatted write; use snprintf."),
    (r"\bsystem\s*\(", "risky_call", "system", "high", "Invokes a shell command string."),
    (r"\bpopen\s*\(", "risky_call", "popen", "high", "Spawns a shell pipeline."),
    (r"\b(?:execv|execl|execve|execvp)\s*\(", "risky_call", "exec*", "medium", "Replaces the current process image."),
    (r"\bscanf\s*\(", "input_safety", "scanf", "medium", "Specify field widths to prevent buffer overflows."),
    (r"\bmemcpy\s*\(", "memory_safety", "memcpy", "low", "Verify destination buffer bounds before copying."),
    (r"\breinterpret_cast\s*<", "type_safety", "reinterpret_cast", "medium", "Bypasses C++ type safety; verify alignment and lifetimes."),
)


def _scan_js_ts(source: str, path: str, lang: str) -> dict[str, Any]:
    clean_code, lex_err = _strip_comments_and_strings_c_style(source, allow_backtick=True)
    delim_err = None if lex_err else _check_delimiter_balance(clean_code)
    err = lex_err or delim_err

    imports: list[dict[str, Any]] = []
    seen_imp: set[tuple[str, int]] = set()
    for m in re.finditer(r"^\s*import\s+(?:.+?\s+from\s+)?['\"]([^'\"]+)['\"]", source, re.M):
        ln = _line_no(source, m.start())
        if len(imports) < MAX_IMPORTS and (m.group(1), ln) not in seen_imp:
            seen_imp.add((m.group(1), ln))
            imports.append({"module": _clean(m.group(1), 120), "lineno": ln})
    for m in re.finditer(r"\brequire\s*\(\s*['\"]([^'\"]+)['\"]\s*\)", source):
        ln = _line_no(source, m.start())
        if len(imports) < MAX_IMPORTS and (m.group(1), ln) not in seen_imp:
            seen_imp.add((m.group(1), ln))
            imports.append({"module": _clean(m.group(1), 120), "lineno": ln})

    functions: list[dict[str, Any]] = []
    seen_fn: set[tuple[str, int]] = set()
    fn_pats = (
        re.compile(r"(?m)^\s*(?:export\s+)?(?:default\s+)?(async\s+)?function\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]{0,80}>)?\s*\(([^)]*)\)"),
        re.compile(r"(?m)^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]{1,80})?=\s*(async\s+)?\(([^)]*)\)\s*(?::[^=]{0,80})?=>"),
    )
    for m in fn_pats[0].finditer(clean_code):
        ln = _line_no(clean_code, m.start())
        name = m.group(2)
        if len(functions) < MAX_FUNCTIONS and (name, ln) not in seen_fn:
            seen_fn.add((name, ln))
            functions.append({"name": _clean(name, 80), "lineno": ln, "end_lineno": None, "args": _split_args(m.group(3)), "decorators": [], "is_async": bool(m.group(1)), "docstring": None})
    for m in fn_pats[1].finditer(clean_code):
        ln = _line_no(clean_code, m.start())
        name = m.group(1)
        if len(functions) < MAX_FUNCTIONS and (name, ln) not in seen_fn:
            seen_fn.add((name, ln))
            functions.append({"name": _clean(name, 80), "lineno": ln, "end_lineno": None, "args": _split_args(m.group(3)), "decorators": [], "is_async": bool(m.group(2)), "docstring": None})

    classes: list[dict[str, Any]] = []
    cls_pat = r"(?m)^\s*(?:export\s+)?(?:abstract\s+)?(class|interface)\s+([A-Za-z_$][\w$]*)(?:<[^>]{0,80}>)?(?:\s+extends\s+([A-Za-z_$.][\w$.]*))?"
    for m in re.finditer(cls_pat, clean_code):
        if len(classes) >= MAX_CLASSES:
            break
        ln = _line_no(clean_code, m.start())
        bases = [_clean(m.group(3), 80)] if m.group(3) else []
        classes.append({"name": _clean(m.group(2), 80), "lineno": ln, "end_lineno": None, "bases": bases, "decorators": [m.group(1)], "methods": [], "docstring": None})

    entry_points = [_line_no(clean_code, m.start()) for m in re.finditer(r"(?m)^\s*export\s+default\b", clean_code)][:5]
    risks: list[dict[str, Any]] = []
    seen_r: set[tuple[str, str, int]] = set()
    # Scan original source for string-arg setTimeout and clean_code for code patterns
    for pat, kind, sym, sev, exp in _JS_TS_RISKS:
        hay = source if "['\"`]" in pat else clean_code
        for m in re.finditer(pat, hay):
            _append_risk(risks, seen_r, kind=kind, symbol=sym, lineno=_line_no(hay, m.start()), severity=sev, explanation=exp)

    return {
        "path": path,
        "language": lang,
        "analysis_method": "structural_heuristic",
        "size_bytes": len(source.encode("utf-8", errors="replace")),
        "line_count": source.count("\n") + (1 if source else 0),
        "parsed_ok": err is None,
        "syntax_error": _clean(err) if err else None,
        "module_docstring": None,
        "imports": imports,
        "functions": sorted(functions, key=lambda x: x["lineno"]),
        "classes": classes,
        "entry_points": entry_points,
        "risky_patterns": risks,
        "injection_flags": detect_injection_flags(source),
        "analysis_truncated": False,
    }


def _scan_java(source: str, path: str) -> dict[str, Any]:
    clean_code, lex_err = _strip_comments_and_strings_c_style(source)
    err = lex_err or _check_delimiter_balance(clean_code)

    imports = [
        {"module": _clean(m.group(1), 120), "lineno": _line_no(source, m.start())}
        for m in list(re.finditer(r"(?m)^\s*import\s+(?:static\s+)?([A-Za-z0-9_.*]+)\s*;", source))[:MAX_IMPORTS]
    ]
    classes: list[dict[str, Any]] = []
    for m in re.finditer(r"(?m)^\s*(?:public\s+|private\s+|protected\s+)?(?:abstract\s+|final\s+|static\s+)*(class|interface|enum|record)\s+([A-Za-z_][\w]*)(?:\s+extends\s+([A-Za-z0-9_.<>]+))?", clean_code):
        if len(classes) >= MAX_CLASSES:
            break
        classes.append({
            "name": _clean(m.group(2), 80),
            "lineno": _line_no(clean_code, m.start()),
            "end_lineno": None,
            "bases": [_clean(m.group(3), 80)] if m.group(3) else [],
            "decorators": [m.group(1)],
            "methods": [],
            "docstring": None,
        })

    functions: list[dict[str, Any]] = []
    seen_fn: set[tuple[str, int]] = set()
    method_pat = re.compile(
        r"(?m)^\s*(?:public|private|protected)\s+(?:static\s+|final\s+|synchronized\s+|abstract\s+)*(?:<[^>]{0,60}>\s+)?[A-Za-z0-9_<>\[\].,\s]{1,60}?\s+([A-Za-z_][\w]*)\s*\(([^)]*)\)\s*(?:throws\s+[^{;]+)?\{"
    )
    for m in method_pat.finditer(clean_code):
        name = m.group(1)
        if name in _KEYWORDS_NOT_FUNCS:
            continue
        ln = _line_no(clean_code, m.start())
        if len(functions) < MAX_FUNCTIONS and (name, ln) not in seen_fn:
            seen_fn.add((name, ln))
            functions.append({"name": _clean(name, 80), "lineno": ln, "end_lineno": None, "args": _split_args(m.group(2)), "decorators": [], "is_async": False, "docstring": None})

    entry_points = [
        _line_no(clean_code, m.start())
        for m in re.finditer(r"\bpublic\s+static\s+void\s+main\s*\(", clean_code)
    ][:5]
    risks: list[dict[str, Any]] = []
    seen_r: set[tuple[str, str, int]] = set()
    for pat, kind, sym, sev, exp in _JAVA_RISKS:
        for m in re.finditer(pat, clean_code):
            _append_risk(risks, seen_r, kind=kind, symbol=sym, lineno=_line_no(clean_code, m.start()), severity=sev, explanation=exp)

    return {
        "path": path,
        "language": "java",
        "analysis_method": "structural_heuristic",
        "size_bytes": len(source.encode("utf-8", errors="replace")),
        "line_count": source.count("\n") + (1 if source else 0),
        "parsed_ok": err is None,
        "syntax_error": _clean(err) if err else None,
        "module_docstring": None,
        "imports": imports,
        "functions": functions,
        "classes": classes,
        "entry_points": entry_points,
        "risky_patterns": risks,
        "injection_flags": detect_injection_flags(source),
        "analysis_truncated": False,
    }


def _scan_c_cpp(source: str, path: str, lang: str) -> dict[str, Any]:
    clean_code, lex_err = _strip_comments_and_strings_c_style(source)
    err = lex_err or _check_delimiter_balance(clean_code)

    imports = [
        {"module": _clean(m.group(1), 120), "lineno": _line_no(source, m.start())}
        for m in list(re.finditer(r"(?m)^\s*#\s*include\s*[<\"]([^>\"]+)[>\"]", source))[:MAX_IMPORTS]
    ]
    classes: list[dict[str, Any]] = []
    cls_pat = r"(?m)^\s*(?:template\s*<[^>]*>\s*)?(class|struct|enum)\s+([A-Za-z_][\w]*)\s*(?::\s*(?:public|private|protected)?\s*([A-Za-z0-9_:]+))?\s*\{"
    for m in re.finditer(cls_pat, clean_code):
        if len(classes) >= MAX_CLASSES:
            break
        classes.append({
            "name": _clean(m.group(2), 80),
            "lineno": _line_no(clean_code, m.start()),
            "end_lineno": None,
            "bases": [_clean(m.group(3), 80)] if m.group(3) else [],
            "decorators": [m.group(1)],
            "methods": [],
            "docstring": None,
        })

    functions: list[dict[str, Any]] = []
    seen_fn: set[tuple[str, int]] = set()
    fn_pat = re.compile(
        r"(?m)^\s*(?:static\s+|inline\s+|extern\s+|virtual\s+|constexpr\s+)*(?:[A-Za-z_][\w:<>]*\s*[*&\s]+)+([A-Za-z_~][\w:]*)\s*\(([^;{}]*)\)\s*(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?\{"
    )
    for m in fn_pat.finditer(clean_code):
        name = m.group(1)
        short = name.rsplit("::", 1)[-1]
        if short in _KEYWORDS_NOT_FUNCS:
            continue
        ln = _line_no(clean_code, m.start())
        if len(functions) < MAX_FUNCTIONS and (name, ln) not in seen_fn:
            seen_fn.add((name, ln))
            functions.append({"name": _clean(name, 80), "lineno": ln, "end_lineno": None, "args": _split_args(m.group(2)), "decorators": [], "is_async": False, "docstring": None})

    entry_points = [
        _line_no(clean_code, m.start())
        for m in re.finditer(r"(?m)^\s*(?:int|void)\s+main\s*\(", clean_code)
    ][:5]
    risks: list[dict[str, Any]] = []
    seen_r: set[tuple[str, str, int]] = set()
    for pat, kind, sym, sev, exp in _C_CPP_RISKS:
        if lang == "c" and sym == "reinterpret_cast":
            continue
        for m in re.finditer(pat, clean_code):
            _append_risk(risks, seen_r, kind=kind, symbol=sym, lineno=_line_no(clean_code, m.start()), severity=sev, explanation=exp)

    return {
        "path": path,
        "language": lang,
        "analysis_method": "structural_heuristic",
        "size_bytes": len(source.encode("utf-8", errors="replace")),
        "line_count": source.count("\n") + (1 if source else 0),
        "parsed_ok": err is None,
        "syntax_error": _clean(err) if err else None,
        "module_docstring": None,
        "imports": imports,
        "functions": functions,
        "classes": classes,
        "entry_points": entry_points,
        "risky_patterns": risks,
        "injection_flags": detect_injection_flags(source),
        "analysis_truncated": False,
    }


def analyze_source(source: str, path: str, language: str | None = None) -> dict[str, Any]:
    """Analyze a single source file using the best verified pure-stdlib analyzer."""
    if len(source.encode("utf-8", errors="replace")) > MAX_ANALYSIS_BYTES:
        source = source.encode("utf-8", errors="replace")[:MAX_ANALYSIS_BYTES].decode("utf-8", errors="replace")
        clipped = True
    else:
        clipped = False

    detected = language or detect_language(path, source)
    if detected == "python":
        res = _analyze_python(source, path)
    elif detected in ("javascript", "typescript"):
        res = _scan_js_ts(source, path, detected)
    elif detected == "java":
        res = _scan_java(source, path)
    elif detected in ("c", "cpp"):
        res = _scan_c_cpp(source, path, detected)
    else:
        return {
            "path": path,
            "language": "unsupported",
            "analysis_method": "unsupported",
            "size_bytes": len(source.encode("utf-8", errors="replace")),
            "line_count": source.count("\n") + (1 if source else 0),
            "parsed_ok": False,
            "syntax_error": f"No static analyzer is registered for '{Path(path).suffix or path}'.",
            "module_docstring": None,
            "imports": [],
            "functions": [],
            "classes": [],
            "entry_points": [],
            "risky_patterns": [],
            "injection_flags": detect_injection_flags(source),
            "analysis_truncated": clipped,
        }

    if clipped:
        res["analysis_truncated"] = True
    return res
