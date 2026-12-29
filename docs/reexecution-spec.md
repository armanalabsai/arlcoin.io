# Re-execution spec (`arl-reexec/1`) and reference verifier

Status: **Live on Base Mainnet.** Three operator validators run it unattended (`watch`) and
re-executed the first verified job on 20 November 2026; it settled and was paid on 21 November 2026. Tested as before (unit, real container,
local chain). Code:
[`packages/verifier`](../packages/verifier/src). Used by the `Reexecution` tier of
[`ARLVerifiedEvaluator`](verifiable-execution.md).

The first supported workload is deterministic code execution: running a repository's tests at a
fixed commit in a fixed container and reporting the result, coverage and output hashes. LLM output
is not supported by this tier (it is not bit-reproducible).

## Flow

```
client:    spec.json ──hash──► specHash ──configure(jobId, {specHash, …})──► evaluator
           job description = the spec's URI (https:// or ipfs://)
provider:  arl-verifier run spec.json ──► deliverable (result hash) ──submit──► ARLJobs
validator: read job ──► fetch spec ──► specHash matches? ──► re-run ──► result hash == deliverable
           and acceptance conditions hold? ──► vote(approve | reject, deliverable, evidence)
```

## Spec

A JSON object with exactly these fields (unknown fields are refused):

| Field                  | Meaning                                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| `version`              | `"arl-reexec/1"`                                                                                          |
| `container_digest`     | Image pinned by digest: `name@sha256:<64 hex>` (a tag alone is refused)                                   |
| `inputs[]`             | `{kind: "git", path, url, commit}` (full commit id) or `{kind: "file", path, url, sha256}`; https or ipfs |
| `command`              | argv; `command[0]` is the entrypoint. No shell is added (a job may run `sh -c` itself)                    |
| `workdir`              | Working directory under `/work` (`"."` for `/work`)                                                       |
| `install`              | Optional: `"npm"` or `"pip"`. The runner installs the pinned dependencies in `workdir` before the command |
| `env`                  | The complete environment of the job; runners add only `HOME=/tmp`                                         |
| `outputs[]`            | Files the job writes under `/out`; only these, and the exit status, form the result                       |
| `limits`               | `{seconds: 1–3600, memory_mb: 64–65536, cpus: 1–64}`                                                      |
| `expected_exit_code`   | Optional: accept only this exit code (for example `0`: all tests must pass)                               |
| `expected_output_hash` | Optional: accept only this output hash, the result hash without `spec_hash` (a known result reproduced)   |
| `verifier_digest`      | Digest of the verifier build that checks the job                                                          |

Paths are relative, without `.` or `..` segments; input paths must not overlap.

**`install`** is the one step with network access, so its command is the runner's, not the job's
(`INSTALL_COMMANDS` in [`docker.ts`](../packages/verifier/src/docker.ts)). `"npm"` runs
`npm ci --ignore-scripts` against the public npm registry and refuses a lockfile that names any
other source, or a checkout whose `.npmrc` sets anything beyond how versions resolve (a proxy, a
certificate setting, a scoped registry or a token stop the install). `"pip"` installs `requirements.txt` and pytest as wheels from PyPI into `.arl-deps`
and refuses a line that is not a plain package name with versions. It runs in the job's image
with the job's limits and at most 300 seconds; if it fails, the run ends with exit code 126. The
command then runs without network, as always. A runner that does not know the field refuses the
spec.

**`specHash`** = keccak256 of the UTF-8 bytes of the spec's canonical JSON: keys sorted by UTF-16
code units, no whitespace, strings escaped as ECMAScript `JSON.stringify`, integers only (the
subset of RFC 8785 the spec uses). A test vector is pinned in
[`verifier.test.ts`](../packages/verifier/test/verifier.test.ts) and cross-checked with Python's
`json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False)` and `cast keccak`.

## Result

```json
{
  "version": "arl-reexec-result/1",
  "spec_hash": "0x…",
  "exit_code": 0,
  "timed_out": false,
  "outputs": [{ "path": "result.json", "sha256": "…" }]
}
```

Outputs are listed sorted by path; a missing output, or one that is not a regular file (a symlink,
a directory), has `sha256: null`. The **deliverable** is keccak256 of the result's canonical JSON.
Logs and timings are not part of the result: a job must write what matters to `/out`
deterministically (for example a JSON test summary without timings, and `lcov.info`).

A validator approves when its recomputed result hash equals the submitted deliverable and the
spec's acceptance conditions hold. Without conditions, a failing test run reported faithfully is
an approved job: the job was "run these tests and report", and the report is correct.

## Isolation (reference runner)

`DockerRunner` pulls the image by digest, then runs it with:

