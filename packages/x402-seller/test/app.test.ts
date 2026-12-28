import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import {
  decodePaymentRequiredHeader,
  decodePaymentResponseHeader,
  decodePaymentSignatureHeader,
  encodePaymentSignatureHeader,
} from "@x402/core/http";
import type { FacilitatorClient } from "@x402/core/server";
import type { Hono } from "hono";

import { AGENT_PRICE, createApp, routes, type FindTransfer } from "../src/app.ts";
import { d1Payments, memoryPayments, type D1Like, type Payments } from "../src/payments.ts";

const PAY_TO = "0x4d9be214f71b391574a3A8dbE145AeF142eB0c13";

/** A facilitator that supports exact payments on Base and never settles anything. */
const facilitator = {
  getSupported: () =>
    Promise.resolve({
      kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
      extensions: ["bazaar"],
      signers: {},
    }),
  verify: () => Promise.reject(new Error("not in this test")),
  settle: () => Promise.reject(new Error("not in this test")),
} as unknown as FacilitatorClient;

function decode(header: string | null): Record<string, unknown> {
  assert.ok(header, "PAYMENT-REQUIRED header");
  return JSON.parse(Buffer.from(header, "base64").toString("utf8")) as Record<string, unknown>;
}

describe("ARL's paid x402 endpoint", () => {
  it("asks for 0.01 USDC on Base, paid to the Treasury Safe, before it answers", async () => {
    let upstream = 0;
    const app = createApp({
      payTo: PAY_TO,
      facilitator,
      fetch: () => {
        upstream++;
        return Promise.resolve(new Response("{}"));
      },
    });
    const res = await app.request("https://arlcoin.io/api/x402/agents/1221687");
    assert.equal(res.status, 402);
    assert.equal(upstream, 0, "nothing is read before payment");
    const required = decode(res.headers.get("PAYMENT-REQUIRED"));
    const accepts = required.accepts as Record<string, unknown>[];
    assert.equal(accepts.length, 1);
    const [option] = accepts;
    assert.ok(option);
    assert.equal(option.scheme, "exact");
    assert.equal(option.network, "eip155:8453");
    assert.equal(String(option.payTo).toLowerCase(), PAY_TO.toLowerCase());
    // 0.01 USDC with 6 decimals.
    assert.equal(option.amount, "10000");
    const ext = required.extensions as Record<string, unknown> | undefined;
    assert.ok(ext && "bazaar" in ext, "the Bazaar discovery extension is declared");
  });

  it("declares one discoverable route with a short description and the price", () => {
    const r = routes({ payTo: PAY_TO })["GET /api/x402/agents/:id"];
    assert.equal(r.accepts.price, AGENT_PRICE);
    assert.ok(r.description.length <= 500);
    assert.ok("bazaar" in r.extensions);
  });

  it("leaves other paths alone", async () => {
    const app = createApp({ payTo: PAY_TO, facilitator });
    const res = await app.request("https://arlcoin.io/api/x402/nothing");
    assert.equal(res.status, 404);
  });
});

const URL_1 = "https://arlcoin.io/api/x402/agents/1221687";

