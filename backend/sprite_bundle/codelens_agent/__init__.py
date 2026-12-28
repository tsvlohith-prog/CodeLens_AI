"""Self-contained, stdlib-only CodeLens static-analysis Sprite agent.

Security invariant:
- Never executes, imports, evals, execs, or compiles repository code for running.
- Never runs shell commands built from repository content.
- Never leaks connector gateway URLs or credentials to stdout/errors.
"""
