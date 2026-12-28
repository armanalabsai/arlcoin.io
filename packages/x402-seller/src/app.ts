// ARL's paid x402 endpoints, served at arlcoin.io/api/x402 by a Cloudflare Pages Function
// (functions/api/x402/[[path]].js).
//
//   GET /api/x402/agents/:id   0.01 USDC on Base → an agent's verified ARL record and score
//
// The answer is the free Agent API's (arlcoin.io/api/v1/agents/:id); the paid route exists so
// agents that shop in the x402 Bazaar can find and buy the check there. Payment is verified and
// settled by the facilitator passed in (Coinbase's CDP facilitator in production), and the money
// goes straight to `payTo`. Nothing here holds a key: the facilitator's credentials stay in the
// environment the caller reads them from.
//
// One signed payment is settled once and answered once. Every payment is taken in a record all
// instances share (payments.ts) before anything is awaited, so:
//   - copies of one payment sent at once: one is handled, the others are refused with 409 before
//     the facilitator is called;
//   - a payment whose /settle call got no answer, or the answer "pending": answered 503 that names
//     the payment and asks for the same one again, since a 402 would have the client sign a new
//     one. Sent again, /settle is asked again. A refusal of that second call, whatever its reason,
//     does not say what the first call did: "spent" is also what a payer gets who used the nonce
//     elsewhere, and a facilitator that checks the expiry first calls a settled payment expired.
//     So the chain is asked (`findTransfer`): the transfer of this payment to `payTo` is there, and
//     the content goes out once with a receipt that names it; or it can never be there any more,
//     and the payment is let go; or the chain cannot say yet, and the payment stays open with the
//     same 503. A seller without a look-up keeps such a payment open. A payment the facilitator
//     refuses on first sight is never served, and the chain is not read for it or for a payment
//     that settles;
//   - a payment that settled after its client had gone, sent again: answered from the record with
//     the original PAYMENT-RESPONSE, never settled twice;
//   - any later copy: refused with 409 that names the payment and its settlement.
// A HEAD answer carries no content, so a payment sent with HEAD is never verified or settled.
// A PAYMENT-RESPONSE that says success names the transaction.
// The handling of a payment is handed to the platform's waitUntil where there is one: Cloudflare
// may end a request's work when its client goes, and a settlement that completes after that must
// still reach the record as settled and not answered.
//
// The first request of an instance asks the facilitator what it supports. A call that fails is
// made again within the request; when it keeps failing the answer is 503 with Retry-After, before
// any payment is taken, and the next request asks again.

import { createHash } from "node:crypto";

import {
  decodePaymentResponseHeader,
  decodePaymentSignatureHeader,
  encodePaymentResponseHeader,
} from "@x402/core/http";
import type { FacilitatorClient } from "@x402/core/server";
import type { SettleResponse, SupportedResponse } from "@x402/core/types";
import { declareDiscoveryExtension, bazaarResourceServerExtension } from "@x402/extensions/bazaar";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { Hono } from "hono";
import type { Context, MiddlewareHandler } from "hono";

import { memoryPayments, type Payments } from "./payments.ts";

export const BASE_MAINNET = "eip155:8453";
export const AGENT_PRICE = "$0.01";
export const AGENT_API = "https://arlcoin.io/api/v1";

export interface SellerOptions {
  /** Where the USDC goes (ARL's Treasury Safe in production). */
  payTo: `0x${string}`;
  facilitator: FacilitatorClient;
  /** CAIP-2 network; Base Mainnet by default. */
  network?: `${string}:${string}`;
  /** The free Agent API the answer comes from. */
  api?: string;
  fetch?: typeof fetch;
  /**
   * The record of payments. Every instance of the seller must be given the same one (`d1Payments`
   * in production); the default lives in this process's memory.
   */
  payments?: Payments;
  /**
   * Looks on chain for the transfer of a payment whose /settle answer was lost (`baseTransfers`
   * in chain.ts). Without it such a payment stays open: no later refusal ends or serves it.
   */
  findTransfer?: FindTransfer;
  /** Told why the facilitator could not say what it supports; for the log. */
  onUnavailable?: (error: unknown) => void;
  /** Unix seconds; for tests. */
  now?: () => number;
}

