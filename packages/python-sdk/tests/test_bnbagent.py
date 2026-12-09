from dataclasses import dataclass

import pytest

from arl_protocol.bnbagent import ArlGuardedPayer, ArlPaymentRefused, check_provider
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