describe("a facilitator that does not answer at the start", () => {
  /** `facilitator`, whose first `failures` answers to getSupported are errors. */
  const failing = (failures: number) => {
    const calls = { supported: 0, verify: 0 };
    const client = {
      ...facilitator,
      getSupported: () => {
        calls.supported++;
        return calls.supported <= failures
          ? Promise.reject(new Error("Facilitator getSupported failed (502): upstream"))
          : facilitator.getSupported();
      },
      verify: () => {
        calls.verify++;
        return Promise.reject(new Error("not in this test"));
      },
    } as unknown as FacilitatorClient;
    return { client, calls };
  };

  it("is asked again within the request, so the buyer still gets the offer", async () => {
    const { client, calls } = failing(2);
    const app = createApp({ payTo: PAY_TO, facilitator: client });
    assert.equal((await app.request(URL_1)).status, 402);
    assert.equal(calls.supported, 3);
  });

  it("is asked once, however many requests arrive", async () => {
    const { client, calls } = failing(0);
    const app = createApp({ payTo: PAY_TO, facilitator: client });
    for (let i = 0; i < 3; i++) assert.equal((await app.request(URL_1)).status, 402);
    assert.equal(calls.supported, 1);
  });

  it("gets a 503 that says when to come back, takes no payment, and is asked on the next request", async () => {
    const { client, calls } = failing(3);
    const claimed: string[] = [];
    const reasons: unknown[] = [];
    const memory = memoryPayments();
    const app = createApp({
      payTo: PAY_TO,
      facilitator: client,
      onUnavailable: (error) => reasons.push(error),
      payments: {
        ...memory,
        claim: (id, path, at) => {
          claimed.push(id);
          return memory.claim(id, path, at);
        },
      },
    });
    const { header } = await payment(createApp({ payTo: PAY_TO, facilitator }));
    const res = await app.request(URL_1, { headers: { "payment-signature": header } });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("Retry-After"), "2");
    assert.match(((await res.json()) as { error: string }).error, /nothing was charged/);
    assert.deepEqual(claimed, []);
    assert.equal(calls.verify, 0);
    assert.match(String(reasons), /getSupported failed \(502\)/);
    assert.equal((await app.request(URL_1)).status, 402);
  });
});
const PAYER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const RECORD = { agentId: "1221687", registered: true, completed: 2 };

type Fault = "lose" | "fail" | "pending" | "hold" | undefined;

/**
 * A facilitator that verifies every payment and settles each one once: a second /settle for the
 * same payment is refused with `duplicate_settlement`. `fault` says what the nth /settle call does
 * instead: "lose" settles and then fails like a dropped connection, "pending" answers that the
 * settlement is not final yet, "hold" waits until `release()` is called, "fail" fails like a
 * dropped connection and settles nothing. With `namesSpent` the refusal of a spent payment names
 * the transaction that spent it. `refusal` is the reason every /settle call after a "lose" or a
 * "fail" is refused with, whatever became of the payment (a facilitator that checks the expiry
 * first, for one).
 */
function double(
  fault: (call: number) => Fault = () => undefined,
  opts: { namesSpent?: boolean; refusal?: string } = {},
) {
  const spent = new Set<string>();
  const dropped = new Set<string>();
  const calls = { verify: 0, settle: 0 };
  let release = (): void => undefined;
  let entered = (): void => undefined;
  const held = new Promise<void>((r) => {
    release = r;
  });
  const inSettle = new Promise<void>((r) => {
    entered = r;
  });
  const transactionOf = (signature: string) =>
    `0x${createHash("sha256").update(signature).digest("hex")}`;
  const client = {
    getSupported: () =>
      Promise.resolve({
        kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:8453" }],
        extensions: ["bazaar"],
        signers: {},
      }),
    verify: () => {
      calls.verify++;
      return Promise.resolve({ isValid: true, payer: PAYER });
    },
    settle: async (payload: { payload: { signature: string } }) => {
      const what = fault(++calls.settle);
      const { signature } = payload.payload;
      const transaction = transactionOf(signature);
      const network = "eip155:8453";
      if (opts.refusal !== undefined && dropped.has(signature)) {
        return { success: false, errorReason: opts.refusal, transaction: "", network };
      }
      if (what === "fail") {
        dropped.add(signature);
        throw new TypeError("fetch failed");
      }
      if (spent.has(signature)) {
        return {
          success: false,
          errorReason: "duplicate_settlement",
          transaction: opts.namesSpent ? transaction : "",
          network,
        };
      }
      if (what === "pending") {
        return { success: false, errorReason: "settlement_pending", transaction, network };
      }
      if (what === "hold") {
        entered();
        await held;
      }
      spent.add(signature);
      if (what === "lose") {
        dropped.add(signature);
        throw new TypeError("fetch failed");
      }
      return { success: true, transaction, network, payer: PAYER };
    },
  } as unknown as FacilitatorClient;
  return {
    client,
    calls,
    spent,
    transactionOf,
    release: () => {
      release();
    },
    inSettle,
  };
}

