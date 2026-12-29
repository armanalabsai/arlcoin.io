"""Offline workflow tests. Run with pytest or unittest discovery."""

from __future__ import annotations

from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.types import Command

from fake_client import FakeArlClient
from workflow import build_escrow_graph, build_verification_graph, resume_escrow


def initial_state(**overrides):
    return {
        "provider_agent_id": 42,
        "provider_address": "0x1111111111111111111111111111111111111111",
        "job_description": "Summarize three public reports",
        "budget": "1",
        "deadline_hours": 24,
        "max_attempts": 5,
        "poll_interval_seconds": 0,
        "retry_count": 0,
        # The validators' verdict on the handed-in work is what settles or refunds the job.
        "verification_request": {"request_id": "request-1", "signatures": []},
        **overrides,
    }


def approve(graph, config, **overrides):
    paused = graph.invoke(initial_state(**overrides), config)
    assert paused["__interrupt__"][0].value["kind"] == "human_approval"
    return graph.invoke(Command(resume={"decision": "approve"}), config)


def names(client):
    return [call[0] for call in client.calls]


def test_approval_create_fund_approved_settles_in_order(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Submitted", "Submitted"])
    with SqliteSaver.from_conn_string(str(tmp_path / "happy.sqlite")) as saver:
        result = approve(build_escrow_graph(client, saver), {"configurable": {"thread_id": "happy"}})
    names = [call[0] for call in client.calls]
    assert names.index("create_job") < names.index("set_budget") < names.index("fund") < names.index("complete")
    assert result["final_outcome"] == "settled"


def test_human_rejection_makes_no_create_or_fund_calls(tmp_path):
    client = FakeArlClient()
    with SqliteSaver.from_conn_string(str(tmp_path / "reject-approval.sqlite")) as saver:
        graph = build_escrow_graph(client, saver)
        config = {"configurable": {"thread_id": "reject-approval"}}
        graph.invoke(initial_state(), config)
        result = graph.invoke(Command(resume={"decision": "reject"}), config)
    assert result["final_outcome"] == "approval_rejected"
    assert client.create_calls == client.fund_calls == 0


def test_validator_rejection_takes_refund_path_without_settle(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Rejected"])
    with SqliteSaver.from_conn_string(str(tmp_path / "refund.sqlite")) as saver:
        result = approve(build_escrow_graph(client, saver), {"configurable": {"thread_id": "refund"}})
    names = [call[0] for call in client.calls]
    assert "complete" not in names
    assert result["final_outcome"] == "refunded"


def test_pending_verdict_retries_until_approved_then_settles_once(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Funded", "Funded", "Submitted", "Submitted"])
    with SqliteSaver.from_conn_string(str(tmp_path / "pending.sqlite")) as saver:
        result = approve(build_escrow_graph(client, saver, sleep_fn=lambda _: None), {"configurable": {"thread_id": "pending"}})
    assert result["retry_count"] == 3
    assert sum(call[0] == "complete" for call in client.calls) == 1


def test_restart_after_funding_checkpoint_never_funds_or_creates_twice(tmp_path):
    database = str(tmp_path / "restart-funded.sqlite")
    client = FakeArlClient(statuses=["Open", "Open", "Submitted", "Submitted"])
    config = {"configurable": {"thread_id": "restart-funded", "pause_after_funding": True}}
    with SqliteSaver.from_conn_string(database) as saver:
        graph = build_escrow_graph(client, saver)
        graph.invoke(initial_state(), config)
        paused = graph.invoke(Command(resume={"decision": "approve"}), config)
        assert paused["__interrupt__"][0].value == "Simulated process restart after funding"
    with SqliteSaver.from_conn_string(database) as saver:
        graph = build_escrow_graph(client, saver)
        result = graph.invoke(Command(resume="continue"), {"configurable": {"thread_id": "restart-funded"}})
    assert result["final_outcome"] == "settled"
    assert client.create_calls == 1
    assert client.fund_calls == 1


def test_restart_after_creation_before_funding_uses_checkpointed_job_id(tmp_path):
    database = str(tmp_path / "restart-created.sqlite")
    client = FakeArlClient(statuses=["Open", "Open", "Submitted", "Submitted"])
    config = {"configurable": {"thread_id": "restart-created", "pause_before_funding": True}}
    with SqliteSaver.from_conn_string(database) as saver:
        graph = build_escrow_graph(client, saver)
        graph.invoke(initial_state(), config)
        paused = graph.invoke(Command(resume={"decision": "approve"}), config)
        assert paused["__interrupt__"][0].value == "Simulated process restart before funding"
    with SqliteSaver.from_conn_string(database) as saver:
        graph = build_escrow_graph(client, saver)
        result = graph.invoke(Command(resume="continue"), {"configurable": {"thread_id": "restart-created"}})
    assert result["final_outcome"] == "settled"
    assert client.create_calls == client.fund_calls == 1


def test_restart_with_unknown_creation_routes_to_human_recovery(tmp_path):
    database = str(tmp_path / "restart-uncertain-create.sqlite")
    client = FakeArlClient(statuses=["Open", "Open", "Submitted", "Submitted"])
    config = {"configurable": {"thread_id": "restart-uncertain-create"}}
    with SqliteSaver.from_conn_string(database) as saver:
        graph = build_escrow_graph(client, saver, interrupt_before=["create_job"])
        graph.invoke(initial_state(), config)
        graph.invoke(Command(resume={"decision": "approve"}), config)
        checkpoint = graph.get_state(config)
        assert checkpoint.values["creation_started"] is True
        assert checkpoint.values["job_id"] is None
        assert checkpoint.values["budget"] == "1"
    with SqliteSaver.from_conn_string(database) as saver:
        graph = build_escrow_graph(client, saver)
        paused = resume_escrow(graph, config)
        assert paused["__interrupt__"][0].value["kind"] == "recover_creation"
        result = resume_escrow(graph, config, resume={"choice": "confirm_none_create"})
    assert result["final_outcome"] == "settled"
    assert client.create_calls == client.fund_calls == 1


def test_creation_gap_can_supply_existing_id_without_duplicate_create_or_fund(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Submitted", "Submitted"])
    state = initial_state(creation_started=True, creation_attempted=True, job_id=None, approval_decision="approve")
    with SqliteSaver.from_conn_string(str(tmp_path / "recover-id.sqlite")) as saver:
        graph = build_escrow_graph(client, saver)
        config = {"configurable": {"thread_id": "recover-id"}}
        paused = graph.invoke(state, config)
        assert paused["__interrupt__"][0].value["kind"] == "recover_creation"
        result = graph.invoke(Command(resume={"choice": "supply_job_id", "job_id": 701}), config)
    assert result["final_outcome"] == "settled"
    assert client.create_calls == 0
    assert client.fund_calls == 1


def test_creation_gap_confirm_none_creates_exactly_once(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Submitted", "Submitted"])
    state = initial_state(creation_started=True, creation_attempted=True, job_id=None, approval_decision="approve")
    with SqliteSaver.from_conn_string(str(tmp_path / "recover-create.sqlite")) as saver:
        graph = build_escrow_graph(client, saver)
        config = {"configurable": {"thread_id": "recover-create"}}
        graph.invoke(state, config)
        result = graph.invoke(Command(resume={"choice": "confirm_none_create"}), config)
    assert result["final_outcome"] == "settled"
    assert client.create_calls == client.fund_calls == 1


def test_creation_gap_abort_makes_no_write_calls(tmp_path):
    client = FakeArlClient()
    state = initial_state(creation_started=True, creation_attempted=True, job_id=None, approval_decision="approve")
    with SqliteSaver.from_conn_string(str(tmp_path / "recover-abort.sqlite")) as saver:
        graph = build_escrow_graph(client, saver)
        config = {"configurable": {"thread_id": "recover-abort"}}
        graph.invoke(state, config)
        result = graph.invoke(Command(resume={"choice": "abort"}), config)
    assert result["final_outcome"] == "recovery_aborted"
    assert client.create_calls == client.fund_calls == 0


def test_verification_only_checks_record_and_verdict_without_writes(tmp_path):
    client = FakeArlClient(verification_verdict="approved")
    with SqliteSaver.from_conn_string(str(tmp_path / "verification.sqlite")) as saver:
        graph = build_verification_graph(client, saver)
        result = graph.invoke(
            initial_state(verification_request={"request_id": "request-1", "signatures": []}),
            {"configurable": {"thread_id": "verification"}},
        )
    assert result["final_outcome"] == "approved"
    assert result["provider_record_summary"]["registered"] is True
    assert not any(call[0] in {"create_job", "set_budget", "fund", "complete", "reject", "claim_refund"} for call in client.calls)


def test_unreadable_provider_record_fails_before_funding(tmp_path):
    client = FakeArlClient(record=None)
    client.record = None
    with SqliteSaver.from_conn_string(str(tmp_path / "no-record.sqlite")) as saver:
        graph = build_escrow_graph(client, saver)
        result = graph.invoke(initial_state(), {"configurable": {"thread_id": "no-record"}})
    assert result["final_outcome"] == "record_unreadable"
    assert "Unable to read provider record" in result["error"]
    assert client.create_calls == client.fund_calls == 0


# Security report 2026-12-27: the graph knew a status "Approved" that the chain never gives, so
# the tests passed while a live run could only wait on handed-in work and then refund it.


def test_handed_in_work_settles_on_the_validators_approval(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Submitted", "Submitted"])
    with SqliteSaver.from_conn_string(str(tmp_path / "submitted-ok.sqlite")) as saver:
        result = approve(build_escrow_graph(client, saver), {"configurable": {"thread_id": "s-ok"}})
    assert "read_verification_verdict" in names(client)
    assert names(client).count("complete") == 1
    assert "reject" not in names(client) and "claim_refund" not in names(client)
    assert result["final_outcome"] == "settled"


def test_handed_in_work_is_rejected_only_on_the_validators_rejection(tmp_path):
    client = FakeArlClient(
        statuses=["Open", "Open", "Submitted", "Submitted"], verification_verdict="rejected"
    )
    with SqliteSaver.from_conn_string(str(tmp_path / "submitted-no.sqlite")) as saver:
        result = approve(build_escrow_graph(client, saver), {"configurable": {"thread_id": "s-no"}})
    assert names(client).count("reject") == 1
    assert "complete" not in names(client)
    assert result["final_outcome"] == "refunded"


def test_handed_in_work_is_never_refunded_because_the_deadline_passed(tmp_path):
    client = FakeArlClient(
        statuses=["Open", "Open", "Submitted"], verification_verdict="pending"
    )
    with SqliteSaver.from_conn_string(str(tmp_path / "submitted-late.sqlite")) as saver:
        graph = build_escrow_graph(client, saver, sleep_fn=lambda _: None, clock_fn=lambda: 10.0)
        result = approve(graph, {"configurable": {"thread_id": "s-late"}}, deadline_at=1.0)
    assert not {"reject", "claim_refund", "complete"} & set(names(client))
    assert result["final_outcome"] == "verdict_timeout"


def test_a_funded_job_with_no_work_is_refunded_after_the_deadline(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Funded", "Funded"])
    with SqliteSaver.from_conn_string(str(tmp_path / "no-work.sqlite")) as saver:
        graph = build_escrow_graph(client, saver, sleep_fn=lambda _: None, clock_fn=lambda: 10.0)
        result = approve(graph, {"configurable": {"thread_id": "no-work"}}, deadline_at=1.0)
    assert names(client).count("claim_refund") == 1
    assert "reject" not in names(client)
    assert result["final_outcome"] == "refunded"


def test_without_a_verification_request_the_evaluator_is_asked(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Submitted", "Submitted", "Submitted"])
    state = initial_state()
    del state["verification_request"]
    with SqliteSaver.from_conn_string(str(tmp_path / "ask.sqlite")) as saver:
        graph = build_escrow_graph(client, saver)
        config = {"configurable": {"thread_id": "ask"}}
        graph.invoke(state, config)
        paused = graph.invoke(Command(resume={"decision": "approve"}), config)
        ask = paused["__interrupt__"][0].value
        assert ask["kind"] == "evaluate_submission" and ask["job_id"] == 701
        assert "complete" not in names(client)
        result = graph.invoke(Command(resume={"decision": "approve"}), config)
    assert names(client).count("complete") == 1
    assert result["final_outcome"] == "settled"


def test_a_job_already_refunded_on_chain_is_not_claimed_again(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Expired"])
    with SqliteSaver.from_conn_string(str(tmp_path / "expired.sqlite")) as saver:
        result = approve(build_escrow_graph(client, saver), {"configurable": {"thread_id": "exp"}})
    assert "claim_refund" not in names(client) and "reject" not in names(client)
    assert result["final_outcome"] == "refunded"


def test_a_status_the_chain_never_gives_settles_nothing(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Approved"])
    with SqliteSaver.from_conn_string(str(tmp_path / "made-up.sqlite")) as saver:
        result = approve(build_escrow_graph(client, saver), {"configurable": {"thread_id": "mu"}})
    assert "complete" not in names(client)
    assert result["final_outcome"] == "verdict_timeout"
