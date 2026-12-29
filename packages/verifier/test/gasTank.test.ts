import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { gasTankOf, refillDue } from "../src/gasTank.ts";

const LOW = 500_000_000_000_000n; // 0.0005 ETH
const DAY = 86_400n;
const NOW = 1_800_000_000n;
const view = {
  listed: true,
  balance: LOW - 1n,
  lowMark: LOW,
  lastRefill: 0n,
  minInterval: DAY,
  now: NOW,
};

describe("gas tank refill", () => {
  it("asks when the wallet is listed, under the low mark and was never refilled", () => {
    assert.equal(refillDue(view), true);
  });

  it("does not ask for a wallet the tank does not list", () => {
    assert.equal(refillDue({ ...view, listed: false }), false);
  });

  it("does not ask at or above the low mark", () => {
    assert.equal(refillDue({ ...view, balance: LOW }), false);
    assert.equal(refillDue({ ...view, balance: LOW + 1n }), false);
  });

  it("does not ask again inside the tank's interval, and asks when it has passed", () => {
    assert.equal(refillDue({ ...view, lastRefill: NOW - DAY + 1n }), false);
    assert.equal(refillDue({ ...view, lastRefill: NOW - DAY }), true);
  });

  it("reads the tank's address from ARL_GAS_TANK, and takes none when it is unset", () => {
    assert.equal(gasTankOf({}), undefined);
    assert.equal(gasTankOf({ ARL_GAS_TANK: "  " }), undefined);
    assert.equal(
      gasTankOf({ ARL_GAS_TANK: " 0x2626664c2603336E57B271c5C0b26F421741e481 " }),
      "0x2626664c2603336E57B271c5C0b26F421741e481",
    );
    assert.throws(() => gasTankOf({ ARL_GAS_TANK: "0x1234" }), /ARL_GAS_TANK is not an address/);
  });
});
