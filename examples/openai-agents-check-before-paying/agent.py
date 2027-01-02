"""Check a seller's verified ARL record before an OpenAI Agent pays it.

    offer or cart → pay tool input guardrail ─┬→ pay      (a stub: records what it would pay)
                                              └→ refuse   (the tool body never runs)

A single x402 offer is checked with ``check_payee`` and an AP2 cart with several payment options
with ``check_ap2_cart``. The guardrail is attached to the ``pay`` function tool, so the OpenAI
Agents SDK runs it before the tool does anything. Nothing here signs or sends a payment, and no
key is needed.
"""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from typing import Any, Callable

from agents import (
    Agent,
    RunContextWrapper,
    ToolGuardrailFunctionOutput,
    function_tool,
    tool_input_guardrail,
)
from agents.tool_guardrails import ToolInputGuardrailData
from arl_protocol import PayeeDecision, check_ap2_cart, check_payee

Get = Callable[[str], dict]


class PaymentStub:
    """The pay tool's stand-in for a real x402 payment. It only records what it would pay."""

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


@dataclass
class PaymentRuntime:
    """What one pay-tool run needs: the Agent API reader, the pay stub, and the last decision."""

    get: Get | None = None
    pay: PaymentStub = field(default_factory=PaymentStub)
    guard_options: dict[str, Any] = field(default_factory=dict)
    decision: dict[str, Any] | None = None
    outcome: str | None = None
    payment: dict[str, Any] | None = None
    offer: dict[str, Any] | None = None
    cart: dict[str, Any] | None = None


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


def _option_asset(offer: dict[str, Any] | None, cart: dict[str, Any] | None,
                  decision: dict[str, Any]) -> str | None:
    """The token the approved option asks for, so the stub can say what it would pay in."""
    if offer is not None:
        return offer.get("asset")
    if cart is None:
        return None
    contents = cart.get("contents", cart)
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


def _guard_options(runtime: PaymentRuntime) -> dict[str, Any]:
    options = dict(runtime.guard_options)
    if runtime.get is not None:
        options["get"] = runtime.get
    return options


def decide(offer: dict[str, Any] | None, cart: dict[str, Any] | None,
           runtime: PaymentRuntime) -> PayeeDecision:
    """Run the ARL payment guard on one x402 offer or one AP2 cart."""
    options = _guard_options(runtime)
    if cart is not None:
        return check_ap2_cart(cart, **options)
    if offer is not None:
        amount = offer_amount(offer)
        if isinstance(amount, str):
            return _refused(offer, amount)
        return check_payee(str(offer.get("network", "")), str(offer.get("payTo", "")),
                           amount, asset=str(offer.get("asset") or ""),
                           scheme=offer.get("scheme"), **options)
    return _refused({}, "there is no offer or cart to check, so nothing is paid")


def _runtime_from_guardrail(data: ToolInputGuardrailData) -> PaymentRuntime:
    runtime = data.context.context
    if not isinstance(runtime, PaymentRuntime):
        raise TypeError("the pay tool needs a PaymentRuntime as the agent context")
    return runtime


def _answer(runtime: PaymentRuntime) -> str:
    decision = runtime.decision or {}
    return json.dumps({
        "outcome": runtime.outcome,
        "decision": runtime.decision,
        "payment": runtime.payment,
        "proof": decision.get("proof"),
        "reason": decision.get("reason"),
    }, sort_keys=True)


@tool_input_guardrail
def arl_payment_guard(data: ToolInputGuardrailData) -> ToolGuardrailFunctionOutput:
    """Run ``check_payee`` or ``check_ap2_cart`` before the pay tool does anything."""
    runtime = _runtime_from_guardrail(data)
    args = json.loads(data.context.tool_arguments or "{}")
    offer = args.get("offer")
    cart = args.get("cart")
    runtime.offer = offer if isinstance(offer, dict) else None
    runtime.cart = cart if isinstance(cart, dict) else None
    decision = decide(runtime.offer, runtime.cart, runtime)
    runtime.decision = asdict(decision)
    # A failed lookup is never approved by the guard; the second test only makes that plain.
    if decision.approve and not decision.lookup_failed:
        return ToolGuardrailFunctionOutput.allow(output_info=runtime.decision)
    runtime.outcome = "refused"
    runtime.payment = None
    return ToolGuardrailFunctionOutput.reject_content(_answer(runtime), output_info=runtime.decision)


@function_tool(tool_input_guardrails=[arl_payment_guard], strict_mode=False)
def pay(
    ctx: RunContextWrapper[PaymentRuntime],
    offer: dict[str, Any] | None = None,
    cart: dict[str, Any] | None = None,
) -> str:
    """Pay a seller only after the ARL payment guard has approved the offer or cart.

    Args:
        offer: One x402 payment requirement (``network``, ``payTo``, ``asset``, ``amount``).
        cart: An AP2 CartMandate whose payment request carries x402 options.
    """
    runtime = ctx.context
    if offer is not None:
        runtime.offer = offer
    if cart is not None:
        runtime.cart = cart
    decision = runtime.decision
    # The input guardrail is the check. If this body runs without an approval, refuse rather
    # than pay: a refused payee must never reach the stub.
    if decision is None or not decision["approve"] or decision["lookup_failed"]:
        if decision is None:
            checked = decide(runtime.offer, runtime.cart, runtime)
            runtime.decision = asdict(checked)
            decision = runtime.decision
        if not decision["approve"] or decision["lookup_failed"]:
            runtime.outcome = "refused"
            runtime.payment = None
            return _answer(runtime)
    payment = runtime.pay(decision, _option_asset(runtime.offer, runtime.cart, decision))
    runtime.outcome = "paid"
    runtime.payment = payment
    return _answer(runtime)


def build_agent(*, model: Any = None) -> Agent[PaymentRuntime]:
    """Create an OpenAI Agent whose ``pay`` tool is guarded by the ARL payment check.

    ``model`` is left unset for a live run (the SDK then uses its default OpenAI model). The
    offline demo and the tests pass a scripted model, or invoke the pay tool without a model.
    """
    return Agent(
        name="ARL Buyer",
        instructions=(
            "Before paying a seller, call pay with the x402 offer or the AP2 cart. "
            "The pay tool checks the seller's verified ARL record first. "
            "Pay only when that check approves, and report the proof link from the decision. "
            "If the check refuses, do not pay."
        ),
        tools=[pay],
        model=model,
    )