/** A seller on the double, with a count of the answers read from the Agent API. */
function seller(facilitator: FacilitatorClient, payments?: Payments, findTransfer?: FindTransfer) {
  const upstream = { calls: 0 };
  const app = createApp({
    payTo: PAY_TO,
    facilitator,
    ...(payments === undefined ? {} : { payments }),
    ...(findTransfer === undefined ? {} : { findTransfer }),
    fetch: () => {
      upstream.calls++;
      return Promise.resolve(Response.json(RECORD));
    },
  });
  return { app, upstream };
}

/** A signed payment for the route, as a PAYMENT-SIGNATURE header. `n` makes it a different one. */
async function payment(app: Hono, n = 1): Promise<{ header: string; signature: string }> {
  const offer = await app.request(URL_1);
  const header = offer.headers.get("PAYMENT-REQUIRED");
  assert.ok(header);
  const required = decodePaymentRequiredHeader(header);
  const [accepted] = required.accepts;
  assert.ok(accepted);
  const signature = `0x${n.toString(16).padStart(2, "0").repeat(65)}`;
  return {
    signature,
    header: encodePaymentSignatureHeader({
      x402Version: 2,
      resource: required.resource,
      accepted,
      payload: {
        signature,
        authorization: {
          from: PAYER,
          to: accepted.payTo,
          value: accepted.amount,
          validAfter: "0",
          validBefore: "99999999999",
          nonce: `0x${n.toString(16).padStart(64, "0")}`,
        },
      },
    }),
  };
}

const send = async (
  app: Hono,
  header: string,
  init: RequestInit = {},
  url = URL_1,
): Promise<Response> =>
  app.request(new Request(url, { ...init, headers: { "PAYMENT-SIGNATURE": header } }));

/** The settlement transaction an answer names, in its PAYMENT-RESPONSE header or its body. */
async function named(res: Response): Promise<{ transaction?: string; nonce?: string }> {
  const header = res.headers.get("PAYMENT-RESPONSE");
  const body = (await res
    .clone()
    .json()
    .catch(() => ({}))) as { payment?: { transaction?: string; nonce?: string } };
  const transaction =
    body.payment?.transaction ?? (header ? decodePaymentResponseHeader(header).transaction : "");
  return {
    ...(transaction ? { transaction } : {}),
    ...(body.payment?.nonce === undefined ? {} : { nonce: body.payment.nonce }),
  };
}

const served = async (res: Response): Promise<boolean> =>
  res.status === 200 && ((await res.clone().json()) as { agentId?: string }).agentId === "1221687";

