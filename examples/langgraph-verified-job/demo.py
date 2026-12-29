"""Run the escrow workflow offline with the deterministic fake client."""

from __future__ import annotations

import os
import tempfile

from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.types import Command

from fake_client import FakeArlClient
from workflow import build_escrow_graph


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="arl-langgraph-") as directory:
        database = os.path.join(directory, "checkpoints.sqlite")
        client = FakeArlClient(statuses=["Open", "Open", "Submitted", "Submitted"])
        with SqliteSaver.from_conn_string(database) as saver:
            graph = build_escrow_graph(client, saver)
            config = {"configurable": {"thread_id": "offline-demo"}}
            state = {
                "provider_agent_id": 42,
                "provider_address": "0x1111111111111111111111111111111111111111",
                "job_description": "Summarize three public reports",
                "budget": "1",
                "deadline_hours": 24,
                "max_attempts": 5,
                "poll_interval_seconds": 0,
                "retry_count": 0,
                # The validators' verdict on the handed-in work decides settle or refund.
                "verification_request": {"request_id": "request-1", "signatures": []},
            }
            for update in graph.stream(state, config, stream_mode="updates"):
                for node in update:
                    print("interrupt: human approval" if node == "__interrupt__" else f"node: {node}")
            for update in graph.stream(
                Command(resume={"decision": "approve"}), config, stream_mode="updates"
            ):
                for node in update:
                    print(f"node: {node}")
            result = graph.get_state(config).values
            print(f"final outcome: {result['final_outcome']}")


if __name__ == "__main__":
    main()
