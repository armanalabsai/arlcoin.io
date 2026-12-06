import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, it } from "node:test";
import { canonical, checkStamp, entryHash } from "./check.mjs";

const WORK = "7 hours at 85.00 = 595.00";
const sha = (s) => createHash("sha256").update(s).digest("hex");

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  return { privateKey, pinned: raw.toString("base64") };
}

function stampFor(privateKey, verdict = "pass", work = WORK) {
  const stamp = {
    id: "cs_test",
    verdict,
    output_sha256: sha(work),
    checks: [{ id: 1, status: verdict, detail: "7 * 85.00 = 595.00 is right" }],
    time_epoch: 1796543285,
    reviewer: null,
  };
  stamp.entry_hash = entryHash(stamp);
  stamp.signature = sign(null, Buffer.from(stamp.entry_hash, "utf8"), privateKey).toString(
    "base64",
  );
  return stamp;
}

describe("canonical JSON", () => {
  it("sorts keys at every level and keeps array order", () => {
    assert.equal(
      canonical({ b: [2, { d: 1, c: null }], a: "é" }),
      '{"a":"é","b":[2,{"c":null,"d":1}]}',
    );
  });

  it("refuses a number without one canonical form", () => {
    assert.throws(() => canonical({ a: 0.1 }));
  });
});

describe("signed stamp", () => {
  const { privateKey, pinned } = keyPair();
  const stamp = stampFor(privateKey);

  it("passes a pass stamp signed by the pinned key about this work", () => {
    const r = checkStamp(stamp, Buffer.from(WORK), pinned);
    assert.equal(r.ok, true);
    assert.equal(r.verdict, "pass");
    assert.equal(r.work_sha256, sha(WORK));
  });

  it("fails an authentic stamp whose verdict is not pass", () => {
    const r = checkStamp(stampFor(privateKey, "fail"), Buffer.from(WORK), pinned);
    assert.equal(r.ok, false);
    assert.equal(r.checks.signature_valid, true);
    assert.equal(r.verdict, "fail");
  });

  it("fails a stamp changed after signing", () => {
    const forged = { ...stampFor(privateKey, "fail"), verdict: "pass" };
    const r = checkStamp(forged, Buffer.from(WORK), pinned);
    assert.equal(r.ok, false);
    assert.equal(r.checks.entry_hash_matches, false);
    forged.entry_hash = entryHash(forged);
    assert.equal(checkStamp(forged, Buffer.from(WORK), pinned).checks.signature_valid, false);
  });

  it("fails a valid stamp moved to other work", () => {
    const r = checkStamp(stamp, Buffer.from("7 hours at 85.00 = 600.00"), pinned);
    assert.equal(r.ok, false);
    assert.equal(r.checks.signature_valid, true);
    assert.equal(r.checks.stamp_is_about_this_work, false);
  });

  it("fails a stamp signed by a key that is not the pinned one", () => {
    const other = stampFor(keyPair().privateKey);
    const r = checkStamp(other, Buffer.from(WORK), pinned);
    assert.equal(r.ok, false);
    assert.equal(r.checks.signature_valid, false);
  });

  it("fails a document that is not a stamp, and a malformed key", () => {
    assert.equal(checkStamp(null, Buffer.from(WORK), pinned).ok, false);
    assert.equal(checkStamp([], Buffer.from(WORK), pinned).ok, false);
    assert.equal(checkStamp(stamp, Buffer.from(WORK), "not a key").ok, false);
  });
});
