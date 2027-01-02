"""Offline tests of the check-before-paying agent. Run with pytest from the repository root."""

from __future__ import annotations

import json
import os

import pytest
from strands import Agent
from strands.tools.decorator import DecoratedFunctionTool

from cases import cases, demo_cases
from agent import PaymentRuntime, PaymentStub, apply_guard, build_agent, build_pay_tool
from fake_agent_api import (
    LOW_SCORE,
    NO_RECORD,
    NOT_AN_ADDRESS,
    TRUSTED,
    TRUSTED_TOO,
    FakeAgentAPI,
    cart,
    offer,
)
from invoke import ScriptedPayModel, pay_tool_events, tool_result_text, run_agent_case, run_case, run_guard_only, run_tool_directly


def run(state, api=None, **guard_options):
    """Call the pay tool the way Amazon Strands does; return the answer, the runtime and the stub."""
    api = api or FakeAgentAPI()
    stub = PaymentStub()
    answer, runtime = run_case(state, api, stub=stub, **guard_options)
    return answer, runtime, stub.payments


def test_a_seller_whose_verified_score_passes_is_paid():
    answer, runtime, payments = run({"offer": offer(TRUSTED, "5000000")})
    decision = answer["decision"]
    assert answer["outcome"] == "paid" and runtime.outcome == "paid"
    assert decision["approve"] and decision["score_bps"] == 9400 and decision["agent_id"] == "7"
    assert decision["reason"] == "verified score 9400 >= 7000"
    assert decision["proof"] == "https://arlcoin.io/agent/?id=7"
    assert answer["proof"] == decision["proof"]
    assert payments[0]["pay_to"] == TRUSTED and payments[0]["amount"] == 5_000_000
    assert payments[0]["proof"] == decision["proof"]


def test_a_seller_with_a_low_score_is_refused():
    answer, _, payments = run({"offer": offer(LOW_SCORE, "1000000")})
    assert answer["outcome"] == "refused" and payments == []
    assert answer["decision"]["reason"] == "verified score 4100 < 7000"
    assert answer["decision"]["proof"] == "https://arlcoin.io/agent/?id=8"


def test_the_score_threshold_is_the_callers():
    answer, _, _ = run({"offer": offer(TRUSTED, "5000000")}, min_score_bps=9500)
    assert answer["outcome"] == "refused"


def test_a_seller_with_no_record_is_paid_only_up_to_the_small_limit():
    under, _, paid = run({"offer": offer(NO_RECORD, "10000")})
    assert under["outcome"] == "paid" and paid[0]["amount"] == 10_000
    assert "seller has no ARL record; small amount allowed" == under["decision"]["reason"]
    over, _, payments = run({"offer": offer(NO_RECORD, "10001")})
    assert over["outcome"] == "refused" and payments == []
    assert "amount above limit" in over["decision"]["reason"]
    zero_limit, _, _ = run({"offer": offer(NO_RECORD, "1")}, max_unknown_amount=0)
    assert zero_limit["outcome"] == "refused"


@pytest.mark.parametrize("amount", ["1", "10000", "5000000"])
def test_a_failed_lookup_is_refused_at_any_amount(amount):
    for pay_to in (TRUSTED, NO_RECORD):
        answer, _, payments = run({"offer": offer(pay_to, amount)}, FakeAgentAPI(down=True))
        decision = answer["decision"]
        assert answer["outcome"] == "refused" and payments == []
        assert decision["lookup_failed"] is True and decision["approve"] is False
        assert decision["reason"].startswith("ARL lookup failed (")


def test_an_answer_that_is_not_the_record_is_a_failed_lookup():
    class NotARecord(FakeAgentAPI):
        def get(self, url):
            return ["not", "a", "record"]

    answer, _, payments = run({"offer": offer(NO_RECORD, "1")}, NotARecord())
    assert answer["decision"]["lookup_failed"] and payments == []


def test_a_single_offer_that_names_no_amount_is_refused_without_a_lookup():
    api = FakeAgentAPI()
    answer, _, payments = run({"offer": offer(TRUSTED, None)}, api)
    assert answer["outcome"] == "refused" and payments == [] and api.calls == []
    assert answer["decision"]["reason"] == "the offer names no amount, so it is refused"
    for amount in ("0x10", "1e6", " 1", "-1"):
        bad, _, _ = run({"offer": offer(NO_RECORD, amount)})
        assert bad["outcome"] == "refused", amount


def test_an_x402_v1_offer_is_judged_by_max_amount_required():
    v1 = {"scheme": "exact", "network": "base", "payTo": NO_RECORD, "maxAmountRequired": "20000"}
    answer, _, _ = run({"offer": v1})
    assert answer["outcome"] == "refused" and answer["decision"]["amount"] == 20_000


