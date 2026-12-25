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
| `pilot/spec-template-2.json` | The same proof as a claim under template 2 (spec hash 0x4a0497f7...6b8b), published for review |
| `requirements.lock`      | The complete wheel set, pinned by hash                                  |
| `Dockerfile`             | The image with the check and the verifier inside (base pinned by digest)|

The inputs are the Crovia proof (`proof.json`) and a copy of the TACET trust root
(`trust_root.json`). Both are pinned in the job's spec by SHA-256. Sources:
[proof](https://croviatrust.com/registry/data/tacet/proofs/mistralai__Mistral-7B-v0.1.seal.json)
and [trust root](https://croviatrust.com/registry/data/tacet/trust_root.json); both update over
time, so a job pins the exact copies it checks.

## Templates

A template is one image digest, so a result always says which verifier produced it. A new release
of Crovia's verifier is a new template. Earlier templates are never rebuilt, and the jobs run under
them stay as they are.

| Template             | Crovia's verifier inside                                           | Image                                               |
| -------------------- | ------------------------------------------------------------------ | --------------------------------------------------- |
| `arl-crovia-tacet/1` | crovia-seal 0.6.0, crovia-tacet 0.5.1, crovia-tacet-operator 0.5.1 | `sha256:b48441e2...f8ec`, the pilot's job (10 Dec)  |
| `arl-crovia-tacet/2` | crovia-seal 0.6.0, crovia-tacet 0.5.2, crovia-tacet-operator 0.5.2 | `sha256:4508eb93...d34c`, the default from 26 Dec |

`requirements.txt` and `requirements.lock` hold the wheel set of the newest template. The
[image workflow](../../../.github/workflows/crovia-image.yml) builds it, runs the pilot's job on it
with no network, the way a validator does, and checks that every image pinned in `pilot/` still
resolves. Template 2 is the default of the claim below from 26 December 2026: Crovia and ARL
compared both templates on the same proof and agreed in writing. Records made under template 1, the
pilot's job among them, stay as they are and are rebuilt by naming template 1.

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

## The check as a claim

[`packages/verifier/src/tacet.ts`](../../../packages/verifier/src/tacet.ts) builds the same job as a
claim whose result is known in advance: the command ends by writing the single line `tacet-pass` to
`result.txt`. A request on the verification queue names the result hash of a passing run as its
deliverable, and validators approve only when their own run produces it.

`tacetSpec(input)` builds the job on template 2's image. `tacetSpec(input, "arl-crovia-tacet/1")`
builds the same job on template 1's image and changes nothing else. A check id includes the
template's name, so one proof has one id under each template and the two records never mix.

A check has one id: the SHA-256 of six fields in canonical JSON (keys sorted, no whitespace, epochs
as numbers). Where the two files are hosted is not part of it, so the same proof fetched from
another address is the same check. Test vector, the Mistral-7B proof of the pilot under template 1:

```json
{"artifact_id":"1960bdd4a101b93a3a19aab28ee183aaa3f249433498c9054e756f7615d7b681","from_epoch":0,"target_id":"mistralai/Mistral-7B-v0.1","template":"arl-crovia-tacet/1","to_epoch":1962,"trust_root_sha256":"21750b4414a564a384f9bb32f7c66c2b6a1063f4966203be92fdc1ca84100ae5"}
```

| Value                   | Result                                                               |
| ----------------------- | -------------------------------------------------------------------- |
| Check id                | `711320d6218110ca6794ebf3cebccf359b3c13ee00a463c7e5f44dcd40cf4c98`   |
| Spec hash               | `0x4264c8d4ed8f60bd28ed060c2566a78326a1ff6d9098bd0fa8fc8e045b70eac9` |
| Result of a passing run | `0xd361a45cc5c5931e19384f867217df13034972d7220e4ec5deae2f76c02ef1f7` |

The spec hash and the result are for the two files at the addresses of the pilot's fixtures; the
check id does not change with the addresses.

The same proof under template 2, the two public records Crovia and ARL compared:

| Value                   | Result                                                               |
| ----------------------- | -------------------------------------------------------------------- |
| Check id                | `6b59a3fd835272d2bfb52beccf4e213df689c916bfd8ba49cb4580a459fe0b62`   |
| Spec hash               | `0x4a0497f7f8658caf9dfd770b56e3282d567c3f1e6531ab71a24e1338c2476b8b` |
| Result of a passing run | `0x1d700db8f4463a124e9b5f015af93bb92eb112789daec09bfded974d7eb5f3e1` |
