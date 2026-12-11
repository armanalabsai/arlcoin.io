# Two signed Fizzl answers before an x402 payment, checked by ARL validators

A working template for jobs where an agent asks two outside checkers before it pays an x402
endpoint, and the job proves, offline, what they answered:

- **[x402 Doctor](https://x402-doctor.fizzl.eu)** (`GET /api/v1/preflight`): is this endpoint safe
  to pay, at this price, on this network?
- **[presign-guard](https://presign-guard.fizzl.eu)** (`POST /v1/check`): is this exact EIP-712
  `TransferWithAuthorization` safe to sign for this origin?

```
agent:      request.json ──► x402 Doctor ──► signed preflight.json
                         └─► presign-guard ──► signed guard.json
job:        check.mjs request.json preflight.json guard.json result.json   (no network, no deps)
validator:  same container, same inputs ──► same result.json ──► approve or reject
```

## Files

| File             | What it is                                                                     |
| ---------------- | ------------------------------------------------------------------------------ |
| `check.mjs`      | The check. Pure Node.js, no dependencies: keccak-256 and secp256k1 recovery    |
| `check.test.mjs` | Tests, including Fizzl's published signer certificate as a fixed vector       |

## The inputs

- **request.json** names what was asked: `{ "preflight": { "route", "input" }, "guard": { "route",
  "input" } }`. `input` is the query parameters as strings (GET) or the JSON body (POST), exactly as
  sent.
- **preflight.json** and **guard.json** are the two answers as received, each with its `receipt`.
- **The signers** are pinned in the job's spec as `PREFLIGHT_SIGNER` and `GUARD_SIGNER`, the
  addresses Fizzl publishes at `/.well-known/x402-doctor-signer.json` and
  `/.well-known/presign-guard-signer.json`. The spec's hash is committed on chain, so both are
  fixed before the run.

## What the check does

For each answer:

1. Rebuilds the signed text: the canonical JSON (Fizzl's `js-json-stringify-sorted-utf16-ascii-v1`)
   of the answer without `receipt.signature`.
2. Recovers the EIP-191 `personal_sign` signer and compares it with the pinned address and with
   `receipt.signer`.
3. Compares `receipt.route` with the request, and `receipt.input_sha256` with the SHA-256 of the
   canonical `{route, input}`.

Then it requires x402 Doctor's `verdict: "go"` with `safe_to_pay: true`, and presign-guard's
`verdict: "green"`. Orange and red from the guard, and `caution` or `no_go` from the doctor, stop
the payment. It exits 0 only when every check holds, so the spec's `expected_exit_code: 0` turns
an edited answer, another signer, an answer for another request or a warning into a rejected job.

## What it shows

That before the agent paid, the two checkers named in the spec answered go for exactly this
endpoint and exactly this authorization. It does not re-run the checkers: their answers are
signed claims, and the job binds them to the payment that follows.
