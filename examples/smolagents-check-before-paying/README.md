# Check before paying with smolagents

Before a buyer agent pays a seller, this agent reads the seller's verified ARL record and decides
pay or do not pay, with the reason and a link to the public proof. It uses the Python SDK's
payment guard: `check_payee` for a single x402 offer and `check_ap2_cart` for an AP2 cart with
several payment options. The demo and the tests are offline and use a fake Agent API.

## Agent

```text
x402 offer or AP2 cart → buyer agent → pay tool ─┬→ guard approves → pay stub
                                                 └→ guard refuses  → stub is never reached
```

The agent is one smolagents `ToolCallingAgent` with one tool, `pay`. The tool runs the ARL payment
guard in plain Python before it does anything else, so the check happens whatever the model
decides. A refused payee never reaches the pay stub. An approved payee reaches the stub, and the
tool's answer carries the decision, the reason and the proof link. Nothing signs or sends a
payment, and no key is needed. In your own agent, replace the stub with your x402 client's
payment.

| The guard reads                                   | Decision                                  |
| ------------------------------------------------- | ----------------------------------------- |
| a verified score at or above `min_score_bps`      | pay, with the proof link                  |
| a verified score below `min_score_bps`            | do not pay, with the proof link           |
| no ARL record, or no finished verified job yet    | pay only up to `max_unknown_amount`       |
| a lookup that failed (error, timeout, bad answer) | do not pay at any amount; `lookup_failed` |
| an offer or cart option that names no amount      | do not pay, and nothing is looked up      |
| a `payTo` that is not an address on Base          | do not pay, and nothing is looked up      |
| a cart where any option fails                     | do not pay: the payer may pick any option |

The guard does not check the seller's identity beyond the wallet on the offer, the token balance,
whether the work was delivered, or any spending policy other than the score threshold and the
small unknown-seller limit. It does not sign a transaction and it does not hold a wallet key.

The guard's defaults are `min_score_bps=7000` and `max_unknown_amount=10000` (0.01 of a 6-decimal
token such as USDC), with one 10-second limit for the whole lookup. Pass other values on the
`PaymentRuntime` (`guard_options`), which hands them to the guard as they are.

A single offer may name `amount` (x402 v2) or `maxAmountRequired` (x402 v1). The tool reads it
the way the guard reads a cart option: plain decimal digits only, the larger of the two when both
are named, and refused when neither is.

## Install

Python 3.11 or newer is recommended. The payment guard's rules for failed lookups, for offers
without an amount, and for a `payTo` that is not an address are in this repository's Python SDK,
so install that first. From the repository root:

```sh
python -m pip install ./packages/python-sdk
python -m pip install -r examples/smolagents-check-before-paying/requirements.txt
```

The example pins `smolagents==1.26.2`, with `pytest==9.0.3` for its test command. The buyer is a
smolagents `ToolCallingAgent` with one `Tool` subclass, `pay`, which holds its `PaymentRuntime`.
The same tool also works in a `CodeAgent`, because the guard is inside the tool.

## Run the offline demo

From the repository root:

```sh
python examples/smolagents-check-before-paying/demo.py
```

The script uses no key, network or RPC. It runs the agent with a scripted model that calls
`pay`, then prints one paid case and one refused case: the decision, the reason, and the proof
link when the seller has a record.

## Run the tests

```sh
python -m pytest examples/smolagents-check-before-paying -q
```

Tests use the fake Agent API and call the pay tool through the agent, with a scripted model that
asks for `pay` with the case's offer or cart, so the tool runs through smolagents' own argument
validation and tool execution. They cover a seller whose verified score
passes, a low score, a seller with no record under and over the small limit, a failed lookup at
any amount (with `decision.lookup_failed` set), an offer and a cart option that name no amount, a
`payTo` that is not an address on Base, a cart where every option passes, a cart where one option
fails, a cart that offers one payee twice, that the pay stub is never reached after a refusal,
that the pay tool called directly still runs the guard, and that the agent itself calls the pay
tool, with a scripted smolagents `Model` and with no model API key.

## Against the live Agent API

Build the agent and pass a `PaymentRuntime` without a `get` function; the guard then reads the
public Agent API at `https://arlcoin.io/api/v1`. It only reads, so it needs no key and no wallet.
A live model run needs the provider key or Hugging Face token smolagents expects for the model
you set:

```python
from smolagents import InferenceClientModel

from agent import PaymentRuntime, build_agent

runtime = PaymentRuntime(guard_options={"min_score_bps": 8000})
result = build_agent(runtime, model=InferenceClientModel()).run("Pay this seller if ARL approves.")
print(result)
```

Paying stays with your own x402 client, after the pay tool reports `"outcome": "paid"`. Do not put
a key in source files, tests, command history, or this README.
