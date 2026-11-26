# Refused provider payment (security report 2026-11-26)

Reported privately by LixtrusX on 2026-11-26. Severity: Medium (bug bounty table).

## Finding

`ARLVerifiedEvaluator._settle` pays an approved job through `ARLJobs.complete`, which transferred
the escrow to the provider with `safeTransfer`. When the payment token refuses the provider (an
address on USDC's deny list), `complete` reverted, so `finalize` reverted with it:

- the approved job was never paid; after the deadline the escrow could only go back to the client;
- the revert rolled back the bond unlock, so the validators' bonds, and the stake behind them,
  stayed locked until the deadline;
- with both client and provider refused, the job could not leave `Submitted` at all and the bonds
  had no exit.

The refund path already tolerated a refused client (`RefundDeferred`, `claimRefundTo`); the
payment path had no equivalent. Nothing could be stolen: the escrow was always recoverable by the
client.

## Exposure

Only the USDC pair (escrow `0xE3eA0EAEc3Cf9DA2d0856A0f784A4B1671AeFD04`, evaluator
`0x7A00D45598Da7C13feEA8962fc1110FC4Db4D850`) can be affected; ARL has no deny list. The USDC
escrow had no jobs when the report arrived, so no payment or bond was ever affected. No USDC job
is opened until the fixed pair is deployed.

## Fix

`ARLJobs.complete` now pays through `_tryPay`. When the token refuses the provider (a revert with a
message longer than a custom error, or `false`), the job still completes, the amount stays in the
escrow as `unpaidOf[jobId]` (`PaymentDeferred`), and the provider takes it later with
`claimPaymentTo(jobId, recipient)`. An empty revert (out of gas) or a four-byte custom error is not
a refusal and still reverts, so a caller cannot turn a payment into a deferral by starving the call
of gas. `ARLVerifiedEvaluator` is unchanged; it needs a new instance only because it is bound to the
escrow it settles.

## Evidence

- Unit tests: `test_deniedProviderTakesThePaymentToAnotherAddress`,
  `test_RevertWhen_ClaimPaymentWithNothingUnpaid` (ARLJobs);
  `test_finalizeApprovedSettlesBondsWhenTheTokenRefusesTheProvider`,
  `test_finalizeApprovedSettlesBondsWhenTheTokenRefusesBothSides`,
  `test_RevertWhen_PaymentFailsWithoutAReason` (ARLVerifiedEvaluator).
- Invariant: the escrow balance equals the open budgets plus `unpaidOf`.
- Fork test `test-fork/DeniedProviderFork.t.sol`: real USDC on Base Mainnet at block 62,230,000,
  provider blacklisted by USDC's blacklister; the fixed pair settles, the bonds and the stake come
  free and the provider is paid to another address. Built on the reporter's reproduction.

## Deployment

A new USDC escrow and a USDC evaluator with the same parameters as the current one. The ARL pair
does not need a redeploy for this finding.

## Aderyn

`unsafe-erc20-operation src/ARLJobs.sol:315` is the low-level `transfer` call in `_tryPay`. It is
deliberate: the call must not revert on a token refusal. The return is checked like `SafeERC20`
does (no data from a contract with code, or a `true` word), an empty or four-byte revert is
re-raised, and the state (`Completed`, `unpaidOf`) is written before the call under
`nonReentrant`. Added to `aderyn-baseline.json`.
