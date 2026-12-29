import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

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
import {
  MAX_OPEN_REQUESTS,
  MIN_POSTING_STAKE,
  REQUEST_TTL_SECONDS,
  handleQueue,
  memoryStore,
  openListCache,
  subjectBadgeText,
  withOpenListCache,
  type Transfer,
} from "../src/queue.ts";
import { paymentClaimMessage } from "../src/paymentClaim.ts";

const H = (n: number): `0x${string}` => `0x${n.toString(16).padStart(64, "0")}`;
const EVAL = BASE_MAINNET_TASK_DEPLOYMENTS.ARL.evaluator;
const validator = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const NOW = 1_800_000_000;
const SPEC = nodeTestSpec({
  repository: "https://github.com/armanalabsai/arlcoin.io",
  commit: "0".repeat(40),
});
const SPEC_HASH = specHash(SPEC);

const call = (method: string, path: string, body?: unknown) =>
  new Request(`https://arlcoin.io${path}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

async function signed(over: { requestId?: `0x${string}`; deliverable?: `0x${string}` } = {}) {
  const verdict = {
    requestId: over.requestId ?? H(1),
    specHash: SPEC_HASH,
    deliverable: over.deliverable ?? H(3),
    approve: true,
    evidence: H(4),
    issuedAt: BigInt(NOW),
  };
  const signature = await validator.signTypedData({
    domain: verdictDomain(8453, EVAL),
    types: VERDICT_TYPES,
    primaryType: "Verdict",
    message: verdict,
  });
  return {
    version: ATTESTATION_VERSION,
    chainId: 8453,
    evaluator: EVAL,
    verdict: { ...verdict, issuedAt: verdict.issuedAt.toString() },
    signer: validator.address,
    signature,
  };
}

describe("verification request queue", () => {
  it("keeps a verdict's post-quantum signature and refuses one that does not verify", async () => {
    const store = memoryStore();
    await handleQueue(
      call("POST", "/api/v1/requests", { requestId: H(1), spec: SPEC, deliverable: H(3) }),
      store,
      NOW,
    );
    const key = pqKeygen(new Uint8Array(32).fill(3));
    const s = await signed();
    const digest = verdictDigest(8453, EVAL, { ...s.verdict, issuedAt: BigInt(NOW) });
    const pq = {
      publicKey: key.publicKey,
      signature: pqSignDigest(key.secretKey, digest),
      binding: await validator.signMessage({
        message: pqKeyBindingMessage(validator.address, key.publicKey),
      }),
    };
    const post = async (b: unknown) =>
      handleQueue(call("POST", `/api/v1/requests/${H(1)}/signatures`, b), store, NOW);
    const other = pqKeygen(new Uint8Array(32).fill(4));
    const forged = await post({ ...s, pq: { ...pq, publicKey: other.publicKey } });
    assert.equal(forged.status, 400);
    assert.match(await forged.text(), /post-quantum/);
    assert.equal((await post({ ...s, pq })).status, 200);
    const read = (await (
      await handleQueue(call("GET", `/api/v1/requests/${H(1)}`), store, NOW)
    ).json()) as { signatures: { pq?: { publicKey: string } }[] };
    assert.equal(read.signatures[0]?.pq?.publicKey, key.publicKey);
  });

  // Security report 2026-12-27: the write keeps a newer verdict, but the answer said "stored"
  // whether the row was written or not, so a post that lost to a newer one read as a success.
  it("does not answer stored when the write kept the verdict already there", async () => {
    const memory = memoryStore();
    await handleQueue(
      call("POST", "/api/v1/requests", { requestId: H(1), spec: SPEC, deliverable: H(3) }),
      memory,
      NOW,
    );
    // The store as it stands a moment later: a newer verdict arrived between the read and the
    // write, so the write changes nothing.
    const lost = { ...memory, putSignature: () => Promise.resolve(false) };
    const r = await handleQueue(
      call("POST", `/api/v1/requests/${H(1)}/signatures`, await signed()),
      lost,
      NOW,
    );
    assert.equal(r.status, 409);
    assert.match(await r.text(), /newer verdict/);
    // Written: answered as before.
    const ok = await handleQueue(
      call("POST", `/api/v1/requests/${H(1)}/signatures`, await signed()),
      memory,
      NOW,
    );
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as { stored: boolean }).stored, true);
  });

  it("opens a request, lists it, takes a signature and returns it", async () => {
    const store = memoryStore();
    const opened = await handleQueue(
      call("POST", "/api/v1/requests", { requestId: H(1), spec: SPEC, deliverable: H(3) }),
      store,
      NOW,
    );
    assert.equal(opened.status, 201);
    const o = (await opened.json()) as { expiresAt: number; evaluator: string };
    assert.equal(o.expiresAt, NOW + REQUEST_TTL_SECONDS);
    assert.equal(o.evaluator, EVAL);

    const list = (await (
      await handleQueue(call("GET", "/api/v1/requests"), store, NOW)
    ).json()) as {
      requests: { requestId: string; signatures: number }[];
    };
    assert.deepEqual(
      list.requests.map((r) => [r.requestId, r.signatures]),
      [[H(1), 0]],
    );

    const posted = await handleQueue(
      call("POST", `/api/v1/requests/${H(1)}/signatures`, await signed()),
      store,
      NOW,
    );
    assert.equal(posted.status, 200);
    // The same signer again replaces its signature; it is not counted twice.
    await handleQueue(
      call("POST", `/api/v1/requests/${H(1)}/signatures`, await signed()),
      store,
      NOW,
    );

    const read = (await (
      await handleQueue(call("GET", `/api/v1/requests/${H(1)}`), store, NOW)
    ).json()) as { open: boolean; signatures: { signer: string }[]; spec: unknown };
    assert.equal(read.open, true);
    assert.deepEqual(read.spec, SPEC);
    assert.equal(read.signatures.length, 1);
    assert.equal(read.signatures[0]?.signer.toLowerCase(), validator.address.toLowerCase());
  });

  it("shows how many distinct operators approved, when operators can be read", async () => {
    const store = memoryStore();
    await handleQueue(
      call("POST", "/api/v1/requests", { requestId: H(1), spec: SPEC, deliverable: H(3) }),
      store,
      NOW,
    );
    await handleQueue(
      call("POST", `/api/v1/requests/${H(1)}/signatures`, await signed()),
      store,
      NOW,
    );
    const asked: string[][] = [];
    const withOperators = (await (
      await handleQueue(call("GET", `/api/v1/requests/${H(1)}`), store, {
        now: NOW,
        operatorOf: (signers) => {
          asked.push(signers);
          return Promise.resolve(signers.map(() => "northwind labs"));
        },
      })
    ).json()) as { distinctOperators?: number };
    assert.equal(withOperators.distinctOperators, 1);
    assert.deepEqual(asked, [[validator.address.toLowerCase()]]);
    const without = (await (
      await handleQueue(call("GET", `/api/v1/requests/${H(1)}`), store, NOW)
    ).json()) as { distinctOperators?: number };
    assert.equal(without.distinctOperators, undefined);
  });

  it("refuses a second request with the same id and bad input", async () => {
    const store = memoryStore();
    const body = { requestId: H(1), spec: SPEC, deliverable: H(3) };
    assert.equal(
      (await handleQueue(call("POST", "/api/v1/requests", body), store, NOW)).status,
      201,
    );
    assert.equal(
      (await handleQueue(call("POST", "/api/v1/requests", body), store, NOW)).status,
      409,
    );
    const bad = async (b: unknown) =>
      (await handleQueue(call("POST", "/api/v1/requests", b), store, NOW)).status;
    assert.equal(await bad({ ...body, requestId: "0x12" }), 400);
    assert.equal(await bad({ ...body, deliverable: "x" }), 400);
    assert.equal(await bad({ ...body, spec: "text" }), 400);
    assert.equal(await bad({ ...body, requestId: H(9), token: "ETH" }), 400);
    const big = { ...body, requestId: H(8), spec: { blob: "a".repeat(40_000) } };
    assert.equal(await bad(big), 413);
  });

  it("refuses signatures for another request, a forged signer or a closed request", async () => {
    const store = memoryStore();
    await handleQueue(
      call("POST", "/api/v1/requests", { requestId: H(1), spec: SPEC, deliverable: H(3) }),
      store,
      NOW,
    );
    const post = async (b: unknown, at = NOW) =>
      (await handleQueue(call("POST", `/api/v1/requests/${H(1)}/signatures`, b), store, at)).status;
    assert.equal(await post(await signed({ deliverable: H(7) })), 400);
    assert.equal(
      await post({ ...(await signed()), signer: "0x0000000000000000000000000000000000000001" }),
      400,
    );
    assert.equal(
      await post({ ...(await signed()), evaluator: BASE_MAINNET_TASK_DEPLOYMENTS.USDC.evaluator }),
      400,
    );
    assert.equal(await post(await signed(), NOW + REQUEST_TTL_SECONDS), 410);
    assert.equal(
      (
        await handleQueue(
          call("POST", `/api/v1/requests/${H(5)}/signatures`, await signed()),
          store,
          NOW,
        )
      ).status,
      404,
    );
  });

  it("closes requests after 7 days and stops at the open-request limit", async () => {
    const store = memoryStore();
    for (let i = 0; i < MAX_OPEN_REQUESTS; i++) {
      await store.insertRequest({
        requestId: H(1000 + i),
        spec: SPEC,
        deliverable: H(3),
        token: "ARL",
        createdAt: NOW,
        expiresAt: NOW + REQUEST_TTL_SECONDS,
      });
    }
    const body = { requestId: H(1), spec: SPEC, deliverable: H(3) };
    assert.equal(
      (await handleQueue(call("POST", "/api/v1/requests", body), store, NOW)).status,
      503,
    );
    const later = NOW + REQUEST_TTL_SECONDS;
    assert.equal(
      (await handleQueue(call("POST", "/api/v1/requests", body), store, later)).status,
      201,
    );
    const list = (await (
      await handleQueue(call("GET", "/api/v1/requests"), store, later)
    ).json()) as {
      requests: unknown[];
    };
    assert.equal(list.requests.length, 1);
  });

  it("asks for the fee, accepts a paying transfer once, and refuses one that does not pay", async () => {
    const store = memoryStore();
    const recipient = "0x00000000000000000000000000000000000000fe" as const;
    const fee = { recipient, usdc: 100_000n, arl: 10n ** 18n };
    const usdc = BASE_MAINNET_TASK_DEPLOYMENTS.USDC.token;
    const payer = privateKeyToAccount(generatePrivateKey());
    const from = payer.address;
    const txs: Record<string, Transfer[]> = {
      [H(50)]: [{ token: usdc, to: recipient, amount: 100_000n, from }],
      [H(51)]: [{ token: usdc, to: recipient, amount: 99_999n, from }],
      [H(52)]: [
        { token: usdc, to: "0x0000000000000000000000000000000000000001", amount: 10n ** 9n, from },
      ],
    };
    const sign = (tx: `0x${string}`, who = payer) =>
      who.signMessage({ message: paymentClaimMessage(tx) });
    const opts = {
      now: NOW,
      fee,
      readTransfers: (tx: `0x${string}`) => Promise.resolve(txs[tx] ?? []),
    };
    const open = async (
      requestId: `0x${string}`,
      paymentTx?: `0x${string}`,
      paymentSig?: string | null,
    ) =>
      handleQueue(
        call("POST", "/api/v1/requests", {
          requestId,
          spec: SPEC,
          deliverable: H(3),
          ...(paymentTx ? { paymentTx } : {}),
          ...(paymentTx && paymentSig !== null
            ? { paymentSig: paymentSig ?? (await sign(paymentTx)) }
            : {}),
        }),
        store,
        opts,
      );
    const unpaid = await open(H(1));
    assert.equal(unpaid.status, 402);
    const terms = (await unpaid.json()) as { fee: { recipient: string; accepts: unknown[] } };
    assert.equal(terms.fee.recipient, recipient);
    assert.equal(terms.fee.accepts.length, 2);
    assert.equal((await open(H(1), H(51))).status, 402);
    assert.equal((await open(H(1), H(52))).status, 402);
    // Security report 2026-12-27: the hash alone is public; the sending wallet signs for it.
    const unsigned = await open(H(1), H(50), null);
    assert.equal(unsigned.status, 402);
    const ask = (await unsigned.json()) as { error: string; fee: { sign: string } };
    assert.match(ask.error, /sending wallet/);
    assert.equal(ask.fee.sign, paymentClaimMessage(H(50)));
    const thief = privateKeyToAccount(generatePrivateKey());
    assert.equal((await open(H(1), H(50), await sign(H(50), thief))).status, 402);
    assert.equal((await open(H(1), H(50))).status, 201);
    assert.equal((await open(H(2), H(50))).status, 409);
  });

  it("keeps an agent's attested record apart, with the votes on each request", async () => {
    const store = memoryStore();
    const open = (body: Record<string, unknown>) =>
      handleQueue(call("POST", "/api/v1/requests", body), store, NOW);
    assert.equal(
      (await open({ requestId: H(1), spec: SPEC, deliverable: H(3), agentId: "0042" })).status,
      201,
    );
    assert.equal((await open({ requestId: H(2), spec: SPEC, deliverable: H(3) })).status, 201);
    assert.equal(
      (await open({ requestId: H(6), spec: SPEC, deliverable: H(3), agentId: "x1" })).status,
      400,
    );
    // The requester's own label for what wrote the work: kept as stated, refused when it is not one.
    assert.equal(
      (await open({ requestId: H(7), spec: SPEC, deliverable: H(3), assistant: "ChatGPT" })).status,
      201,
    );
    assert.equal((await store.getRequest(H(7)))?.assistant, "chatgpt");
    for (const assistant of ["", "x".repeat(41), "<script>", 7]) {
      assert.equal(
        (await open({ requestId: H(8), spec: SPEC, deliverable: H(3), assistant })).status,
        400,
      );
    }
    await handleQueue(
      call("POST", `/api/v1/requests/${H(1)}/signatures`, await signed()),
      store,
      NOW,
    );
    const rec = (await (
      await handleQueue(call("GET", "/api/v1/agents/42/attested"), store, NOW)
    ).json()) as {
      agentId: string;
      requests: { requestId: string; approvals: number; rejections: number }[];
    };
    assert.equal(rec.agentId, "42");
    assert.deepEqual(
      rec.requests.map((r) => [r.requestId, r.approvals, r.rejections]),
      [[H(1), 1, 0]],
    );
    const none = (await (
      await handleQueue(call("GET", "/api/v1/agents/7/attested"), store, NOW)
    ).json()) as { requests: unknown[] };
    assert.equal(none.requests.length, 0);
  });

  it("keeps the attested record of an agent named by its account on another platform", async () => {
    const store = memoryStore();
    const open = (body: Record<string, unknown>) =>
      handleQueue(call("POST", "/api/v1/requests", body), store, NOW);
    const wallet = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
    assert.equal(
      (
        await open({
          requestId: H(1),
          spec: SPEC,
          deliverable: H(3),
          subject: { platform: "Virtuals-ACP", account: wallet },
        })
      ).status,
      201,
    );
    assert.deepEqual((await store.getRequest(H(1)))?.subject, {
      platform: "virtuals-acp",
      account: wallet.toLowerCase(),
    });
    for (const subject of [
      "virtuals-acp",
      { platform: "virtuals-acp" },
      { platform: "-x", account: "a" },
      { platform: "fetch", account: "a b" },
      { platform: "fetch", account: "a".repeat(129) },
      { platform: "x".repeat(33), account: "a" },
      [],
      null,
    ]) {
      assert.equal(
        (await open({ requestId: H(9), spec: SPEC, deliverable: H(3), subject })).status,
        400,
      );
    }
    assert.equal(
      (
        await open({
          requestId: H(2),
          spec: SPEC,
          deliverable: H(3),
          subject: { platform: "fetch", account: "agent1qtest" },
        })
      ).status,
      201,
    );
    await handleQueue(
      call("POST", `/api/v1/requests/${H(1)}/signatures`, await signed()),
      store,
      NOW,
    );
    const rec = (await (
      await handleQueue(call("GET", `/api/v1/subjects/virtuals-acp/${wallet}/attested`), store, NOW)
    ).json()) as {
      subject: { platform: string; account: string };
      requests: { requestId: string; approvals: number; rejections: number }[];
      note: string;
    };
    assert.deepEqual(rec.subject, { platform: "virtuals-acp", account: wallet.toLowerCase() });
    assert.deepEqual(
      rec.requests.map((r) => [r.requestId, r.approvals, r.rejections]),
      [[H(1), 1, 0]],
    );
    assert.match(rec.note, /about this subject/);
    const req = (await (
      await handleQueue(call("GET", `/api/v1/requests/${H(2)}`), store, NOW)
    ).json()) as { subject: unknown };
    assert.deepEqual(req.subject, { platform: "fetch", account: "agent1qtest" });
    const none = (await (
      await handleQueue(call("GET", "/api/v1/subjects/fetch/agent1qother/attested"), store, NOW)
    ).json()) as { requests: unknown[] };
    assert.equal(none.requests.length, 0);
    assert.equal(
      (await handleQueue(call("POST", "/api/v1/subjects/fetch/agent1qtest/attested"), store, NOW))
        .status,
      405,
    );
    const badge = await handleQueue(
      call("GET", `/api/v1/subjects/virtuals-acp/${wallet}/badge.svg`),
      store,
      NOW,
    );
    assert.equal(badge.status, 200);
    assert.match(badge.headers.get("content-type") ?? "", /image\/svg\+xml/);
    assert.match(await badge.text(), /ARL checked: 1 check, 1 approved/);
    assert.match(
      await (
        await handleQueue(call("GET", "/api/v1/subjects/fetch/agent1qtest/badge.svg"), store, NOW)
      ).text(),
      /no checks yet/,
    );
  });

  it("words a subject's badge from the votes only", () => {
    assert.equal(subjectBadgeText([]), "no checks yet");
    assert.equal(subjectBadgeText([{ approvals: 0, rejections: 0 }]), "no checks yet");
    assert.equal(
      subjectBadgeText([
        { approvals: 2, rejections: 0 },
        { approvals: 1, rejections: 2 },
        { approvals: 0, rejections: 0 },
      ]),
      "2 checks, 1 approved",
    );
  });

  it("stores a signature only from a signer with stake, when the stake can be read", async () => {
    const store = memoryStore();
    await handleQueue(
      call("POST", "/api/v1/requests", { requestId: H(1), spec: SPEC, deliverable: H(3) }),
      store,
      NOW,
    );
    const asked: string[] = [];
    const post = async (readStake: () => Promise<bigint>) =>
      (
        await handleQueue(
          call("POST", `/api/v1/requests/${H(1)}/signatures`, await signed()),
          store,
          {
            now: NOW,
            readStake: (evaluator, signer) => {
              asked.push(`${evaluator}:${signer}`.toLowerCase());
              return readStake();
            },
          },
        )
      ).status;
    assert.equal(await post(() => Promise.resolve(0n)), 403);
    assert.equal(await post(() => Promise.resolve(MIN_POSTING_STAKE - 1n)), 403);
    assert.equal(await post(() => Promise.reject(new Error("rpc down"))), 503);
    const before = (await (
      await handleQueue(call("GET", `/api/v1/requests/${H(1)}`), store, NOW)
    ).json()) as { signatures: unknown[] };
    assert.equal(before.signatures.length, 0);
    assert.equal(await post(() => Promise.resolve(MIN_POSTING_STAKE)), 200);
    assert.deepEqual([...new Set(asked)], [`${EVAL}:${validator.address}`.toLowerCase()]);
    const after = (await (
      await handleQueue(call("GET", `/api/v1/requests/${H(1)}`), store, NOW)
    ).json()) as { signatures: unknown[] };
    assert.equal(after.signatures.length, 1);
  });
});

describe("queue: open-requests cache", () => {
  it("reads the database at most once per window and clears on a new request or signature", async () => {
    const base = memoryStore();
    let reads = 0;
    const counted = {
      ...base,
      listOpen: (now: number, limit: number) => {
        reads++;
        return base.listOpen(now, limit);
      },
    };
    const store = withOpenListCache(counted, openListCache(), 10);
    const req = (n: number) => ({
      requestId: H(n),
      spec: SPEC,
      deliverable: H(3),
      token: "ARL" as const,
      createdAt: NOW,
      expiresAt: NOW + REQUEST_TTL_SECONDS,
    });
    await store.insertRequest(req(1));
    assert.equal((await store.listOpen(NOW, 50)).length, 1);
    assert.equal((await store.listOpen(NOW + 5, 50)).length, 1);
    assert.equal(reads, 1);
    await store.insertRequest(req(2));
    assert.equal((await store.listOpen(NOW + 6, 50)).length, 2);
    assert.equal(reads, 2);
    await store.putSignature(H(2), { signer: validator.address, verdict: {}, postedAt: NOW });
    const after = await store.listOpen(NOW + 7, 50);
    assert.equal(reads, 3);
    assert.equal(after.find((r) => r.requestId === H(2))?.signatures, 1);
    await store.listOpen(NOW + 17, 50);
    assert.equal(reads, 4);
  });
});
