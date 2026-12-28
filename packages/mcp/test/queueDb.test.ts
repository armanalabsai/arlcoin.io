// The request queue on a real SQLite database built from db/verification, file by file in name
// order, as the hosted database is. queue.test.ts runs on the in-memory store, which has no column
// limits: a verdict the tables refuse passes there and fails only when hosted.
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { privateKeyToAccount } from "viem/accounts";

import {
  ATTESTATION_VERSION,
  BASE_MAINNET_TASK_DEPLOYMENTS,
  VERDICT_TYPES,
  pqKeyBindingMessage,
  pqKeygen,
  pqSignDigest,
  verdictDigest,
  verdictDomain,
} from "../../protocol/src/index.ts";
import { nodeTestSpec, specHash } from "../../verifier/src/index.ts";
import { d1PaidCheckStore } from "../src/paidChecks.ts";
import { MAX_QUEUE_BODY, d1Store, handleQueue, memoryStore, type D1Like } from "../src/queue.ts";

/** A spec validators can run: the queue stores a verdict only about its request's own spec. */
const SPEC = nodeTestSpec({
  repository: "https://github.com/armanalabsai/arlcoin.io",
  commit: "0".repeat(40),
});
const SPEC_HASH = specHash(SPEC);

const MIGRATIONS = fileURLToPath(new URL("../../../db/verification", import.meta.url));
const H = (n: number): `0x${string}` => `0x${n.toString(16).padStart(64, "0")}`;
const EVAL = BASE_MAINNET_TASK_DEPLOYMENTS.ARL.evaluator;
const validator = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const NOW = 1_800_000_000;

/** A database with every migration up to (not including) the first whose name starts with `before`. */
function database(before?: string): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort()) {
    if (before !== undefined && file >= before) break;
    db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  }
  return db;
}

function d1(db: DatabaseSync): D1Like {
  type Value = null | number | bigint | string;
  return {
    prepare: (sql) => ({
      bind: (...values) => {
        const statement = db.prepare(sql);
        const bound = values as Value[];
        return {
          first: () => Promise.resolve(statement.get(...bound) ?? null),
          all: () => Promise.resolve({ results: statement.all(...bound) }),
          run: () =>
            Promise.resolve({ meta: { changes: Number(statement.run(...bound).changes) } }),
        };
      },
    }),
  };
}

