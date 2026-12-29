# Check before paying with the OpenAI Agents SDK

Before an agent pays a seller, this agent reads the seller's verified ARL record and decides pay or
do not pay, with the reason and a link to the public proof. It uses the Python SDK's payment guard:
`check_payee` for a single x402 offer and `check_ap2_cart` for an AP2 cart with several payment
options. The demo and the tests are offline and use a fake Agent API.

## Agent

```text
x402 offer or AP2 cart → pay tool input guardrail ─┬→ pay      (stub: records what it would pay)
                                                   └→ refuse
```

The agent has one function tool, `pay`. A `@tool_input_guardrail` runs the ARL payment guard
before that tool does anything. The SDK skips the tool body on a refusal, so a refused payee never
reaches the pay stub. An approved payee reaches the stub, and the tool's answer carries the proof
link from the decision. Nothing signs or sends a payment, and no key is needed. In your own agent,
replace the stub with your x402 client's payment.

| The guard reads                                   | Decision                                  |
| ------------------------------------------------- | ----------------------------------------- |
| a verified score at or above `min_score_bps`      | pay, with the proof link                  |
| a verified score below `min_score_bps`            | do not pay, with the proof link           |
| no ARL record, or no finished verified job yet    | pay only up to `max_unknown_amount`       |
| a lookup that failed (error, timeout, bad answer) | do not pay at any amount; `lookup_failed` |
| an offer or cart option that names no amount      | do not pay, and nothing is looked up      |
| a `payTo` that is not an address on Base          | do not pay, and nothing is looked up      |
| a cart where any option fails                     | do not pay: the payer may pick any option |

The guard's defaults are `min_score_bps=7000` and `max_unknown_amount=10000` (0.01 of a 6-decimal
token such as USDC), with one 10-second limit for the whole lookup. Pass other values on the
`PaymentRuntime` (`guard_options`), which hands them to the guard as they are.

A single offer may name `amount` (x402 v2) or `maxAmountRequired` (x402 v1). The agent reads it
the way the guard reads a cart option: plain decimal digits only, the larger of the two when both
are named, and refused when neither is.

## Install

Python 3.11 or newer is recommended. The payment guard's rules for failed lookups, for offers
without an amount, and for a `payTo` that is not an address are in this repository's Python SDK,
so install that first. From the repository root:

```sh
python -m pip install ./packages/python-sdk
python -m pip install -r examples/openai-agents-check-before-paying/requirements.txt
```

The example pins `openai-agents==0.30.0`, with `pytest==9.0.3` for its test command. Tools are
declared with `@function_tool` and the payment check with `@tool_input_guardrail`, as in the
OpenAI Agents SDK 0.30 documentation for function tools and tool guardrails.

## Run the offline demo

From the repository root:

```sh
python examples/openai-agents-check-before-paying/demo.py
```

The script uses no key, network or RPC. For each case it prints the decision, the reason, the
proof link when the seller has a record, and what the pay stub would have paid.

## Run the tests

```sh
python -m pytest examples/openai-agents-check-before-paying -q
```

Tests use the fake Agent API and call the pay tool through the same pipeline the OpenAI Agents
SDK uses: the tool input guardrail, then `FunctionTool.on_invoke_tool`. They cover a seller whose
verified score passes, a low score, a seller with no record under and over the small limit, a
failed lookup at any amount (with `decision.lookup_failed` set), an offer and a cart option that
name no amount, a `payTo` that is not an address on Base, a cart where every option passes, a cart
where one option fails, a cart that offers one payee twice, and that the pay stub is never reached
after a refusal.

## Against the live Agent API

Build the agent and pass a `PaymentRuntime` without a `get` function; the guard then reads the
public Agent API at `https://arlcoin.io/api/v1`. It only reads, so it needs no key and no wallet.
A live model run needs `OPENAI_API_KEY` in the environment:

```python
from agents import Runner
from agent import PaymentRuntime, build_agent

agent = build_agent()
runtime = PaymentRuntime(guard_options={"min_score_bps": 8000})
result = Runner.run_sync(agent, "Pay this x402 offer if ARL approves it.", context=runtime)
print(result.final_output)
```

Paying stays with your own x402 client, after the pay tool reports `"outcome": "paid"`. Do not put
a key in source files, tests, command history, or this README.
