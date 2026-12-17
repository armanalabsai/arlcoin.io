# Review of 2026-12-13: remediation

Status of the twelve findings an independent researcher (hrydarie) reported on 2026-12-13 against
commit `208d2c7`. Every finding was confirmed on `main` at `5337b0a` and fixed in pull request #578
(branch `fix/security-report-2026-12-13`). The findings concern the SDKs, agent plugins and
deployment tooling; no deployed contract changes and no funds were at risk.

| ID   | Fix                                                                                                                                                                       | Where                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| H-1  | [`arl-escrow` v0.3.0](../spec/x402-arl-escrow/v0.3.0/README.md): the job's client signs the job id (`X-ARL-Job-Signature`); the seller serves only that client            | `packages/sdk/src/payOnProof.ts`, `payVerified.ts`; `packages/python-sdk/.../pay_on_proof.py` |
| H-2  | The served-job record is one atomic claim (`UsedJobs.claim`, `add_if_new`)                                                                                                | Same                                                                                          |
| H-3  | Amounts must be plain decimal digits; anything else is refused, not read as zero                                                                                          | `packages/payment-guard`, `python-sdk/.../payment_guard.py`                                   |
| H-4  | `expected_output_hash` is compared with `outputHash`, the result without `spec_hash`                                                                                      | `packages/verifier/src/result.ts`                                                             |
| H-5  | Every recorded address is derived from sender and nonce and checked against the chain's receipt                                                                           | `packages/deploy/src/provenCreates.ts`, record CLIs                                           |
| H-6  | Full addresses on the deploy screen; a run file name outside a safe character set is refused                                                                              | `apps/dapp/lib/deploySteps.ts`                                                                |
| H-7  | `pinnedDeployments` pins ARL's escrow and evaluator on every allowed chain                                                                                                | `packages/sdk/src/verified.ts`                                                                |
| H-8  | A job must leave 15 minutes of work time beyond the evaluation windows (`WORK_MARGIN_SECONDS`)                                                                            | `packages/sdk/src/verified.ts`                                                                |
| H-9  | `arl_open_task` needs `spendLimits` (`ARL_MAX_BUDGET`, optional `ARL_ALLOWED_PROVIDERS` in ElizaOS)                                                                       | `packages/agentkit`, `packages/elizaos`                                                       |
| H-10 | As an AI agent tool the node refuses every operation that moves money or decides a job                                                                                    | `packages/n8n-nodes-arl`, `n8n-nodes-arl` 0.3.2                                               |
| H-11 | Job preparation refuses a provider that is the evaluator, a bond floor above uint96 and a deadline at the exact floor; a timed-out `docker run` job's container is killed | `packages/protocol/src/task.ts`, `packages/provider/src/runner.ts`                            |
| H-12 | Spec text with a fraction or exponent number is refused, as in Python                                                                                                     | `packages/verifier/src/spec.ts`                                                               |

Each fix has tests in the package it changes.

The report also discussed the escrow refund path (residual of ARL-2026-01). `ARLJobs` now treats a
refused refund like a refused payment: `claimRefund` expires the job and keeps the refund as
`refundOwedOf`, which only the client takes, to another address, with `claimRefundTo`. So a keeper's
or the evaluator's `claimRefund` never reverts for a client the token refuses
(`test_claimRefundForADeniedClientDefersTheRefund`). The escrows already on Base Mainnet keep their
code; the change applies to the escrows of the other six chains, whose plans are rebuilt from it at
the same addresses.