describe("one signed payment", () => {
  it("is settled, answered once, and refused with its settlement when sent again", async () => {
    const f = double();
    const { app, upstream } = seller(f.client);
    const pay = await payment(app);
    const first = await send(app, pay.header);
    assert.equal(await served(first), true);
    const transaction = f.transactionOf(pay.signature);
    assert.equal((await named(first)).transaction, transaction);

    const again = await send(app, pay.header);
    assert.equal(again.status, 409);
    assert.equal((await named(again)).transaction, transaction);
    assert.ok(again.headers.get("PAYMENT-RESPONSE"));
    assert.deepEqual(f.calls, { verify: 1, settle: 1 });
    assert.equal(upstream.calls, 1);
  });

  // Security report 2026-12-27: one transfer to the Treasury could pay a fee and buy this answer.
  it("is not answered when its transaction was already used to pay a fee", async () => {
    const f = double();
    const pay = await payment(seller(f.client).app);
    const transaction = f.transactionOf(pay.signature);
    const { app, upstream } = seller(
      f.client,
      memoryPayments((tx) => tx === transaction),
    );
    const first = await send(app, pay.header);
    assert.equal(first.status, 409);
    assert.equal(await served(first), false);
    assert.match(
      ((await first.clone().json()) as { error: string }).error,
      /already used to pay a fee/,
    );
    assert.equal((await named(first)).transaction, transaction);
    const again = await send(app, pay.header);
    assert.equal(again.status, 409);
    assert.equal(await served(again), false);
    assert.equal(f.calls.settle, 1);
    assert.equal(upstream.calls <= 1, true);
  });

  it("is not verified or settled when it comes with HEAD, and still works with GET", async () => {
    const f = double();
    const { app, upstream } = seller(f.client);
    const pay = await payment(app);
    const head = await send(app, pay.header, { method: "HEAD" });
    assert.equal(head.status, 402);
    assert.equal(head.headers.get("PAYMENT-RESPONSE"), null);
    assert.deepEqual(f.calls, { verify: 0, settle: 0 });
    assert.equal(upstream.calls, 0);
    assert.equal(await served(await send(app, pay.header)), true);
    assert.equal(f.calls.settle, 1);
  });

  it("is settled once and answered once when eight copies arrive together", async () => {
    const f = double();
    const { app, upstream } = seller(f.client);
    const pay = await payment(app);
    const answers = await Promise.all(Array.from({ length: 8 }, () => send(app, pay.header)));
    const ok = await Promise.all(answers.map(served));
    assert.equal(ok.filter(Boolean).length, 1);
    assert.equal(answers.filter((r) => r.status === 409).length, 7);
    assert.equal(f.calls.settle, 1);
    assert.equal(upstream.calls, 1);
  });

  it("is settled once when its copies reach two instances that share the record", async () => {
    const f = double();
    const record = memoryPayments();
    const one = seller(f.client, record);
    const two = seller(f.client, record);
    const pay = await payment(one.app);
    const answers = await Promise.all(
      Array.from({ length: 8 }, (_, i) => send(i % 2 === 0 ? one.app : two.app, pay.header)),
    );
    assert.equal((await Promise.all(answers.map(served))).filter(Boolean).length, 1);
    assert.equal(f.calls.settle, 1);
    assert.equal(one.upstream.calls + two.upstream.calls, 1);
    // A later copy on the instance that did not settle it is answered from the record.
    const later = await send(two.app, pay.header);
    assert.equal(later.status, 409);
    assert.equal((await named(later)).transaction, f.transactionOf(pay.signature));
    assert.equal(f.calls.settle, 1);
  });

  it("is handled to the end after its client has gone, where the platform can keep a request alive", async () => {
    const f = double((call) => (call === 1 ? "hold" : undefined));
    const { app } = seller(f.client);
    const pay = await payment(app, 23);
    const kept: Promise<unknown>[] = [];
    const platform = {
      waitUntil: (work: Promise<unknown>) => {
        kept.push(work);
      },
      passThroughOnException: () => undefined,
    };
    const client = new AbortController();
    const gone = Promise.resolve(
      app.request(
        new Request(URL_1, { headers: { "PAYMENT-SIGNATURE": pay.header }, signal: client.signal }),
        undefined,
        {},
        platform as never,
      ),
    );
    await f.inSettle;
    assert.equal(kept.length, 1, "the platform is asked to keep this request's work alive");
    let ended = false;
    void kept[0]?.then(() => {
      ended = true;
    });
    client.abort();
    await new Promise((r) => setImmediate(r));
    assert.equal(
      ended,
      false,
      "the work it keeps is the handling of the payment, still in /settle",
    );
    f.release();
    await kept[0];
    await gone.catch(() => undefined);

    const back = await send(app, pay.header);
    assert.equal(await served(back), true, "recorded as settled and not answered");
    assert.equal((await named(back)).transaction, f.transactionOf(pay.signature));
    assert.equal(f.calls.settle, 1);
  });

  it("asks the platform to keep nothing alive for a request without a payment", async () => {
    const { app } = seller(double().client);
    const kept: Promise<unknown>[] = [];
    const platform = {
      waitUntil: (work: Promise<unknown>) => {
        kept.push(work);
      },
      passThroughOnException: () => undefined,
    };
    const res = await app.request(new Request(URL_1), undefined, {}, platform as never);
    assert.equal(res.status, 402);
    assert.equal(kept.length, 0);
  });

  it("is never answered when the facilitator calls it spent on first sight", async () => {
    const f = double();
    const { app } = seller(f.client);
    const pay = await payment(app, 9);
    f.spent.add(pay.signature);
    for (let i = 0; i < 3; i++) {
      const res = await send(app, pay.header);
      assert.equal(await served(res), false);
      assert.equal(res.status, 402, "a definite refusal stays the library's 402");
    }
  });

  it("is answered once when its settlement was pending at first", async () => {
    // The first request asks twice (one retry inside the library); both say pending.
    const f = double((call) => (call <= 2 ? "pending" : undefined));
    const { app } = seller(f.client);
    const pay = await payment(app, 11);
    const transaction = f.transactionOf(pay.signature);

    const pending = await send(app, pay.header);
    assert.equal(await served(pending), false);
    assert.equal(pending.status, 503);
    assert.equal((await named(pending)).transaction, transaction);
    const told = (await pending.json()) as { payment: { transaction?: string } };
    assert.equal(told.payment.transaction, transaction, "the pending transaction is in the body");

    const final = await send(app, pay.header);
    assert.equal(await served(final), true);
    assert.equal((await named(final)).transaction, transaction);

    const after = await send(app, pay.header);
    assert.equal(after.status, 409);
    assert.equal((await named(after)).transaction, transaction);
    assert.equal(f.calls.settle, 3);
  });

  it("is settled once and answered to the next request when its client left during /settle", async () => {
    const f = double((call) => (call === 1 ? "hold" : undefined));
    const { app } = seller(f.client);
    const pay = await payment(app, 13);
    const client = new AbortController();
    const gone = send(app, pay.header, { signal: client.signal });
    await f.inSettle;
    client.abort();
    f.release();
    await gone.catch(() => undefined);

    const back = await send(app, pay.header);
    assert.equal(await served(back), true);
    assert.equal((await named(back)).transaction, f.transactionOf(pay.signature));
    const more = await send(app, pay.header);
    assert.equal(more.status, 409);
    assert.equal(f.calls.settle, 1);
  });

  it("is refused for another address than the one it was first sent for", async () => {
    const f = double();
    const { app } = seller(f.client);
    const pay = await payment(app, 15);
    assert.equal(await served(await send(app, pay.header)), true);
    const other = await send(app, pay.header, {}, "https://arlcoin.io/api/x402/agents/77");
    assert.equal(other.status, 409);
    assert.equal(f.calls.settle, 1);
  });

  it("is not charged when the record of payments cannot be reached", async () => {
    const f = double();
    const down: Payments = {
      ...memoryPayments(),
      claim: () => Promise.reject(new Error("database down")),
    };
    const { app, upstream } = seller(f.client, down);
    const pay = await payment(app, 17);
    const res = await send(app, pay.header);
    assert.equal(res.status, 503);
    assert.deepEqual(f.calls, { verify: 0, settle: 0 });
    assert.equal(upstream.calls, 0);
  });
});

