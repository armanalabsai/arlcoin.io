import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { canonical, check, keccak256, pushedSelectors } from "./check.mjs";

const sample = JSON.parse(readFileSync(new URL("./evidence.sample.json", import.meta.url), "utf8"));
const text = (s) => new TextEncoder().encode(s);

describe("keccak256", () => {
  it("matches the known vectors", () => {
    assert.equal(
      keccak256(new Uint8Array(0)),
      "0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",
    );
    assert.equal(
      keccak256(text("abc")),
      "0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45",
    );
    assert.equal(keccak256(text("transfer(address,uint256)")).slice(0, 10), "0xa9059cbb");
  });
});

describe("contract-guard check", () => {
  it("reproduces the sample claim", () => {
    const r = check(sample);
    assert.equal(r.matches_claim, true);
    assert.deepEqual(r.mismatches, []);
    assert.equal(r.computed.code_size, (sample.runtime_code.length - 2) / 2);
  });

  it("names the field when a claim is wrong", () => {
    const r = check({ ...sample, claimed: { ...sample.claimed, code_size: 1 } });
    assert.equal(r.matches_claim, false);
    assert.deepEqual(r.mismatches, ["code_size"]);
  });

  it("does not approve evidence that claims nothing", () => {
    assert.equal(check({ ...sample, claimed: {} }).matches_claim, false);
  });

  it("reads the implementation from the EIP-1967 slot", () => {
    const slot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
    const value = `0x${"00".repeat(12)}${"ab".repeat(20)}`;
    const r = check({ ...sample, storage: { [slot]: value }, claimed: {} });
    assert.equal(r.computed.is_eip1967_proxy, true);
    assert.equal(r.computed.eip1967_implementation, `0x${"ab".repeat(20)}`);
  });

  it("ignores selector bytes that are only push data", () => {
    // PUSH5 with pause()'s selector inside its data, then a real PUSH4 of paused().
    const code = Uint8Array.from([
      0x64, 0x84, 0x56, 0xcb, 0x59, 0x00, 0x63, 0x5c, 0x97, 0x5a, 0xbb,
    ]);
    const found = pushedSelectors(code);
    assert.equal(found.has("0x8456cb59"), false);
    assert.equal(found.has("0x5c975abb"), true);
  });

  it("writes keys in sorted order", () => {
    assert.equal(canonical({ b: 1, a: [true, null] }), '{"a":[true,null],"b":1}');
  });
});
