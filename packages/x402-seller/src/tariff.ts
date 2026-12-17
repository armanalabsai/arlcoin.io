// The verification tariff the owner set for paid use from partner networks: 1% of the job's value,
// never less than a small floor, in USDC with 6 decimals. Whole atomic units only, rounded up, so
// the fee is never a fraction below what was quoted.

export const USDC_DECIMALS = 6;
export const FEE_BPS = 100n; // 1%
export const FEE_FLOOR = 50_000n; // 0.05 USDC

/** The fee, in atomic USDC, for verifying a job worth `jobValue` atomic USDC. */
export function verificationFee(jobValue: bigint): bigint {
  if (jobValue < 0n) throw new RangeError("job value must not be negative");
  const share = (jobValue * FEE_BPS + 9_999n) / 10_000n;
  return share > FEE_FLOOR ? share : FEE_FLOOR;
}

/** An atomic USDC amount as the "$0.05" form x402 prices are written in. */
export function usdPrice(atomic: bigint): string {
  if (atomic < 0n) throw new RangeError("amount must not be negative");
  const unit = 10n ** BigInt(USDC_DECIMALS);
  const cents = (atomic % unit).toString().padStart(USDC_DECIMALS, "0").replace(/0+$/, "");
  return `$${atomic / unit}${cents ? `.${cents}` : ""}`;
}
