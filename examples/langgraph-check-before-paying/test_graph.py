"""Offline tests of the check-before-paying graph. Run with pytest from the repository root."""

from __future__ import annotations

import pytest

from cases import cases
from fake_agent_api import LOW_SCORE, NO_RECORD, TRUSTED, TRUSTED_TOO, FakeAgentAPI, cart, offer
from graph import PaymentStub, build_graph


def run(state, api=None, **guard_options):
    """Run the graph; return its final state, the nodes it visited and what the stub paid."""
    api = api or FakeAgentAPI()
    stub = PaymentStub()
    graph = build_graph(api.get, pay=stub, **guard_options)
    nodes: list[str] = []
    final: dict = {}
    for mode, chunk in graph.stream(state, stream_mode=["updates", "values"]):
        if mode == "updates":
            nodes += list(chunk)
        else:
            final = chunk
    return final, nodes, stub.payments


def test_a_seller_whose_verified_score_passes_is_paid():
    result, nodes, payments = run({"offer": offer(TRUSTED, "5000000")})
    decision = result["decision"]
    assert result["outcome"] == "paid" and nodes == ["guard", "pay"]
    assert decision["approve"] and decision["score_bps"] == 9400 and decision["agent_id"] == "7"
    assert decision["reason"] == "verified score 9400 >= 7000"
    assert decision["proof"] == "https://arlcoin.io/agent/?id=7"
    assert payments[0]["pay_to"] == TRUSTED and payments[0]["amount"] == 5_000_000


def test_a_seller_with_a_low_score_is_refused():
    result, nodes, payments = run({"offer": offer(LOW_SCORE, "1000000")})
    assert result["outcome"] == "refused" and nodes == ["guard", "refuse"] and payments == []
    assert result["decision"]["reason"] == "verified score 4100 < 7000"
    assert result["decision"]["proof"] == "https://arlcoin.io/agent/?id=8"


def test_the_score_threshold_is_the_callers():
    result, _, _ = run({"offer": offer(TRUSTED, "5000000")}, min_score_bps=9500)
    assert result["outcome"] == "refused"


def test_a_seller_with_no_record_is_paid_only_up_to_the_small_limit():
    under, _, paid = run({"offer": offer(NO_RECORD, "10000")})
    assert under["outcome"] == "paid" and paid[0]["amount"] == 10_000
    assert "seller has no ARL record; small amount allowed" == under["decision"]["reason"]
    over, nodes, payments = run({"offer": offer(NO_RECORD, "10001")})
    assert over["outcome"] == "refused" and nodes == ["guard", "refuse"] and payments == []
    assert "amount above limit" in over["decision"]["reason"]
    zero_limit, _, _ = run({"offer": offer(NO_RECORD, "1")}, max_unknown_amount=0)
    assert zero_limit["outcome"] == "refused"


@pytest.mark.parametrize("amount", ["1", "10000", "5000000"])
def test_a_failed_lookup_is_refused_at_any_amount(amount):
    for pay_to in (TRUSTED, NO_RECORD):
        result, nodes, payments = run({"offer": offer(pay_to, amount)}, FakeAgentAPI(down=True))
        decision = result["decision"]
        assert result["outcome"] == "refused" and nodes == ["guard", "refuse"] and payments == []
        assert decision["lookup_failed"] is True and decision["approve"] is False
        assert decision["reason"].startswith("ARL lookup failed (")


def test_an_answer_that_is_not_the_record_is_a_failed_lookup():
    class NotARecord(FakeAgentAPI):
        def get(self, url):
            return ["not", "a", "record"]

    result, _, payments = run({"offer": offer(NO_RECORD, "1")}, NotARecord())
    assert result["decision"]["lookup_failed"] and payments == []


def test_a_single_offer_that_names_no_amount_is_refused_without_a_lookup():
    api = FakeAgentAPI()
    result, _, payments = run({"offer": offer(TRUSTED, None)}, api)
    assert result["outcome"] == "refused" and payments == [] and api.calls == []
    assert result["decision"]["reason"] == "the offer names no amount, so it is refused"
    for amount in ("0x10", "1e6", " 1", "-1"):
        bad, _, _ = run({"offer": offer(NO_RECORD, amount)})
        assert bad["outcome"] == "refused", amount


def test_an_x402_v1_offer_is_judged_by_max_amount_required():
    v1 = {"scheme": "exact", "network": "base", "payTo": NO_RECORD, "maxAmountRequired": "20000"}
    result, _, _ = run({"offer": v1})
    assert result["outcome"] == "refused" and result["decision"]["amount"] == 20_000


def test_a_cart_where_every_option_passes_is_paid():
    result, nodes, payments = run({"cart": cart(offer(TRUSTED, "2500000"), offer(TRUSTED_TOO, "2500000"))})
    assert result["outcome"] == "paid" and nodes == ["guard", "pay"]
    assert payments[0]["asset"] is not None and payments[0]["amount"] == 2_500_000


def test_a_cart_that_offers_one_payee_twice_records_the_last_options_asset():
    second_token = "0x" + "ab" * 20
    usdc = offer(TRUSTED, "2500000")
    other = dict(offer(TRUSTED, "3000000"), asset=second_token)
    # Same payee and network, another token and amount: the decision is the last option's.
    result, _, payments = run({"cart": cart(usdc, other)})
    assert result["outcome"] == "paid"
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
        result, _, payments = run({"cart": cart(first, offer(TRUSTED_TOO, "2500000"))})
        assert result["outcome"] == "refused" and payments == []
        assert "names no amount" in result["decision"]["reason"]


def test_a_cart_where_one_option_fails_is_refused():
    result, nodes, payments = run({"cart": cart(offer(TRUSTED, "2500000"), offer(LOW_SCORE, "2500000"))})
    assert result["outcome"] == "refused" and nodes == ["guard", "refuse"] and payments == []
    assert result["decision"]["pay_to"] == LOW_SCORE


def test_a_cart_with_no_crypto_option_is_refused():
    no_crypto = {"contents": {"merchant_name": "Shop", "payment_request": {"method_data": []}}}
    result, _, payments = run({"cart": no_crypto})
    assert result["outcome"] == "refused" and payments == []


@pytest.mark.parametrize("case", [c for c in cases() if c.outcome == "refused"], ids=lambda c: c.name)
def test_the_pay_node_is_never_reached_after_a_refusal(case):
    result, nodes, payments = run(case.state, case.api)
    assert "pay" not in nodes and nodes[-1] == "refuse"
    assert result["outcome"] == "refused" and result["payment"] is None and payments == []


class ExplodingStub(PaymentStub):
    def __call__(self, decision, asset):
        raise AssertionError("the pay node ran after a refusal")


@pytest.mark.parametrize("case", [c for c in cases() if c.outcome == "refused"], ids=lambda c: c.name)
def test_a_refusal_never_calls_the_payment(case):
    result = build_graph(case.api.get, pay=ExplodingStub()).invoke(case.state)
    assert result["outcome"] == "refused"


def test_a_paid_case_pays_exactly_once():
    result, nodes, payments = run({"offer": offer(TRUSTED, "5000000")})
    assert nodes.count("pay") == 1 and len(payments) == 1 and result["payment"] == payments[0]


@pytest.mark.parametrize("case", cases(), ids=lambda c: c.name)
def test_every_demo_case_ends_as_expected(case):
    result, _, _ = run(case.state, case.api)
    assert result["outcome"] == case.outcome
