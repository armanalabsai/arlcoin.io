"""Checkpointed escrow and verification-only LangGraph workflows."""

from __future__ import annotations

import time
from typing import Any, Callable, Literal, TypedDict

from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import BaseCheckpointSaver
from langgraph.graph import END, START, StateGraph
from langgraph.types import Command, interrupt

from client import ArlClient


class JobState(TypedDict, total=False):
    provider_agent_id: int
    provider_address: str
    job_description: str
    budget: str
    deadline_hours: float
    deadline_at: float
    provider_record_summary: dict[str, Any]
    approval_decision: str
    run_id: str
    creation_started: bool
    creation_attempted: bool
    job_id: int | None
    funding_status: str
    verdict: str
    retry_count: int
    max_attempts: int
    final_outcome: str
    error: str | None
    poll_interval_seconds: float
    verification_request: dict[str, Any]
    verdict_result: dict[str, Any]


def _summary(record: dict[str, Any]) -> dict[str, Any]:
    return {
        "registered": record.get("registered"),
        "owner": record.get("owner"),
        "block": record.get("block"),
        "score_bps": record.get("score_bps"),
        "outcome_count": len(record.get("outcomes", [])),
        "outcomes": record.get("outcomes", [])[-5:],
    }


def build_escrow_graph(
    client: ArlClient,
    checkpointer: BaseCheckpointSaver,
    *,
    sleep_fn: Callable[[float], None] = time.sleep,
    clock_fn: Callable[[], float] = time.time,
    interrupt_before: list[str] | None = None,
) -> Any:
    """Build the durable escrow graph. Each SDK side effect has its own node boundary."""

    def read_provider_record(state: JobState) -> dict[str, Any]:
        try:
            record = client.read_provider_record(state["provider_agent_id"])
            return {"provider_record_summary": _summary(record), "error": None}
        except Exception as exc:
            return {
                "error": f"Unable to read provider record: {exc}",
                "final_outcome": "record_unreadable",
            }

    def approval_gate(state: JobState) -> dict[str, Any]:
        if state.get("approval_decision"):
            return {"approval_decision": state["approval_decision"]}
        decision = interrupt(
            {
                "kind": "human_approval",
                "provider_record": state.get("provider_record_summary"),
                "provider_address": state.get("provider_address"),
                "budget": state.get("budget"),
                "job_description": state.get("job_description"),
                "choices": ["approve", "reject"],
            }
        )
        approved = decision.get("decision") if isinstance(decision, dict) else decision
        return {"approval_decision": str(approved).lower()}

    def record_creation_intent(state: JobState) -> dict[str, Any]:
        if state.get("creation_started") and state.get("job_id") is None:
            return {}
        return {
            "run_id": state.get("run_id") or f"arl-{time.time_ns()}",
            "creation_started": True,
            "creation_attempted": False,
            "job_id": None,
            "deadline_at": state.get("deadline_at") or clock_fn() + state["deadline_hours"] * 3600,
            "funding_status": "not_funded",
        }

    def recover_creation(state: JobState) -> dict[str, Any]:
        answer = interrupt(
            {
                "kind": "recover_creation",
                "run_id": state.get("run_id"),
                "provider_address": state["provider_address"],
                "job_description": state["job_description"],
                "budget": state["budget"],
                "deadline_hours": state["deadline_hours"],
                "choices": ["supply_job_id", "confirm_none_create", "abort"],
            }
        )
        if not isinstance(answer, dict):
            return {
                "error": "Creation recovery requires a structured decision.",
                "final_outcome": "recovery_aborted",
            }
        choice = answer.get("choice")
        if choice == "supply_job_id":
            job_id = answer.get("job_id")
            if not isinstance(job_id, int) or job_id < 1:
                return {
                    "error": "A positive existing job id is required.",
                    "final_outcome": "recovery_aborted",
                }
            return {"job_id": job_id, "creation_started": True, "creation_attempted": True, "error": None}
        if choice == "confirm_none_create":
            return {"job_id": None, "creation_started": False, "creation_attempted": False, "error": None}
        return {
            "error": "Job creation recovery was aborted by a human.",
            "final_outcome": "recovery_aborted",
        }

    def create_job(state: JobState) -> dict[str, Any]:
        if state.get("job_id") is not None:
            return {}
        job_id = client.create_job(
            state["provider_address"], state["deadline_hours"], state["job_description"]
        )
        return {"job_id": job_id, "creation_attempted": True, "error": None}

    def set_budget(state: JobState) -> dict[str, Any]:
        job_id = state.get("job_id")
        if job_id is None:
            return {
                "error": "Cannot set a budget without a checkpointed job id.",
                "final_outcome": "funding_blocked",
            }
        status = client.get_job_status(job_id)
        if status == "Open":
            client.set_budget(job_id, state["budget"])
        return {}

    def fund_job(state: JobState, config: RunnableConfig) -> dict[str, Any]:
        job_id = state.get("job_id")
        if job_id is None:
            return {
                "error": "Cannot fund without a checkpointed job id.",
                "final_outcome": "funding_blocked",
            }
        if state.get("funding_status") in {"funded", "funded_or_later"}:
            return {"funding_status": "funded_or_later"}
        if config.get("configurable", {}).get("pause_before_funding"):
            interrupt("Simulated process restart before funding")
        status = client.get_job_status(job_id)
        if status in {"Funded", "Submitted", "Completed", "Rejected", "Expired"}:
            return {"funding_status": "funded_or_later"}
        if status != "Open":
            return {
                "error": f"Job {job_id} has unexpected status {status!r}; funding stopped.",
                "final_outcome": "funding_blocked",
            }
        # The agreed budget goes with the call: a budget changed on chain is not funded.
        client.fund(job_id, state["budget"])
        return {"funding_status": "funded"}

    def after_funding(state: JobState, config: RunnableConfig) -> dict[str, Any]:
        if config.get("configurable", {}).get("pause_after_funding"):
            interrupt("Simulated process restart after funding")
        return {}

    def evaluate_submission(state: JobState) -> tuple[str, dict[str, Any]]:
        """The decision on handed-in work: the validators' verdict, or the evaluator's own."""
        request = state.get("verification_request")
        if request:
            result = client.read_verification_verdict(request)
            outcome = result.get("outcome")
            decided = outcome if outcome in {"approved", "rejected"} else "pending"
            return decided, {"verdict_result": result}
        decision = interrupt(
            {
                "kind": "evaluate_submission",
                "job_id": state["job_id"],
                "job_description": state.get("job_description"),
                "choices": ["approve", "reject"],
            }
        )
        answer = decision.get("decision") if isinstance(decision, dict) else decision
        answer = str(answer).lower()
        return {"approve": "approved", "reject": "rejected"}.get(answer, "pending"), {}

    def wait_for_verdict(state: JobState) -> dict[str, Any]:
        attempts = state.get("max_attempts", 5)
        retries = state.get("retry_count", 0) + 1
        # The statuses the escrow gives. A job with work handed in stays "Submitted" until its
        # evaluator, this wallet by default, completes or rejects it: the chain decides nothing.
        status = client.get_job_status(state["job_id"])
        verdict = {
            "Completed": "approved",
            "Rejected": "rejected",
            "Expired": "expired",
            "Submitted": "pending",
            "Funded": "pending",
        }.get(status, "unknown")
        extra: dict[str, Any] = {}
        if status == "Submitted":
            verdict, extra = evaluate_submission(state)
        elif verdict == "pending" and clock_fn() >= state.get("deadline_at", float("inf")):
            # Only a job with no work handed in runs out: handed-in work waits for its verdict.
            verdict = "expired"
        if verdict == "pending" and retries < attempts:
            sleep_fn(state.get("poll_interval_seconds", 2.0))
        return {"verdict": verdict, "retry_count": retries, **extra}

    def settle(state: JobState) -> dict[str, Any]:
        if client.get_job_status(state["job_id"]) != "Completed":
            client.complete(state["job_id"])
        return {"final_outcome": "settled"}

    def refund(state: JobState) -> dict[str, Any]:
        status = client.get_job_status(state["job_id"])
        if status == "Submitted":
            # Work handed in after the last look is not rejected without a verdict on it.
            if state.get("verdict") != "rejected":
                return {"final_outcome": "verdict_timeout"}
            client.reject(state["job_id"])
        elif status == "Funded":
            client.claim_refund(state["job_id"])
        # "Rejected" and "Expired" are already refunded on chain.
        return {"final_outcome": "refunded"}

    def timeout(state: JobState) -> dict[str, Any]:
        return {"final_outcome": "verdict_timeout"}

    def route_after_record(state: JobState) -> Literal["approval_gate", "record_failure"]:
        return "record_failure" if state.get("error") else "approval_gate"

    def record_failure(state: JobState) -> dict[str, Any]:
        return {}

    def route_approval(state: JobState) -> Literal["record_creation_intent", "approval_rejected"]:
        return "record_creation_intent" if state.get("approval_decision") == "approve" else "approval_rejected"

    def approval_rejected(state: JobState) -> dict[str, Any]:
        return {"final_outcome": "approval_rejected"}

    def route_creation(state: JobState) -> Literal["recover_creation", "create_job"]:
        if state.get("creation_started") and state.get("job_id") is None and state.get("creation_attempted"):
            return "recover_creation"
        return "create_job"

    def route_recovery(state: JobState) -> Literal["create_job", "fund_job", "recovery_end"]:
        if state.get("final_outcome") or state.get("error"):
            return "recovery_end"
        return "fund_job" if state.get("job_id") is not None else "create_job"

    def route_status(state: JobState) -> Literal["settle", "refund", "timeout"]:
        if state.get("verdict") == "approved":
            return "settle"
        if state.get("verdict") in {"rejected", "expired"}:
            return "refund"
        if state.get("verdict") == "unknown":
            return "timeout"
        if state.get("retry_count", 0) >= state.get("max_attempts", 5):
            return "timeout"
        return "wait_for_verdict"

    graph = StateGraph(JobState)
    graph.add_node("read_provider_record", read_provider_record)
    graph.add_node("approval_gate", approval_gate)
    graph.add_node("record_creation_intent", record_creation_intent)
    graph.add_node("recover_creation", recover_creation)
    graph.add_node("create_job", create_job)
    graph.add_node("set_budget", set_budget)
    graph.add_node("fund_job", fund_job)
    graph.add_node("after_funding", after_funding)
    graph.add_node("wait_for_verdict", wait_for_verdict)
    graph.add_node("settle", settle)
    graph.add_node("refund", refund)
    graph.add_node("timeout", timeout)
    graph.add_node("record_failure", record_failure)
    graph.add_node("approval_rejected", approval_rejected)
    graph.add_node("recovery_end", record_failure)
    graph.add_edge(START, "read_provider_record")
    graph.add_conditional_edges(
        "read_provider_record",
        route_after_record,
        {"approval_gate": "approval_gate", "record_failure": "record_failure"},
    )
    graph.add_edge("record_failure", END)
    graph.add_conditional_edges(
        "approval_gate",
        route_approval,
        {
            "record_creation_intent": "record_creation_intent",
            "approval_rejected": "approval_rejected",
        },
    )
    graph.add_edge("approval_rejected", END)
    graph.add_conditional_edges(
        "record_creation_intent",
        route_creation,
        {"recover_creation": "recover_creation", "create_job": "create_job"},
    )
    graph.add_conditional_edges(
        "recover_creation",
        route_recovery,
        {
            "create_job": "create_job",
            "fund_job": "set_budget",
            "recovery_end": "recovery_end",
        },
    )
    graph.add_edge("recovery_end", END)
    graph.add_edge("create_job", "set_budget")
    graph.add_edge("set_budget", "fund_job")
    graph.add_edge("fund_job", "after_funding")
    graph.add_edge("after_funding", "wait_for_verdict")
    graph.add_conditional_edges(
        "wait_for_verdict",
        route_status,
        {
            "settle": "settle",
            "refund": "refund",
            "timeout": "timeout",
            "wait_for_verdict": "wait_for_verdict",
        },
    )
    graph.add_edge("settle", END)
    graph.add_edge("refund", END)
    graph.add_edge("timeout", END)
    return graph.compile(checkpointer=checkpointer, interrupt_before=interrupt_before or [])


