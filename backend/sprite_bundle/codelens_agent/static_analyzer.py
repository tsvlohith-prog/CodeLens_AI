"""Pure-stdlib static Python analyzer using `ast.parse` ONLY.

Guarantees:
- Never imports, evaluates, executes, or compiles repository code for running.
- Bounds AST node count, nesting depth, and extracted item counts.
- Treats docstrings, comments, and source literals strictly as untrusted data.
"""

import ast
from typing import Any

from codelens_agent.validators import (
    MAX_AST_DEPTH,
    MAX_AST_NODES,
    detect_prompt_injection_markers,
    sanitize_untrusted_text,
)

_RISKY_MODULES = frozenset(
    {
        "subprocess",
        "ctypes",
        "pickle",
        "marshal",
        "socket",
        "shutil",
        "urllib",
        "http",
        "requests",
        "importlib",
    }
)
_RISKY_CALL_NAMES = frozenset(
    {"eval", "exec", "compile", "__import__", "open"}
)
_RISKY_ATTR_CALLS = frozenset(
    {
        "os.system",
        "os.popen",
        "os.execv",
        "os.execve",
        "os.spawnl",
        "subprocess.run",
        "subprocess.Popen",
        "subprocess.call",
        "subprocess.check_output",
        "pickle.load",
        "pickle.loads",
        "marshal.loads",
        "importlib.import_module",
    }
)


def _format_expr_name(node: ast.AST | None) -> str:
    if node is None:
        return ""
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        prefix = _format_expr_name(node.value)
        return f"{prefix}.{node.attr}" if prefix else node.attr
    if isinstance(node, ast.Call):
        return _format_expr_name(node.func)
    return type(node).__name__


def _extract_docstring(node: ast.AST) -> str | None:
    if not isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
        return None
    doc = ast.get_docstring(node, clean=True)
    if not doc:
        return None
    return sanitize_untrusted_text(doc, max_chars=240)


def _is_main_guard(node: ast.If) -> bool:
    test = node.test
    if not isinstance(test, ast.Compare) or len(test.ops) != 1 or len(test.comparators) != 1:
        return False
    if not isinstance(test.ops[0], ast.Eq):
        return False
    left = test.left
    right = test.comparators[0]
    if isinstance(left, ast.Name) and left.id == "__name__":
        return isinstance(right, ast.Constant) and right.value == "__main__"
    if isinstance(right, ast.Name) and right.id == "__name__":
        return isinstance(left, ast.Constant) and left.value == "__main__"
    return False


def _extract_function(node: ast.FunctionDef | ast.AsyncFunctionDef) -> dict[str, Any]:
    args: list[str] = []
    for arg in (*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs):
        args.append(sanitize_untrusted_text(arg.arg, 64))
    if node.args.vararg:
        args.append(f"*{sanitize_untrusted_text(node.args.vararg.arg, 64)}")
    if node.args.kwarg:
        args.append(f"**{sanitize_untrusted_text(node.args.kwarg.arg, 64)}")
    return {
        "name": sanitize_untrusted_text(node.name, 80),
        "lineno": node.lineno,
        "end_lineno": getattr(node, "end_lineno", node.lineno),
        "args": args[:20],
        "decorators": [sanitize_untrusted_text(_format_expr_name(d), 80) for d in node.decorator_list[:10]],
        "is_async": isinstance(node, ast.AsyncFunctionDef),
        "docstring": _extract_docstring(node),
    }


def _extract_class(node: ast.ClassDef) -> dict[str, Any]:
    methods = [
        _extract_function(child)
        for child in node.body
        if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef))
    ][:30]
    return {
        "name": sanitize_untrusted_text(node.name, 80),
        "lineno": node.lineno,
        "end_lineno": getattr(node, "end_lineno", node.lineno),
        "bases": [sanitize_untrusted_text(_format_expr_name(b), 80) for b in node.bases[:10]],
        "decorators": [sanitize_untrusted_text(_format_expr_name(d), 80) for d in node.decorator_list[:10]],
        "methods": methods,
        "docstring": _extract_docstring(node),
    }


