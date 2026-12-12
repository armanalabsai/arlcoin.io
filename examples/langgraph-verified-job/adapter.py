"""Production adapter for the public arl_protocol Python SDK API."""

from __future__ import annotations

import os
from typing import Any

from arl_protocol import Arl, agent_passport, check_verdict


class SdkArlClient:
    """Wrap Arl writes and the SDK's Agent API helpers behind the graph protocol."""

    def __init__(self, *, token: str = "ARL", rpc_url: str | None = None) -> None:
        self.arl = Arl(
            private_key=os.environ["ARL_WALLET_KEY"],
            token=token,
            rpc_url=rpc_url or os.environ.get("ARL_RPC_URL", "https://mainnet.base.org"),
        )

    def read_provider_record(self, agent_id: int) -> dict[str, Any]:
        return agent_passport(agent_id)

    def create_job(self, provider: str, hours: float, description: str) -> int:
        return self.arl.create_job(provider=provider, hours=hours, description=description)

    def set_budget(self, job_id: int, amount: str) -> None:
        self.arl.set_budget(job_id, amount)

    def fund(self, job_id: int) -> None:
        self.arl.fund(job_id)

    def get_job_status(self, job_id: int) -> str:
        return self.arl.get_job(job_id).status

    def read_verification_verdict(self, request: dict[str, Any]) -> dict[str, Any]:
        verdict = check_verdict(
            request["signatures"],
            request_id=request["request_id"],
            spec_hash=request["spec_hash"],
            deliverable=request["deliverable"],
            threshold=request.get("threshold"),
            min_stake=request.get("min_stake"),
            token=request.get("token", "ARL"),
        )
        return {"outcome": verdict.outcome, "approvals": verdict.approvals, "rejections": verdict.rejections, "block": verdict.block}

    def complete(self, job_id: int) -> None:
        self.arl.complete(job_id, "validator-approved")

    def reject(self, job_id: int) -> None:
        self.arl.reject(job_id, "validator-rejected")

    def claim_refund(self, job_id: int) -> None:
        self.arl.claim_refund(job_id)
