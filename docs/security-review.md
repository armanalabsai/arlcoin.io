# ARL external independent security review report

Status on 2026-11-27. ARL's smart contracts and tools have been reviewed by external, independent
security researchers who are not part of the ARL team: a third-party review and the public bug
bounty ([bug-bounty.md](bug-bounty.md)). Every confirmed finding is listed here with its fix, and
every one of them is fixed. The contract fixes are live on Base Mainnet.

## Summary

| Source                                       | Findings confirmed                       | Fixed                         | Open |
| -------------------------------------------- | ---------------------------------------- | ----------------------------- | ---- |
| Third-party review, 2026-10-28               | 5 (2 Medium, 3 Low)                      | 5                             | 0    |
| Bug bounty, smart contracts                  | 25 (1 High, 4 Medium, 19 Low, 1 unrated) | 25                            | 0    |
| Bug bounty, tools (verifier, SDKs, deploy)   | 30                                       | 30                            | 0    |
| Automated analysis (Slither, Aderyn, Halmos) | see below                                | triaged on every change in CI | -    |

No finding ever led to a loss of funds. No job was affected by any of them: each fix was deployed
before jobs ran on the affected contracts, or the affected path was not in use.

Rewards are paid in ARL from the Grants and Bug Bounty Safe. Reporters are named by a public handle;
the others are listed as researchers. Duplicates, out-of-scope reports and reports about trusted roles are answered
individually and are not listed.

## What was reviewed

- `ARLJobs` (ERC-8183 job escrow, ARL and USDC instances), `ARLVerifiedEvaluator` (staked
  validator committee, re-execution, disputes, slashing), `ComputePayment`, `ARLStakingRewards`,
  `ARLToken`, `ARLVestingWallet`, `ARLTimelock`, `ARLMerkleDistributor` and
  `ARLAnonymousSignal`. Solidity 0.8.36, OpenZeppelin Contracts 5.6.1, no proxies, no
  `delegatecall`, no owner on the jobs contracts.
- Off-chain tools: the reference validator (`@arl/verifier`), the TypeScript and Python SDKs, the
  deploy and record tooling and the app's deploy screen.

Scope commits and rules: [bug-bounty.md](bug-bounty.md) and [review-scope.md](review-scope.md).

## Third-party review (2026-10-28)

Five findings, all fixed in pull request #105 and deployed on Base Mainnet on 2026-10-31. Details,
commits and tests: [audit-2026-10-28-remediation.md](audit-2026-10-28-remediation.md).

| ID  | Contract             | Finding                                                    | Status                          |
| --- | -------------------- | ---------------------------------------------------------- | ------------------------------- |
| F-1 | `ARLAnonymousSignal` | A proof could be replayed into a cloned group              | Fixed before mainnet deploy     |
| F-2 | `ARLJobs`            | The evaluator could settle a funded job after its deadline | Fixed, live since 2026-10-31    |
| F-3 | `ARLJobs`            | No upper bound on a job's deadline                         | Fixed, live since 2026-10-31    |
| F-4 | `ARLVestingWallet`   | A schedule could be deployed already elapsed               | Fixed; deployed wallets correct |
| F-5 | `ARLStakingRewards`  | No upper bound on the rewards duration                     | Fixed before mainnet deploy     |

## Third-party review (2026-12-13)

An independent researcher, hrydarie, reviewed the SDKs, agent plugins and deployment tooling at
commit `208d2c7` and reported twelve findings. All of them are fixed in pull request #578; none
touched a deployed contract or put funds at risk. The escrow refund path the report discussed
is also hardened for the escrows of the other six chains. Details, fixes and tests:
[audit-2026-12-13-remediation.md](audit-2026-12-13-remediation.md).

| ID   | Component                  | Finding                                                                     | Status |
| ---- | -------------------------- | --------------------------------------------------------------------------- | ------ |
| H-1  | `payOnProof` (TS, Python)  | The public job id alone could redeem a paid job                             | Fixed  |
| H-2  | `payOnProof` (TS, Python)  | Two requests at once could both redeem the same job                         | Fixed  |
| H-3  | Payment guard (TS, Python) | A hex or padded amount was read as zero                                     | Fixed  |
| H-4  | Verifier                   | `expected_output_hash` could never match a correct run                      | Fixed  |
| H-5  | Deploy record tools        | A contract address was taken from the run file without proof from the chain | Fixed  |
| H-6  | Deploy screen              | A run file name could reach the copied shell command                        | Fixed  |
| H-7  | `payVerified`              | Escrow and evaluator were pinned on Base only                               | Fixed  |
| H-8  | `payVerified`              | A job could be funded with no time left for the work                        | Fixed  |
| H-9  | AgentKit, ElizaOS          | Opening a job had no spend limit or provider list                           | Fixed  |
| H-10 | n8n node                   | As an AI agent tool, the node could fund, complete or reject a job          | Fixed  |
| H-11 | Job preparation, provider  | Unusable job terms were accepted; a timed-out container kept running        | Fixed  |
| H-12 | Spec parsing               | `1.0` was read as `1` in TypeScript but refused in Python                   | Fixed  |

## Bug bounty: smart contracts

