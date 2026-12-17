// The ARL price for paid record checks, read live from the official ARL/USDC Uniswap v3 pool on
// Base (owner, 17 Dec 2026: "always the ARL worth 0.008 USDC, computed at the moment").
//
// The pool holds USDC as token0 (6 decimals) and ARL as token1 (18 decimals), so 1.0001^tick is
// ARL base units per USDC base unit. The tick is the 30-minute average when the pool keeps enough
// history, else the current one. The pool is shallow, so a pushed-up price is never believed
// beyond a cap: ARL is valued at most at ARL_PRICE_CAP_USD (default the 0.20 USD launch price).

import { parseAbi, type Address, type PublicClient } from "viem";

export const ARL_USDC_POOL: Address = "0xBE1c1d2Cd686c3dFEC9221C472A1421B71479b72";
export const TWAP_SECONDS = 1800;
/** ARL is valued at no more than this many USD (the launch price) unless configured otherwise. */
export const DEFAULT_PRICE_CAP_USD = 0.2;

const POOL_ABI = parseAbi([
  "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)",
  "function observe(uint32[] secondsAgos) view returns (int56[], uint160[])",
]);

type Reader = Pick<PublicClient, "readContract">;

/** The pool's tick: the 30-minute average when available, else the current one. */
export async function poolTick(client: Reader, pool: Address = ARL_USDC_POOL): Promise<number> {
  try {
    const [cumulatives] = await client.readContract({
      address: pool,
      abi: POOL_ABI,
      functionName: "observe",
      args: [[TWAP_SECONDS, 0]],
    });
    const [then, now] = cumulatives;
    if (then !== undefined && now !== undefined) {
      return Math.floor(Number(now - then) / TWAP_SECONDS);
    }
  } catch {
    // Not enough history in the pool: fall back to the current tick.
  }
  const slot0 = await client.readContract({ address: pool, abi: POOL_ABI, functionName: "slot0" });
  return slot0[1];
}

/**
 * ARL base units worth `usdcBase` USDC base units at `tick`, never fewer than ARL valued at the
 * cap would give. Rounded up.
 */
export function arlForUsdc(usdcBase: bigint, tick: number, capUsd = DEFAULT_PRICE_CAP_USD): bigint {
  if (usdcBase <= 0n) throw new RangeError("amount must be positive");
  if (!(capUsd > 0)) throw new RangeError("cap must be positive");
  const live = Math.ceil(Number(usdcBase) * Math.pow(1.0001, tick));
  const floor = Math.ceil((Number(usdcBase) * 1e12) / capUsd);
  return BigInt(Math.max(live, floor));
}

/** USD per ARL at `tick`, for display. */
export const usdPerArl = (tick: number): number => 1e12 / Math.pow(1.0001, tick);
