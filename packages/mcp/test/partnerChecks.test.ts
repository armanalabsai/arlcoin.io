import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  checkEpochRail,
  checkFairsealReceipt,
  checkStamp,
  checkVerdictEvent,
  FAIRSEAL_ANCHOR,
  liftX,
  mul,
  nip01,
  partnerTools,
  verifySchnorr,
} from "../src/partnerChecks.ts";
import type { ChainReader } from "../src/tools.ts";

const repo = (p: string) => new URL(`../../../${p}`, import.meta.url);
const json = (u: URL) => JSON.parse(readFileSync(u, "utf8")) as Record<string, unknown>;
const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const taggedHash = (tag: string, ...parts: Buffer[]) => {
  const t = createHash("sha256").update(tag).digest();
  const h = createHash("sha256").update(t).update(t);
  for (const p of parts) h.update(p);
  return h.digest();
};
const eventId = (e: Record<string, unknown>) =>
  sha(nip01([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]));

// A real FairSeal audit_evidence receipt, byte for byte as GET /v1/notarize/{id} returned it on
// 10 Dec 2026 (sha256 cf4492955e5ae0ac5e875dbb34e89e36a65204f51e05359d79dcb61e89a3db55).
const receipt = json(new URL("./fixtures/fairseal-receipt.json", import.meta.url));
const proof = receipt.proof as Record<string, unknown>;

function chainWithRoot(root: string, chainId = 8453): ChainReader & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    getChainId: () => Promise.resolve(chainId),
    getBlock: () => Promise.resolve({ number: 1n, timestamp: 1n }),
    readContract: (args) => {
      calls.push(args);
      return Promise.resolve(root);
    },
  };
}