def analyze_python_source(source: str, path: str) -> dict[str, Any]:
    """Parse Python source strictly via `ast.parse` and summarize structure."""
    line_count = source.count("\n") + (1 if source else 0)
    size_bytes = len(source.encode("utf-8", errors="replace"))
    injection_flags = detect_prompt_injection_markers(source)

    base: dict[str, Any] = {
        "path": path,
        "language": "python",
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
        "injection_flags": injection_flags,
        "analysis_truncated": False,
    }

    try:
        tree = ast.parse(source, filename=path, type_comments=False)
    except SyntaxError as exc:
        base["syntax_error"] = sanitize_untrusted_text(
            f"SyntaxError at line {exc.lineno or '?'}: {exc.msg}", 200
        )
        return base
    except (ValueError, RecursionError):
        base["syntax_error"] = "File could not be parsed safely within AST limits."
        base["analysis_truncated"] = True
        return base

    base["parsed_ok"] = True
    base["module_docstring"] = _extract_docstring(tree)

    # Top-level structure
    for child in tree.body:
        if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if len(base["functions"]) < 50:
                base["functions"].append(_extract_function(child))
            else:
                base["analysis_truncated"] = True
        elif isinstance(child, ast.ClassDef):
            if len(base["classes"]) < 30:
                base["classes"].append(_extract_class(child))
            else:
                base["analysis_truncated"] = True
        elif isinstance(child, ast.If) and _is_main_guard(child):
            base["entry_points"].append(child.lineno)

    # Bounded iterative walk (avoids deep recursion crashes)
    stack: list[tuple[ast.AST, int]] = [(tree, 0)]
    node_count = 0
    seen_imports: set[tuple[str, int]] = set()
    seen_risks: set[tuple[str, str, int]] = set()

    while stack:
        node, depth = stack.pop()
        node_count += 1
        if node_count > MAX_AST_NODES or depth > MAX_AST_DEPTH:
            base["analysis_truncated"] = True
            break

        if isinstance(node, ast.Import):
            for alias in node.names:
                name = alias.name
                top = name.split(".")[0]
                key = (name, node.lineno)
                if key not in seen_imports and len(base["imports"]) < 60:
                    seen_imports.add(key)
                    base["imports"].append(
                        {"module": sanitize_untrusted_text(name, 100), "lineno": node.lineno}
                    )
                if top in _RISKY_MODULES:
                    rkey = ("risky_import", top, node.lineno)
                    if rkey not in seen_risks and len(base["risky_patterns"]) < 40:
                        seen_risks.add(rkey)
                        base["risky_patterns"].append(
                            {
                                "kind": "risky_import",
                                "symbol": sanitize_untrusted_text(top, 80),
                                "lineno": node.lineno,
                            }
                        )
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            top = mod.split(".")[0] if mod else ""
            names = ", ".join(alias.name for alias in node.names[:5])
            label = f"{mod}: {names}" if mod else names
            key = (label, node.lineno)
            if key not in seen_imports and len(base["imports"]) < 60:
                seen_imports.add(key)
                base["imports"].append(
                    {"module": sanitize_untrusted_text(label, 120), "lineno": node.lineno}
                )
            if top in _RISKY_MODULES:
                rkey = ("risky_import", top, node.lineno)
                if rkey not in seen_risks and len(base["risky_patterns"]) < 40:
                    seen_risks.add(rkey)
                    base["risky_patterns"].append(
                        {
                            "kind": "risky_import",
                            "symbol": sanitize_untrusted_text(top, 80),
                            "lineno": node.lineno,
                        }
                    )
        elif isinstance(node, ast.Call):
            target = _format_expr_name(node.func)
            if target in _RISKY_CALL_NAMES or target in _RISKY_ATTR_CALLS:
                kind = "dynamic_exec_call" if target in ("eval", "exec", "compile", "__import__") else "risky_call"
                rkey = (kind, target, node.lineno)
                if rkey not in seen_risks and len(base["risky_patterns"]) < 40:
                    seen_risks.add(rkey)
                    base["risky_patterns"].append(
                        {
                            "kind": kind,
                            "symbol": sanitize_untrusted_text(target, 80),
                            "lineno": node.lineno,
                        }
                    )

        for child in ast.iter_child_nodes(node):
            stack.append((child, depth + 1))

    return base
