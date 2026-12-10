# A Crovia TACET silence proof, checked by ARL validators

A working template for jobs whose deliverable is a signed Crovia proof: here, a TACET silence
proof that a named model's training-data disclosure stayed unchanged over a window of epochs. Each
staked validator re-runs the same check offline and approves only if it passes.

```
provider:   proof.json (Crovia Seal + TACET proof) + trust_root.json (pinned copy)
job:        python check.py proof.json trust_root.json /out/result.json   (no network)
validator:  same container, same inputs ──► same result.json ──► approve
```

## Files

| File                     | What it is                                                              |
| ------------------------ | ----------------------------------------------------------------------- |
| `check.py`               | The check: digests, query, issuer, then Crovia's own offline verifier   |
| `requirements.txt`       | Crovia's verifier, pinned by version, installed from PyPI as wheels     |
| `pilot/spec.json`        | The pilot job spec Crovia approved (spec hash 0xeee21a86...daebe)     |
| `requirements.lock`      | The complete wheel set, pinned by hash                                  |
| `Dockerfile`             | The image with the check and the verifier inside (base pinned by digest)|

The inputs are the Crovia proof (`proof.json`) and a copy of the TACET trust root
(`trust_root.json`). Both are pinned in the job's spec by SHA-256. Sources:
[proof](https://croviatrust.com/registry/data/tacet/proofs/mistralai__Mistral-7B-v0.1.seal.json)
and [trust root](https://croviatrust.com/registry/data/tacet/trust_root.json); both update over
time, so a job pins the exact copies it checks.

## What the check does

It passes (exit code 0, `"pass": true` in `result.json`) only when all of these hold:

1. `proof.json` and `trust_root.json` match the SHA-256 digests pinned in the spec
   (`PROOF_SHA256`, `ROOT_SHA256`).
2. The proof's query is for the pinned model (`TARGET_ID`) and epoch range (`FROM_EPOCH`,
   `TO_EPOCH`).
3. The outer Seal's issuer id and public key equal `proof_issuer` in the pinned trust root.
4. `tacet-operator verify --offline --operator-pubkey <operator.pubkey.key_hex>` exits 0 and
   reports `ok: true` with `strength_verified` of at least `MIN_STRENGTH` (default 2).

## Not checked offline

The drand round bytes and the Bitcoin (OpenTimestamps) anchors need the network, so this run
does not check them; the verifier reports them as warnings. Anyone can check them with Crovia's
tools.

## Results on 2026-12-10 (python:3.12-slim, `--network none`)

- Pinned operator key: pass, `ok: true`, `strength_verified: 2`.
- Same file with another operator key: `ok: false`, `strength_verified: 0`, error "operator key is
  not the expected one", so the job rejects.