/** The signed EIP-3009 authorization of a payment, as far as the look-up needs it. */
export interface SignedTransfer {
  from: `0x${string}`;
  nonce: `0x${string}`;
  /** Unix seconds; the authorization can be used after `validAfter` and before `validBefore`. */
  validAfter: bigint;
  validBefore: bigint;
}

/** What the seller asked for: the token, who is paid, and the least amount (token units). */
export interface Offer {
  network: string;
  asset: `0x${string}`;
  payTo: `0x${string}`;
  amount: bigint;
}

/**
 * The transaction in which `payment` moved at least `offer.amount` from its payer to
 * `offer.payTo`; "never" when it did not and no longer can (a block at or after `validBefore` was
 * read and holds no such transfer); "unknown" in every other case (a node that lags, a range that
 * could not be read).
 */
export type FindTransfer = (
  payment: SignedTransfer,
  offer: Offer,
) => Promise<`0x${string}` | "never" | "unknown">;

const AGENT_PATH = "/api/x402/agents/:id";

const HEX = /^0x[0-9a-fA-F]*$/;
const hex = (value: unknown, bytes: number): value is `0x${string}` =>
  typeof value === "string" && HEX.test(value) && value.length === 2 + 2 * bytes;
const whole = (value: unknown): bigint | null =>
  typeof value === "string" && /^[0-9]{1,78}$/.test(value) ? BigInt(value) : null;

/** What the look-up is asked about, or null when the payment or the offer cannot be read. */
function lookedUp(
  payload: unknown,
  requirements: { network: string; asset: string; payTo: string; amount: string },
): [SignedTransfer, Offer] | null {
  const signed = (payload as { authorization?: Record<string, unknown> } | null)?.authorization;
  const validAfter = whole(signed?.validAfter);
  const validBefore = whole(signed?.validBefore);
  const amount = whole(requirements.amount);
  if (
    !hex(signed?.from, 20) ||
    !hex(signed.nonce, 32) ||
    validAfter === null ||
    validBefore === null ||
    amount === null ||
    !hex(requirements.asset, 20) ||
    !hex(requirements.payTo, 20)
  ) {
    return null;
  }
  return [
    { from: signed.from, nonce: signed.nonce, validAfter, validBefore },
    {
      network: requirements.network,
      asset: requirements.asset,
      payTo: requirements.payTo,
      amount,
    },
  ];
}

interface Payment {
  /** SHA-256 of the signed payload, hex: the payment's name in the record. */
  id: string;
  /** The EIP-3009 nonce, which a client and a block explorer know the payment by. */
  nonce?: string;
  payer?: string;
}

/** The payment a PAYMENT-SIGNATURE header carries, or null when it cannot be read. */
function paymentOf(header: string | undefined): Payment | null {
  if (header === undefined) return null;
  let signed: unknown;
  try {
    signed = decodePaymentSignatureHeader(header).payload;
  } catch {
    return null;
  }
  if (typeof signed !== "object" || signed === null) return null;
  const authorization = (signed as { authorization?: { nonce?: unknown; from?: unknown } })
    .authorization;
  return {
    id: createHash("sha256").update(JSON.stringify(signed)).digest("hex"),
    ...(typeof authorization?.nonce === "string" ? { nonce: authorization.nonce } : {}),
    ...(typeof authorization?.from === "string" ? { payer: authorization.from } : {}),
  };
}

/** A payment this instance is handling right now. */
interface Held {
  /** An earlier request called /settle for it and got no answer. */
  resend: boolean;
  /** This request called /settle. */
  sent: boolean;
  /** /settle answered that nothing settled (any refusal but "pending"). */
  refused: boolean;
  payer?: string;
  /** Aborted when the client has gone. */
  signal: AbortSignal;
  settlement?: SettleResponse;
  /** The settlement's transaction was already used for something else: nothing goes out. */
  spent?: boolean;
}

/** The receipt header of a settlement whose transaction is known; none otherwise. */
const receipt = (settlement: SettleResponse): Record<string, string> =>
  settlement.transaction ? { "PAYMENT-RESPONSE": encodePaymentResponseHeader(settlement) } : {};