const TABLE = fileURLToPath(
  new URL("../../../db/verification/0013_x402_payments.sql", import.meta.url),
);

/** The payments table as the hosted database has it, in a SQLite database in memory. */
function database(): D1Like {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(TABLE, "utf8"));
  type Value = null | number | bigint | string;
  return {
    prepare: (sql) => ({
      bind: (...values) => {
        const statement = db.prepare(sql);
        const bound = values as Value[];
        return {
          first: () => Promise.resolve(statement.get(...bound) ?? null),
          run: () =>
            Promise.resolve({ meta: { changes: Number(statement.run(...bound).changes) } }),
        };
      },
    }),
  };
}

const ON_CHAIN = `0x${"c".repeat(64)}` as const;

/** A look-up that answers what `said` holds, and keeps what it was asked. */
function chain(said: { answer: Awaited<ReturnType<FindTransfer>> | Error }) {
  const asked: Parameters<FindTransfer>[] = [];
  const find: FindTransfer = (payment, offer) => {
    asked.push([payment, offer]);
    return said.answer instanceof Error
      ? Promise.reject(said.answer)
      : Promise.resolve(said.answer);
  };
  return { find, asked };
}

const lostRecords: [string, () => Payments][] = [
  ["in memory", memoryPayments],
  ["in the database", () => d1Payments(database())],
];