const call = (method: string, path: string, body?: unknown) =>
  new Request(`https://arlcoin.io${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const VERDICT = {
  requestId: H(1),
  specHash: SPEC_HASH,
  deliverable: H(3),
  approve: true,
  evidence: H(4),
  issuedAt: BigInt(NOW),
};

/** A verdict on request H(1), signed with the Ethereum key. */
async function signed() {
  const signature = await validator.signTypedData({
    domain: verdictDomain(8453, EVAL),
    types: VERDICT_TYPES,
    primaryType: "Verdict",
    message: VERDICT,
  });
  return {
    version: ATTESTATION_VERSION,
    chainId: 8453,
    evaluator: EVAL,
    verdict: { ...VERDICT, issuedAt: VERDICT.issuedAt.toString() },
    signer: validator.address,
    signature,
  };
}

/** The same verdict, also signed post-quantum (arl-pq/1). */
async function signedPostQuantum() {
  const key = pqKeygen(new Uint8Array(32).fill(3));
  return {
    ...(await signed()),
    pq: {
      publicKey: key.publicKey,
      signature: pqSignDigest(key.secretKey, verdictDigest(8453, EVAL, VERDICT)),
      binding: await validator.signMessage({
        message: pqKeyBindingMessage(validator.address, key.publicKey),
      }),
    },
  };
}

const open = (db: DatabaseSync) =>
  handleQueue(
    call("POST", "/api/v1/requests", {
      requestId: H(1),
      spec: SPEC,
      deliverable: H(3),
    }),
    d1Store(d1(db)),
    NOW,
  );
const post = (db: DatabaseSync, body: unknown) =>
  handleQueue(call("POST", `/api/v1/requests/${H(1)}/signatures`, body), d1Store(d1(db)), NOW);

describe("verification request queue on the database", () => {
  it("stores a verdict signed post-quantum and returns it whole", async () => {
    const db = database();
    assert.equal((await open(db)).status, 201);
    const verdict = await signedPostQuantum();
    const stored = await post(db, verdict);
    assert.equal(stored.status, 200, await stored.clone().text());
    const read = (await (
      await handleQueue(call("GET", `/api/v1/requests/${H(1)}`), d1Store(d1(db)), NOW)
    ).json()) as { signatures: { pq?: { publicKey: string; signature: string } }[] };
    assert.equal(read.signatures.length, 1);
    assert.equal(read.signatures[0]?.pq?.signature, verdict.pq.signature);
  });

  it("has room in the signatures table for the largest body the queue reads", () => {
    const db = database();
    db.prepare(
      "INSERT INTO requests (request_id, spec, deliverable, token, created_at, expires_at) VALUES (?, '{}', ?, 'ARL', ?, ?)",
    ).run(H(1), H(3), NOW, NOW + 60);
    const put = db.prepare(
      "INSERT INTO signatures (request_id, signer, verdict, posted_at) VALUES (?, ?, ?, ?)",
    );
    // Stored text is the body parsed and written again: never longer than the body plus the two
    // quotes around issuedAt.
    put.run(H(1), validator.address.toLowerCase(), "x".repeat(MAX_QUEUE_BODY + 2), NOW);
  });

  it("keeps the verdicts stored before the table was widened", async () => {
    const db = database("0012_");
    assert.equal((await open(db)).status, 201);
    assert.equal((await post(db, await signed())).status, 200);
    const before = db.prepare("SELECT * FROM signatures").all();
    for (const file of readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql") && f >= "0012_")
      .sort()) {
      db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
    }
    assert.deepEqual(db.prepare("SELECT * FROM signatures").all(), before);
    assert.equal((await post(db, await signedPostQuantum())).status, 200);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM signatures").get()?.["n"], 1);
  });

  it("answers in JSON when the database refuses to store a verdict", async () => {
    const db = database("0012_");
    assert.equal((await open(db)).status, 201);
    const refused = await post(db, await signedPostQuantum());
    assert.equal(refused.status, 503);
    assert.match(
      ((await refused.json()) as { error: string }).error,
      /could not be stored; post it again later/,
    );
  });
});

// Security report 2026-12-27: the paid checks and the queue are paid to the same recipient, so one
// transfer must not pay once in each. Both keep their own table; each insert looks at the other.
describe("one transfer pays one thing, across paid checks and the queue", () => {
  const TX = `0x${"7a".repeat(32)}` as const;
  const request = (id: `0x${string}`) => ({
    requestId: id,
    spec: SPEC,
    deliverable: H(3),
    token: "ARL" as const,
    createdAt: NOW,
    expiresAt: NOW + 3_600,
  });
  const income = { token: "USDC" as const, valueUsdc: 10_000n };

  it("refuses for a request a payment a paid check already used", async () => {
    const db = database();
    assert.equal(await d1PaidCheckStore(d1(db)).claim(TX, "order-proof", 1, NOW, income), true);
    const queue = d1Store(d1(db));
    assert.equal(await queue.paymentUsed(TX), true);
    assert.equal(await queue.insertRequest(request(H(1)), TX), false);
    assert.equal(await queue.getRequest(H(1)), undefined);
  });

  it("refuses for a paid check a payment a request already used", async () => {
    const db = database();
    assert.equal(await d1Store(d1(db)).insertRequest(request(H(1)), TX), true);
    assert.equal(await d1PaidCheckStore(d1(db)).claim(TX, "order-proof", 1, NOW, income), false);
    // Another payment still pays, and a request without a payment is still stored.
    const other = `0x${"7b".repeat(32)}` as const;
    assert.equal(await d1PaidCheckStore(d1(db)).claim(other, "order-proof", 1, NOW, income), true);
    assert.equal(await d1Store(d1(db)).insertRequest(request(H(2))), true);
  });

  // Security report 2026-12-27: the paid x402 routes settle to the same recipient, so the
  // transfer behind an x402 purchase could be claimed once more as a fee.
  const settled = (db: DatabaseSync, tx: string) =>
    db
      .prepare(
        "INSERT INTO x402_payments (payment, path, held_at, sent, settlement, served) VALUES (?, ?, ?, 1, ?, 1)",
      )
      .run(
        "9c".repeat(32),
        "/api/x402/agents/1",
        NOW,
        JSON.stringify({ success: true, transaction: tx, network: "eip155:8453" }),
      );

  it("refuses as a fee a transfer an x402 payment settled with", async () => {
    const db = database();
    settled(db, TX.toUpperCase().replace("0X", "0x"));
    assert.equal(await d1PaidCheckStore(d1(db)).claim(TX, "order-proof", 1, NOW, income), false);
    const queue = d1Store(d1(db));
    assert.equal(await queue.paymentUsed(TX), true);
    assert.equal(await queue.insertRequest(request(H(1)), TX), false);
    // An x402 payment that has not settled, and another transfer, do not stand in the way.
    const other = `0x${"7b".repeat(32)}` as const;
    assert.equal(await queue.paymentUsed(other), false);
    assert.equal(await d1PaidCheckStore(d1(db)).claim(other, "order-proof", 1, NOW, income), true);
  });

  // Security report 2026-12-27: anyone could post a public signed verdict again, and the repost
  // moved the time the monthly validator report counts it by.
  for (const [name, make] of [
    ["database", () => d1Store(d1(database()))],
    ["memory", () => memoryStore()],
  ] as const) {
    it(`keeps the time a signature was first posted (${name})`, async () => {
      const queue = make();
      assert.equal(await queue.insertRequest(request(H(1))), true);
      const signer = validator.address;
      const verdict = { any: "thing" } as never;
      await queue.putSignature(H(1), { signer, verdict, postedAt: NOW });
      await queue.putSignature(H(1), { signer, verdict, postedAt: NOW + 5 * 86_400 });
      const [kept] = await queue.listSignatures(H(1));
      assert.equal(kept?.postedAt, NOW);
    });

    // Security report 2026-12-27: the queue read the signer's stored verdict and wrote the new
    // one in two steps, so an older public verdict posted at the same moment as a newer one could
    // be written last. The write itself now keeps the newer verdict.
    it(`never writes an older verdict over a newer one (${name})`, async () => {
      const queue = make();
      assert.equal(await queue.insertRequest(request(H(1))), true);
      const signer = validator.address;
      // Rows from node:sqlite have no prototype: compared as plain JSON.
      const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;
      const at = (issuedAt: string, approve: boolean) =>
        ({ verdict: { approve, issuedAt }, signature: "0x" }) as never;
      await queue.putSignature(H(1), { signer, verdict: at("2000", false), postedAt: NOW });
      await queue.putSignature(H(1), { signer, verdict: at("1000", true), postedAt: NOW + 1 });
      assert.deepEqual(
        (await queue.listSignatures(H(1))).map((x) => plain(x.verdict)),
        [{ verdict: { approve: false, issuedAt: "2000" }, signature: "0x" }],
      );
      await queue.putSignature(H(1), { signer, verdict: at("3000", true), postedAt: NOW + 2 });
      const [kept] = await queue.listSignatures(H(1));
      assert.deepEqual(plain(kept?.verdict), {
        verdict: { approve: true, issuedAt: "3000" },
        signature: "0x",
      });
      assert.equal(kept?.postedAt, NOW);
    });

    it(`says whether a verdict was written or the stored one was kept (${name})`, async () => {
      const queue = make();
      assert.equal(await queue.insertRequest(request(H(1))), true);
      const signer = validator.address;
      const at = (issuedAt: string, pq = false) =>
        ({
          verdict: { approve: true, issuedAt },
          signature: "0x",
          ...(pq ? { pq: { scheme: "ml-dsa-65", signature: "0xaa" } } : {}),
        }) as never;
      const put = (verdict: never) => queue.putSignature(H(1), { signer, verdict, postedAt: NOW });
      assert.equal(await put(at("2000", true)), true);
      // The same verdict again is written again: posting twice is not an error.
      assert.equal(await put(at("2000", true)), true);
      assert.equal(await put(at("1000")), false);
      assert.equal(await put(at("2000")), false);
      assert.equal(await put(at("3000")), true);
    });

    // Security report 2026-12-27: the post-quantum signature is an optional field beside the
    // signed verdict, so a copy without it, with the same issue time, replaced the stored one.
    it(`at the same issue time keeps the post-quantum signature (${name})`, async () => {
      const queue = make();
      assert.equal(await queue.insertRequest(request(H(1))), true);
      const signer = validator.address;
      const plain = (v: unknown) => JSON.parse(JSON.stringify(v)) as unknown;
      const bare = { verdict: { approve: true, issuedAt: "2000" }, signature: "0x" };
      const both = { ...bare, pq: { scheme: "ml-dsa-65", signature: "0xaa" } };
      // A validator may add the post-quantum signature to a verdict it already posted.
      await queue.putSignature(H(1), { signer, verdict: bare, postedAt: NOW });
      await queue.putSignature(H(1), { signer, verdict: both, postedAt: NOW + 1 });
      assert.deepEqual(plain((await queue.listSignatures(H(1)))[0]?.verdict), both);
      // Nobody can take it away again with a copy that leaves it out.
      await queue.putSignature(H(1), { signer, verdict: bare, postedAt: NOW + 2 });
      assert.deepEqual(plain((await queue.listSignatures(H(1)))[0]?.verdict), both);
      // A verdict issued later replaces it either way.
      const later = { verdict: { approve: false, issuedAt: "2001" }, signature: "0x" };
      await queue.putSignature(H(1), { signer, verdict: later, postedAt: NOW + 3 });
      assert.deepEqual(plain((await queue.listSignatures(H(1)))[0]?.verdict), later);
    });
  }

  // Two checks at the same moment must not both count on the same free records: the month's
  // count is added only if it still is what the check read.
  it("adds to a month's usage only if the month still stands where the check read it", async () => {
    const db = database();
    const key = "ab".repeat(32);
    db.prepare("INSERT INTO check_accounts (key_hash, name, created_at) VALUES (?, ?, ?)").run(
      key,
      "Shop",
      NOW,
    );
    const store = d1PaidCheckStore(d1(db));
    assert.equal(await store.commitUsage(key, "2027-01", 0, 5, 0), true);
    assert.equal(await store.commitUsage(key, "2027-01", 0, 5, 0), false);
    assert.deepEqual({ ...(await store.usage(key, "2027-01")) }, { records: 5, billable: 0 });
    assert.equal(await store.commitUsage(key, "2027-01", 5, 3, 2), true);
    assert.deepEqual({ ...(await store.usage(key, "2027-01")) }, { records: 8, billable: 2 });
    assert.equal(await store.commitUsage(key, "2027-02", 0, 4, 0), true);
    assert.deepEqual({ ...(await store.usage(key, "2027-02")) }, { records: 4, billable: 0 });
  });
});
