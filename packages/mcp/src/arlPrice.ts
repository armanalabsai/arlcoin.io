// The ARL price for paid record checks, read live from the official ARL/USDC Uniswap v3 pool on
// Base (owner, 17 Dec 2026: "always the ARL worth 0.008 USDC, computed at the moment").
//
// The pool holds USDC as token0 (6 decimals) and ARL as token1 (18 decimals), so 1.0001^tick is
// ARL base units per USDC base unit. The tick is the 30-minute average when the pool keeps enough
// history, else the current one. The pool is shallow, so a pushed-up price is never believed
// beyond a cap: ARL is valued at most at ARL_PRICE_CAP_USD (default the 0.20 USD launch price).
//
// A tick is a price only where something can be traded. The official liquidity ends at the launch
// price, and a sale of dust moves the tick through the empty range past it at no cost (it stood
// at 887271 on 28 Dec 2026). So a tick the pool holds too little liquidity at is not read: ARL is
// then taken at the cap.

import { parseAbi, type Address, type PublicClient } from "viem";

export const ARL_USDC_POOL: Address = "0xBE1c1d2Cd686c3dFEC9221C472A1421B71479b72";
export const TWAP_SECONDS = 1800;
/** ARL is valued at no more than this many USD (the launch price) unless configured otherwise. */
export const DEFAULT_PRICE_CAP_USD = 0.2;
/**
 * The least in-range liquidity a tick needs to count as a price: about 1/400 of what the official
 * positions hold in their range. Holding this much at a pushed tick takes real tokens, not dust.
 */
export const MIN_POOL_LIQUIDITY = 10n ** 15n;

const POOL_ABI = parseAbi([
  "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)",
  "function observe(uint32[] secondsAgos) view returns (int56[], uint160[])",
  "function liquidity() view returns (uint128)",
]);

type Reader = Pick<PublicClient, "readContract">;

/** The tick at which ARL is worth `capUsd`, rounded towards the dearer side. */
export const capTick = (capUsd = DEFAULT_PRICE_CAP_USD): number =>
  Math.floor(Math.log(1e12 / capUsd) / Math.log(1.0001));

/**
 * The pool's tick: the 30-minute average when available, else the current one. When the pool
 * holds less than `MIN_POOL_LIQUIDITY` at its tick, the tick of the cap instead.
 */
export async function poolTick(
  client: Reader,
  pool: Address = ARL_USDC_POOL,
  capUsd = DEFAULT_PRICE_CAP_USD,
): Promise<number> {
  const liquidity = await client.readContract({
    address: pool,
    abi: POOL_ABI,
    functionName: "liquidity",
  });
  if (liquidity < MIN_POOL_LIQUIDITY) return capTick(capUsd);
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
