"""fetch_agent: the ARL uAgent for Fetch.ai and ASI:One.

No network: the Agent API is replaced by the same `fake_get` as the agent tools. The uAgent
tests run where `uagents` is installed and are skipped elsewhere.
"""

import json

import pytest

from arl_protocol.agent_tools import arl_tools
from arl_protocol.fetch_agent import HELP, answer, parse_request, run_tool

from test_agent_tools import fake_get


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("agent 1221687", ("arl_check_agent", {"agent_id": 1221687})),
        ("What is the score of agent #1221687?", ("arl_check_agent", {"agent_id": 1221687})),
        ("1221687", ("arl_check_agent", {"agent_id": 1221687})),
        ("job 3", ("arl_check_job", {"job_id": 3, "token": "ARL"})),
        ("check job 3 in USDC", ("arl_check_job", {"job_id": 3, "token": "USDC"})),
        ("who are the validators?", ("arl_list_validators", {})),
        (
            '{"tool": "arl_check_agent", "arguments": {"agent_id": 7}}',
            ("arl_check_agent", {"agent_id": 7}),
        ),
    ],
)
def test_plain_words_and_json_become_a_tool_call(text, expected):
    assert parse_request(text) == expected


@pytest.mark.parametrize("text", ["", "hello", "pay me 5 ARL", "{not json", '{"tool": 5}'])
def test_anything_else_gets_the_help_text(text):
    get = fake_get()
    assert answer(text, arl_tools(get=get)) == HELP
    assert get.asked == []


def test_a_chat_question_is_answered_from_the_agent_api():
    get = fake_get()
    reply = json.loads(answer("agent 1221687", arl_tools(get=get)))
    assert get.asked == ["https://arlcoin.io/api/v1/agents/1221687"]
    assert reply["verified_record"]["approved"] == 2
    assert reply["stated_by_owner"]["name"] == "ARL AIBORG"


def test_an_unknown_tool_is_an_answer_not_a_crash():
    reply = json.loads(run_tool("arl_pay", {}, arl_tools(get=fake_get())))
    assert "unknown tool" in reply["error"]
    assert "arl_check_agent" in reply["error"]


uagents = pytest.importorskip("uagents")


def test_the_agent_carries_the_chat_and_arl_tools_protocols():
    from arl_protocol.fetch_agent import build_agent

    agent = build_agent(seed="arl test seed, never used for real", mailbox=False, get=fake_get())
    names = {p.name for p in agent.protocols.values()}
    assert agent.address.startswith("agent1")
    assert names == {"AgentChatProtocol", "arl-tools"}


def test_a_short_seed_is_refused():
    from arl_protocol.fetch_agent import build_agent

    with pytest.raises(ValueError):
        build_agent(seed="short", mailbox=False)
