import assert from "node:assert/strict";
import { describe, it } from "node:test";
import process from "node:process";

import { BUILDER_SUFFIX, builderSuffix } from "../src/chain.ts";

describe("builderSuffix", () => {
  it("is the ERC-8021 schema 0 suffix of ARL's Builder Code bc_3h7lu5h0", () => {
    const code = Buffer.from("bc_3h7lu5h0").toString("hex");
    assert.equal(BUILDER_SUFFIX, `0x${code}0b00${"8021".repeat(8)}`);
  });

  it("goes on Base Mainnet only, and ARL_BUILDER_ATTRIBUTION=off leaves it out", () => {
    assert.equal(builderSuffix(8_453), BUILDER_SUFFIX);
    assert.equal(builderSuffix(84_532), undefined);
    assert.equal(builderSuffix(42_220), undefined);
    process.env.ARL_BUILDER_ATTRIBUTION = "off";
    try {
      assert.equal(builderSuffix(8_453), undefined);
    } finally {
      delete process.env.ARL_BUILDER_ATTRIBUTION;
    }
  });
});
