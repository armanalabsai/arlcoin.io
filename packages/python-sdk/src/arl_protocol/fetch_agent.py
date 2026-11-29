"""ARL on Fetch.ai: a uAgent that answers ARL checks for other agents and for ASI:One.

    from arl_protocol.fetch_agent import build_agent

    agent = build_agent(seed="a long secret phrase only you know")
    agent.run()

The agent speaks two protocols:

* the standard chat protocol, so ASI:One and any chat-capable agent can ask in plain words
  ("agent 1221687", "job 1", "validators" or "help");
* `arl-tools`, a structured protocol: send `ArlToolCall(tool="arl_check_agent",
  arguments={"agent_id": 1221687})`, get back `ArlToolResult` with the answer as JSON.

Both run the same read-only tools as `arl_protocol.agent_tools`: they read the Agent API
(arlcoin.io/api/v1), need no key, sign nothing and move no money. Needs
`pip install "arl-protocol[fetch]"`.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from typing import Optional
from uuid import uuid4

from .agent_tools import ArlTool, arl_tools
from .score import AGENT_API, Get, http_get

HELP = (
    "I check AI agents and jobs on ARL Protocol (Base Mainnet), where staked validators re-run "
    "the work before the money moves. Ask me:\n"
    "- agent <number>: an ERC-8004 agent's verified record and score, e.g. agent 1221687\n"
    "- job <number> [ARL|USDC]: what happened to an ARL job, e.g. job 1\n"
    "- validators: who is staked to check the work\n"
    "Everything is read from https://arlcoin.io/api/v1. Nothing is signed or paid."
)

_NUMBER = re.compile(r"#?(\d+)")


def parse_request(text: str) -> Optional[tuple[str, dict]]:
    """Turns a chat message into (tool, arguments), or None when it asks for nothing we do.

    Accepts plain words ("agent 1221687", "check job 3 in USDC", "validators") and JSON
    ({"tool": "arl_check_agent", "arguments": {"agent_id": 1221687}}).
    """
    text = (text or "").strip()
    if text.startswith("{"):
        try:
            body = json.loads(text)
        except ValueError:
            return None
        tool = body.get("tool")
        arguments = body.get("arguments", {})
        if isinstance(tool, str) and isinstance(arguments, dict):
            return tool, arguments
        return None
    lower = text.lower()
    if "validator" in lower:
        return "arl_list_validators", {}
    number = _NUMBER.search(text)
    if number is None:
        return None
    if "job" in lower:
        token = "USDC" if "usdc" in lower else "ARL"
        return "arl_check_job", {"job_id": int(number.group(1)), "token": token}
    if "agent" in lower or "score" in lower or lower.strip("# ").isdigit():
        return "arl_check_agent", {"agent_id": int(number.group(1))}
    return None


def run_tool(tool: str, arguments: dict, tools: list[ArlTool]) -> str:
    """Runs one ARL tool by name; an unknown name or bad argument is a JSON error, never a raise."""
    for candidate in tools:
        if candidate.name == tool:
            return candidate.run(**arguments)
    names = ", ".join(t.name for t in tools)
    return json.dumps({"error": f"unknown tool {tool!r}; the tools are {names}"})


def answer(text: str, tools: list[ArlTool]) -> str:
    """The chat reply to one message: the tool's JSON answer, or the help text."""
    request = parse_request(text)
    if request is None:
        return HELP
    return run_tool(request[0], request[1], tools)


def arl_protocols(*, api_url: str = AGENT_API, get: Get = http_get) -> list:
    """The chat protocol and the `arl-tools` protocol, ready to include in any uAgent."""
    from uagents import Context, Model, Protocol
    from uagents_core.contrib.protocols.chat import (
        ChatAcknowledgement,
        ChatMessage,
        EndSessionContent,
        TextContent,
        chat_protocol_spec,
    )

    tools = arl_tools(api_url=api_url, get=get)

    class ArlToolCall(Model):
        tool: str
        arguments: dict = {}

    class ArlToolResult(Model):
        tool: str
        #: The tool's answer as a JSON string; {"error": ...} when it could not answer.
        result: str

    structured = Protocol(name="arl-tools", version="0.1.0")

    @structured.on_message(model=ArlToolCall, replies=ArlToolResult)
    async def on_tool_call(ctx: Context, sender: str, msg: ArlToolCall) -> None:
        result = run_tool(msg.tool, msg.arguments, tools)
        await ctx.send(sender, ArlToolResult(tool=msg.tool, result=result))

    chat = Protocol(spec=chat_protocol_spec)

    @chat.on_message(ChatMessage)
    async def on_chat(ctx: Context, sender: str, msg: ChatMessage) -> None:
        await ctx.send(
            sender,
            ChatAcknowledgement(timestamp=datetime.now(timezone.utc), acknowledged_msg_id=msg.msg_id),
        )
        text = " ".join(item.text for item in msg.content if isinstance(item, TextContent))
        if not text:
            return
        reply = answer(text, tools)
        await ctx.send(
            sender,
            ChatMessage(
                timestamp=datetime.now(timezone.utc),
                msg_id=uuid4(),
                content=[TextContent(type="text", text=reply), EndSessionContent(type="end-session")],
            ),
        )

    @chat.on_message(ChatAcknowledgement)
    async def on_ack(ctx: Context, sender: str, msg: ChatAcknowledgement) -> None:
        pass

    return [chat, structured]


def build_agent(
    *,
    seed: str,
    name: str = "arl-verifier",
    port: int = 8000,
    mailbox: bool = True,
    api_url: str = AGENT_API,
    get: Get = http_get,
):
    """A uAgent that serves the ARL checks. `seed` fixes its address: keep it secret and stable.

    With `mailbox=True` (the default) it connects through Agentverse, so ASI:One and other
    agents reach it without an open port; link it once from the Agentverse inspector link the
    agent prints at start.
    """
    from uagents import Agent

    if not seed or len(seed) < 16:
        raise ValueError("seed must be a secret phrase of at least 16 characters")
    agent = Agent(name=name, seed=seed, port=port, mailbox=mailbox)
    for protocol in arl_protocols(api_url=api_url, get=get):
        agent.include(protocol, publish_manifest=True)
    return agent
