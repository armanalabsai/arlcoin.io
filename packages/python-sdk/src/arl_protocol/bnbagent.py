"""ARL checks for agents built with BNB Chain's BNBAgent SDK (bnbagent). No dependency on it.

Two places where an agent hands over money:

    from arl_protocol.bnbagent import ArlGuardedPayer, check_provider

    # x402: wrap any bnbagent X402Payer; a seller without a good ARL record is refused
    payer = ArlGuardedPayer(twak_payer, min_score_bps=8000)
    result = payer.request(url, max_payment=1_000_000)

    # ERC-8183: before erc8183.fund(job_id, budget), check the provider
    decision = check_provider(provider_address, budget)
    if not decision.approve:
        raise RuntimeError(decision.reason)

ARL's verified record lives on Base: staked validators re-ran the seller's past work there and
signed public proofs. A wallet on BNB Chain is looked up by the same address.
"""

from __future__ import annotations

from typing import Any

from .payment_guard import PayeeDecision, check_payee

BSC = "eip155:56"


class ArlPaymentRefused(RuntimeError):
    """Raised before paying a seller whose ARL record does not pass. ``decision`` says why."""

    def __init__(self, decision: PayeeDecision) -> None:
        super().__init__(f"ARL refused payment to {decision.pay_to}: {decision.reason}")
        self.decision = decision


def check_provider(provider: str, amount: int, *, network: str = BSC, **options: Any) -> PayeeDecision:
    """Check an ERC-8183 provider (or any seller wallet) on BNB Chain before funding its job."""
    options.setdefault("any_evm_chain", True)
    return check_payee(network, provider, amount, **options)


class ArlGuardedPayer:
    """An ``X402Payer`` that quotes first and pays only when every payable route's seller passes
    the ARL check. Every other call goes to the wrapped payer unchanged."""

    def __init__(self, inner: Any, **options: Any) -> None:
        self._inner = inner
        self._options = {"any_evm_chain": True, **options}
        self.last_decisions: list[PayeeDecision] = []

    def quote(self, url: str, *, method: str = "GET", body: str | None = None) -> Any:
        return self._inner.quote(url, method=method, body=body)

    def request(self, url: str, *, max_payment: int, method: str = "GET",
                body: str | None = None, **extra: Any) -> Any:
        quote = self._inner.quote(url, method=method, body=body)
        decisions = [
            check_payee(str(o.network), str(o.pay_to), int(o.amount), **self._options)
            for o in getattr(quote, "accepts", ()) or ()
        ]
        self.last_decisions = decisions
        for d in decisions:
            if not d.approve:
                raise ArlPaymentRefused(d)
        return self._inner.request(url, max_payment=max_payment, method=method, body=body, **extra)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)
