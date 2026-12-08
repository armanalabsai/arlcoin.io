import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CERTIFIED_ESCROWS,
  WORK_CERTIFICATE,
  certifiableIndex,
  certificateTokenId,
  certificateUrl,
} from "../../lib/certificate.ts";

const OTHER = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";

describe("work certificate", () => {
  it("matches the deployed certificate's escrow pairs (docs/mainnet-services.md)", () => {
    assert.equal(WORK_CERTIFICATE, "0x96A06c45A2c1F653CE7038c76438281ADCB7dc74");
    assert.deepEqual(CERTIFIED_ESCROWS.ARL, {
      index: 0n,
      evaluator: "0x752B276908cBAd2646144d5363Af89690682Fc29",
    });
    assert.deepEqual(CERTIFIED_ESCROWS.USDC, {
      index: 1n,
      evaluator: "0x5341Eb853d864B4E9968C855CCcB778a7B1EB0B3",
    });
  });

  it("computes the token id as tokenIdOf does", () => {
    assert.equal(certificateTokenId(0n, 7n), 7n);
    assert.equal(certificateTokenId(1n, 2n), (1n << 128n) | 2n);
  });

  it("certifies only a completed job decided by the escrow's verified evaluator", () => {
    const arl = CERTIFIED_ESCROWS.ARL.evaluator;
    const usdc = CERTIFIED_ESCROWS.USDC.evaluator;
    assert.equal(certifiableIndex({ status: "Completed", evaluator: arl, token: "ARL" }), 0n);
    assert.equal(certifiableIndex({ status: "Completed", evaluator: arl, token: undefined }), 0n);
    assert.equal(certifiableIndex({ status: "Completed", evaluator: usdc, token: "USDC" }), 1n);
    assert.equal(certifiableIndex({ status: "Completed", evaluator: usdc, token: "ARL" }), null);
    assert.equal(certifiableIndex({ status: "Completed", evaluator: OTHER, token: "ARL" }), null);
    assert.equal(certifiableIndex({ status: "Expired", evaluator: arl, token: "ARL" }), null);
    assert.equal(certifiableIndex({ status: "Submitted", evaluator: arl, token: "ARL" }), null);
  });

  it("links to the token on BaseScan", () => {
    assert.equal(
      certificateUrl(5n),
      "https://basescan.org/nft/0x96A06c45A2c1F653CE7038c76438281ADCB7dc74/5",
    );
  });
});