/**
 * Has the platform keep this request's work alive until the returned function is called, also
 * when the client goes (Workers: waitUntil).
 */
function keepAlive(c: Context): () => void {
  let platform: { waitUntil(work: Promise<unknown>): void };
  try {
    platform = c.executionCtx;
  } catch {
    // No such platform: a server process ends nothing when a client goes.
    return () => undefined;
  }
  let done = (): void => undefined;
  platform.waitUntil(
    new Promise<void>((resolve) => {
      done = resolve;
    }),
  );
  return done;
}

const EXAMPLE = {
  chainId: 8453,
  block: "63951113",
  agentId: "1221687",
  registered: true,
  score_bps: null,
  completed: 2,
  rejected: 1,
  expired: 0,
  passport: "https://arlcoin.io/agent/?id=1221687",
};

export function routes(opts: Pick<SellerOptions, "payTo" | "network">) {
  return {
    "GET /api/x402/agents/:id": {
      accepts: {
        scheme: "exact",
        price: AGENT_PRICE,
        network: opts.network ?? BASE_MAINNET,
        payTo: opts.payTo,
      },
      description:
        "Check an AI agent before you hire or pay it: its ERC-8004 identity and its verified record on ARL Protocol (jobs that staked validators approved, rejected or saw expire) with its score from 0 to 10000. Read live from Base Mainnet.",
      mimeType: "application/json",
      serviceName: "ARL agent check",
      tags: ["ai-agents", "reputation", "erc-8004", "verification", "base"],
      extensions: {
        ...declareDiscoveryExtension({
          pathParams: { id: "1221687" },
          pathParamsSchema: {
            type: "object",
            properties: {
              id: {
                type: "string",
                pattern: "^[0-9]+$",
                description: "The agent's ERC-8004 number on Base",
              },
            },
            required: ["id"],
          },
          output: { example: EXAMPLE },
        }),
      },
    },
  };
}

/** How often one request asks the facilitator what it supports, the wait in between, and how late it still asks again. */
const SUPPORTED_TRIES = 3;
const SUPPORTED_WAIT_MS = 200;
const SUPPORTED_RETRY_WITHIN_MS = 5_000;

/** The payment kinds the facilitator settles, asked again when a call fails. */
async function askSupported(facilitator: FacilitatorClient): Promise<SupportedResponse> {
  const started = Date.now();
  for (let tried = 1; ; tried++) {
    try {
      return await facilitator.getSupported();
    } catch (error) {
      if (tried >= SUPPORTED_TRIES || Date.now() - started > SUPPORTED_RETRY_WITHIN_MS) throw error;
      await new Promise((resolve) => setTimeout(resolve, SUPPORTED_WAIT_MS));
    }
  }
}

