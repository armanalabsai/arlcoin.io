import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { arlForUsdc, poolTick, usdPerArl } from "../src/arlPrice.ts";

// Tick 292399 is what the ARL/USDC pool read on 17 Dec 2026: about 0.20 USD per ARL.
const TICK = 292_399;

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
          functionName === "observe" ? [[0n, BigInt(TICK) * 1800n], []] : [0n, 1, 0, 0, 0, 0, true],
        )) as never,
    };
    assert.equal(await poolTick(twap), TICK);
    const spot = {
      readContract: (({ functionName }: { functionName: string }) =>
        functionName === "observe"
          ? Promise.reject(new Error("OLD"))
          : Promise.resolve([0n, 1234, 0, 0, 0, 0, true])) as never,
    };
    assert.equal(await poolTick(spot), 1234);
  });
});
