# Check before paying with LangGraph

Before an agent pays a seller, this graph reads the seller's verified ARL record and decides pay or
do not pay, with the reason and a link to the public proof. It uses the Python SDK's payment guard:
`check_payee` for a single x402 offer and `check_ap2_cart` for an AP2 cart with several payment
options. The demo and the tests are offline and use a fake Agent API.

## Graph

```text
x402 offer or AP2 cart → guard ─┬→ pay      (stub: records what it would pay)
                                └→ refuse
```

The graph routes to `pay` only when the guard approves. The pay node is a stub that records the
seller, network, amount, token and proof it would pay against. Nothing signs or sends a payment,
and no key is needed. In your own agent, replace the stub with your x402 client's payment.

| The guard reads                                   | Decision                                  |
| ------------------------------------------------- | ----------------------------------------- |
| a verified score at or above `min_score_bps`      | pay, with the proof link                  |
| a verified score below `min_score_bps`            | do not pay, with the proof link           |
| no ARL record, or no finished verified job yet    | pay only up to `max_unknown_amount`       |
| a lookup that failed (error, timeout, bad answer) | do not pay at any amount; `lookup_failed` |
| an offer or cart option that names no amount      | do not pay, and nothing is looked up      |
| a cart where any option fails                     | do not pay: the payer may pick any option |

The guard's defaults are `min_score_bps=7000` and `max_unknown_amount=10000` (0.01 of a 6-decimal
token such as USDC), with one 10-second limit for the whole lookup. Pass other values to
`build_graph`, which hands them to the guard as they are.

A single offer may name `amount` (x402 v2) or `maxAmountRequired` (x402 v1). The graph reads it
the way the guard reads a cart option: plain decimal digits only, the larger of the two when both
are named, and refused when neither is.

## Install

Python 3.11 or newer is recommended. The payment guard's rules for failed lookups and for offers
without an amount are in this repository's Python SDK, so install that first. From the repository
root:

```sh
python -m pip install ./packages/python-sdk
python -m pip install -r examples/langgraph-check-before-paying/requirements.txt
```

The example pins `langgraph==1.3.2`, with `pytest==9.0.3` for its test command.

## Run the offline demo

From the repository root:

```sh
python examples/langgraph-check-before-paying/demo.py
```

The script uses no key, network or RPC. For each case it prints the decision, the reason, the
proof link when the seller has a record, and what the pay stub would have paid.

## Run the tests

```sh
python -m pytest examples/langgraph-check-before-paying -q
```

Tests use the fake Agent API. They cover a seller whose verified score passes, a low score, a
seller with no record under and over the small limit, a failed lookup at any amount (with
`decision.lookup_failed` set), an offer and a cart option that name no amount, a cart where every
option passes, a cart where one option fails, and that the pay node is never reached after a
refusal.

## Against the live Agent API

Call `build_graph()` without a `get` function and the guard reads the public Agent API at
`https://arlcoin.io/api/v1`. It only reads, so it needs no key and no wallet:

```python
from graph import build_graph

graph = build_graph(min_score_bps=8000)
result = graph.invoke({"offer": offer_from_the_402_response})
print(result["outcome"], result["decision"]["reason"], result["decision"]["proof"])
```

Paying stays with your own x402 client, after `result["outcome"] == "paid"`. Do not put a key in
source files, tests, command history, or this README.
