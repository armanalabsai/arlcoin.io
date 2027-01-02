"""Check a seller's verified ARL record before a CrewAI buyer pays it.

    offer or cart → pay tool ─┬→ guard approves → pay stub (records what it would pay)
                              └→ guard refuses  → stub is never reached

A single x402 offer is checked with ``check_payee`` and an AP2 cart with several payment options
with ``check_ap2_cart``. The guard is plain Python inside the pay tool, so it runs whatever the
model decides. Nothing here signs or sends a payment, and no key is needed.
"""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from typing import Any, Callable

# Keep CrewAI from phoning home when the example or its tests import the framework.
os.environ.setdefault("CREWAI_DISABLE_TELEMETRY", "true")
os.environ.setdefault("CREWAI_DISABLE_TRACKING", "true")
os.environ.setdefault("CREWAI_TRACING_ENABLED", "false")
os.environ.setdefault("OTEL_SDK_DISABLED", "true")
os.environ.setdefault("CREWAI_DISABLE_VERSION_CHECK", "true")

from arl_protocol import PayeeDecision, check_ap2_cart, check_payee
from crewai import Agent, Crew, Task
from crewai.tools import BaseTool
from pydantic import BaseModel, Field, PrivateAttr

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


class PayInput(BaseModel):
    """Arguments the buyer agent may pass to the pay tool."""

    offer: dict[str, Any] | None = Field(
        default=None,
        description="One x402 payment requirement (network, payTo, asset, amount).",
    )
    cart: dict[str, Any] | None = Field(
        default=None,
        description="An AP2 CartMandate whose payment request carries x402 options.",
    )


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


def _answer(runtime: PaymentRuntime) -> str:
    decision = runtime.decision or {}
    return json.dumps({
        "outcome": runtime.outcome,
        "decision": runtime.decision,
        "payment": runtime.payment,
        "proof": decision.get("proof"),
        "reason": decision.get("reason"),
    }, sort_keys=True)


def apply_guard(runtime: PaymentRuntime, offer: dict[str, Any] | None,
                cart: dict[str, Any] | None) -> str:
    """Check the offer or cart, then pay only when the guard approves.

    This is the pay tool's body. The model can ask to pay; this function still decides."""
    runtime.offer = offer if isinstance(offer, dict) else None
    runtime.cart = cart if isinstance(cart, dict) else None
    decision = decide(runtime.offer, runtime.cart, runtime)
    runtime.decision = asdict(decision)
    # A failed lookup is never approved by the guard; the second test only makes that plain.
    if not decision.approve or decision.lookup_failed:
        runtime.outcome = "refused"
        runtime.payment = None
        return _answer(runtime)
    payment = runtime.pay(runtime.decision, _option_asset(runtime.offer, runtime.cart, runtime.decision))
    runtime.outcome = "paid"
    runtime.payment = payment
    return _answer(runtime)


class PayTool(BaseTool):
    """CrewAI pay tool. The ARL guard runs before the payment stub, on every call."""

    name: str = "pay"
    description: str = (
        "Pay a seller only after the ARL payment guard has approved the offer or cart. "
        "Pass offer for one x402 payment requirement, or cart for an AP2 CartMandate."
    )
    args_schema: type[BaseModel] = PayInput
    cache_function: Any = Field(default=lambda _args=None, _result=None: False)
    _runtime: PaymentRuntime = PrivateAttr()

    def __init__(self, runtime: PaymentRuntime, **fields: Any) -> None:
        super().__init__(**fields)
        self._runtime = runtime

    def _run(self, offer: dict[str, Any] | None = None,
             cart: dict[str, Any] | None = None) -> str:
        return apply_guard(self._runtime, offer, cart)


def build_pay_tool(runtime: PaymentRuntime) -> PayTool:
    """The one pay tool the buyer agent is given."""
    return PayTool(runtime)


def build_crew(runtime: PaymentRuntime, *, llm: Any = None) -> Crew:
    """Create a crew with one buyer agent and one guarded pay tool.

    ``llm`` is left unset for a live run (CrewAI then uses its default model, which needs a
    provider key). The offline demo and the tests pass a scripted model.
    """
    pay = build_pay_tool(runtime)
    buyer = Agent(
        role="Buyer",
        goal="Pay a seller only after ARL approves the seller's verified record",
        backstory=(
            "You buy from agents. Before paying, call pay with the x402 offer or the AP2 cart. "
            "The pay tool checks the seller's verified ARL record first. Pay only when that "
            "check approves, and report the proof link from the decision. If the check refuses, "
            "do not pay."
        ),
        tools=[pay],
        llm=llm,
        verbose=False,
        memory=False,
        allow_delegation=False,
    )
    task = Task(
        description=(
            "Pay this seller if ARL approves. Call the pay tool with the offer or cart you were "
            "given. Report the decision, the reason, and the proof link."
        ),
        expected_output="The payment decision, the reason, and the proof link when there is one.",
        agent=buyer,
    )
    return Crew(agents=[buyer], tasks=[task], verbose=False, memory=False)
