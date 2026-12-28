# Checkpointed ARL jobs with LangGraph

This example demonstrates a durable escrow workflow and a read-only verification flow. It uses
LangGraph interrupts for buyer approval and for recovering an uncertain job creation. The normal
demo is offline and uses a fake ARL client.

## Escrow workflow

```text
read provider record → human approval → record creation intent → create job → set budget
→ fund job → wait for verdict ─┬→ settle
                               ├→ refund
                               └→ bounded timeout
```

The escrow decides nothing on its own: a job with work handed in stays `Submitted` until its
evaluator, the buyer's wallet in this example, completes or rejects it. So when the graph sees
`Submitted` it gets a decision first. With a `verification_request` in the state it reads the
validators' verdict (`check_verdict`): approved completes the job, rejected rejects it, undecided
keeps waiting. Without one it pauses at an `evaluate_submission` interrupt and asks the operator.
Handed-in work is never refunded because the deadline passed; only a funded job with no work
handed in is.

Each node writes checkpointed JSON state. A known job is read before funding; `Open` jobs may be
funded, while `Funded`, `Submitted`, `Completed`, `Rejected` and `Expired` jobs are never funded
again. Approval rejection ends before job creation. If a previous attempt leaves
`creation_started=true` and no job id, the graph pauses at `recover_creation` and asks the operator
to supply the existing id, confirm that no job was created, or abort.

On a process restart, call `resume_escrow(graph, config)` instead of invoking the graph directly
with `None`. It examines the saved next node and routes an unresolved create to the recovery
interrupt before resuming any create call.

The Python SDK has no creation idempotency key or lookup-by-key. A crash after the create
transaction lands but before its job id is checkpointed therefore needs that manual recovery
decision. The workflow guarantees that it does not fund twice after the job id is checkpointed and
does not silently create a replacement when the caller starts recovery with an uncertain creation.
It does not claim fully automatic create-once behavior across that narrow crash gap.

The verification-only graph reads the provider passport through the Agent API and checks supplied
validator signatures with the SDK's `check_verdict` helper. It never opens or funds a job.

## Install

Python 3.11 or newer is recommended. From the repository root:

```sh
python -m pip install -r examples/langgraph-verified-job/requirements.txt
```

The example pins `langgraph==1.3.2`, `langgraph-checkpoint-sqlite==3.2.0` and
`arl-protocol==0.7.6`, with `pytest==9.0.3` for its test command.

## Run the offline demo

From the repository root:

```sh
python examples/langgraph-verified-job/demo.py
```

The script creates a temporary SQLite checkpoint database, uses no key, network, RPC, or real
sleep, resumes after human approval, and prints the workflow transitions and final outcome.

## Run the tests

```sh
python -m pytest examples/langgraph-verified-job/test_workflow.py -q
```

Tests use the fake client, which gives only the statuses the escrow gives, and temporary SQLite
files. They cover approval, settlement and rejection on the validators' verdict, the evaluator
interrupt, refunds, pending verdicts, recovery choices, read-only verification, unreadable records,
and restarts after creation and after funding.

## Opt-in live adapter

Live use is deliberately not the default. Install the pinned dependencies, set `ARL_WALLET_KEY`
and optionally `ARL_RPC_URL` in the process environment, and construct `SdkArlClient`. The adapter
uses the Python SDK's `Arl` methods and `agent_passport` / `check_verdict` Agent API helpers; the
graph module itself does not import the SDK. Live writes use the configured wallet and the SDK's
default Base Mainnet escrow unless a different RPC is provided. Do not put a key in source files,
tests, command history, or this README.
