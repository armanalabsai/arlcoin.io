# 2026-11-27: escrow as refund recipient, configure after funding

Two private reports from a researcher on 2026-11-27. Both are fixed in the source; they take effect on
Base Mainnet with the next `ARLJobs` and `ARLVerifiedEvaluator` deployment.

## 1. A job funded before it was configured could not be evaluated

`ARLVerifiedEvaluator.configure` ran only while the job was Open. A client who funded the job first
could no longer configure it, so no committee could ever vote and the escrow stayed locked until the
deadline, when `claimRefund` returned it. No funds could be lost, but the job was dead for its whole
duration.

Fix: `configure` also runs while the job is Funded, as long as the work has not been submitted. The
provider still has to approve the committee (`approveCommittee`) before any validator can accept, so
the provider is never bound by a committee it did not see. Once Submitted, `configure` still reverts.

Tests: `test_configureAfterFundingStillEvaluates` (fund, configure, approve, accept, submit, vote,
finalize: the provider is paid) and `test_RevertWhen_ConfigureOtherEvaluatorOrNotOpen` (configure after
submission reverts).

## 2. `claimRefundTo` and `claimPaymentTo` accepted the escrow itself as recipient

A client calling `claimRefundTo(jobId, address(jobs))`, or a provider calling
`claimPaymentTo(jobId, address(jobs))`, moved the budget to the escrow contract, which holds it
without any record of an owner. Only the caller could do this, to their own funds.

Fix: both functions revert with `ZeroAddress` when the recipient is the escrow, as they already did for
the zero address.

Tests: `test_claimRefundToRules` and `test_deniedClientTakesTheRefundToAnotherAddress` cover the new revert.

## Static analysis

Aderyn baseline: line moves only (`ARLVerifiedEvaluator.sol` after `configure`, `ARLJobs.sol:315` to
`:317`), no new result. Gas snapshot and bytecode record regenerated.