def test_a_pay_to_that_is_not_an_address_on_base_is_refused_without_a_lookup():
    api = FakeAgentAPI()
    for pay_to in (NOT_AN_ADDRESS, "", "0x1234", TRUSTED + "00", "seller.eth"):
        answer, _, payments = run({"offer": offer(pay_to, "1")}, api)
        assert answer["outcome"] == "refused" and payments == []
        assert "not an address" in answer["decision"]["reason"]
    assert api.calls == []


def test_a_cart_where_every_option_passes_is_paid():
    answer, _, payments = run({"cart": cart(offer(TRUSTED, "2500000"), offer(TRUSTED_TOO, "2500000"))})
    assert answer["outcome"] == "paid"
    assert payments[0]["asset"] is not None and payments[0]["amount"] == 2_500_000
    assert answer["proof"] == payments[0]["proof"]


def test_a_cart_that_offers_one_payee_twice_records_the_last_options_asset():
    second_token = "0x" + "ab" * 20
    usdc = offer(TRUSTED, "2500000")
    other = dict(offer(TRUSTED, "3000000"), asset=second_token)
    # Same payee and network, another token and amount: the decision is the last option's.
    answer, _, payments = run({"cart": cart(usdc, other)})
    assert answer["outcome"] == "paid"
    assert (payments[0]["network"], payments[0]["amount"]) == ("eip155:8453", 3_000_000)
    assert payments[0]["asset"] == second_token
    # The other way round, the last option is the USDC one.
    _, _, payments = run({"cart": cart(other, usdc)})
    assert (payments[0]["network"], payments[0]["amount"]) == ("eip155:8453", 2_500_000)
    assert payments[0]["asset"] == usdc["asset"]
    # Same payee and token amount on another network.
    elsewhere = dict(offer(TRUSTED, "4000000", network="eip155:1"), asset=second_token)
    _, _, payments = run({"cart": cart(usdc, elsewhere)}, any_evm_chain=True)
    assert (payments[0]["network"], payments[0]["amount"]) == ("eip155:1", 4_000_000)
    assert payments[0]["asset"] == second_token


def test_a_cart_option_that_names_no_amount_is_refused():
    for first in (offer(TRUSTED, None), offer(NO_RECORD, None)):
        answer, _, payments = run({"cart": cart(first, offer(TRUSTED_TOO, "2500000"))})
        assert answer["outcome"] == "refused" and payments == []
        assert "names no amount" in answer["decision"]["reason"]


def test_a_cart_where_one_option_fails_is_refused():
    answer, _, payments = run({"cart": cart(offer(TRUSTED, "2500000"), offer(LOW_SCORE, "2500000"))})
    assert answer["outcome"] == "refused" and payments == []
    assert answer["decision"]["pay_to"] == LOW_SCORE


def test_a_cart_whose_first_option_is_fine_and_whose_second_pays_somebody_else_is_refused():
    # The guard reads every option of a cart, not only the first one: a payTo beside
    # ``accepts`` must not hide the options in it, and every option has to pass.
    good = offer(TRUSTED, "2500000")
    other = offer(LOW_SCORE, "2500000")
    beside_accepts = cart(good)
    beside_accepts["contents"]["payment_request"]["method_data"][0]["data"] = {
        **good, "accepts": [other]}
    for state in ({"cart": cart(good, other)}, {"cart": beside_accepts}):
        stub = ExplodingStub()
        answer, runtime = run_case(state, FakeAgentAPI(), stub=stub)
        assert answer["outcome"] == "refused" and answer["payment"] is None
        assert stub.payments == [] and runtime.pay is stub
        assert answer["decision"]["pay_to"] == LOW_SCORE
        assert answer["decision"]["reason"] == "verified score 4100 < 7000"
    # The same first option on its own is paid, so the second option is what refuses the cart.
    paid, _, payments = run({"cart": cart(good)})
    assert paid["outcome"] == "paid" and len(payments) == 1


def test_a_cart_with_no_crypto_option_is_refused():
    no_crypto = {"contents": {"merchant_name": "Shop", "payment_request": {"method_data": []}}}
    answer, _, payments = run({"cart": no_crypto})
    assert answer["outcome"] == "refused" and payments == []


class ExplodingStub(PaymentStub):
    def __call__(self, decision, asset):
        raise AssertionError("the pay stub ran after a refusal")


@pytest.mark.parametrize("case", [c for c in cases() if c.outcome == "refused"], ids=lambda c: c.name)
def test_the_pay_stub_is_never_reached_after_a_refusal(case):
    answer, runtime, payments = run(case.state, case.api)
    assert answer["outcome"] == "refused" and answer["payment"] is None and payments == []
    exploding = ExplodingStub()
    refused, runtime = run_case(case.state, case.api, stub=exploding)
    assert refused["outcome"] == "refused" and exploding.payments == []
    assert runtime.pay is exploding


