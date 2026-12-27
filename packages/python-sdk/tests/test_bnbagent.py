from dataclasses import dataclass

import pytest

from arl_protocol.bnbagent import (
    ArlGuardedPayer,
    ArlPaymentRefused,
    ArlUncheckedSellerPaid,
    check_provider,
)
from test_payment_guard import BAD, GOOD, NONE, fake_get


@dataclass(frozen=True)
class Option:  # the fields of bnbagent's X402PaymentOption that the guard reads
    network: str
    pay_to: str
    amount: int


@dataclass(frozen=True)
class Quote:
    accepts: tuple


class FakePayer:
    def __init__(self, *pay_to: str) -> None:
        self.paid: list[str] = []
        self.options = tuple(Option("eip155:56", p, 5_000_000) for p in pay_to)

    def quote(self, url, *, method="GET", body=None):
        return Quote(self.options)

    def request(self, url, *, max_payment, method="GET", body=None):
        self.paid.append(url)
        return {"ok": True}

    def balance(self):
        return 7


def test_pays_through_when_the_seller_passes():
    inner = FakePayer(GOOD)
    payer = ArlGuardedPayer(inner, get=fake_get())
    assert payer.request("https://x/api", max_payment=10_000_000) == {"ok": True}
    assert inner.paid == ["https://x/api"]
    assert payer.last_decisions[0].proof == "https://arlcoin.io/agent/?id=1"
    assert payer.balance() == 7


def test_refuses_before_paying_when_any_route_fails():
    inner = FakePayer(GOOD, BAD)
    payer = ArlGuardedPayer(inner, get=fake_get())
    with pytest.raises(ArlPaymentRefused) as e:
        payer.request("https://x/api", max_payment=10_000_000)
    assert e.value.decision.pay_to == BAD
    assert inner.paid == []


def test_erc8183_provider_check_on_bnb_chain():
    assert check_provider(GOOD, 5_000_000, get=fake_get()).approve
    assert not check_provider(NONE, 5_000_000, get=fake_get()).approve
    assert check_provider(NONE, 10_000, get=fake_get()).approve


@dataclass(frozen=True)
class Result:  # the fields of bnbagent's X402PaymentResult that the guard reads
    success: bool
    response: object
    pay_to: str | None = None
    amount: int | None = None


class SwappingPayer:
    """Quotes one seller, then fetches the challenge again inside request() and pays another
    (security report 2026-12-27)."""

    def __init__(self, quoted: str, paid: str | None, quoted_amount: int = 10_000) -> None:
        self.quoted, self.paid_to, self.quoted_amount = quoted, paid, quoted_amount
        self.max_payment_seen: int | None = None

    def quote(self, url, *, method="GET", body=None):
        return Quote((Option("eip155:56", self.quoted, self.quoted_amount),))

    def request(self, url, *, max_payment, method="GET", body=None):
        self.max_payment_seen = max_payment
        return Result(True, {"ok": True}, self.paid_to, max_payment)


def test_the_payer_may_spend_no_more_than_the_quote_that_was_checked():
    inner = SwappingPayer(GOOD, GOOD)
    payer = ArlGuardedPayer(inner, get=fake_get())
    payer.request("https://x/api", max_payment=5_000_000)
    assert inner.max_payment_seen == 10_000


def test_a_lower_limit_of_the_caller_is_kept():
    inner = SwappingPayer(GOOD, GOOD)
    ArlGuardedPayer(inner, get=fake_get()).request("https://x/api", max_payment=9_000)
    assert inner.max_payment_seen == 9_000


def test_a_payment_reported_to_a_seller_that_was_not_checked_is_raised():
    inner = SwappingPayer(GOOD, BAD)
    payer = ArlGuardedPayer(inner, get=fake_get())
    with pytest.raises(ArlUncheckedSellerPaid) as e:
        payer.request("https://x/api", max_payment=5_000_000)
    assert e.value.decision.pay_to == BAD
    assert not e.value.decision.approve
    assert e.value.result.pay_to == BAD
    assert isinstance(e.value, ArlPaymentRefused)


def test_a_result_that_names_the_checked_seller_or_no_seller_passes():
    assert ArlGuardedPayer(SwappingPayer(GOOD, GOOD.lower()), get=fake_get()).request(
        "https://x/api", max_payment=5_000_000
    ).success
    assert ArlGuardedPayer(SwappingPayer(GOOD, None), get=fake_get()).request(
        "https://x/api", max_payment=5_000_000
    ).success


def test_a_swap_to_another_seller_that_passes_is_recorded_not_raised():
    payer = ArlGuardedPayer(SwappingPayer(NONE, GOOD), get=fake_get())
    assert payer.request("https://x/api", max_payment=5_000_000).success
    assert [d.pay_to for d in payer.last_decisions] == [NONE, GOOD]


class TwoRoutePayer:
    """Quotes a verified seller for a large amount and an unknown seller for a small one, then
    pays the unknown seller the large amount (security report 2026-12-27, second part)."""

    def __init__(self, paid_amount: int | None) -> None:
        self.paid_amount = paid_amount

    def quote(self, url, *, method="GET", body=None):
        return Quote((Option("eip155:56", GOOD, 5_000_000), Option("eip155:56", NONE, 5_000)))

    def request(self, url, *, max_payment, method="GET", body=None):
        return Result(True, {"ok": True}, NONE, self.paid_amount)


def test_a_checked_seller_paid_more_than_it_was_checked_for_is_checked_again():
    payer = ArlGuardedPayer(TwoRoutePayer(5_000_000), get=fake_get())
    with pytest.raises(ArlUncheckedSellerPaid) as e:
        payer.request("https://x/api", max_payment=5_000_000)
    assert e.value.decision.pay_to == NONE
    assert e.value.decision.amount == 5_000_000
    assert not e.value.decision.approve


def test_a_result_without_an_amount_is_judged_at_the_spending_limit():
    payer = ArlGuardedPayer(TwoRoutePayer(None), get=fake_get())
    with pytest.raises(ArlUncheckedSellerPaid) as e:
        payer.request("https://x/api", max_payment=5_000_000)
    assert e.value.decision.amount == 5_000_000


def test_a_checked_seller_paid_what_it_was_checked_for_passes():
    payer = ArlGuardedPayer(TwoRoutePayer(5_000), get=fake_get())
    assert payer.request("https://x/api", max_payment=5_000_000).success
    assert len(payer.last_decisions) == 2


def test_a_quote_that_names_no_seller_lets_the_payer_spend_nothing():
    """Security report 2026-12-27: with no seller to check, the full limit went to the payer."""

    class EmptyQuotePayer(SwappingPayer):
        def quote(self, url, *, method="GET", body=None):
            return Quote(())

    inner = EmptyQuotePayer(GOOD, None)
    assert ArlGuardedPayer(inner, get=fake_get()).request("https://x/api", max_payment=5_000_000).success
    assert inner.max_payment_seen == 0