for (const [where, record] of lostRecords) {
  describe(`a payment whose /settle answer was lost (record ${where})`, () => {
    it("is answered once, with the transaction found on chain, when the money moved", async () => {
      const f = double((call) => (call === 1 ? "lose" : undefined));
      const look = chain({ answer: ON_CHAIN });
      const { app } = seller(f.client, record(), look.find);
      const pay = await payment(app, 7);
      const nonce = `0x${(7).toString(16).padStart(64, "0")}`;

      const lost = await send(app, pay.header);
      assert.equal(await served(lost), false);
      assert.equal(lost.status, 503, "not a 402: the client must not sign a new payment");
      assert.equal(lost.headers.get("Retry-After"), "2");
      assert.equal((await named(lost)).nonce, nonce, "the refusal names the payment");
      assert.equal(
        look.asked.length,
        0,
        "the chain is not read while /settle has given no refusal",
      );

      const second = await send(app, pay.header);
      assert.equal(await served(second), true, "the transfer is on chain, so the answer goes out");
      assert.equal((await named(second)).transaction, ON_CHAIN, "the receipt names what was found");
      assert.deepEqual(look.asked, [
        [
          { from: PAYER, nonce, validAfter: 0n, validBefore: 99999999999n },
          {
            network: "eip155:8453",
            asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
            payTo: PAY_TO,
            amount: 10000n,
          },
        ],
      ]);

      const third = await send(app, pay.header);
      assert.equal(third.status, 409);
      assert.equal((await named(third)).transaction, ON_CHAIN);
      assert.equal(
        third.headers.get("Retry-After"),
        null,
        "final: sending it again changes nothing",
      );
      assert.equal(f.calls.settle, 2, "asked once more, never a third time");
      assert.equal(f.calls.verify, 1, "a payment already sent to /settle is not verified again");
    });

    it("is not answered on the facilitator's word that it is spent, when no transfer reached the seller", async () => {
      // The first /settle failed and moved nothing; the payer then used the nonce elsewhere. The
      // facilitator calls the payment spent, and names a transaction, but the seller was not paid.
      const f = double((call) => (call === 1 ? "fail" : undefined), {
        refusal: "duplicate_settlement",
        namesSpent: true,
      });
      const look = chain({ answer: "never" });
      const { app } = seller(f.client, record(), look.find);
      const pay = await payment(app, 31);

      assert.equal((await send(app, pay.header)).status, 503);
      const second = await send(app, pay.header);
      assert.equal(await served(second), false);
      assert.equal(second.status, 402, "nothing was paid and nothing can be: a definite refusal");
      assert.equal(
        second.headers.get("PAYMENT-RESPONSE") === null || !(await named(second)).transaction,
        true,
      );
      assert.equal(look.asked.length, 1);
    });

    it("is answered once when the money moved and the resend is refused for another reason than spent", async () => {
      // The facilitator checks the expiry before the nonce: the settled payment is "expired" to it.
      const f = double((call) => (call === 1 ? "lose" : undefined), {
        refusal: "invalid_exact_evm_payload_authorization_valid_before",
      });
      const look = chain({ answer: ON_CHAIN });
      const { app } = seller(f.client, record(), look.find);
      const pay = await payment(app, 33);

      assert.equal((await send(app, pay.header)).status, 503);
      const second = await send(app, pay.header);
      assert.equal(await served(second), true, "paid once, answered once");
      assert.equal((await named(second)).transaction, ON_CHAIN);
      assert.equal((await send(app, pay.header)).status, 409);
    });

    it("stays open, with no content and no new offer, while the chain cannot say", async () => {
      const f = double((call) => (call === 1 ? "lose" : undefined), {
        refusal: "invalid_exact_evm_payload_authorization_valid_before",
      });
      const said: { answer: Awaited<ReturnType<FindTransfer>> | Error } = { answer: "unknown" };
      const look = chain(said);
      const { app } = seller(f.client, record(), look.find);
      const pay = await payment(app, 35);

      assert.equal((await send(app, pay.header)).status, 503);
      for (const answer of ["unknown", new Error("rpc down")] as const) {
        said.answer = answer;
        const open = await send(app, pay.header);
        assert.equal(await served(open), false);
        assert.equal(open.status, 503, "the same payment is asked for again, not a new one");
        assert.equal(open.headers.get("Retry-After"), "2");
        assert.equal(open.headers.get("PAYMENT-REQUIRED"), null, "no new offer");
      }
      said.answer = ON_CHAIN;
      const found = await send(app, pay.header);
      assert.equal(await served(found), true);
      assert.equal((await named(found)).transaction, ON_CHAIN);
    });

    it("stays open after every refusal when the seller has no look-up", async () => {
      const f = double((call) => (call === 1 ? "lose" : undefined), { namesSpent: true });
      const { app } = seller(f.client, record());
      const pay = await payment(app, 37);

      assert.equal((await send(app, pay.header)).status, 503);
      for (let i = 0; i < 2; i++) {
        const open = await send(app, pay.header);
        assert.equal(await served(open), false, "the facilitator's word alone serves nothing");
        assert.equal(open.status, 503);
        assert.equal(open.headers.get("PAYMENT-REQUIRED"), null, "and offers no second payment");
      }
    });

    it("is answered from the record when the transfer was found by a request whose client had gone", async () => {
      const f = double((call) => (call === 1 ? "lose" : undefined));
      const look = chain({ answer: ON_CHAIN });
      const { app } = seller(f.client, record(), look.find);
      const pay = await payment(app, 21);

      assert.equal((await send(app, pay.header)).status, 503);
      const client = new AbortController();
      client.abort();
      await send(app, pay.header, { signal: client.signal }).catch(() => undefined);

      const back = await send(app, pay.header);
      assert.equal(await served(back), true, "the answer that never arrived goes out once");
      assert.equal((await named(back)).transaction, ON_CHAIN);
      const more = await send(app, pay.header);
      assert.equal(more.status, 409);
      assert.equal((await named(more)).transaction, ON_CHAIN);
      assert.equal(f.calls.settle, 2);
    });
  });
}

