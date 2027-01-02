"""Call the pay tool the way Amazon Strands calls it, and run the agent without a model or AWS.

Every run here goes through ``Agent.__call__``, the entry Strands uses for an agent turn. To call
``pay`` once with given arguments, a scripted ``Model`` streams a tool-use request for ``pay`` with
those arguments and then finishes with a text answer, so the tool runs through Strands' own input
validation and tool execution. The scripted model never contacts Amazon Bedrock or any other
provider. Neither the demo nor the tests need a provider key, AWS credentials or the network.
"""

from __future__ import annotations

import json
from typing import Any

from strands.models.model import Model

from agent import PaymentRuntime, PaymentStub, apply_guard, build_agent, build_pay_tool

PROMPT = "Pay this seller if ARL approves."


class ScriptedPayModel(Model):
    """A Strands model that always asks the buyer to call ``pay``, then gives a final answer.

    The guard still runs inside the tool. This stand-in only proves that the agent reaches it.
    """

    def __init__(self, state: dict[str, Any] | None = None) -> None:
        self.state = dict(state or {})
        self.calls = 0
        self.config: dict[str, Any] = {"model_id": "scripted-pay"}

    def update_config(self, **model_config: Any) -> None:
        self.config.update(model_config)

    def get_config(self) -> dict[str, Any]:
        return self.config

    async def structured_output(self, output_model: Any, prompt: Any,
                               system_prompt: str | None = None, **kwargs: Any) -> Any:
        raise NotImplementedError("the scripted model only streams tool calls and text")
        yield  # pragma: no cover

    async def stream(self, messages: Any, tool_specs: Any = None, system_prompt: Any = None,
                     **kwargs: Any) -> Any:
        self.calls += 1
        yield {"messageStart": {"role": "assistant"}}
        if self.calls == 1:
            yield {"contentBlockStart": {"start": {"toolUse": {"toolUseId": "scripted-pay-1",
                                                             "name": "pay"}}}}
            yield {"contentBlockDelta": {"delta": {"toolUse": {"input": json.dumps(self.state)}}}}
            yield {"contentBlockStop": {}}
            yield {"messageStop": {"stopReason": "tool_use"}}
        else:
            yield {"contentBlockDelta": {"delta": {"text": "done"}}}
            yield {"contentBlockStop": {}}
            yield {"messageStop": {"stopReason": "end_turn"}}


def pay_tool_events(messages: list[Any]) -> tuple[list[Any], list[Any]]:
    """The ``pay`` tool uses and the ``pay`` tool results in the agent's conversation."""
    uses = [block["toolUse"] for m in messages for block in m["content"]
            if "toolUse" in block and block["toolUse"]["name"] == "pay"]
    ids = {use["toolUseId"] for use in uses}
    results = [block["toolResult"] for m in messages for block in m["content"]
               if "toolResult" in block and block["toolResult"]["toolUseId"] in ids]
    return uses, results


def tool_result_text(result: dict[str, Any]) -> str:
    """The text a tool result carries."""
    return "".join(item["text"] for item in result["content"] if "text" in item)


def final_text(result: Any) -> str | None:
    """The agent's last text answer."""
    texts = [block["text"] for block in result.message["content"] if "text" in block]
    return texts[-1] if texts else None


def run_agent(state: dict[str, Any], runtime: PaymentRuntime) -> tuple[Any, list[Any], ScriptedPayModel]:
    """Run the buyer agent once, with a scripted model that calls ``pay`` once with ``state``.

    Returns the agent's result, the conversation and the model."""
    model = ScriptedPayModel(state)
    agent = build_agent(runtime, model=model)
    result = agent(PROMPT)
    # The result does not carry the conversation, so return the agent's messages beside it.
    return result, list(agent.messages), model


def call_pay_tool(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Have the agent call ``pay`` once with ``state`` and return the parsed tool answer."""
    _, messages, _ = run_agent(state, runtime)
    _, results = pay_tool_events(messages)
    if len(results) != 1:
        raise RuntimeError(f"the agent called pay {len(results)} times, expected once")
    if results[0]["status"] != "success":
        raise RuntimeError(f"the pay tool did not succeed: {tool_result_text(results[0])}")
    return json.loads(tool_result_text(results[0]))


def run_case(state: dict[str, Any], api: Any, stub: PaymentStub | None = None,
             **guard_options: Any) -> tuple[dict[str, Any], PaymentRuntime]:
    """Run one offer or cart against a fake Agent API. Returns the tool answer and the runtime."""
    runtime = PaymentRuntime(get=api.get, pay=stub or PaymentStub(), guard_options=guard_options)
    answer = call_pay_tool(state, runtime)
    return answer, runtime


def run_agent_case(state: dict[str, Any], api: Any, stub: PaymentStub | None = None,
                   **guard_options: Any) -> tuple[Any, list[Any], PaymentRuntime, ScriptedPayModel]:
    """Run the buyer agent with a scripted model that calls ``pay`` once with ``state``.

    Returns the final answer, the conversation, the runtime and the model."""
    runtime = PaymentRuntime(get=api.get, pay=stub or PaymentStub(), guard_options=guard_options)
    result, messages, model = run_agent(state, runtime)
    return final_text(result), messages, runtime, model


def run_tool_directly(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Call the pay tool itself, the way plain Python code would reach it."""
    return json.loads(build_pay_tool(runtime)(**state))


def run_guard_only(state: dict[str, Any], runtime: PaymentRuntime) -> dict[str, Any]:
    """Run the same plain-Python guard the pay tool uses, without Strands."""
    raw = apply_guard(runtime, state.get("offer"), state.get("cart"))
    return json.loads(raw)
