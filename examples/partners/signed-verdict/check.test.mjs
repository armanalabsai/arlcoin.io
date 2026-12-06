import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { checkVerdict, eventId, liftX, mul, nip01, taggedHash, verifySchnorr } from "./check.mjs";

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = liftX(0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n);
const hex = (n) => n.toString(16).padStart(64, "0");
const sha = (s) => createHash("sha256").update(s).digest("hex");

/** BIP-340 signing with a fixed nonce, for the tests only. */
function sign(msgHex, secret, nonce) {
  let d = secret;
  const pub = mul(G, d);
  if (pub[1] & 1n) d = N - d;
  let k = nonce;
  const R = mul(G, k);
  if (R[1] & 1n) k = N - k;
  const e =
    BigInt(
      `0x${taggedHash(
        "BIP0340/challenge",
        Buffer.from(hex(R[0]), "hex"),
        Buffer.from(hex(pub[0]), "hex"),
        Buffer.from(msgHex, "hex"),
      ).toString("hex")}`,
    ) % N;
  return { sig: hex(R[0]) + hex((k + e * d) % N), pubkey: hex(pub[0]) };
}

const TERMS = "Job 7 on Base (8453): run the tests of example/repo at commit abc and report.";

function signedVerdict(verdict, terms = TERMS, secret = 0x1234567890abcdefn) {
  const content = JSON.stringify({ artifact_hash: sha(terms), verdict });
  const pubkey = hex(mul(G, secret)[0]);
  const event = { pubkey, created_at: 1788447413, kind: 30078, tags: [["t", "proof"]], content };
  event.id = eventId(event);
  event.sig = sign(event.id, secret, 0xfeedfacen).sig;
  return event;
}

describe("BIP-340", () => {
  it("accepts the standard's test vectors 0 and 1", () => {
    assert.ok(
      verifySchnorr(
        "e907831f80848d1069a5371b402410364bdf1c5f8307b0084c55f1ce2dca821525f66a4a85ea8b71e482a74f382d2ce5ebeee8fdb2172f477df4900d310536c0",
        "0".repeat(64),
        "f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9",
      ),
    );
    assert.ok(
      verifySchnorr(
        "6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de33418906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0a",
        "243f6a8885a308d313198a2e03707344a4093822299f31d0082efa98ec4e6c89",
        "dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659",
      ),
    );
  });

  it("refuses a signature for another message or key", () => {
    const m = sha("a");
    const { sig, pubkey } = sign(m, 5n, 9n);
    assert.ok(verifySchnorr(sig, m, pubkey));
    assert.equal(verifySchnorr(sig, sha("b"), pubkey), false);
    assert.equal(verifySchnorr(sig, m, sign(m, 6n, 9n).pubkey), false);
    assert.equal(verifySchnorr("00", m, pubkey), false);
  });
});

describe("NIP-01 serialization", () => {
  it("escapes exactly the seven characters NIP-01 names", () => {
    assert.equal(nip01('a\nb"c\\d\re\tf\bg\fh'), '"a\\nb\\"c\\\\d\\re\\tf\\bg\\fh"');
  });

  it("writes every other character as itself", () => {
    const s = "\u0001\u001f é€😀/";
    assert.equal(nip01(s), `"${s}"`);
    assert.notEqual(nip01(s), JSON.stringify(s));
  });

  it("has no whitespace between values", () => {
    assert.equal(nip01([0, "ab", 12, [["t", "x"]], ""]), '[0,"ab",12,[["t","x"]],""]');
  });

  it("refuses values NIP-01 does not have", () => {
    assert.throws(() => nip01(1.5));
    assert.throws(() => nip01({}));
  });

  it("checks a verdict whose tags hold a control character, as NIP-01 serializes it", () => {
    const content = JSON.stringify({ artifact_hash: sha(TERMS), verdict: "approve" });
    const secret = 0x4242n;
    const pubkey = hex(mul(G, secret)[0]);
    const tags = [["note", "a\u0001b"]];
    const e = { pubkey, created_at: 1788447413, kind: 30078, tags, content };
    e.id = eventId(e);
    e.sig = sign(e.id, secret, 0xabcdefn).sig;
    assert.equal(checkVerdict(e, Buffer.from(TERMS), pubkey).ok, true);
    const stringified = JSON.stringify([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]);
    assert.notEqual(sha(stringified), e.id);
  });

  it("fails an event with an unpaired surrogate or a tag that is not text", () => {
    const e = signedVerdict("approve");
    assert.equal(
      checkVerdict({ ...e, content: "\uD800" }, Buffer.from(TERMS), e.pubkey).checks
        .event_well_formed,
      false,
    );
    assert.equal(
      checkVerdict({ ...e, tags: [["t", 1]] }, Buffer.from(TERMS), e.pubkey).checks
        .event_well_formed,
      false,
    );
  });
});