describe("the chain", () => {
  it("is not read for a payment the facilitator refuses on first sight", async () => {
    const f = double();
    const look = chain({ answer: ON_CHAIN });
    const { app } = seller(f.client, undefined, look.find);
    const pay = await payment(app, 39);
    f.spent.add(pay.signature);
    const res = await send(app, pay.header);
    assert.equal(await served(res), false);
    assert.equal(res.status, 402);
    assert.equal(look.asked.length, 0);
  });

  it("is not read on the paid path", async () => {
    const f = double();
    const look = chain({ answer: ON_CHAIN });
    const { app } = seller(f.client, undefined, look.find);
    const pay = await payment(app, 41);
    assert.equal(await served(await send(app, pay.header)), true);
    assert.equal(look.asked.length, 0);
  });
});

describe("the price", () => {
  type Terms = { amount: string; payTo: string; asset: string };
  type Signed = { payload: { authorization: { value: string } } };

  /**
   * `double`, which keeps the terms each /verify and /settle call names and, like a facilitator,
   * finds a payment invalid when its signed transfer is not the amount those terms ask for.
   */
  function strict() {
    const f = double();
    const asked: (Terms & { call: "verify" | "settle" })[] = [];
    const client = {
      ...f.client,
      verify: (payload: Signed, terms: Terms) => {
        asked.push({
          call: "verify",
          amount: terms.amount,
          payTo: terms.payTo,
          asset: terms.asset,
        });
        if (payload.payload.authorization.value !== terms.amount) {
          return Promise.resolve({
            isValid: false,
            invalidReason: "invalid_exact_evm_payload_authorization_value",
            payer: PAYER,
          });
        }
        return f.client.verify(payload as never, terms as never);
      },
      settle: (payload: Signed, terms: Terms) => {
        asked.push({
          call: "settle",
          amount: terms.amount,
          payTo: terms.payTo,
          asset: terms.asset,
        });
        return f.client.settle(payload as never, terms as never);
      },
    } as unknown as FacilitatorClient;
    return { ...f, client, asked };
  }

  /** The payment `payment` signs, with the terms it names or the transfer it signs changed. */
  async function changed(
    app: Hono,
    n: number,
    change: { accepted?: Record<string, string>; value?: string; x402Version?: number },
  ): Promise<string> {
    const signed = decodePaymentSignatureHeader((await payment(app, n)).header);
    const payload = signed.payload as { authorization: Record<string, string> };
    return encodePaymentSignatureHeader({
      ...signed,
      ...(change.x402Version === undefined ? {} : { x402Version: change.x402Version }),
      accepted: { ...signed.accepted, ...change.accepted },
      payload: {
        ...payload,
        authorization: {
          ...payload.authorization,
          ...(change.value === undefined ? {} : { value: change.value }),
        },
      },
    });
  }

  const OFFER = { amount: "10000", payTo: PAY_TO.toLowerCase() };

  for (const [what, accepted] of [
    ["a lower amount", { amount: "1" }],
    ["another address to pay", { payTo: PAYER }],
    ["another token", { asset: "0x4200000000000000000000000000000000000006" }],
  ] as const) {
    it(`is offered again to a payment that names ${what}, which reaches no facilitator call`, async () => {
      const f = strict();
      const { app, upstream } = seller(f.client);
      const header = await changed(app, 31, {
        accepted,
        ...("amount" in accepted ? { value: accepted.amount } : {}),
      });
      const res = await send(app, header);
      assert.equal(res.status, 402);
      const [option] = decodePaymentRequiredHeader(
        res.headers.get("PAYMENT-REQUIRED") ?? "",
      ).accepts;
      assert.ok(option);
      assert.deepEqual({ amount: option.amount, payTo: option.payTo.toLowerCase() }, OFFER);
      assert.deepEqual(f.asked, []);
      assert.equal(upstream.calls, 0);
    });
  }

  it("is what the facilitator is asked about, so a payment that signs a smaller transfer is not settled or answered", async () => {
    const f = strict();
    const { app, upstream } = seller(f.client);
    const res = await send(app, await changed(app, 33, { value: "1" }));
    assert.equal(res.status, 402);
    assert.equal(f.asked.length, 1);
    const [verify] = f.asked;
    assert.ok(verify);
    assert.equal(verify.call, "verify");
    assert.deepEqual({ amount: verify.amount, payTo: verify.payTo.toLowerCase() }, OFFER);
    assert.equal(f.calls.settle, 0);
    assert.equal(upstream.calls, 0);
  });

  it("is what /settle is asked about for a paid request, and again when the payment is sent a second time", async () => {
    const f = strict();
    const { app } = seller(f.client);
    const pay = await payment(app, 35);
    assert.equal(await served(await send(app, pay.header)), true);
    assert.equal((await send(app, pay.header)).status, 409);
    assert.deepEqual(
      f.asked.map((a) => [a.call, a.amount, a.payTo.toLowerCase()]),
      [
        ["verify", OFFER.amount, OFFER.payTo],
        ["settle", OFFER.amount, OFFER.payTo],
      ],
    );
  });

  it("is not lowered by a payment that calls itself x402 version 1 and names its own amount", async () => {
    const f = strict();
    const { app, upstream } = seller(f.client);
    const header = await changed(app, 37, {
      x402Version: 1,
      accepted: { amount: "1" },
      value: "1",
    });
    const res = await send(app, header);
    assert.notEqual(res.status, 200);
    assert.equal(f.calls.settle, 0);
    assert.equal(upstream.calls, 0);
    for (const a of f.asked) assert.equal(a.amount, OFFER.amount);
  });
});
