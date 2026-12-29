import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { arlForUsdc, capTick, MIN_POOL_LIQUIDITY, poolTick, usdPerArl } from "../src/arlPrice.ts";

// Tick 292399 is what the ARL/USDC pool read on 17 Dec 2026: about 0.20 USD per ARL.
const TICK = 292_399;
// The official positions hold about 4e17 of liquidity while the price is in their range.
const DEEP = 4n * 10n ** 17n;

describe("live ARL price", () => {
  it("turns 0.008 USDC into the ARL it is worth", () => {
    assert.ok(Math.abs(usdPerArl(TICK) - 0.2) < 0.005);
    const arl = arlForUsdc(8000n, TICK, 10);
    // 0.008 / ~0.2 = ~0.04 ARL.
    assert.ok(arl > 39n * 10n ** 15n && arl < 41n * 10n ** 15n, arl.toString());
  });

  it("never values ARL above the cap, so a pushed-up pool price saves nothing", () => {
    const pumped = TICK - 46_052; // about 100 times the price
    assert.equal(arlForUsdc(8000n, pumped, 0.2), 4n * 10n ** 16n);
  });

  it("asks for more ARL when the price falls", () => {
    assert.ok(arlForUsdc(8000n, TICK + 6932, 0.2) > arlForUsdc(8000n, TICK, 0.2));
  });

  it("averages the tick over 30 minutes, or falls back to the current one", async () => {
    const twap = {
      readContract: (({ functionName }: { functionName: string }) =>
        Promise.resolve(
          functionName === "observe"
            ? [[0n, BigInt(TICK) * 1800n], []]
            : functionName === "liquidity"
              ? DEEP
              : [0n, 1, 0, 0, 0, 0, true],
        )) as never,
    };
    assert.equal(await poolTick(twap), TICK);
    const spot = {
      readContract: (({ functionName }: { functionName: string }) =>
        functionName === "observe"
          ? Promise.reject(new Error("OLD"))
          : Promise.resolve(
              functionName === "liquidity" ? DEEP : [0n, 1234, 0, 0, 0, 0, true],
            )) as never,
    };
    assert.equal(await poolTick(spot), 1234);
  });

  // On 28 Dec 2026 a dust sale pushed the pool's tick to 887271, above every position: nothing
  // can be traded there, so it is no price.
  it("does not take a tick the pool holds no liquidity at for a price", async () => {
    const pool = (liquidity: bigint, tick: number, twap?: number) => ({
      readContract: (({ functionName }: { functionName: string }) =>
        functionName === "liquidity"
          ? Promise.resolve(liquidity)
          : functionName === "observe"
            ? twap === undefined
              ? Promise.reject(new Error("OLD"))
              : Promise.resolve([[0n, BigInt(twap) * 1800n], []])
            : Promise.resolve([0n, tick, 0, 0, 0, 0, true])) as never,
    });
    assert.ok(Math.abs(usdPerArl(capTick()) - 0.2) < 0.0001);
    assert.equal(await poolTick(pool(0n, 887_271)), capTick());
    // Held there for half an hour, the average says the same and is not believed either.
    assert.equal(await poolTick(pool(0n, 887_271, 887_271)), capTick());
    // A few wei of liquidity put under the pushed tick do not make it a price.
    assert.equal(await poolTick(pool(MIN_POOL_LIQUIDITY - 1n, 400_000)), capTick());
    assert.equal(await poolTick(pool(MIN_POOL_LIQUIDITY, 300_000)), 300_000);
    assert.equal(await poolTick(pool(0n, 887_271), undefined, 0.1), capTick(0.1));
    // The fee is then the ARL worth it at the cap, not a number nobody could pay.
    assert.equal(arlForUsdc(8000n, await poolTick(pool(0n, 887_271)), 0.2), 4n * 10n ** 16n);
  });
});
