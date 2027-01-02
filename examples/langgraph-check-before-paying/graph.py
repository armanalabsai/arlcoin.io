"""Check a seller's verified ARL record before an agent pays it, as a LangGraph graph.

    offer or cart → guard ─┬→ pay      (a stub: records what it would pay)
                           └→ refuse

A single x402 offer is checked with ``check_payee`` and an AP2 cart with several payment options
with ``check_ap2_cart``. The graph routes to ``pay`` only when the guard approves. Nothing here
signs or sends a payment, and no key is needed.
"""

from __future__ import annotations

from dataclasses import asdict
from typing import Any, Callable, Literal, TypedDict

from arl_protocol import PayeeDecision, check_ap2_cart, check_payee
from langgraph.graph import END, START, StateGraph

Get = Callable[[str], dict]


class PaymentState(TypedDict, total=False):
    #: One x402 payment requirement: ``network``, ``payTo``, ``asset`` and ``amount`` (x402 v2)
    #: or ``maxAmountRequired`` (x402 v1).
    offer: dict[str, Any]
    #: An AP2 CartMandate whose payment request carries x402 options.
    cart: dict[str, Any]
    #: The guard's PayeeDecision as a plain dict, so any checkpointer can store it.
    decision: dict[str, Any]
    outcome: Literal["paid", "refused"]
    #: What the pay stub would pay; None after a refusal.
    payment: dict[str, Any] | None


class PaymentStub:
    """The pay node's stand-in for a real x402 payment. It only records what it would pay."""

    def __init__(self) -> None:
        self.payments: list[dict[str, Any]] = []

    def __call__(self, decision: dict[str, Any], asset: str | None) -> dict[str, Any]:
        payment = {
            "pay_to": decision["pay_to"],
            "network": decision["network"],
            "amount": decision["amount"],
            "asset": asset,
            "proof": decision["proof"],
        }
        self.payments.append(payment)
        return payment


def _refused(offer: dict[str, Any], reason: str) -> PayeeDecision:
    return PayeeDecision(str(offer.get("payTo", "")), str(offer.get("network", "")), 0, False,
                         None, None, reason, None)


def offer_amount(offer: dict[str, Any]) -> int | str:
    """The amount a single x402 offer asks for, in atomic units, or the reason to refuse it.

    The same rule as the guard's cart check: ``amount`` (x402 v2) or ``maxAmountRequired``
    (x402 v1), plain decimal digits only, and the larger when the offer names both."""
    named = [offer[key] for key in ("amount", "maxAmountRequired") if key in offer]
    if not named:
        return "the offer names no amount, so it is refused"
    amount = 0
    for raw in named:
        if isinstance(raw, int) and not isinstance(raw, bool) and raw >= 0:
            raw = str(raw)
        if not (isinstance(raw, str) and raw.isascii() and raw.isdigit() and len(raw) <= 78):
            return "the amount is not plain decimal digits, so it is refused"
        amount = max(amount, int(raw))
    return amount


def _option_asset(state: PaymentState, decision: dict[str, Any]) -> str | None:
    """The token the approved option asks for, so the stub can say what it would pay in."""
    if "offer" in state:
        return state["offer"].get("asset")
    contents = state["cart"].get("contents", state["cart"])
    request = (contents.get("payment_request") or {}) if isinstance(contents, dict) else {}
    # Walk the options in the guard's order (as its ``_requirements`` reads them) and keep the
    # last match: when every option passes, the guard returns the decision of the last one.
    found: list[dict[str, Any]] = []
    for method in request.get("method_data") or []:
        data = (method or {}).get("data")
        if isinstance(data, dict):
            if "payTo" in data:
                found.append(data)
            if isinstance(data.get("accepts"), list):
                found += [r for r in data["accepts"] if isinstance(r, dict) and "payTo" in r]
    asset = None
    for option in found:
        # The same fields the guard judged the option by, so a cart that offers one payee twice
        # records the token of the option whose network and amount the decision carries.
        if (str(option.get("payTo", "")) == decision["pay_to"]
                and str(option.get("network", "")) == decision["network"]
                and offer_amount(option) == decision["amount"]):
            asset = option.get("asset")
    return asset


def build_graph(get: Get | None = None, *, pay: PaymentStub | None = None, **guard_options: Any) -> Any:
    """Build the check-before-paying graph.

    ``get`` reads the Agent API; leave it out to read https://arlcoin.io/api/v1 (read-only, no
    key). ``guard_options`` go to the guard as they are: ``min_score_bps``, ``max_unknown_amount``,
    ``lookup_timeout``, ``any_evm_chain``, ``api_url``."""
    if get is not None:
        guard_options["get"] = get
    pay_stub = pay if pay is not None else PaymentStub()

    def guard(state: PaymentState) -> PaymentState:
        if "cart" in state:
            decision = check_ap2_cart(state["cart"], **guard_options)
        elif "offer" in state:
            offer = state["offer"]
            amount = offer_amount(offer)
            if isinstance(amount, str):
                decision = _refused(offer, amount)
            else:
                decision = check_payee(str(offer.get("network", "")), str(offer.get("payTo", "")),
                                       amount, asset=str(offer.get("asset") or ""),
                                       scheme=offer.get("scheme"), **guard_options)
        else:
            decision = _refused({}, "there is no offer or cart to check, so nothing is paid")
        return {"decision": asdict(decision)}

    def route(state: PaymentState) -> Literal["pay", "refuse"]:
        decision = state["decision"]
        # A failed lookup is never approved by the guard; the second test only makes that plain.
        return "pay" if decision["approve"] and not decision["lookup_failed"] else "refuse"

    def pay_node(state: PaymentState) -> PaymentState:
        decision = state["decision"]
        return {"outcome": "paid", "payment": pay_stub(decision, _option_asset(state, decision))}

    def refuse(state: PaymentState) -> PaymentState:
        return {"outcome": "refused", "payment": None}

    graph = StateGraph(PaymentState)
    graph.add_node("guard", guard)
    graph.add_node("pay", pay_node)
    graph.add_node("refuse", refuse)
    graph.add_edge(START, "guard")
    graph.add_conditional_edges("guard", route, {"pay": "pay", "refuse": "refuse"})
    graph.add_edge("pay", END)
    graph.add_edge("refuse", END)
    return graph.compile()
