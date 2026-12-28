"""Deterministic fake client shared by the offline demo and graph tests."""

from __future__ import annotations

from collections import deque
from typing import Any


class FakeArlClient:
    def __init__(
        self,
        *,
        record: dict[str, Any] | None = None,
        statuses: list[str] | None = None,
        verification_verdict: str = "approved",
    ) -> None:
        self.record = record if record is not None else {
            "registered": True,
            "owner": "0x1111111111111111111111111111111111111111",
            "block": "123456",
            "outcomes": [{"job": "ARL:4", "outcome": "completed"}],
            "score_bps": 9100,
        }
        self.statuses = deque(statuses or ["Open", "Open", "Submitted", "Submitted"])
        self.verification_verdict = verification_verdict
        self.calls: list[tuple[Any, ...]] = []
        self.job_statuses: dict[int, str] = {}
        self.next_job_id = 701
        self.create_calls = 0
        self.fund_calls = 0

    def read_provider_record(self, agent_id: int) -> dict[str, Any]:
        self.calls.append(("read_provider_record", agent_id))
        if self.record is None:
            raise RuntimeError("Agent API record is unavailable")
        return self.record

    def create_job(self, provider: str, hours: float, description: str) -> int:
        self.calls.append(("create_job", provider, hours, description))
        self.create_calls += 1
        job_id = self.next_job_id
        self.next_job_id += 1
        self.job_statuses[job_id] = "Open"
        return job_id

    def set_budget(self, job_id: int, amount: str) -> None:
        self.calls.append(("set_budget", job_id, amount))

    def fund(self, job_id: int, budget: str = "") -> None:
        self.calls.append(("fund", job_id))
        self.fund_calls += 1
        self.job_statuses[job_id] = "Funded"

    def get_job_status(self, job_id: int) -> str:
        self.calls.append(("get_job_status", job_id))
        if self.statuses:
            status = self.statuses.popleft()
            self.job_statuses[job_id] = status
        return self.job_statuses.get(job_id, "Open")

    def read_verification_verdict(self, request: dict[str, Any]) -> dict[str, Any]:
        self.calls.append(("read_verification_verdict", request["request_id"]))
        return {"outcome": self.verification_verdict, "approvals": [], "rejections": [], "block": 123456}

    def complete(self, job_id: int) -> None:
        self.calls.append(("complete", job_id))
        self.job_statuses[job_id] = "Completed"

    def reject(self, job_id: int) -> None:
        self.calls.append(("reject", job_id))
        self.job_statuses[job_id] = "Rejected"

    def claim_refund(self, job_id: int) -> None:
        self.calls.append(("claim_refund", job_id))
        self.job_statuses[job_id] = "Expired"
