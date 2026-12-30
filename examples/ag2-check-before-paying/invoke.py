"""Call the pay tool the way AG2 calls it, and run the agent without a model key.

Every run here goes through ``Agent.ask``, the entry AG2 uses for a conversation turn. To call
``pay`` once with given arguments, AG2's own test model, ``TestConfig``, is scripted to ask for
``pay`` with those arguments and then finish, so the tool runs through AG2's own argument
validation and tool execution. Neither the demo nor the tests need a provider key or the network.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

from ag2.events import ToolCallEvent, ToolResultEvent
from ag2.testing import TestConfig

from agent import PaymentRuntime, PaymentStub, apply_guard, build_agent


def _tool_results(events: list[Any]) -> list[ToolResultEvent]:
    return [event for event in events if isinstance(event, ToolResultEvent) and event.name == "pay"]


async def ask_agent(state: dict[str, Any] | None, runtime: PaymentRuntime) -> tuple[Any, list[Any]]:
    """Ask the buyer agent once, with a ``TestConfig`` that calls ``pay`` once with ``state``.

    Returns the reply and the events of the conversation."""
    config = TestConfig(
        ToolCallEvent(name="pay", arguments=json.dumps(state or {}), id="pay-1"),
        "done",
    )
    reply = await build_agent(runtime, config=config).ask("Pay this seller if ARL approves.")
    return reply, list(await reply.history.get_events())


def call_pay_tool(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Have the agent call ``pay`` once with ``state`` and return the parsed tool answer."""
    _, events = asyncio.run(ask_agent(state, runtime))
    results = _tool_results(events)
    if len(results) != 1:
        raise RuntimeError(f"the agent called pay {len(results)} times, expected once")
    raw = "".join(getattr(part, "content", "") for part in results[0].result.parts)
    return json.loads(raw)


def run_case(state: dict[str, Any], api: Any, stub: PaymentStub | None = None,
             **guard_options: Any) -> tuple[dict[str, Any], PaymentRuntime]:
    """Run one offer or cart against a fake Agent API. Returns the tool answer and the runtime."""
    runtime = PaymentRuntime(get=api.get, pay=stub or PaymentStub(), guard_options=guard_options)
    answer = call_pay_tool(state, runtime)
    return answer, runtime


def run_agent_case(state: dict[str, Any], api: Any, stub: PaymentStub | None = None,
                   **guard_options: Any) -> tuple[Any, list[Any], PaymentRuntime]:
    """Run the buyer agent with AG2's TestConfig scripted to call ``pay`` once with ``state``.

    Returns the reply, the events of the conversation, and the runtime."""
    runtime = PaymentRuntime(get=api.get, pay=stub or PaymentStub(), guard_options=guard_options)
    reply, events = asyncio.run(ask_agent(state, runtime))
    return reply, events, runtime


def run_guard_only(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Run the same plain-Python guard the pay tool uses, without AG2."""
    raw = apply_guard(runtime, state.get("offer"), state.get("cart"))
    return json.loads(raw)
