"""Live check: run each ARL tool against arlcoin.io through the Dify plugin SDK (python tests/live_test.py)."""
import importlib
import json
import sys
from unittest.mock import MagicMock

sys.path.insert(0, ".")
from dify_plugin.entities.tool import ToolRuntime  # noqa: E402


def run(module, cls, params):
    tool_cls = getattr(importlib.import_module(f"tools.{module}"), cls)
    tool = tool_cls(runtime=ToolRuntime(credentials={}, user_id="test", session_id="test"), session=MagicMock())
    out = []
    for m in tool._invoke(params):
        msg = m.message
        out.append(getattr(msg, "json_object", None) or getattr(msg, "text", None))
    return out[0]


score = run("get_agent_score", "GetAgentScoreTool", {"agent_id": "1221687"})
assert score["score_bps"] == 10000, score
passport = run("get_agent_passport", "GetAgentPassportTool", {"agent_id": "1221687"})
assert passport["registered"] is True, passport
wallet = run("check_wallet", "CheckWalletTool", {"wallet": "0x69Cf6b3A5d6e5BB7e1B3e5c3b0D4bf0000000000"})
assert wallet["has_record"] is False, wallet
ver = run("get_verification", "GetVerificationTool", {"request_id": "0xb5d6bbc2f0e9dfe3252a3bbe6b49e499e9fde1d50f620bfcb21a9237c56ae36e"})
assert ver["status"] == "approved", ver
bad = run("get_agent_score", "GetAgentScoreTool", {"agent_id": "x"})
assert bad == "Agent ID must be a whole number.", bad
badrepo = run("request_verification", "RequestVerificationTool", {"repository": "http://evil.example/x", "commit": "a" * 40})
assert badrepo.startswith("Repository must be"), badrepo
print(json.dumps({"score_bps": score["score_bps"], "registered": passport["registered"], "has_record": wallet["has_record"], "verification": ver["status"]}))
print("ALL PASS")