export function createApp(opts: SellerOptions): Hono {
  const api = (opts.api ?? AGENT_API).replace(/\/$/, "");
  const fetchFn = opts.fetch ?? fetch;
  const network = opts.network ?? BASE_MAINNET;
  const payments = opts.payments ?? memoryPayments();
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  const held = new Map<string, Held>();
  /** The held payment a facilitator call belongs to, by the header of the request that made it. */
  const heldBy = (transport: unknown): [string, Held] | null => {
    const payment = paymentOf(
      (transport as { request?: { paymentHeader?: string } } | undefined)?.request?.paymentHeader,
    );
    const mine = payment === null ? undefined : held.get(payment.id);
    return payment === null || mine === undefined ? null : [payment.id, mine];
  };

  // The payment middleware reads what the facilitator supports from here, never over the network:
  // left to itself, it answers 500 to the request whose call failed.
  let supported: SupportedResponse | null = null;
  const facilitator: FacilitatorClient = {
    verify: (payload, requirements) => opts.facilitator.verify(payload, requirements),
    settle: (payload, requirements) => opts.facilitator.settle(payload, requirements),
    getSupported: () =>
      supported === null
        ? Promise.reject(new Error("the facilitator was not asked yet"))
        : Promise.resolve(supported),
  };

  const server = new x402ResourceServer(facilitator)
    .register(network, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension)
    // Sent to /settle by an earlier request, so verified then: /settle says what became of it. A
    // facilitator's /verify refuses a spent payment, which would leave a settled one unanswered.
    .onBeforeVerify((ctx) => {
      const mine = heldBy(ctx.transportContext)?.[1];
      if (!mine?.resend) return Promise.resolve();
      return Promise.resolve({
        skip: true as const,
        result: { isValid: true, ...(mine.payer === undefined ? {} : { payer: mine.payer }) },
      });
    })
    // Written before /settle is called: if this request never hears back, the next one must know.
    .onBeforeSettle(async (ctx) => {
      const mine = heldBy(ctx.transportContext);
      if (mine === null) return;
      try {
        await payments.sent(mine[0]);
      } catch {
        return {
          abort: true as const,
          reason: "payment_record_unavailable",
          message: "the payment could not be recorded, so it was not settled; send it again",
        };
      }
      mine[1].sent = true;
    })
    // Recorded when /settle succeeds, not when the answer is written: the client may have gone.
    .onAfterSettle(async (ctx) => {
      const mine = heldBy(ctx.transportContext);
      if (mine === null || !ctx.result.success) return;
      const settlement = structuredClone(ctx.result) as SettleResponse;
      mine[1].settlement = settlement;
      mine[1].spent = !(await payments.settled(mine[0], settlement, !mine[1].signal.aborted));
    })
    .onSettleFailure(async (ctx) => {
      const mine = heldBy(ctx.transportContext);
      if (mine === null) return;
      // A refusal carries a reason; a call that got no answer (timeout, dropped connection) has none.
      const failure = ctx.error as { errorReason?: unknown };
      const reason = typeof failure.errorReason === "string" ? failure.errorReason : null;
      // No answer, or "pending": the outcome is not known, and the payment stays open.
      if (reason === null || reason === "settlement_pending") return;
      if (!mine[1].resend) {
        mine[1].refused = true;
        return;
      }
      // /settle was called for this payment before and gave no answer, and now refuses it. The
      // refusal does not say whether that earlier call moved the money; the chain does.
      const about = lookedUp(ctx.paymentPayload.payload, ctx.requirements);
      let found: Awaited<ReturnType<FindTransfer>> = "unknown";
      if (opts.findTransfer !== undefined && about !== null) {
        try {
          found = await opts.findTransfer(...about);
        } catch {
          // The chain could not be asked: not known.
        }
      }
      if (found === "unknown") return;
      if (found === "never") {
        mine[1].refused = true;
        return;
      }
      const settlement: SettleResponse = {
        success: true,
        transaction: found,
        network: ctx.requirements.network,
        ...(mine[1].payer === undefined ? {} : { payer: mine[1].payer }),
      };
      mine[1].settlement = settlement;
      mine[1].spent = !(await payments.settled(mine[0], settlement, !mine[1].signal.aborted));
      return { recovered: true as const, result: settlement };
    });

  const agent = async (c: Context): Promise<Response> => {
    const id = c.req.param("id") ?? "";
    if (!/^[0-9]{1,30}$/.test(id))
      return c.json({ error: "id must be a decimal agent number" }, 400);
    const res = await fetchFn(`${api}/agents/${id}`);
    const body: unknown = await res.json();
    return c.json(body as Record<string, unknown>, res.ok ? 200 : 502);
  };

  const guard: MiddlewareHandler = async (c, next) => {
    const header = c.req.header("payment-signature");
    if (c.req.method === "HEAD") {
      // Answered as an unpaid request: 402 with the offer, and no call to the facilitator.
      const headers = new Headers(c.req.raw.headers);
      headers.delete("payment-signature");
      headers.delete("x-payment");
      c.req.raw = new Request(c.req.raw, { headers });
      return next();
    }
    const payment = paymentOf(header);
    if (payment === null) return next();
    const named = {
      id: payment.id,
      ...(payment.nonce === undefined ? {} : { nonce: payment.nonce }),
    };
    const refuse = (error: string, settlement?: SettleResponse): Response =>
      c.json(
        {
          error,
          payment: settlement?.transaction
            ? { ...named, transaction: settlement.transaction }
            : named,
        },
        409,
        {
          "Cache-Control": "private, no-store",
          ...(settlement === undefined ? { "Retry-After": "2" } : receipt(settlement)),
        },
      );
    const busy = "this payment is being handled by another request; send the same payment again";
    // Taken in this instance before anything is awaited, then in the record all instances share.
    if (held.has(payment.id)) return refuse(busy);
    const mine: Held = {
      resend: false,
      sent: false,
      refused: false,
      signal: c.req.raw.signal,
      ...(payment.payer === undefined ? {} : { payer: payment.payer }),
    };
    held.set(payment.id, mine);
    const done = keepAlive(c);
    try {
      let claim;
      try {
        claim = await payments.claim(payment.id, c.req.path, now());
      } catch {
        return c.json(
          { error: "payments cannot be recorded right now; nothing was charged", payment: named },
          503,
          { "Retry-After": "5" },
        );
      }
      if (claim.state === "busy") return refuse(busy);
      if (claim.state === "elsewhere") {
        return c.json({ error: "this payment was sent for another address", payment: named }, 409);
      }
      if (claim.state === "settled") {
        const { settlement } = claim;
        if (claim.served || !(await payments.serve(payment.id))) {
          return refuse("this payment was already settled and answered", settlement);
        }
        // Settled, and the answer never went out: it goes out now, once.
        const res = await agent(c);
        if (!res.ok) {
          await payments.settled(payment.id, settlement, false);
          return res;
        }
        for (const [name, value] of Object.entries(receipt(settlement)))
          res.headers.set(name, value);
        res.headers.set("Cache-Control", "private, no-store");
        return res;
      }
      mine.resend = claim.sent;
      await next();
      if (mine.settlement !== undefined) {
        // One transfer buys one thing: a transaction that already paid a fee does not also buy
        // this answer. The record holds it as answered.
        if (mine.spent) {
          c.res = refuse(
            "this payment's transaction was already used to pay a fee, so it buys nothing here",
            mine.settlement,
          );
          return;
        }
        if (!mine.settlement.transaction) c.res.headers.delete("PAYMENT-RESPONSE");
        return;
      }
      const unanswered = mine.sent && !mine.refused;
      await payments.release(payment.id, unanswered);
      if (mine.sent) {
        // /settle was called and did not answer success. The caller must be able to tell which
        // payment this is about; and where the outcome is not known (no answer, or pending) it
        // must send the same payment again, not sign a new one: that is no 402.
        const said = (await c.res
          .clone()
          .json()
          .catch(() => ({}))) as Record<string, unknown>;
        let transaction = "";
        try {
          const failure = c.res.headers.get("PAYMENT-RESPONSE");
          if (failure !== null) transaction = decodePaymentResponseHeader(failure).transaction;
        } catch {
          // No transaction to name.
        }
        const body = {
          ...said,
          error: unanswered
            ? "the settlement of this payment is not confirmed; send the same payment again"
            : typeof said.error === "string"
              ? said.error
              : "this payment was not settled by this request",
          payment: transaction ? { ...named, transaction } : named,
        };
        c.res = unanswered
          ? c.json(body, 503, { "Retry-After": "2" })
          : c.json(body, c.res.status as 402);
      }
      return;
    } finally {
      held.delete(payment.id);
      done();
    }
  };

  let charge: MiddlewareHandler | null = null;
  const unavailable = (c: Context): Response =>
    c.json(
      { error: "the payment service did not answer; nothing was charged, send the request again" },
      503,
      { "Cache-Control": "no-store", "Retry-After": "2" },
    );
  /** Before a payment is taken: the first request that gets the facilitator's answer keeps it. */
  const start: MiddlewareHandler = async (c, next) => {
    if (charge === null) {
      let answer: SupportedResponse;
      try {
        answer = await askSupported(opts.facilitator);
      } catch (error) {
        opts.onUnavailable?.(error);
        return unavailable(c);
      }
      supported ??= answer;
      charge ??= paymentMiddleware(routes({ payTo: opts.payTo, network }), server);
    }
    return next();
  };

  const app = new Hono();
  app.use(AGENT_PATH, start, guard, (c, next) =>
    charge === null ? Promise.resolve(unavailable(c)) : charge(c, next),
  );
  app.get(AGENT_PATH, agent);
  return app;
}
