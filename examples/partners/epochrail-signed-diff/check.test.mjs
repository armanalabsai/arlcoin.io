import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, it } from "node:test";

import { checkEvidence, EPOCHRAIL_KEYS, EVIDENCE_VERSION } from "./check.mjs";

// A test key stands in for EpochRail's: the tests sign with it and pass it as the trusted key.
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const rawPublic = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
const KEYS = { "test-key": rawPublic.toString("base64") };

const PATHNAME = "/x402/v1/trials/diffs";
const TIMESTAMP = "2026-12-05T10:00:00.000Z";
const BODY = Buffer.from(
  JSON.stringify({
    ok: true,
    count: 2,
    events: [{ nctId: "NCT00000001" }, { nctId: "NCT00000002" }],
  }),
  "utf8",
);

function evidence(over = {}) {
  const timestamp = over.timestamp ?? TIMESTAMP;
  const pathname = over.signedPathname ?? PATHNAME;
  const body = over.signedBody ?? BODY;
  const signed = Buffer.concat([Buffer.from(`${timestamp}\n${pathname}\n`, "utf8"), body]);
  return {
    version: EVIDENCE_VERSION,
    issuer: "https://epochrail.com",
    key_id: "test-key",
    pathname: PATHNAME,
    timestamp: TIMESTAMP,
    signature_base64: sign(null, signed, privateKey).toString("base64"),
    body_base64: BODY.toString("base64"),
    ...over.fields,
  };
}

describe("EpochRail signed response check", () => {
  it("accepts a response signed over timestamp, pathname and raw body", () => {
    const result = checkEvidence(evidence(), KEYS);
    assert.equal(result.ok, true, result.reason);
    assert.equal(result.events, 2);
    assert.equal(result.body_bytes, BODY.length);
    assert.match(result.body_sha256, /^0x[0-9a-f]{64}$/);
  });

  it("reproduces the claimed fields or rejects", () => {
    const good = checkEvidence(evidence(), KEYS);
    const claimed = { body_sha256: good.body_sha256, events: 2 };
    assert.equal(checkEvidence(evidence({ fields: { claimed } }), KEYS).ok, true);
    const wrong = checkEvidence(evidence({ fields: { claimed: { events: 3 } } }), KEYS);
    assert.equal(wrong.ok, false);
    assert.equal(wrong.reason, "claimed events count is not reproduced");
  });

  it("rejects a body changed after signing", () => {
    const changed = Buffer.from(BODY.toString("utf8").replace("NCT00000002", "NCT00000003"));
    const result = checkEvidence(
      evidence({ fields: { body_base64: changed.toString("base64") } }),
      KEYS,
    );
    assert.equal(result.reason, "signature does not verify");
  });

  it("rejects a body that was re-serialized", () => {
    const pretty = Buffer.from(JSON.stringify(JSON.parse(BODY.toString("utf8")), null, 2));
    const result = checkEvidence(
      evidence({ fields: { body_base64: pretty.toString("base64") } }),
      KEYS,
    );
    assert.equal(result.reason, "signature does not verify");
  });

  it("rejects another timestamp or another route", () => {
    const later = evidence({ fields: { timestamp: "2026-12-06T10:00:00.000Z" } });
    assert.equal(checkEvidence(later, KEYS).reason, "signature does not verify");
    const other = evidence({ fields: { pathname: "/x402/v1/sec/diffs" } });
    assert.equal(checkEvidence(other, KEYS).reason, "signature does not verify");
  });

  it("rejects a key that is not trusted, even one carried in the evidence", () => {
    const swapped = evidence({ fields: { public_key_base64: KEYS["test-key"] } });
    const result = checkEvidence(swapped, EPOCHRAIL_KEYS);
    assert.equal(result.reason, "key_id is not a trusted EpochRail key");
  });

  it("rejects a pathname with a query string or a trailing slash", () => {
    const query = evidence({ fields: { pathname: `${PATHNAME}?limit=5` } });
    assert.equal(checkEvidence(query, KEYS).ok, false);
    const slash = evidence({ fields: { pathname: `${PATHNAME}/` } });
    assert.equal(checkEvidence(slash, KEYS).reason, "pathname has a trailing slash");
  });

  it("rejects malformed evidence", () => {
    assert.equal(checkEvidence(null, KEYS).ok, false);
    assert.equal(checkEvidence({ version: "other" }, KEYS).ok, false);
    assert.equal(checkEvidence(evidence({ fields: { timestamp: "yesterday" } }), KEYS).ok, false);
    assert.equal(checkEvidence(evidence({ fields: { signature_base64: "AAAA" } }), KEYS).ok, false);
    assert.equal(
      checkEvidence(evidence({ fields: { body_base64: "not base64!" } }), KEYS).ok,
      false,
    );
  });

  it("pins EpochRail's published key", () => {
    const key = Buffer.from(EPOCHRAIL_KEYS["pit-ed25519-2026-01"], "base64");
    assert.equal(key.length, 32);
  });
});
