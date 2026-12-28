import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { findings } from "./validator-watch.mjs";

const A = "0xdAa1EFD5E765Baf67D8013C1c67039945819B760";
const B = "0x394846C9E1161A07471F9e8baEda77E4AEa85fa1";
const NOW = 1_798_438_020;
const MIN = 300_000_000_000_000n; // 0.0003 ETH
const base = { watched: [A, B], now: NOW, windowSeconds: 900, minWei: MIN };
const seen = (validator, ago) => ({ validator, lastSeen: NOW - ago });
const funded = new Map([
  [A.toLowerCase(), 950_000_000_000_000n],
  [B.toLowerCase(), 950_000_000_000_000n],
]);

describe("validator watch", () => {
  it("finds nothing when every watched validator is online and funded", () => {
    assert.deepEqual(findings({ ...base, online: [seen(A, 3), seen(B, 5)], balances: funded }), []);
  });

  it("names a validator that is not in the online list", () => {
    const out = findings({ ...base, online: [seen(A, 3)], balances: funded });
    assert.equal(out.length, 1);
    assert.match(out[0], new RegExp(`${B} is offline`));
  });

  it("names a validator last seen before the window, with how long ago", () => {
    const out = findings({ ...base, online: [seen(A, 3), seen(B, 3600)], balances: funded });
    assert.deepEqual(out, [`${B} is offline: last seen 60 minutes ago`]);
  });

  it("matches addresses whatever their case", () => {
    const online = [seen(A.toLowerCase(), 3), seen(B.toUpperCase().replace("0X", "0x"), 3)];
    assert.deepEqual(findings({ ...base, online, balances: funded }), []);
  });

  it("names a validator whose gas is under the floor, with the amount", () => {
    const balances = new Map([...funded, [A.toLowerCase(), 120_000_000_000_000n]]);
    const out = findings({ ...base, online: [seen(A, 3), seen(B, 3)], balances });
    assert.deepEqual(out, [`${A} has 0.00012 ETH for gas, under 0.0003`]);
  });

  it("says so when a balance could not be read, instead of passing", () => {
    const balances = new Map([[A.toLowerCase(), 950_000_000_000_000n]]);
    const out = findings({ ...base, online: [seen(A, 3), seen(B, 3)], balances });
    assert.deepEqual(out, [`${B}: the gas balance could not be read`]);
  });
});
