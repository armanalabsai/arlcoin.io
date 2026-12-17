# Post-quantum verdicts (arl-pq/1)

ARL validators sign every verdict twice:

1. with their Ethereum key, as an EIP-712 `Verdict` (arl-attestation/1, [attestation.ts](../packages/protocol/src/attestation.ts)). The stake on the ARL verified evaluator is tied to this key;
2. with an **ML-DSA-87** key (FIPS 204, NIST security category 5, the parameter set of the NSA's CNSA 2.0 suite) over the same EIP-712 digest (arl-pq/1, [postQuantum.ts](../packages/protocol/src/postQuantum.ts)).

An ML-DSA signature cannot be produced without the ML-DSA secret key, including by an attacker
who can break elliptic-curve signatures. A verdict signed today therefore stays unforgeable when
quantum computers arrive: nobody can later make a validator appear to have approved work it
rejected, or the reverse.

## How the ML-DSA key is tied to a validator

The validator's Ethereum key signs, once, the text

```
arl-pq/1 key
address: <validator address, lower case>
key: <keccak256 of the ML-DSA public key>
```

(EIP-191). This `binding` travels with every verdict. A binding made while elliptic-curve
signatures are safe records which ML-DSA key belongs to which staked address.

The ML-DSA secret key comes from its own random seed and is kept in its own file. It is never
derived from the Ethereum key.

## The signed verdict

The arl-attestation/1 JSON gains an optional `pq` field:

```json
{
  "version": "arl-attestation/1",
  "chainId": 8453,
  "evaluator": "0x…",
  "verdict": {
    "requestId": "0x…",
    "specHash": "0x…",
    "deliverable": "0x…",
    "approve": true,
    "evidence": "0x…",
    "issuedAt": "1800000000"
  },
  "signer": "0x…",
  "signature": "0x…",
  "pq": {
    "publicKey": "0x… (2,592 bytes)",
    "signature": "0x… (4,627 bytes, ML-DSA-87 over the EIP-712 digest, context \"arl-pq/1 verdict\")",
    "binding": "0x… (65 bytes, EIP-191 by the signer)"
  }
}
```

## What checks it

- **The queue** (`POST /api/v1/requests/{id}/signatures`) refuses a verdict whose `pq` part does
  not verify, and stores the verdict with it.
- **`decideVerdict`** voids a vote whose `pq` part does not verify, and lists in `postQuantum`
  the counted validators who signed both ways. With `requirePostQuantum: true` only those count.
- **The SDK**: `checkVerdict(signatures, { …, requirePostQuantum: true })`.
- **The verdict check** (`/api/v1/verdicts/check` and the `verify` MCP tool) reports
  `postQuantum` next to `approvals` and `rejections`.

## For validators

`arl-verify serve-queue` (and `arl-verify start`) makes the ML-DSA key on first run, next to the
state file (`<state>.pq-key.json`, owner-only permissions), or reads it from `ARL_PQ_KEY_FILE`.
Back the file up with the validator key. `ARL_PQ_KEY_FILE=off` signs with the Ethereum key only.

## Scope

arl-pq/1 covers the verdicts: what validators say about a piece of work. Stakes, bonds and
payments are transactions on Base and carry Base's account signatures.
