# ARL external independent security review report

Status on 2026-12-23. ARL's smart contracts and tools have been reviewed by external, independent
security researchers who are not part of the ARL team: three third-party reviews and the public bug
bounty ([bug-bounty.md](bug-bounty.md)). A confirmed finding is listed here once its fix is live,
with the version that carries it; how fixes are released is described in
[bug-bounty.md](bug-bounty.md). The contract fixes listed are live on
Base Mainnet in the escrows and evaluators v11 of 2026-12-19.

## Summary

| Source                                       | Findings confirmed and listed            | Fixed                         |
| -------------------------------------------- | ---------------------------------------- | ----------------------------- |
| Third-party review, 2026-10-28               | 5 (2 Medium, 3 Low)                      | 5                             |
| Third-party review, 2026-12-13 (hrydarie)    | 12 (tools)                               | 12                            |
| Third-party review, 2026-12-14 (Harsh)       | 14 (3 contracts, 11 tools)               | 14                            |
| Bug bounty, smart contracts                  | 34 (1 High, 4 Medium, 27 Low, 2 unrated) | 34                            |
| Bug bounty, tools (verifier, SDKs, deploy)   | 46                                       | 46                            |
| Automated analysis (Slither, Aderyn, Halmos) | see below                                | triaged on every change in CI |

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

## Third-party review (2026-12-14)

An independent researcher, Harsh, reviewed the escrow, the evaluator, the SDKs, the verifier and
the MCP server. The confirmed findings are fixed: the contract fixes are live in the evaluators
v10 and v11, the others in pull requests #603, #609 and #610. Items that repeated an earlier
report or concerned a trusted role are not listed.

| ID   | Component              | Finding                                                                         | Fixed in                       |
| ---- | ---------------------- | ------------------------------------------------------------------------------- | ------------------------------ |
| M-03 | `ARLVerifiedEvaluator` | A challenger the token refuses (a USDC deny list) could block a ruling          | Evaluator v10, live 2026-12-18 |
| L-02 | `ARLVerifiedEvaluator` | An overturned decision kept the rejected deliverable as the recorded hash       | Evaluator v10, live 2026-12-18 |
| M-02 | `ARLVerifiedEvaluator` | Members who accepted and never voted on work handed in on time were not slashed | Evaluator v11, live 2026-12-19 |
| H-01 | `payVerified`          | The paid server could name a committee of validators the client never accepted  | #610                           |
| H-03 | Reputation read        | A job settled without a feedback record did not count in the agent's reputation | #610                           |
| -    | `payVerified`          | The budget was not checked in the offer's own token                             | #603                           |
| -    | Verifier               | The install step, which has network access, received the spec's environment     | #603                           |
| M-04 | MCP server             | The git refs lookup had no time limit, redirect limit or size cap               | #610                           |
| M-06 | Provider               | A job given its provider after creation was not found                           | #610                           |
| M-07 | Verifier               | A download could resolve its host again after the public-address check          | #609                           |
| M-08 | MCP server             | A payment of any age was accepted for a paid check                              | #610                           |
| L-03 | `openTask`             | The evaluator was not pinned with the escrow                                    | #610                           |
| L-04 | Magnet agent           | A payee could be counted more than once                                         | #610                           |
| L-05 | Verifier bundle        | Rejection consistency was not counted per deliverable                           | #610                           |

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
| 2026-12-14 | Tsaqif          | Low      | A provider could keep a rejection off its ERC-8004 record by approving the evaluator        | Evaluator v10, live 2026-12-18        |
| 2026-12-15 | aonearif31      | Low      | A job submitted before it was configured kept the escrow locked until its deadline          | Evaluator v10, live 2026-12-18        |
| 2026-12-05 | M. Kumail       | Low      | A split vote left undecided closed as a refund the provider could not dispute               | Evaluator v10, live 2026-12-18        |
| 2026-11-16 | two researchers | -        | A vote was not tied to the deliverable the provider submitted to the escrow                 | `ARLJobs` v7 and evaluator v11        |
| 2026-11-30 | researcher      | Low      | `claimRefundTo` and `claimPaymentTo` accepted the job's evaluator as recipient              | `ARLJobs` v7, live 2026-12-19         |
| 2026-12-18 | ekanjut         | Low      | `claimRefundTo` and `claimPaymentTo` accepted the payment token as recipient                | `ARLJobs` v7, live 2026-12-19         |
| 2026-12-18 | researcher      | Low      | A client the token refuses could block a rejection before the deadline                      | `ARLJobs` v7, live 2026-12-19         |
| 2026-12-19 | sec.vina        | Low      | An agent owner approving the evaluator after the committee kept a rejection off the record  | Evaluator v11 (`retryFeedback`)       |
| 2026-12-19 | researcher      | Low      | The bug bounty scope named the wrong commit for v11                                         | Documentation                         |

