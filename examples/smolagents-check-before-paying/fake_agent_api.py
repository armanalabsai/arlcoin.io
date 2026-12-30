"""An offline Agent API for the demo and the tests: the two reads the payment guard makes."""

from __future__ import annotations

import re
from typing import Any

from arl_protocol import ArlError

TRUSTED = "0x1111111111111111111111111111111111111111"
LOW_SCORE = "0x2222222222222222222222222222222222222222"
NO_RECORD = "0x3333333333333333333333333333333333333333"
TRUSTED_TOO = "0x4444444444444444444444444444444444444444"
USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
NOT_AN_ADDRESS = "not-an-address"

#: wallet → the agents it stands behind, as (agent id, verified score in basis points).
SELLERS: dict[str, list[tuple[str, int | None]]] = {
    TRUSTED: [("7", 9400)],
    LOW_SCORE: [("8", 4100)],
    TRUSTED_TOO: [("9", 8800)],
}


class FakeAgentAPI:
    """Answers ``GET /agents/by-wallet/{address}`` and ``GET /agents/{id}/score`` from a table.

    ``down=True`` makes every read fail, as an Agent API that cannot be reached would. ``get`` is
    the function the guard takes; ``calls`` lists the URLs it read."""

    def __init__(self, sellers: dict[str, list[tuple[str, int | None]]] | None = None, *,
                 down: bool = False) -> None:
        self.sellers = {wallet.lower(): agents for wallet, agents in (sellers or SELLERS).items()}
        self.down = down
        self.calls: list[str] = []

    def get(self, url: str) -> dict[str, Any]:
        self.calls.append(url)
        if self.down:
            raise ArlError("Agent API unavailable")
        path = url.split("/api/v1", 1)[-1]
        wallet = re.fullmatch(r"/agents/by-wallet/(0x[0-9a-fA-F]{40})", path)
        if wallet:
            agents = self.sellers.get(wallet.group(1).lower(), [])
            return {"agents": [{"agentId": agent_id} for agent_id, _ in agents]}
        score = re.fullmatch(r"/agents/([0-9]+)/score", path)
        if score:
            for agents in self.sellers.values():
                for agent_id, bps in agents:
                    if agent_id == score.group(1):
                        return {"agent_id": int(agent_id), "score_bps": bps}
        raise ArlError("not found")


def offer(pay_to: str, amount: str | None, *, network: str = "eip155:8453") -> dict[str, Any]:
    """One x402 v2 payment requirement for USDC on Base. ``amount=None`` leaves the amount out."""
    requirement: dict[str, Any] = {"scheme": "exact", "network": network, "asset": USDC_BASE,
                                   "payTo": pay_to, "maxTimeoutSeconds": 60}
    if amount is not None:
        requirement["amount"] = amount
    return requirement


def cart(*options: dict[str, Any]) -> dict[str, Any]:
    """An AP2 CartMandate whose payment request offers the given x402 options."""
    return {
        "contents": {
            "id": "cart_demo_1",
            "merchant_name": "Demo seller",
            "payment_request": {
                "method_data": [
                    {"supported_methods": "https://www.x402.org/",
                     "data": {"x402Version": 2, "accepts": list(options)}},
                ],
            },
        }
    }