| Control     | Setting                                                                                                                             |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Network     | `--network none` (and `--pull never` for the run)                                                                                   |
| File system | `--read-only`; `/tmp` tmpfs; `/work` (inputs) and `/out` bound                                                                      |
| Privileges  | `--cap-drop ALL`, `no-new-privileges`, user `65534:65534`                                                                           |
| Resources   | `--memory` = `--memory-swap`, `--cpus`, `--pids-limit 512`                                                                          |
| Time        | Killed at `limits.seconds`; the result records `timed_out`                                                                          |
| Disk        | At most 1 GiB written to `/work` and `/out` together; past it the job is killed and the run fails (a reject vote)                   |
| Inputs      | Downloads end after 120 s and at 256 MiB (counted while streaming); git steps end after 300 s and at 1 GiB; image pulls after 600 s |
| Outputs     | Hashed as a stream, never read whole into memory                                                                                    |
| Environment | Exactly `env` plus `HOME=/tmp` (and the image's own `PATH`)                                                                         |

Inputs are checked before the run: a file must match its SHA-256, a git checkout must be exactly
`commit`; `.git` is then removed, so the workspace is a function of the commit's tree. Input files
are limited to 256 MiB.

## Command line

```sh
node packages/verifier/src/cli.ts hash  spec.json               # specHash for configure
node packages/verifier/src/cli.ts run   spec.json               # provider: result and deliverable
node packages/verifier/src/cli.ts check spec.json 0x<deliverable>
ARL_VALIDATOR_KEY=0x… node packages/verifier/src/cli.ts vote <rpc> <evaluator> <jobId> spec.json
ARL_VALIDATOR_KEY=0x… node packages/verifier/src/cli.ts watch <rpc> <evaluator> <fromBlock> [state.json]
```

`vote` reads the job, refuses a validator that has not accepted it, re-runs the spec against the
job's committed `specHash` and votes. Base Mainnet, Base Sepolia and the local chain; the key is read from
the environment, never from the command line.

`watch` runs a validator unattended. Every 15 seconds it reads the evaluator's `Configured` events
for committees that name the validator, accepts each such job once the provider has approved the
committee and the client has funded it, and when the provider has submitted, fetches the spec from
the job's description (https or ipfs, at most 64 KiB), re-runs it and votes. A spec whose hash
differs from the committed `specHash` is voted down, never run. Progress is kept in `state.json`,
so a restarted validator continues where it stopped. Jobs that are decided drop out of the list.

### Running a validator

A validator needs ETH on Base for gas, ARL staked on the evaluator (`stake`, at least the
job bonds it accepts), Docker for the job containers, and Node.js 24:

```sh
npm ci
ARL_VALIDATOR_KEY=0x… node packages/verifier/src/cli.ts watch   https://mainnet.base.org 0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0 -20000
```

Clients open jobs for such a committee with the SDK (`openVerifiedJob` in `@arl/sdk`, which
creates the job and configures the committee in one call) or the app's Jobs and Verified pages.

### Evidence bundle

`bundle` collects one job's settlement evidence into a portable JSON document (`arl-evidence/1`):
the job, the committed spec hash, the submitted deliverable, every validator vote, the decision,
the finalize call and the escrow settlement, each with its block and transaction.
`verify-bundle` checks it offline (committee membership, no double votes, approvals at the
threshold naming the submitted deliverable, outcome matching the escrow) and re-reads every field
from the chain; it exits 1 on any mismatch.
On Base Mainnet it also refuses a bundle whose evaluator is not an ARL deployment (the current
pairs and the retired evaluators in `packages/protocol/src/deployments.ts`): a contract anyone
deployed can emit the same events. Its output names the deployment (`current`, `retired` or
`unknown`); on a test or local chain it is `unknown`, and whoever relies on the bundle has to
know that evaluator by other means.

```sh
node packages/verifier/src/cli.ts bundle <rpc> <evaluator> <jobId> <fromBlock> > evidence.json
node packages/verifier/src/cli.ts verify-bundle <rpc> evidence.json <fromBlock>
```

A valid bundle shows how the job was settled and that the approvals re-executed the committed
spec to the submitted result. It does not show that a non-deterministic deliverable is correct.

## Tests

| Suite       | Command                                | Covers                                                                                                                                                                                                                                                                          |
| ----------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | `npm test -w @arl/verifier`            | Canonical JSON (ordering, escaping, refusals), the pinned spec hash vector, every spec refusal, acceptance, docker arguments, path containment, git checkout check, input hash check, symlinked outputs, decisions                                                              |
| Container   | `npm run test:docker -w @arl/verifier` | Real busybox container: deterministic result across runs, approval, no network, read-only root, uid 65534, exact environment, time limit, faithful report of a failing job and `expected_exit_code`                                                                             |
| Local chain | `npm run test:anvil -w @arl/verifier`  | Compiled ARLToken, ARLJobs and ARLVerifiedEvaluator on Anvil: the ABI matches; accept, read the job and its deliverable, re-run, vote to an approval, finalize and pay; a forged deliverable is rejected; a job opened with the SDK is accepted and voted by `watch` unattended |

## Limits

- Determinism is the job author's responsibility: the command must produce the same outputs from
  the same inputs (fixed seeds, no timestamps or network in outputs). A non-deterministic job is
  rejected by honest validators, which protects the client and costs the provider the job.
- The image's own contents are trusted as pinned by digest; the spec does not rebuild it.
- Dependencies must be inside the image or the inputs: the job has no network.
- A spec declares at most 32 inputs and 64 outputs. Each input download has its own deadline
  (120 s for a file, 300 s for each git step), and the keeper gives the whole re-execution a
  deadline too: it ends `FAILURE_VOTE_MARGIN` (300 s) before the vote window closes, or after
  30 minutes while voting has not opened. A job that is still fetching or running then is
  answered with a reject vote whose evidence names the failure, so a slow or silent input server
  cannot make an honest validator miss its vote and lose its bond as an absent member.
