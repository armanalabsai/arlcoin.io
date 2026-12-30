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
// then taken at the cap. The same holds while the pool holds almost no USDC, and for an average
// that the current tick has already left.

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
/** USDC on Base, the pool's token0. */
export const POOL_USDC: Address = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
/**
 * The least USDC the pool must hold for its tick to count as a price: 1,000 USDC. Liquidity units
 * say nothing about value at a far tick, where a position of dust has as many as a real one in
 * range; USDC in the pool is what a seller of ARL could actually be paid with (security report
 * 2026-12-29).
 */
export const MIN_POOL_USDC = 1_000_000_000n;

const POOL_ABI = parseAbi([
  "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)",
  "function observe(uint32[] secondsAgos) view returns (int56[], uint160[])",
  "function liquidity() view returns (uint128)",
]);
const TOKEN_ABI = parseAbi(["function balanceOf(address) view returns (uint256)"]);

type Reader = Pick<PublicClient, "readContract">;

/** The tick at which ARL is worth `capUsd`, rounded towards the dearer side. */
export const capTick = (capUsd = DEFAULT_PRICE_CAP_USD): number =>
  Math.floor(Math.log(1e12 / capUsd) / Math.log(1.0001));

/**
 * The pool's tick: the dearer for ARL of the 30-minute average and the current tick, or the
 * current one alone when the pool keeps too little history. An average the current tick has
 * already left is a push that was taken back, and a tick pushed just now has no average behind
 * it; neither is believed. When the pool holds less than `MIN_POOL_LIQUIDITY` at its tick, or
 * less than `MIN_POOL_USDC` in all, the tick of the cap instead.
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
  const usdc = await client.readContract({
    address: POOL_USDC,
    abi: TOKEN_ABI,
    functionName: "balanceOf",
    args: [pool],
  });
  if (usdc < MIN_POOL_USDC) return capTick(capUsd);
  const slot0 = await client.readContract({ address: pool, abi: POOL_ABI, functionName: "slot0" });
  const spot = slot0[1];
  try {
    const [cumulatives] = await client.readContract({
      address: pool,
      abi: POOL_ABI,
      functionName: "observe",
      args: [[TWAP_SECONDS, 0]],
    });
    const [then, now] = cumulatives;
    if (then !== undefined && now !== undefined) {
      // The lower tick is the one at which ARL is worth more.
      return Math.min(Math.floor(Number(now - then) / TWAP_SECONDS), spot);
    }
  } catch {
    // Not enough history in the pool: fall back to the current tick.
  }
  return spot;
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
