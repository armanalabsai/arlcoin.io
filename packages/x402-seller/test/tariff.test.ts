import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { FEE_FLOOR, usdPrice, verificationFee } from "../src/tariff.ts";

describe("the verification tariff", () => {
  it("is 1% of the job's value", () => {
    assert.equal(verificationFee(100_000_000n), 1_000_000n); // 100 USDC -> 1 USDC
    assert.equal(verificationFee(7_350_000n), 73_500n); // 7.35 USDC -> 0.0735 USDC
  });

  it("is never below the floor", () => {
    assert.equal(verificationFee(0n), FEE_FLOOR);
    assert.equal(verificationFee(1_000_000n), FEE_FLOOR); // 1% of 1 USDC is 0.01
    assert.equal(verificationFee(5_000_000n), FEE_FLOOR); // exactly the floor
    assert.equal(verificationFee(5_000_100n), 50_001n);
  });

  it("rounds a fraction of a unit up", () => {
    assert.equal(verificationFee(5_000_001n), 50_001n);
  });

  it("refuses a negative value", () => {
    assert.throws(() => verificationFee(-1n), RangeError);
  });

  it("writes amounts as x402 prices", () => {
    assert.equal(usdPrice(50_000n), "$0.05");
    assert.equal(usdPrice(1_000_000n), "$1");
    assert.equal(usdPrice(73_500n), "$0.0735");
    assert.equal(usdPrice(12_345_678n), "$12.345678");
  });
});