describe("signed verdict", () => {
  const event = signedVerdict("approve");

  it("passes a verdict signed by the pinned key about these terms", () => {
    const r = checkVerdict({ signed_event: event }, Buffer.from(TERMS), event.pubkey);
    assert.equal(r.ok, true);
    assert.equal(r.verdict, "approve");
    assert.equal(r.terms_sha256, sha(TERMS));
    assert.deepEqual(checkVerdict(event, Buffer.from(TERMS), event.pubkey), r);
  });

  it("passes approve_with_concerns", () => {
    const e = signedVerdict("approve_with_concerns");
    const r = checkVerdict(e, Buffer.from(TERMS), e.pubkey);
    assert.equal(r.ok, true);
    assert.equal(r.verdict, "approve_with_concerns");
  });

  it("fails a reject that is signed and valid, and reports it", () => {
    const e = signedVerdict("reject");
    const r = checkVerdict(e, Buffer.from(TERMS), e.pubkey);
    assert.equal(r.ok, false);
    assert.equal(r.verdict, "reject");
    assert.equal(r.checks.signature_valid, true);
    assert.equal(r.checks.verdict_is_about_these_terms, true);
    assert.equal(r.checks.verdict_lets_the_job_go_ahead, false);
  });

  it("fails any other verdict value, or none", () => {
    for (const v of ["Approve", "approved", "", undefined]) {
      const e = signedVerdict(v);
      const r = checkVerdict(e, Buffer.from(TERMS), e.pubkey);
      assert.equal(r.ok, false);
      assert.equal(r.checks.verdict_lets_the_job_go_ahead, false);
    }
  });

  it("fails a verdict whose value was changed after signing", () => {
    const forged = { ...event, content: event.content.replace("approve", "reject") };
    const r = checkVerdict(forged, Buffer.from(TERMS), event.pubkey);
    assert.equal(r.ok, false);
    assert.equal(r.checks.event_id_matches, false);
    assert.equal(r.verdict, null);
    forged.id = eventId(forged);
    assert.equal(
      checkVerdict(forged, Buffer.from(TERMS), event.pubkey).checks.signature_valid,
      false,
    );
  });

  it("fails a valid verdict replayed onto other terms", () => {
    const r = checkVerdict(event, Buffer.from(TERMS.replace("Job 7", "Job 8")), event.pubkey);
    assert.equal(r.ok, false);
    assert.equal(r.checks.signature_valid, true);
    assert.equal(r.checks.verdict_is_about_these_terms, false);
  });

  it("fails a verdict signed by a key that is not the pinned one", () => {
    const other = signedVerdict("approve", TERMS, 0x777n);
    const r = checkVerdict(other, Buffer.from(TERMS), event.pubkey);
    assert.equal(r.ok, false);
    assert.equal(r.checks.key_is_pinned, false);
    assert.equal(r.checks.signature_valid, true);
  });

  it("fails a document that is not an event", () => {
    assert.equal(checkVerdict(null, Buffer.from(TERMS), event.pubkey).ok, false);
    assert.equal(
      checkVerdict({ signed_event: { id: 1 } }, Buffer.from(TERMS), event.pubkey).ok,
      false,
    );
  });
});
