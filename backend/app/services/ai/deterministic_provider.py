"""Offline deterministic trace explainer (zero API keys, zero network calls).

Strictly reports facts observed in actual TraceSession events and never pretends
to be an LLM response.
"""

from app.schemas.trace import (
    CallEvent,
    CompleteEvent,
    ExceptionEvent,
    OutputEvent,
    ReturnEvent,
    TraceSession,
    VariableChangeEvent,
)
from app.services.ai.schemas import (
    DETERMINISTIC_MODEL,
    ExplainTask,
    ObservedFact,
)

MAX_FACTS_PER_RESPONSE = 25


def explain_deterministically(
    *,
    task: ExplainTask,
    question: str,
    trace: TraceSession | None,
    comparison_trace: TraceSession | None = None,
    focus_step: int | None = None,
    variable_name: str | None = None,
) -> tuple[str, list[ObservedFact], list[str], list[str]]:
    """Build a strictly grounded explanation from TraceSession events."""
    if trace is None:
        return (
            "No execution trace was provided, so the deterministic analyzer "
            "cannot report runtime behavior. Select a trusted fixture or "
            "include a TraceSession to inspect observed events.",
            [],
            [
                "Deterministic mode performs rule-based inspection only and "
                "does not call any LLM or fabricate execution events."
            ],
            [
                "Provide a trusted `fixture_id` (for example "
                "`recursion_factorial`) or attach a captured `trace_session`."
            ],
        )

    events = trace.events
    if focus_step is not None and 0 <= focus_step < len(events):
        window_events = events[: focus_step + 1]
        window_note = f" (inspected through step {focus_step + 1} of {len(events)})"
    else:
        window_events = events
        window_note = f" ({len(events)} total events)"

    var_events = [e for e in window_events if isinstance(e, VariableChangeEvent)]
    call_events = [e for e in window_events if isinstance(e, CallEvent)]
    return_events = [e for e in window_events if isinstance(e, ReturnEvent)]
    exc_events = [e for e in window_events if isinstance(e, ExceptionEvent)]
    out_events = [e for e in window_events if isinstance(e, OutputEvent)]
    complete_event = next(
        (e for e in reversed(window_events) if isinstance(e, CompleteEvent)),
        None,
    )

    facts: list[ObservedFact] = []
    inferences: list[str] = [
        "Generated offline by the deterministic trace analyzer "
        f"({DETERMINISTIC_MODEL}) — NOT an LLM response."
    ]
    suggestions: list[str] = []

    if trace.is_simulated:
        inferences.append(
            "The attached trace is SIMULATED (mock adapter); it does not come "
            "from executing submitted code."
        )

    if task == "explain_variable" and variable_name:
        matches = [e for e in var_events if e.name == variable_name]
        if not matches:
            summary = (
                f"Variable '{variable_name}' has no observed changes in the "
                f"inspected trace window{window_note}."
            )
            suggestions.append(
                "Check spelling, scope, or advance `focus_step` past the line "
                "where the variable is assigned."
            )
        else:
            last = matches[-1]
            summary = (
                f"Variable '{variable_name}' changed {len(matches)} time(s)"
                f"{window_note}; latest value is {_format_safe_value(last.value)} "
                f"({last.change_kind}) on line {last.line or '?'}."
            )
            for ev in matches[:MAX_FACTS_PER_RESPONSE]:
                prev = (
                    f" from {_format_safe_value(ev.previous_value)}"
                    if ev.previous_value is not None
                    else ""
                )
                facts.append(
                    ObservedFact(
                        seq=ev.seq,
                        line=ev.line,
                        text=(
                            f"'{ev.name}' {ev.change_kind}{prev} to "
                            f"{_format_safe_value(ev.value)} "
                            f"(type {ev.value.type}) in {ev.function or '<module>'}."
                        ),
                    )
                )
    elif task == "explain_exception" or (exc_events and task == "explain_trace"):
        if exc_events:
            primary_exc = exc_events[0]
            summary = (
                f"Execution recorded {len(exc_events)} exception event(s)"
                f"{window_note}. First observed: {primary_exc.exception_type}: "
                f"{primary_exc.message} on line {primary_exc.line or '?'}."
            )
            for ev in exc_events[:5]:
                facts.append(
                    ObservedFact(
                        seq=ev.seq,
                        line=ev.line,
                        text=(
                            f"Exception {ev.exception_type}: {ev.message} "
                            f"in {ev.function or '<module>'}."
                        ),
                    )
                )
            _append_variable_and_call_facts(facts, var_events, call_events, return_events)
            suggestions.append(
                "Inspect the variable snapshot at the exception line to confirm "
                "inputs and boundary conditions."
            )
        else:
            summary = (
                f"No exception events were recorded in this trace{window_note}. "
                f"Session status: {trace.status}."
            )
            _append_variable_and_call_facts(facts, var_events, call_events, return_events)
    elif task == "explain_call":
        max_depth = max((e.depth for e in call_events), default=0)
        summary = (
            f"Observed {len(call_events)} function call(s) and "
            f"{len(return_events)} return(s){window_note}; max recorded stack "
            f"depth is {max_depth}."
        )
        for ev in call_events[:12]:
            arg_str = ", ".join(
                f"{k}={_format_safe_value(v)}" for k, v in ev.args.items()
            )
            facts.append(
                ObservedFact(
                    seq=ev.seq,
                    line=ev.line,
                    text=(
                        f"Call {ev.function}({arg_str}) at depth {ev.depth}."
                    ),
                )
            )
        for ev in return_events[:10]:
            facts.append(
                ObservedFact(
                    seq=ev.seq,
                    line=ev.line,
                    text=(
                        f"Return from {ev.function} with "
                        f"{_format_safe_value(ev.return_value)} at depth {ev.depth}."
                    ),
                )
            )
        if len(call_events) > 1 and len({e.function for e in call_events}) < len(call_events):
            inferences.append(
                "Repeated calls to the same function name were observed; "
                "check whether this reflects recursion or iteration."
            )
    elif task == "explain_diff":
        if comparison_trace is None:
            summary = (
                "No comparison trace was provided for `explain_diff`. Showing "
                f"summary of the primary trace{window_note}."
            )
            _append_variable_and_call_facts(facts, var_events, call_events, return_events)
            suggestions.append(
                "Supply `comparison_fixture_id` or `comparison_trace_session` "
                "to compare two observed runs."
            )
        else:
            delta_events = len(comparison_trace.events) - len(trace.events)
            summary = (
                f"Primary trace ({trace.status}, {len(trace.events)} events) vs. "
                f"comparison trace ({comparison_trace.status}, "
                f"{len(comparison_trace.events)} events; delta {delta_events:+d} events)."
            )
            facts.append(
                ObservedFact(
                    text=f"Primary stdout: {trace.stdout!r} | Comparison stdout: {comparison_trace.stdout!r}."
                )
            )
            primary_vars = _final_variable_map(var_events)
            comp_vars = _final_variable_map(
                [e for e in comparison_trace.events if isinstance(e, VariableChangeEvent)]
            )
            all_names = sorted(set(primary_vars) | set(comp_vars))
            for name in all_names[:15]:
                pv = primary_vars.get(name, "<absent>")
                cv = comp_vars.get(name, "<absent>")
                if pv != cv:
                    facts.append(
                        ObservedFact(
                            text=f"Final '{name}' differs: primary={pv}, comparison={cv}."
                        )
                    )
    elif task == "estimate_complexity":
        summary = (
            "Deterministic mode cannot prove asymptotic Big-O complexity from a "
            f"single trace{window_note}. Observed {len(events)} events over "
            f"{trace.duration_ms:.2f} ms."
        )
        _append_variable_and_call_facts(facts, var_events, call_events, return_events)
        inferences.append(
            "Single-input trace counts measure one run only, not worst-case "
            "growth across input sizes."
        )
        suggestions.append(
            "Use an LLM provider (platform Gemini or BYOK) for theoretical "
            "complexity reasoning, or compare traces across multiple input sizes."
        )
    else:
        max_depth = max((e.depth for e in call_events), default=0)
        summary = (
            f"Trace status: {trace.status}{window_note}. Observed "
            f"{len(var_events)} variable change(s), {len(call_events)} call(s) "
            f"(max depth {max_depth}), {len(return_events)} return(s), "
            f"{len(exc_events)} exception(s), and {len(out_events)} output event(s)."
        )
        _append_variable_and_call_facts(facts, var_events, call_events, return_events)
        if out_events:
            joined = "".join(ev.text for ev in out_events[:5])
            facts.append(
                ObservedFact(
                    seq=out_events[0].seq,
                    line=out_events[0].line,
                    text=f"Captured output ({out_events[0].stream}): {joined[:200]!r}.",
                )
            )
        if complete_event is not None:
            facts.append(
                ObservedFact(
                    seq=complete_event.seq,
                    line=complete_event.line,
                    text=(
                        f"Session completed with status '{complete_event.status}' "
                        f"in {complete_event.duration_ms:.2f} ms."
                    ),
                )
            )

    if trace.truncated:
        suggestions.append(
            "Trace was truncated ("
            + ", ".join(trace.truncation_reasons or ["limit_reached"])
            + "); later events may be omitted."
        )
    if question.strip():
        suggestions.append(
            "For natural-language answers to your question, enable platform "
            "Gemini or configure a BYOK key in memory."
        )

    return summary, facts[:MAX_FACTS_PER_RESPONSE], inferences, suggestions


