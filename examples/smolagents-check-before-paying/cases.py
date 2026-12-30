"""The cases the demo prints and the tests run: each is a pay-tool input and an Agent API."""

from __future__ import annotations

from typing import Any, NamedTuple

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


class Case(NamedTuple):
    name: str
    state: dict[str, Any]
    api: FakeAgentAPI
    outcome: str


def cases() -> list[Case]:
    """Fresh inputs and a fresh fake API for every case. Amounts are USDC atomic units (6 decimals)."""
    return [
        Case("seller with a passing verified score, 5 USDC",
             {"offer": offer(TRUSTED, "5000000")}, FakeAgentAPI(), "paid"),
        Case("seller with a low verified score, 1 USDC",
             {"offer": offer(LOW_SCORE, "1000000")}, FakeAgentAPI(), "refused"),
        Case("seller with no ARL record, 0.01 USDC (at the small limit)",
             {"offer": offer(NO_RECORD, "10000")}, FakeAgentAPI(), "paid"),
        Case("seller with no ARL record, 0.010001 USDC (over the small limit)",
             {"offer": offer(NO_RECORD, "10001")}, FakeAgentAPI(), "refused"),
        Case("Agent API cannot be read, 0.000001 USDC",
             {"offer": offer(TRUSTED, "1")}, FakeAgentAPI(down=True), "refused"),
        Case("offer that names no amount",
             {"offer": offer(TRUSTED, None)}, FakeAgentAPI(), "refused"),
        Case("payTo that is not an address on Base",
             {"offer": offer(NOT_AN_ADDRESS, "1")}, FakeAgentAPI(), "refused"),
        Case("cart where both payment options pass",
             {"cart": cart(offer(TRUSTED, "2500000"), offer(TRUSTED_TOO, "2500000"))},
             FakeAgentAPI(), "paid"),
        Case("cart with an option that names no amount",
             {"cart": cart(offer(TRUSTED, "2500000"), offer(TRUSTED_TOO, None))},
             FakeAgentAPI(), "refused"),
        Case("cart where one option fails",
             {"cart": cart(offer(TRUSTED, "2500000"), offer(LOW_SCORE, "2500000"))},
             FakeAgentAPI(), "refused"),
    ]


def demo_cases() -> list[Case]:
    """One paid case and one refused case, as the offline demo prints them."""
    all_cases = cases()
    paid = next(case for case in all_cases if case.outcome == "paid")
    refused = next(case for case in all_cases if case.outcome == "refused")
    return [paid, refused]
