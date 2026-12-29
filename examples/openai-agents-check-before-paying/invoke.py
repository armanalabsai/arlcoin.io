"""Call the pay tool the way the OpenAI Agents SDK calls it, without a model or a key.

The runner runs each tool input guardrail, then ``FunctionTool.on_invoke_tool``. A refusal from
the guardrail never reaches the tool body.
"""

from __future__ import annotations

import asyncio
import json
from typing import Any

from agents.tool_context import ToolContext
from agents.tool_guardrails import ToolInputGuardrailData

from agent import PaymentRuntime, PaymentStub, build_agent, pay


def call_pay_tool(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Invoke ``pay`` through the SDK tool pipeline and return the parsed tool answer."""
    return asyncio.run(_call_pay_tool(state, runtime))


async def _call_pay_tool(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    agent = build_agent()
    arguments = json.dumps(state)
    context = ToolContext(
        context=runtime,
        tool_name=pay.name,
        tool_call_id="pay-1",
        tool_arguments=arguments,
        agent=agent,
    )
    for guardrail in pay.tool_input_guardrails or []:
        result = await guardrail.run(ToolInputGuardrailData(context=context, agent=agent))
        behavior = result.behavior["type"]
        if behavior == "reject_content":
            return json.loads(result.behavior["message"])
        if behavior == "raise_exception":
            raise RuntimeError(result.behavior)
    raw = await pay.on_invoke_tool(context, arguments)
    return json.loads(raw) if isinstance(raw, str) else raw


def run_case(state: dict[str, Any], api: Any, stub: PaymentStub | None = None,
             **guard_options: Any) -> tuple[dict[str, Any], PaymentRuntime]:
    """Run one offer or cart against a fake Agent API. Returns the tool answer and the runtime."""
    runtime = PaymentRuntime(get=api.get, pay=stub or PaymentStub(), guard_options=guard_options)
    answer = call_pay_tool(state, runtime)
    return answer, runtime
