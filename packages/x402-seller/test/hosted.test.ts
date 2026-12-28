// The hosted Pages function wires the seller by hand, in plain JavaScript that no type check
// reads. Security report 2026-12-27: one transfer to the Treasury could pay a fee and buy a paid
// answer, unless the record of payments is told where the fee payments are kept.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const hosted = readFileSync(
  fileURLToPath(new URL("../../../functions/api/x402/[[path]].js", import.meta.url)),
  "utf8",
);

describe("the hosted wiring of the paid routes", () => {
  it("tells the record of payments where the fee payments are kept", () => {
    assert.match(hosted, /payments: d1Payments\(db, FEE_PAYMENTS\),/);
    assert.doesNotMatch(hosted, /d1Payments\(db\)/);
  });
});
