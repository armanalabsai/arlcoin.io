# Evaluator v12 Aderyn triage (2026-12-24)

The v12 revision (task 3 items 1 to 5, on top of the v11 code) moved most
`ARLVerifiedEvaluator` lines, so the baseline entries were remapped to the same
statements at their new lines. The classes are the ones already triaged in
`security/2026-10-17/triage.md` and the later evaluator triage notes:

- `costly-loop` / `require-revert-in-loop` in `configure`, `_unlock` and
  `_slashAbsent`: the committee is capped at `MAX_COMMITTEE` (7), so the loops
  are bounded; the revert in the configure loop is the committee validation.
- `reentrancy-state-change` on the escrow reads (`getJob`, `paymentToken`,
  `deliverableOf`, `submittedAt`) in the constructor, `unstakeTo`, `configure`,
  `approveCommittee`, `accept`, `startVoting`, `vote`, `closeUndecided`,
  `finalize`, `resolve`, `expireDispute`, `release` and `_unlock`: the escrow
  is this deployment's own `ARLJobs`, the reads are view calls, and every
  token-moving entry point is `nonReentrant`. The sibling escrow's
  `paymentToken` read in the constructor is the same shape: a view call on the
  sibling pair's escrow, fixed at deployment, before the immutable is set.
- `unchecked-return` on `_unlock` in `finalize` and `expireDispute`: the
  returned burned total is zero on those paths by construction (`slash` is
  false), so there is nothing to burn.
- `large-numeric-literal` and `literal-instead-of-constant`: the registry gas
  constants, the bond basis-point divisor, and the 32-byte word checks in the
  capped registry calls, as before.
- `unsafe-erc20-operation` in `ARLJobs` is the low-level transfer whose return
  data is checked by hand, as before.

No new detector class appears in this revision.