def test_a_paid_case_pays_exactly_once():
    answer, _, payments = run({"offer": offer(TRUSTED, "5000000")})
    assert len(payments) == 1 and answer["payment"] == payments[0]


@pytest.mark.parametrize("case", cases(), ids=lambda c: c.name)
def test_every_demo_case_ends_as_expected(case):
    answer, _, _ = run(case.state, case.api)
    assert answer["outcome"] == case.outcome


def test_agent_uses_real_strands_agent_and_pay_tool():
    runtime = PaymentRuntime(get=FakeAgentAPI().get)
    agent = build_agent(runtime, model=ScriptedPayModel())
    assert isinstance(agent, Agent)
    tools = list(agent.tool_registry.registry.values())
    assert len(tools) == 1 and isinstance(tools[0], DecoratedFunctionTool)
    assert tools[0].tool_name == "pay"
    schema = tools[0].tool_spec["inputSchema"]["json"]
    assert set(schema.get("properties", {})) == {"offer", "cart"}


def test_the_guard_is_plain_python_whatever_the_model_would_decide():
    stub = ExplodingStub()
    runtime = PaymentRuntime(get=FakeAgentAPI().get, pay=stub)
    answer = run_guard_only({"offer": offer(LOW_SCORE, "1000000")}, runtime)
    assert answer["outcome"] == "refused" and stub.payments == []
    paid = apply_guard(PaymentRuntime(get=FakeAgentAPI().get), offer(TRUSTED, "5000000"), None)
    assert json.loads(paid)["outcome"] == "paid"


def test_the_pay_tool_called_directly_still_runs_the_guard():
    # Plain Python code may call the tool function; the guard is in the tool either way.
    stub = ExplodingStub()
    refused = run_tool_directly({"offer": offer(LOW_SCORE, "1000000")},
                                PaymentRuntime(get=FakeAgentAPI().get, pay=stub))
    assert refused["outcome"] == "refused" and stub.payments == []
    paid_stub = PaymentStub()
    paid = run_tool_directly({"offer": offer(TRUSTED, "5000000")},
                             PaymentRuntime(get=FakeAgentAPI().get, pay=paid_stub))
    assert paid["outcome"] == "paid" and len(paid_stub.payments) == 1


def test_agent_calls_the_pay_tool_and_pays_an_approved_seller(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("AWS_ACCESS_KEY_ID", raising=False)
    stub = PaymentStub()
    result, events, runtime, model = run_agent_case({"offer": offer(TRUSTED, "5000000")},
                                                    FakeAgentAPI(), stub=stub)
    assert result == "done" and model.calls == 2
    calls, responses = pay_tool_events(events)
    assert len(calls) == 1 and len(responses) == 1
    assert calls[0]["input"]["offer"]["payTo"] == TRUSTED
    assert json.loads(tool_result_text(responses[0]))["outcome"] == "paid"
    assert runtime.outcome == "paid" and stub.payments[0]["proof"] == "https://arlcoin.io/agent/?id=7"
    assert runtime.decision["reason"] == "verified score 9400 >= 7000"


def test_agent_never_reaches_the_pay_stub_on_a_refusal(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("AWS_ACCESS_KEY_ID", raising=False)
    stub = ExplodingStub()
    result, events, runtime, model = run_agent_case({"offer": offer(LOW_SCORE, "1000000")},
                                                    FakeAgentAPI(), stub=stub)
    assert result == "done" and model.calls == 2
    calls, responses = pay_tool_events(events)
    assert len(calls) == 1 and len(responses) == 1
    assert json.loads(tool_result_text(responses[0]))["outcome"] == "refused"
    assert runtime.outcome == "refused" and stub.payments == []
    assert runtime.decision["reason"] == "verified score 4100 < 7000"


def test_agent_calling_pay_with_no_offer_or_cart_is_refused(monkeypatch):
    monkeypatch.delenv("AWS_ACCESS_KEY_ID", raising=False)
    stub = ExplodingStub()
    _, events, runtime, _ = run_agent_case({}, FakeAgentAPI(), stub=stub)
    assert len(pay_tool_events(events)[1]) == 1
    assert runtime.outcome == "refused" and stub.payments == []
    assert runtime.decision["reason"] == "there is no offer or cart to check, so nothing is paid"


def test_offline_demo_runs_without_aws_or_arl_keys(capsys, monkeypatch):
    from demo import main

    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("AWS_ACCESS_KEY_ID", raising=False)
    monkeypatch.delenv("ARL_WALLET_KEY", raising=False)
    main()
    printed = capsys.readouterr().out
    names = [case.name for case in demo_cases()]
    assert names[0] in printed and names[1] in printed
    assert "decision: pay" in printed and "decision: do not pay" in printed
    assert "https://arlcoin.io/agent/?id=7" in printed
    assert "Nothing was signed or sent" in printed
    assert os.environ.get("OPENAI_API_KEY") is None