describe("FairSeal receipt", () => {
  it("accepts the real receipt offline and against the anchored root", async () => {
    const chain = chainWithRoot(`0x${String(proof.merkle_root)}`);
    const r = await checkFairsealReceipt(receipt, { chain });
    assert.equal(r.accepted, true, (r.problems as string[]).join("; "));
    assert.equal(r.leafHash, proof.leaf_hash);
    assert.equal((r.anchor as { matches: boolean }).matches, true);
    const call = chain.calls[0] as { address: string; functionName: string; args: unknown[] };
    assert.equal(call.address, FAIRSEAL_ANCHOR);
    assert.equal(call.functionName, "getBatchRoot");
    assert.deepEqual(call.args, [proof.batch_id]);
    assert.match(r.scope as string, /not carry randomness/);
  });

  // Security report 2026-12-27: the answer repeated the receipt's anchor_tx and anchor_block next
  // to the checked root, under `checked: true`, though nothing reads that transaction.
  it("gives the receipt's transaction and block as the receipt's word, not as checked", async () => {
    const forged = {
      ...receipt,
      proof: { ...proof, anchor_tx: `0x${"9".repeat(64)}`, anchor_block: 1 },
    };
    const r = await checkFairsealReceipt(forged, {
      chain: chainWithRoot(`0x${String(proof.merkle_root)}`),
    });
    const anchor = r.anchor as Record<string, unknown>;
    assert.equal(anchor.checked, true);
    assert.equal(anchor.matches, true);
    assert.equal("anchorTx" in anchor, false);
    assert.equal("anchorBlock" in anchor, false);
    assert.deepEqual(anchor.receiptStates, {
      checked: false,
      anchorTx: `0x${"9".repeat(64)}`,
      anchorBlock: 1,
    });
  });

  it("refuses a changed payload, a wrong root on chain and an unexpected payload", async () => {
    const changed = { ...receipt, payload_hash: "0".repeat(64) };
    assert.equal((await checkFairsealReceipt(changed, {})).accepted, false);
    const r = await checkFairsealReceipt(receipt, { chain: chainWithRoot(`0x${"1".repeat(64)}`) });
    assert.match((r.problems as string[]).join(), /anchored on Base is not merkle_root/);
    const other = await checkFairsealReceipt(receipt, { payloadSha256: "a".repeat(64) });
    assert.match((other.problems as string[]).join(), /not the hash you expected/);
    const moved = { ...receipt, proof: { ...proof, anchor_contract: `0x${"2".repeat(40)}` } };
    const m = await checkFairsealReceipt(moved, { chain: chainWithRoot("0x") });
    assert.match((m.problems as string[]).join(), /not FairSeal's contract/);
  });

  it("folds a Merkle path with sorted pairs, hex as text", async () => {
    const sib = "f".repeat(64);
    const leaf = proof.leaf_hash as string;
    const root = sha(leaf < sib ? leaf + sib : sib + leaf);
    const withPath = { ...receipt, proof: { ...proof, merkle_path: [sib], merkle_root: root } };
    assert.equal((await checkFairsealReceipt(withPath, {})).rootMatches, true);
    const objPath = { ...withPath, proof: { ...withPath.proof, merkle_path: [{ hash: sib }] } };
    assert.equal((await checkFairsealReceipt(objPath, {})).rootMatches, true);
  });
});

describe("signed stamp", () => {
  const stamp = json(repo("examples/partners/signed-stamp/pilot/stamp.json"));
  const work = readFileSync(repo("examples/partners/signed-stamp/pilot/work.txt"));
  // The checker's public key, as the pilot spec pins it.
  const spec = json(repo("examples/partners/signed-stamp/pilot/spec.json"));
  const KEY = (spec.env as Record<string, string>).STAMP_PUBKEY ?? "";

  it("accepts the pilot stamp for its work under the pinned key", async () => {
    const r = await checkStamp(stamp, sha(work), KEY);
    assert.equal(r.accepted, true, JSON.stringify(r.checks));
    assert.equal(r.verdict, "pass");
  });

  it("refuses other work, another key and a changed stamp", async () => {
    assert.equal((await checkStamp(stamp, sha("other"), KEY)).accepted, false);
    const otherKey = Buffer.alloc(32, 7).toString("base64");
    assert.equal((await checkStamp(stamp, sha(work), otherKey)).accepted, false);
    const changed = { ...stamp, verdict: stamp.verdict === "pass" ? "fail" : "pass" };
    const c = await checkStamp(changed, sha(work), KEY);
    assert.equal((c.checks as { entry_hash_matches: boolean }).entry_hash_matches, false);
  });
});

describe("EpochRail signed response", () => {
  const evidence = json(repo("examples/partners/epochrail-signed-diff/evidence.json"));

  it("accepts the pinned pilot evidence under EpochRail's published key", async () => {
    const r = await checkEpochRail(evidence);
    assert.equal(r.accepted, true, String(r.reason));
    assert.equal(r.keyId, "pit-ed25519-2026-01");
  });

  it("refuses a changed body, timestamp or untrusted key", async () => {
    const body = Buffer.from(evidence.body_base64 as string, "base64");
    body.writeUInt8(body.readUInt8(body.length - 2) ^ 1, body.length - 2);
    const changed = { ...evidence, body_base64: body.toString("base64") };
    assert.equal((await checkEpochRail(changed)).accepted, false);
    const later = { ...evidence, timestamp: "2027-01-01T00:00:00Z" };
    assert.equal((await checkEpochRail(later)).accepted, false);
    const key = { ...evidence, key_id: "attacker-key" };
    assert.match(String((await checkEpochRail(key)).reason), /not a trusted EpochRail key/);
  });

  it("says which parts it was not asked to compare", async () => {
    const r = await checkEpochRail(evidence);
    assert.deepEqual(r.notCompared, ["pathname", "timestamp"]);
    const both = await checkEpochRail(evidence, {
      expectedPathname: String(evidence.pathname),
      notBefore: 0n,
    });
    assert.equal(both.accepted, true, String(both.reason));
    assert.deepEqual(both.notCompared, []);
  });

  it("refuses a genuine answer of another route", async () => {
    const r = await checkEpochRail(evidence, { expectedPathname: "/v1/another-route" });
    assert.equal(r.accepted, false);
    assert.match(String(r.reason), /pathname is not the expected one/);
  });

  it("refuses a genuine answer signed before the caller's time, to the second", async () => {
    const at = BigInt(Math.floor(Date.parse(String(evidence.timestamp)) / 1000));
    assert.equal((await checkEpochRail(evidence, { notBefore: at })).accepted, true);
    const late = await checkEpochRail(evidence, { notBefore: at + 1n });
    assert.equal(late.accepted, false);
    assert.match(String(late.reason), /signed before notBefore/);
  });

  it("takes both over the tool and refuses a malformed one", async () => {
    const tool = partnerTools(chainWithRoot("0x")).find(
      (t) => t.name === "arl_check_epochrail_response",
    );
    assert.ok(tool);
    const old = (await tool.run({ evidence, notBefore: "99999999999" })) as { accepted: boolean };
    assert.equal(old.accepted, false);
    await assert.rejects(async () => tool.run({ evidence, notBefore: "yesterday" }), /notBefore/);
    await assert.rejects(
      async () => tool.run({ evidence, expectedPathname: "" }),
      /expectedPathname/,
    );
  });
});

describe("signed review verdict", () => {
  const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const G = liftX(0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n);
  const hex = (n: bigint) => n.toString(16).padStart(64, "0");
  const SCALAR = 0x1234567890abcdefn; // a fixed test signer, as in the example's own tests
  const TERMS = "Job 7 on Base (8453): run the tests of example/repo at commit abc and report.";

  function sign(msg: string, secret: bigint, nonce: bigint): string {
    let d = secret;
    const pub = mul(G, d) as [bigint, bigint];
    if (pub[1] & 1n) d = N - d;
    let k = nonce;
    const R = mul(G, k) as [bigint, bigint];
    if (R[1] & 1n) k = N - k;
    const t = taggedHash(
      "BIP0340/challenge",
      Buffer.from(hex(R[0]), "hex"),
      Buffer.from(hex(pub[0]), "hex"),
      Buffer.from(msg, "hex"),
    );
    const e = BigInt(`0x${t.toString("hex")}`) % N;
    return hex(R[0]) + hex((k + e * d) % N);
  }

  function event(verdict: string, terms = TERMS) {
    const pubkey = hex((mul(G, SCALAR) as [bigint, bigint])[0]);
    const content = JSON.stringify({ artifact_hash: sha(terms), verdict });
    const e: Record<string, unknown> = {
      pubkey,
      created_at: 1788447413,
      kind: 30078,
      tags: [["t", "proof"]],
      content,
    };
    e.id = eventId(e);
    e.sig = sign(e.id as string, SCALAR, 0xfeedfacen);
    return e;
  }

  it("verifies BIP-340 test vector 1", async () => {
    assert.ok(
      await verifySchnorr(
        "6896bd60eeae296db48a229ff71dfe071bde413e6d43f917dc8dcf8c78de33418906d11ac976abccb20b091292bff4ea897efcb639ea871cfa95f6de339e4b0a",
        "243f6a8885a308d313198a2e03707344a4093822299f31d0082efa98ec4e6c89",
        "dff1d77f2a671c5f36183726db2341be58feae1da2deced843240f7b502ba659",
      ),
    );
  });

  it("accepts an approving verdict on these terms and refuses a reject or other terms", async () => {
    const ok = event("approve");
    const r = await checkVerdictEvent({ signed_event: ok }, sha(TERMS), ok.pubkey as string);
    assert.equal(r.accepted, true, JSON.stringify(r.checks));
    const no = event("reject");
    assert.equal((await checkVerdictEvent(no, sha(TERMS), no.pubkey as string)).accepted, false);
    assert.equal((await checkVerdictEvent(ok, sha("other"), ok.pubkey as string)).accepted, false);
    assert.equal((await checkVerdictEvent(ok, sha(TERMS), "a".repeat(64))).accepted, false);
  });
});

describe("partner tools", () => {
  it("are listed with input checks and never need a network for the offline ones", async () => {
    const [fair, stampTool, verdictTool] = partnerTools(chainWithRoot("0x"));
    const tools = partnerTools(chainWithRoot("0x"));
    assert.deepEqual(
      tools.map((t) => t.name),
      [
        "arl_check_fairseal_receipt",
        "arl_check_signed_stamp",
        "arl_check_signed_verdict",
        "arl_check_epochrail_response",
      ],
    );
    assert.ok(fair && stampTool && verdictTool);
    const off = (await fair.run({ receipt, checkAnchor: false })) as { accepted: boolean };
    assert.equal(off.accepted, true);
    await assert.rejects(stampTool.run({ stamp: {}, publicKey: "x" }), /32 bytes/);
    await assert.rejects(
      verdictTool.run({ verdict: {}, publicKey: "a".repeat(64) }),
      /terms \(text\) or termsSha256/,
    );
  });
});