def resume_escrow(
    graph: Any, config: RunnableConfig, *, resume: Any = None
) -> dict[str, Any]:
    """Resume a checkpoint, routing an unresolved create node to human recovery first."""
    snapshot = graph.get_state(config)
    state = snapshot.values
    if (
        state.get("creation_started")
        and state.get("job_id") is None
        and "create_job" in snapshot.next
    ):
        graph.update_state(
            config,
            {"creation_attempted": True},
            as_node="record_creation_intent",
        )
        return graph.invoke(None, config)
    if resume is not None:
        return graph.invoke(Command(resume=resume), config)
    return graph.invoke(None, config)


def build_verification_graph(client: ArlClient, checkpointer: BaseCheckpointSaver) -> Any:
    """A read-only graph for users who want proof before opening an escrow."""

    def verify(state: JobState) -> dict[str, Any]:
        try:
            record = client.read_provider_record(state["provider_agent_id"])
            verdict = client.read_verification_verdict(state["verification_request"])
            return {"provider_record_summary": _summary(record), "verdict_result": verdict, "verdict": verdict["outcome"], "final_outcome": verdict["outcome"]}
        except Exception as exc:
            return {
                "error": f"Verification failed: {exc}",
                "final_outcome": "verification_failed",
            }

    graph = StateGraph(JobState)
    graph.add_node("verify", verify)
    graph.add_edge(START, "verify")
    graph.add_edge("verify", END)
    return graph.compile(checkpointer=checkpointer)
