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

A failed lookup never pays: when the seller's record cannot be read (no answer in time, an error,
an answer that is not the record) the payment is refused at any amount.
"""

from __future__ import annotations

import re
import time
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

from .client import ArlError
from .score import AGENT_API, Get, http_get

BASE = "eip155:8453"
#: USDC on Base, the token ``max_unknown_amount`` is counted in unless ``assets`` says otherwise.
BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bda02913"
_ADDRESS = re.compile(r"^0x[0-9a-fA-F]{40}$")
# The x402 schemes in which the amount is the most the payer commits. In ``batch-settlement`` it is
# the price of one request, while the client deposits ``extra.minDeposit``, named by the seller,
# into a channel (report 2026-12-31). A scheme that is not listed is refused.
_BOUNDED_SCHEMES = ("exact", "upto", "auth-capture")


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
    #: True when the seller's record could not be read; such a payment is always refused.
    lookup_failed: bool = False


class _LookupFailed(Exception):
    """The Agent API gave no usable answer. A seller is never paid on one."""


def _reader(get: Get, seconds: float) -> Get:
    """``get`` with one time limit for all its calls together. Any failure is _LookupFailed."""
    deadline = time.monotonic() + seconds

    def read(url: str) -> dict:
        left = deadline - time.monotonic()
        if left <= 0:
            raise _LookupFailed("no answer in time")
        try:
            answer = http_get(url, timeout=left) if get is http_get else get(url)
        except (ArlError, OSError, ValueError) as error:
            if time.monotonic() >= deadline:
                raise _LookupFailed("no answer in time") from error
            raise _LookupFailed(str(error) or type(error).__name__) from error
        if not isinstance(answer, dict):
            raise _LookupFailed("an answer that is not the record")
        return answer

    return read


def _digits(value: Any) -> bool:
    return isinstance(value, str) and value.isascii() and value.isdigit() and len(value) <= 78


def _covered(network: str, any_evm_chain: bool) -> bool:
    if network in (BASE, "base"):
        return True
    return any_evm_chain and re.fullmatch(r"eip155:[0-9]+", network) is not None


def check_payee(
    network: str,
    pay_to: str,
    amount: int,
    *,
    asset: str | None = None,
    assets: Iterable[str] = (BASE_USDC,),
    scheme: str | None = None,
    extra_schemes: Iterable[str] = (),
    min_score_bps: int = 7000,
    max_unknown_amount: int = 10_000,
    any_evm_chain: bool = False,
    lookup_timeout: float = 10.0,
    api_url: str = AGENT_API,
    get: Get = http_get,
) -> PayeeDecision:
    """Decide whether to pay ``pay_to``: its best verified ARL score must reach ``min_score_bps``.
    A seller with no ARL record is paid only up to ``max_unknown_amount``, in atomic units (the
    default 10000 is 0.01 USDC).
    ``asset`` is the token contract the offer asks for: pass it whenever the offer is an x402 one,
    and "" when it names none. Atomic units bound nothing for a token nobody named, so a seller
    with no record is then paid only in a token listed in ``assets`` (default: USDC on Base).
    ``lookup_timeout`` is the longest the whole lookup may take, in seconds; a lookup that fails
    refuses the payment.
    ``scheme`` is the offer's x402 scheme: pass it whenever the offer names one. ``exact``, ``upto``
    and ``auth-capture`` are judged by the amount; any other is refused unless it is in
    ``extra_schemes``. Only add one in which the payer never commits more than the amount."""
    api = api_url.rstrip("/")

    def unknown(reason: str) -> PayeeDecision:
        if asset is not None and asset.lower() not in {a.lower() for a in assets}:
            return PayeeDecision(pay_to, network, amount, False, None, None,
                                 f"{reason}, and the token it asks for is not one of the accepted assets",
                                 None)
        ok = amount <= max_unknown_amount
        return PayeeDecision(pay_to, network, amount, ok, None, None,
                             f"{reason}; small amount allowed" if ok else f"{reason}; amount above limit", None)

    if isinstance(amount, bool) or not isinstance(amount, int) or amount < 0:
        return PayeeDecision(pay_to, network, 0, False, None, None,
                             "the amount is not a whole number of atomic units, so it is refused", None)
    if scheme is not None and scheme not in _BOUNDED_SCHEMES and scheme not in tuple(extra_schemes):
        return PayeeDecision(pay_to, network, amount, False, None, None,
                             "the amount does not bound what this payment scheme can take, so it is refused",
                             None)
    # On an EVM network a pay_to that is not a 20-byte address names no seller at all: refused,
    # not read as a seller without a record (security report 2026-12-27).
    if _covered(network, True) and not _ADDRESS.fullmatch(pay_to or ""):
        return PayeeDecision(pay_to, network, amount, False, None, None,
                             "payTo is not an address on an EVM network", None)
    if not _covered(network, any_evm_chain):
        return unknown("seller is not on a covered chain, so ARL has no record")
    # One time limit for the whole lookup: the seller decides how many agents its wallet stands
    # behind, so a limit per call would not bound it.
    read = _reader(get, lookup_timeout)
    best: tuple[str, int] | None = None
    try:
        agents = read(f"{api}/agents/by-wallet/{pay_to}").get("agents")
        if not isinstance(agents, list):
            raise _LookupFailed("an answer without an agent list")
        ids = [a.get("agentId") if isinstance(a, dict) else None for a in agents]
        if not all(_digits(agent_id) for agent_id in ids):
            raise _LookupFailed("an agent list that is not agent numbers")
        if not ids:
            return unknown("seller has no ARL record")
        for agent_id in ids:
            # A score that cannot be read may be the failing one, so it is never skipped.
            bps = read(f"{api}/agents/{agent_id}/score").get("score_bps")
            if bps is None:
                continue
            if isinstance(bps, bool) or not isinstance(bps, int):
                raise _LookupFailed("an answer that is not a score")
            if best is None or bps > best[1]:
                best = (agent_id, bps)
    except _LookupFailed as failure:
        return PayeeDecision(pay_to, network, amount, False, None, None,
                             f"ARL lookup failed ({failure}), so the payment is refused", None, True)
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
    """x402 requirements inside one payment method's data: the object itself and all of its
    ``accepts``. Nothing says which one is paid, so none is left out: an entry that cannot be read
    comes back empty, and an empty one is refused (security reports 2026-12-28, 2026-12-31)."""
    if not isinstance(data, dict):
        return []
    found = [data] if "payTo" in data else []
    if "accepts" in data:
        accepts = data["accepts"]
        found += [r if isinstance(r, dict) else {} for r in accepts] if isinstance(accepts, list) else [{}]
    return found


def _refused(option: dict, reason: str) -> PayeeDecision:
    return PayeeDecision(str(option.get("payTo", "")), str(option.get("network", "")), 0, False,
                         None, None, reason, None)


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
        if not isinstance(r.get("payTo"), str):
            return _refused(r, "a payment option names no payTo, so the cart is refused")
        # Security report 2026-12-13: an amount that is not plain ASCII digits (hex, padding)
        # used to be read as 0 and passed the unknown-seller limit; it is refused instead. So is
        # an option that names no amount (report 2026-12-22). One that names both ``amount`` and
        # ``maxAmountRequired`` is judged by the larger: nothing here knows which one is paid.
        named = [r[key] for key in ("amount", "maxAmountRequired") if key in r]
        if not named:
            return _refused(r, "the offer names no amount, so it is refused")
        amount = 0
        for raw in named:
            if isinstance(raw, int) and not isinstance(raw, bool) and raw >= 0:
                raw = str(raw)
            if not _digits(raw):
                return _refused(r, "the amount is not plain decimal digits, so it is refused")
            amount = max(amount, int(raw))
        # Report 2026-12-31: the token was not read, so the unknown-seller limit, meant as 0.01 USDC,
        # passed 10000 atomic units of any token.
        asset = r.get("asset")
        last = check_payee(str(r.get("network", "")), str(r.get("payTo", "")), amount,
                           asset=asset if isinstance(asset, str) else "", scheme=r.get("scheme"), **options)
        if not last.approve:
            return last
    assert last is not None
    return last
