import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { OPEN_SOURCE_CHECKS, badgeUrl, proofUrl } from "../../src/content/openSource.ts";

describe("open-source page", () => {
  it("lists each repository once, with a full commit and a request id", () => {
    const repos = OPEN_SOURCE_CHECKS.map((c) => c.repo);
    assert.equal(new Set(repos).size, repos.length);
    for (const c of OPEN_SOURCE_CHECKS) {
      assert.match(c.repo, /^[\w.-]+\/[\w.-]+$/);
      assert.match(c.commit, /^[0-9a-f]{40}$/);
      assert.match(c.requestId, /^0x[0-9a-f]{64}$/);
    }
  });

  it("links the proof page and the badge of the same request", () => {
    const id = OPEN_SOURCE_CHECKS[0]!.requestId;
    assert.equal(proofUrl(id), `https://arlcoin.io/verify/?id=${id}`);
    assert.equal(badgeUrl(id), `https://arlcoin.io/api/v1/verifications/${id}/badge.svg`);
  });
});