| Date       | Reporter        | Severity | Finding                                                                                     | Fixed in                              |
| ---------- | --------------- | -------- | ------------------------------------------------------------------------------------------- | ------------------------------------- |
| 2026-10-25 | two researchers | Low      | The evaluator could complete or reject a funded job after its deadline (B-1)                | `ARLJobs` v2                          |
| 2026-10-25 | two researchers | Low      | A late-funded or late-submitted job could be refunded after its approval (B-2)              | `ARLVerifiedEvaluator` v2             |
| 2026-10-31 | researcher      | -        | Acceptance closed when voting started, so a committee could fail to reach a decision        | Evaluator v3                          |
| 2026-11-12 | advena          | Medium   | A USDC client the token refuses could block the refund (ARL-2026-01)                        | `ARLJobs` v3 (`claimRefundTo`)        |
| 2026-11-14 | researcher      | Medium   | Bonds of a disputed job stayed locked if the arbiter never ruled                            | Evaluator v5 (`expireDispute`)        |
| 2026-11-14 | researcher      | Low      | A deny-listed USDC client could block the evaluator's settlement                            | Evaluator v5                          |
| 2026-11-14 | researcher      | Low      | A provider on its own committee could make the job unevaluable                              | Evaluator v5                          |
| 2026-11-14 | researcher      | Low      | The arbiter could be a party to the job it rules on                                         | Evaluator v5                          |
| 2026-11-15 | ikaaplrilliani  | High     | A dispute followed by a refund after the deadline let a client take approved work for free  | Evaluator v5 (arbiter deadline)       |
| 2026-11-15 | researcher      | Low      | A caller could starve the ERC-8004 feedback call of gas                                     | Evaluator v5                          |
| 2026-11-15 | researcher R.   | Low      | `finalize` after the deadline always reverted                                               | Evaluator v5                          |
| 2026-11-16 | Hdr28           | Low      | A provider could keep a rejection off its ERC-8004 record by moving its agent               | Evaluator v5                          |
| 2026-11-16 | researcher R.   | Medium   | Approvals split across deliverable hashes could reject good work without slashing           | Evaluator v6                          |
| 2026-11-16 | Instanty        | Low      | A provider could avoid the agent binding by moving the agent before approving the committee | Evaluator v6                          |
| 2026-11-16 | darendrarp      | Low      | The arbiter could open a dispute it would then rule on                                      | Evaluator v6                          |
| 2026-11-16 | darendrarp      | Low      | A rejection settled late skipped the provider's ERC-8004 record                             | Evaluator v6                          |
| 2026-11-19 | wzyyx           | Low      | A rejection closed with `release` skipped the provider's ERC-8004 record                    | Evaluator v7                          |
| 2026-11-19 | Bang Deblenk    | Low      | A job configured without a provider could later be made unevaluable                         | Evaluator v7                          |
| 2026-11-19 | Bang Deblenk    | Low      | `configure` accepted an ERC-8004 agent the provider does not own                            | Evaluator v7                          |
| 2026-11-15 | Amkyx           | Low      | The timelock documentation overstated what a role holder can do at once                     | Documentation and Safe operating rule |
| 2026-11-26 | LixtrusX        | Medium   | A USDC provider the token refuses could never be paid and the bonds stayed locked           | `ARLJobs` v4 (USDC), live 2026-11-26  |
| 2026-11-19 | 0xderus         | Low      | A late submission leaves accepted bonds locked until the deadline, with no early exit       | Evaluator v8, live 2026-11-27         |
| 2026-11-20 | Naki            | Low      | The arbiter's upheld deliverable is not checked against the recorded approvals              | Evaluator v8, live 2026-11-27         |
| 2026-11-27 | Forbidden       | Low      | A job funded before it was configured could not be evaluated until its deadline             | Evaluator v9, live 2026-11-27         |
| 2026-11-27 | Forbidden       | Low      | `claimRefundTo` and `claimPaymentTo` accepted the escrow itself as recipient                | `ARLJobs`, live 2026-11-27            |

Write-ups per version: [security/](../security/).

## Bug bounty: tools

They concern the reference validator, the SDKs and the deploy tools, not the contracts on chain.
All of them are fixed in the repository: the validator, SDK and evidence findings in pull requests #178,
#181, #188, #189, #195, #198, #207, #219, #227, #248 and #327, and the six deploy-tool findings
(bayualdo1999 and one other researcher) in pull request #350.

| Reporter      | Findings | Area                                                                                                     |
| ------------- | -------- | -------------------------------------------------------------------------------------------------------- |
| researcher F. | 5        | Validator: accepted before fetching the spec, FIFO outputs, unbounded log reads, spec URI case, symlinks |
| bayualdo1999  | 4        | Deploy screen and distributor tooling checks                                                             |
| researcher    | 2        | Deploy record and distributor tooling checks                                                             |
| mchr2314      | 8        | Bundle checks, funding helpers, SDK defaults, keeper parity                                              |
| buffmaxx65    | 2        | Validator abstain after accept, spec cache                                                               |
| Instanty      | 4        | Python job opening checks, validator state file, network deadlines, provider authorisation memory        |
| researcher R. | 4        | Evidence check, validator output disk limit, whole-job deadline, Python canonical strings                |
| researcher    | 1        | Validator accept policy (a 1-wei job could hold a bond)                                                  |

## Automated analysis and tests

Run in CI on every pull request; a change that adds an untriaged result fails the build.

- `forge test`: more than 400 tests (unit, fuzz and six invariant suites), all passing on `main`.
- Base Mainnet fork tests against the deployed tokens, registries and Safes.
- Halmos symbolic proofs, Slither (0 untriaged results), Aderyn against a triaged baseline
  ([aderyn-baseline.json](../security/aderyn-baseline.json)), Mythril, CodeQL.
- Bytecode record: a clean build must reproduce the bytecode of every deployed contract
  ([bytecode.json](../contracts/deploy/bytecode.json)).
- Internal multi-layer review of 2026-10-17: [security/2026-10-17](../security/2026-10-17/report.md).

## Reporting

Report privately as described in [SECURITY.md](../SECURITY.md). Rewards: [bug-bounty.md](bug-bounty.md).
