import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FIRST_PARTY_CLIENTS, isFirstParty, markFirstParty } from "../src/firstParty.ts";

describe("first-party clients", () => {
  it("matches the team's client wallets in any letter case", () => {
    for (const a of FIRST_PARTY_CLIENTS) assert.equal(isFirstParty(a.toLowerCase()), true);
    assert.equal(isFirstParty("0x2907ca4052d792c64f0a72c98e4d1d354dc7a871"), true);
    assert.equal(isFirstParty("0x0000000000000000000000000000000000000001"), false);
  });

  it("flags each outcome by its client", () => {
    const out = markFirstParty([
      { client: "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA", outcome: "completed" },
      { client: "0x0000000000000000000000000000000000000001", outcome: "completed" },
    ]);
    assert.deepEqual(
      out.map((o) => o.first_party),
      [true, false],
    );
    assert.equal(out[0]?.outcome, "completed");
  });
});
