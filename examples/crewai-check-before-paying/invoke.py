"""Call the pay tool the way CrewAI calls it, and kick the crew off without a model key.

``PayTool.run`` is the path CrewAI uses after it validates the tool arguments. The crew path
uses a scripted ``BaseLLM`` that asks for ``pay`` and then finishes, so the tests need no
provider key and no network.
"""

from __future__ import annotations

import json
from typing import Any

from crewai import BaseLLM

from crew import PaymentRuntime, PaymentStub, apply_guard, build_crew, build_pay_tool


class ScriptedPayLLM(BaseLLM):
    """A CrewAI model that always asks the buyer to call ``pay``, then stops.

    The guard still runs inside the tool. This stand-in only proves that the crew reaches it.
    """

    def __init__(self, state: dict[str, Any], *, model: str = "scripted-pay") -> None:
        super().__init__(model=model)
        self._state = state
        self.calls = 0

    def supports_function_calling(self) -> bool:
        return True

    def get_input_tokens_count(self, messages: Any, tools: Any = None,
                              response_model: Any = None) -> int:
        """A local estimate, so the offline run does not warn about a missing tokenizer."""
        if isinstance(messages, str):
            characters = len(messages)
        else:
            characters = sum(len(str(message.get("content", ""))) for message in messages)
        return (characters + 3) // 4

    def call(self, messages: Any, tools: Any = None, callbacks: Any = None,
             available_functions: Any = None, from_task: Any = None, from_agent: Any = None,
             response_model: Any = None, **kwargs: Any) -> Any:
        self.calls += 1
        if self.calls == 1:
            return [{
                "id": "pay-1",
                "type": "function",
                "function": {"name": "pay", "arguments": json.dumps(self._state)},
            }]
        return "done"


def call_pay_tool(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Invoke ``pay`` through CrewAI's ``BaseTool.run`` and return the parsed tool answer."""
    raw = build_pay_tool(runtime).run(**state)
    return json.loads(raw) if isinstance(raw, str) else raw


def run_case(state: dict[str, Any], api: Any, stub: PaymentStub | None = None,
             **guard_options: Any) -> tuple[dict[str, Any], PaymentRuntime]:
    """Run one offer or cart against a fake Agent API. Returns the tool answer and the runtime."""
    runtime = PaymentRuntime(get=api.get, pay=stub or PaymentStub(), guard_options=guard_options)
    answer = call_pay_tool(state, runtime)
    return answer, runtime


def run_crew_case(state: dict[str, Any], api: Any, stub: PaymentStub | None = None,
                  **guard_options: Any) -> tuple[Any, PaymentRuntime, ScriptedPayLLM]:
    """Kick off the buyer crew with a scripted model that calls ``pay`` once."""
    runtime = PaymentRuntime(get=api.get, pay=stub or PaymentStub(), guard_options=guard_options)
    llm = ScriptedPayLLM(state)
    result = build_crew(runtime, llm=llm).kickoff()
    return result, runtime, llm


def run_guard_only(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Run the same plain-Python guard the pay tool uses, without CrewAI."""
    raw = apply_guard(runtime, state.get("offer"), state.get("cart"))
    return json.loads(raw)