def _format_safe_value(value) -> str:
    if value.redacted:
        return "[REDACTED]"
    return value.repr


def _final_variable_map(events: list[VariableChangeEvent]) -> dict[str, str]:
    result: dict[str, str] = {}
    for ev in events:
        result[ev.name] = _format_safe_value(ev.value)
    return result


def _append_variable_and_call_facts(
    facts: list[ObservedFact],
    var_events: list[VariableChangeEvent],
    call_events: list[CallEvent],
    return_events: list[ReturnEvent],
) -> None:
    remaining = max(0, MAX_FACTS_PER_RESPONSE - len(facts))
    for ev in call_events[: min(5, remaining)]:
        facts.append(
            ObservedFact(
                seq=ev.seq,
                line=ev.line,
                text=f"Called {ev.function} at depth {ev.depth}.",
            )
        )
    remaining = max(0, MAX_FACTS_PER_RESPONSE - len(facts))
    for ev in var_events[: min(10, remaining)]:
        prev = (
            f" from {_format_safe_value(ev.previous_value)}"
            if ev.previous_value is not None
            else ""
        )
        facts.append(
            ObservedFact(
                seq=ev.seq,
                line=ev.line,
                text=(
                    f"'{ev.name}' {ev.change_kind}{prev} to "
                    f"{_format_safe_value(ev.value)}."
                ),
            )
        )
    remaining = max(0, MAX_FACTS_PER_RESPONSE - len(facts))
    for ev in return_events[: min(5, remaining)]:
        facts.append(
            ObservedFact(
                seq=ev.seq,
                line=ev.line,
                text=(
                    f"Returned {_format_safe_value(ev.return_value)} "
                    f"from {ev.function}."
                ),
            )
        )
