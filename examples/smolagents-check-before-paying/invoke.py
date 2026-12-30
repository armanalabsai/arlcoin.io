"""Call the pay tool the way smolagents calls it, and run the agent without a model key.

Every run here goes through ``ToolCallingAgent.run``, the entry smolagents uses for a run. To call
``pay`` once with given arguments, a scripted ``Model`` asks for ``pay`` with those arguments and then
finishes with ``final_answer``, so the tool runs through smolagents' own argument validation and
tool execution. Neither needs a provider key or the network.
"""

from __future__ import annotations

import json
from typing import Any

from smolagents import Model
from smolagents.memory import ActionStep
from smolagents.models import (
    ChatMessage,
    ChatMessageToolCall,
    ChatMessageToolCallFunction,
    MessageRole,
)

from agent import PaymentRuntime, PaymentStub, apply_guard, build_agent, build_pay_tool


class ScriptedPayModel(Model):
    """A smolagents model that always asks the buyer to call ``pay``, then gives a final answer.

    The guard still runs inside the tool. This stand-in only proves that the agent reaches it.
    """

    def __init__(self, state: dict[str, Any], *, model_id: str = "scripted-pay") -> None:
        super().__init__(model_id=model_id)
        self._state = state
        self.calls = 0

    def generate(self, messages: list[Any], stop_sequences: list[str] | None = None,
                 response_format: dict[str, str] | None = None,
                 tools_to_call_from: list[Any] | None = None, **kwargs: Any) -> ChatMessage:
        self.calls += 1
        if self.calls == 1:
            name, arguments, call_id = "pay", dict(self._state), "pay-1"
        else:
            name, arguments, call_id = "final_answer", {"answer": "done"}, "final-1"
        return ChatMessage(
            role=MessageRole.ASSISTANT,
            tool_calls=[ChatMessageToolCall(
                function=ChatMessageToolCallFunction(name=name, arguments=arguments),
                id=call_id, type="function")],
        )


def pay_tool_steps(agent: Any) -> list[ActionStep]:
    """The agent's steps in which it called ``pay``."""
    return [step for step in agent.memory.steps
            if isinstance(step, ActionStep)
            and any(call.name == "pay" for call in step.tool_calls or [])]


def call_pay_tool(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Have the agent call ``pay`` once with ``state`` and return the parsed tool answer."""
    agent = build_agent(runtime, model=ScriptedPayModel(state))
    agent.run("Pay this seller if ARL approves.")
    steps = pay_tool_steps(agent)
    if len(steps) != 1:
        raise RuntimeError(f"the agent called pay {len(steps)} times, expected once")
    if steps[0].error is not None:
        raise RuntimeError(f"the pay tool failed: {steps[0].error}")
    return json.loads(steps[0].observations)


def run_case(state: dict[str, Any], api: Any, stub: PaymentStub | None = None,
             **guard_options: Any) -> tuple[dict[str, Any], PaymentRuntime]:
    """Run one offer or cart against a fake Agent API. Returns the tool answer and the runtime."""
    runtime = PaymentRuntime(get=api.get, pay=stub or PaymentStub(), guard_options=guard_options)
    answer = call_pay_tool(state, runtime)
    return answer, runtime


def run_agent_case(state: dict[str, Any], api: Any, stub: PaymentStub | None = None,
                   **guard_options: Any) -> tuple[Any, Any, PaymentRuntime, ScriptedPayModel]:
    """Run the buyer agent with a scripted model that calls ``pay`` once with ``state``.

    Returns the final answer, the agent (for its memory), the runtime and the model."""
    runtime = PaymentRuntime(get=api.get, pay=stub or PaymentStub(), guard_options=guard_options)
    model = ScriptedPayModel(state)
    agent = build_agent(runtime, model=model)
    result = agent.run("Pay this seller if ARL approves.")
    return result, agent, runtime, model


def run_tool_directly(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Call the pay tool object itself, the way a CodeAgent's Python call would reach it."""
    return json.loads(build_pay_tool(runtime)(**state))


def run_guard_only(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Run the same plain-Python guard the pay tool uses, without smolagents."""
    raw = apply_guard(runtime, state.get("offer"), state.get("cart"))
    return json.loads(raw)
