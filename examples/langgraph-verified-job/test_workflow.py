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
        **overrides,
    }


def approve(graph, config):
    paused = graph.invoke(initial_state(), config)
    assert paused["__interrupt__"][0].value["kind"] == "human_approval"
    return graph.invoke(Command(resume={"decision": "approve"}), config)


def test_approval_create_fund_approved_settles_in_order(tmp_path):
    client = FakeArlClient(statuses=["Open", "Open", "Approved", "Approved"])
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
    client = FakeArlClient(statuses=["Open", "Open", "pending", "pending", "Approved", "Approved"])
    with SqliteSaver.from_conn_string(str(tmp_path / "pending.sqlite")) as saver:
        result = approve(build_escrow_graph(client, saver, sleep_fn=lambda _: None), {"configurable": {"thread_id": "pending"}})
    assert result["retry_count"] == 3
    assert sum(call[0] == "complete" for call in client.calls) == 1


def test_restart_after_funding_checkpoint_never_funds_or_creates_twice(tmp_path):
    database = str(tmp_path / "restart-funded.sqlite")
    client = FakeArlClient(statuses=["Open", "Open", "Approved", "Approved"])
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
    client = FakeArlClient(statuses=["Open", "Open", "Approved", "Approved"])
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
    client = FakeArlClient(statuses=["Open", "Open", "Approved", "Approved"])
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
    client = FakeArlClient(statuses=["Open", "Open", "Approved", "Approved"])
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
    client = FakeArlClient(statuses=["Open", "Open", "Approved", "Approved"])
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