Write-ups per version: [security/](../security/).

## Bug bounty: tools

They concern the reference validator, the SDKs and the deploy tools, not the contracts on chain.
All of them are fixed in the repository: the validator, SDK and evidence findings in pull requests #178,
#181, #188, #189, #195, #198, #207, #219, #227, #248 and #327, and the six deploy-tool findings
(bayualdo1999 and one other researcher) in pull request #350. The findings reported in December are
fixed in pull requests #388, #398, #415, #535, #638, #658, #667, #670 and #714.

| Reporter      | Findings | Area                                                                                                                    |
| ------------- | -------- | ----------------------------------------------------------------------------------------------------------------------- |
| researcher F. | 5        | Validator: accepted before fetching the spec, FIFO outputs, unbounded log reads, spec URI case, symlinks                |
| bayualdo1999  | 4        | Deploy screen and distributor tooling checks                                                                            |
| researcher    | 2        | Deploy record and distributor tooling checks                                                                            |
| mchr2314      | 8        | Bundle checks, funding helpers, SDK defaults, keeper parity                                                             |
| buffmaxx65    | 2        | Validator abstain after accept, spec cache                                                                              |
| Instanty      | 4        | Python job opening checks, validator state file, network deadlines, provider authorisation memory                       |
| researcher R. | 4        | Evidence check, validator output disk limit, whole-job deadline, Python canonical strings                               |
| researcher    | 1        | Validator accept policy (a 1-wei job could hold a bond)                                                                 |
| researcher    | 2        | Reputation read: feedback joined to its settlement by vote hash alone, several settlements in one transaction           |
| alice         | 3        | Funded-job check against the offer's terms, input downloads (redirects, private addresses), queue signers without stake |
| researcher    | 2        | Git inputs (address check, redirects), a failing queue request retried without end                                      |
| Tsaqif        | 1        | Reputation read: a retried rejection was left out of the score                                                          |
| researcher    | 2        | Verifier address ranges (link-local, site-local and NAT64 IPv6), research judge reading rules from a brief              |
| researcher    | 1        | Queue worker re-running a request that takes no more signatures                                                         |
| andewa        | 2        | Handover settlement counting refused events, refund alerts of the deploy monitor                                        |
| researcher    | 3        | Install step reading a checkout's `.npmrc`, usage page of a revoked key, Python task file check                         |

## Automated analysis and tests

Run in CI on every pull request; a change that adds an untriaged result fails the build.

- `forge test`: more than 450 tests (unit, fuzz and six invariant suites), all passing on `main`.
- Base Mainnet fork tests against the deployed tokens, registries and Safes.
- Halmos symbolic proofs, Slither (0 untriaged results), Aderyn against a triaged baseline
  ([aderyn-baseline.json](../security/aderyn-baseline.json)), Mythril, CodeQL.
- Bytecode record: a clean build must reproduce the bytecode of every deployed contract
  ([bytecode.json](../contracts/deploy/bytecode.json)).
- Internal multi-layer review of 2026-10-17: [security/2026-10-17](../security/2026-10-17/report.md).

## Reporting

Report privately as described in [SECURITY.md](../SECURITY.md). Rewards: [bug-bounty.md](bug-bounty.md).
