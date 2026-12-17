"""Check a seller's verified ARL record before an agent pays it. No key and no RPC needed.

Identity says who. Intent says what is allowed. ARL proves the work was done right: staked
validators re-ran the seller's past work on Base and signed public proofs.

    from arl_protocol import check_payee, check_ap2_cart

    d = check_payee("eip155:8453", "0x69CF...d4bf", 5_000_000)
    print(d.approve, d.reason, d.proof)

    # Google AP2: before the shopping agent signs a PaymentMandate for a CartMandate
    decision = check_ap2_cart(cart_mandate, min_score_bps=8000)
    if not decision.approve:
        raise RuntimeError(decision.reason)

``check_ap2_cart`` reads the crypto payment options in the cart's PaymentRequest (x402
requirements under ``method_data[].data``, with ``payTo`` and ``network``) and approves only when
every one passes, since the payer may pick any of them. A cart with no crypto option has no wallet
to look up, so it is treated as an unknown seller.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from .client import ArlError
from .score import AGENT_API, Get, http_get

BASE = "eip155:8453"
_ADDRESS = re.compile(r"^0x[0-9a-fA-F]{40}$")


@dataclass(frozen=True)
class PayeeDecision:
    pay_to: str
    network: str
    amount: int
    approve: bool
    #: Best verified score among the agents the wallet stands behind; None when none has one.
    score_bps: int | None
    agent_id: str | None
    reason: str
    #: The seller's public ARL record, which anyone can open.
    proof: str | None


def _covered(network: str, any_evm_chain: bool) -> bool:
    if network in (BASE, "base"):
        return True
    return any_evm_chain and re.fullmatch(r"eip155:[0-9]+", network) is not None


def check_payee(
    network: str,
    pay_to: str,
    amount: int,
    *,
    min_score_bps: int = 7000,
    max_unknown_amount: int = 10_000,
    any_evm_chain: bool = False,
    api_url: str = AGENT_API,
    get: Get = http_get,
) -> PayeeDecision:
    """Decide whether to pay ``pay_to``: its best verified ARL score must reach ``min_score_bps``.
    A seller with no ARL record is paid only up to ``max_unknown_amount`` atomic units."""
    api = api_url.rstrip("/")

    def unknown(reason: str) -> PayeeDecision:
        ok = amount <= max_unknown_amount
        return PayeeDecision(pay_to, network, amount, ok, None, None,
                             f"{reason}; small amount allowed" if ok else f"{reason}; amount above limit", None)

    if not _covered(network, any_evm_chain) or not _ADDRESS.match(pay_to or ""):
        return unknown("seller is not on a covered chain, so ARL has no record")
    try:
        agents = get(f"{api}/agents/by-wallet/{pay_to}").get("agents") or []
    except ArlError as error:
        return unknown(f"ARL lookup failed ({error})")
    if not agents:
        return unknown("seller has no ARL record")
    best: tuple[str, int] | None = None
    for a in agents:
        try:
            bps = get(f"{api}/agents/{a['agentId']}/score").get("score_bps")
        except ArlError:
            continue
        if isinstance(bps, int) and (best is None or bps > best[1]):
            best = (str(a["agentId"]), bps)
    if best is None:
        return unknown("seller has no finished verified job yet")
    ok = best[1] >= min_score_bps
    sign = ">=" if ok else "<"
    return PayeeDecision(pay_to, network, amount, ok, best[1], best[0],
                         f"verified score {best[1]} {sign} {min_score_bps}",
                         f"https://arlcoin.io/agent/?id={best[0]}")


def _as_dict(obj: Any) -> Any:
    dump = getattr(obj, "model_dump", None)
    return dump(by_alias=True) if callable(dump) else obj


def _requirements(data: Any) -> list[dict]:
    """x402 requirements inside one payment method's data: the object itself, or its ``accepts``."""
    if isinstance(data, dict):
        if "payTo" in data:
            return [data]
        accepts = data.get("accepts")
        if isinstance(accepts, list):
            return [r for r in accepts if isinstance(r, dict) and "payTo" in r]
    return []


def check_ap2_cart(cart_mandate: Any, **options: Any) -> PayeeDecision:
    """Check every crypto payment option of an AP2 CartMandate (object or dict). Returns the
    first refusal, or the last approval when all pass."""
    cart = _as_dict(cart_mandate)
    contents = cart.get("contents", cart) if isinstance(cart, dict) else {}
    request = contents.get("payment_request") or {}
    found: list[dict] = []
    for method in request.get("method_data") or []:
        found += _requirements((method or {}).get("data"))
    if not found:
        name = str(contents.get("merchant_name", "merchant"))
        return PayeeDecision(name, "", 0, False, None, None,
                             "cart offers no crypto payment, so ARL has no wallet to check", None)
    last: PayeeDecision | None = None
    for r in found:
        raw = r.get("amount", r.get("maxAmountRequired", "0"))
        # Security report 2026-12-13: an amount that is not plain ASCII digits (hex, padding)
        # used to be read as 0 and passed the unknown-seller limit; it is refused instead.
        if isinstance(raw, int) and not isinstance(raw, bool) and raw >= 0:
            raw = str(raw)
        if not (isinstance(raw, str) and raw.isascii() and raw.isdigit() and len(raw) <= 78):
            return PayeeDecision(str(r.get("payTo", "")), str(r.get("network", "")), 0, False,
                                 None, None, "the amount is not plain decimal digits, so it is refused",
                                 None)
        amount = int(raw)
        last = check_payee(str(r.get("network", "")), str(r.get("payTo", "")), amount, **options)
        if not last.approve:
            return last
    assert last is not None
    return last
