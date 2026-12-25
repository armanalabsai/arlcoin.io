import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Offer, SignedTransfer } from "../src/app.ts";
import { AUTHORIZATION_USED, TRANSFER, baseTransfers } from "../src/chain.ts";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const PAYER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const PAY_TO = "0x4d9be214f71b391574a3A8dbE145AeF142eB0c13";
const OTHER = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const NONCE = `0x${"07".repeat(32)}` as const;
const TX = `0x${"ab".repeat(32)}` as const;

const topic = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
const word = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`;
const quantity = (n: number | bigint) => `0x${n.toString(16)}`;

interface Log {
  address: string;
  topics: string[];
  data: string;
  blockNumber: number;
  transactionHash: string;
  logIndex: number;
}

const used = (
  block: number,
  index: number,
  tx = TX,
  payer = PAYER,
  nonce: string = NONCE,
): Log => ({
  address: USDC,
  topics: [AUTHORIZATION_USED, topic(payer), nonce],
  data: "0x",
  blockNumber: block,
  transactionHash: tx,
  logIndex: index,
});
const moved = (
  block: number,
  index: number,
  value: bigint,
  to = PAY_TO,
  tx = TX,
  from = PAYER,
  token = USDC,
): Log => ({
  address: token,
  topics: [TRANSFER, topic(from), topic(to)],
  data: word(value),
  blockNumber: block,
  transactionHash: tx,
  logIndex: index,
});

/**
 * A chain of `head + 1` blocks, one second apart, the first at time 1000, that holds `logs`. `state`
 * is what the token says of the nonce. Answers the JSON-RPC calls the look-up makes and counts them.
 */
function node(
  head: number,
  logs: Log[],
  state: boolean,
  opts: { failed?: string[]; broken?: (method: string) => boolean; maxSpan?: number } = {},
) {
  const calls: string[] = [];
  const wire = (l: Log) => ({
    ...l,
    blockNumber: quantity(l.blockNumber),
    logIndex: quantity(l.logIndex),
  });
  const answer = (method: string, params: unknown[]): unknown => {
    if (method === "eth_getBlockByNumber") {
      const n = params[0] === "latest" ? head : Number(params[0]);
      return { number: quantity(n), timestamp: quantity(1000 + n) };
    }
    if (method === "eth_call") return word(state ? 1n : 0n);
    if (method === "eth_getLogs") {
      const filter = params[0] as { fromBlock: string; toBlock: string; topics: string[] };
      const [from, to] = [Number(filter.fromBlock), Number(filter.toBlock)];
      if (opts.maxSpan !== undefined && to - from + 1 > opts.maxSpan) throw new Error("range");
      return logs
        .filter(
          (l) =>
            l.blockNumber >= from &&
            l.blockNumber <= to &&
            filter.topics.every((t, i) => l.topics[i]?.toLowerCase() === t.toLowerCase()),
        )
        .map(wire);
    }
    if (method === "eth_getTransactionReceipt") {
      const hash = params[0] as string;
      return {
        status: opts.failed?.includes(hash) ? "0x0" : "0x1",
        logs: logs.filter((l) => l.transactionHash === hash).map(wire),
      };
    }
    throw new Error(`unexpected ${method}`);
  };
  const fetch = ((_url: unknown, init: { body: string }) => {
    const { method, params, id } = JSON.parse(init.body) as {
      method: string;
      params: unknown[];
      id: number;
    };
    calls.push(method);
    if (opts.broken?.(method)) return Promise.resolve(new Response("busy", { status: 429 }));
    try {
      return Promise.resolve(Response.json({ jsonrpc: "2.0", id, result: answer(method, params) }));
    } catch (error) {
      return Promise.resolve(
        Response.json({ jsonrpc: "2.0", id, error: { code: -32000, message: String(error) } }),
      );
    }
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

const payment = (validAfter: number, validBefore: number): SignedTransfer => ({
  from: PAYER,
  nonce: NONCE,
  validAfter: BigInt(validAfter),
  validBefore: BigInt(validBefore),
});
const OFFER: Offer = { network: "eip155:8453", asset: USDC, payTo: PAY_TO, amount: 10_000n };
const find = (n: ReturnType<typeof node>, span = 100) =>
  baseTransfers({ rpcs: ["https://rpc.invalid"], fetch: n.fetch, span, maxScans: 8 });

describe("the look-up of a payment's transfer on Base", () => {
  it("names the transaction when the token's next log after the authorization pays the seller", async () => {
    const n = node(500, [used(480, 3), moved(480, 4, 10_000n)], true);
    assert.equal(await find(n)(payment(1400, 1600), OFFER), TX);
  });

  it("accepts a transfer of more than the price", async () => {
    const n = node(500, [used(480, 3), moved(480, 4, 25_000n)], true);
    assert.equal(await find(n)(payment(1400, 1600), OFFER), TX);
  });

  it("finds a transfer that lies several scans back", async () => {
    const n = node(900, [used(420, 0), moved(420, 1, 10_000n)], true);
    assert.equal(await find(n)(payment(1300, 2000), OFFER), TX);
    assert.ok(n.calls.filter((m) => m === "eth_getLogs").length >= 5);
  });

  it("finds an old payment's transfer by starting where its authorization ended, not at the head", async () => {
    const n = node(50_000, [used(520, 0), moved(520, 1, 10_000n)], true);
    assert.equal(await find(n)(payment(1400, 1600), OFFER), TX);
    assert.ok(n.calls.filter((m) => m === "eth_getLogs").length <= 3);
  });

  it("says never when the nonce is unused and a block at or after validBefore was read", async () => {
    const n = node(700, [], false);
    assert.equal(await find(n)(payment(1400, 1700), OFFER), "never");
    assert.equal(n.calls.includes("eth_getLogs"), false, "an unused nonce needs no log scan");
  });

  it("says unknown when the nonce is unused and the authorization can still be used", async () => {
    const n = node(650, [], false);
    assert.equal(await find(n)(payment(1400, 1700), OFFER), "unknown");
  });

  it("says never when the nonce was used and the token's next log pays someone else", async () => {
    const n = node(500, [used(480, 3), moved(480, 4, 10_000n, OTHER)], true);
    assert.equal(await find(n)(payment(1400, 1600), OFFER), "never");
  });

  it("says never when the transfer after the authorization is below the price", async () => {
    const n = node(500, [used(480, 3), moved(480, 4, 9_999n)], true);
    assert.equal(await find(n)(payment(1400, 1600), OFFER), "never");
  });

  it("does not count another payment's transfer to the seller in the same transaction", async () => {
    // Two nonces in one transaction: this one's own transfer pays someone else, and the transfer
    // to the seller follows the other payer's authorization.
    const other = `0x${"08".repeat(32)}`;
    const n = node(
      500,
      [
        used(480, 3),
        moved(480, 4, 10_000n, OTHER),
        used(480, 5, TX, OTHER, other),
        moved(480, 6, 10_000n, PAY_TO, TX, OTHER),
      ],
      true,
    );
    assert.equal(await find(n)(payment(1400, 1600), OFFER), "never");
  });

  it("does not count a log of another token that sits between the two", async () => {
    const n = node(
      500,
      [used(480, 3), moved(480, 4, 99n, OTHER, TX, PAYER, OTHER), moved(480, 5, 10_000n)],
      true,
    );
    assert.equal(await find(n)(payment(1400, 1600), OFFER), TX);
  });

  it("does not count a transaction that failed", async () => {
    const n = node(500, [used(480, 3), moved(480, 4, 10_000n)], true, { failed: [TX] });
    assert.equal(await find(n)(payment(1400, 1600), OFFER), "unknown");
  });

  it("says never when the nonce is used, no authorization log exists, and the whole validity was read", async () => {
    // The payer cancelled the authorization: used on the token, and no transfer ever.
    const n = node(700, [], true);
    assert.equal(await find(n)(payment(1500, 1650), OFFER), "never");
  });

  it("says unknown when the nonce is used and the scans do not reach back to validAfter", async () => {
    const n = node(5000, [], true);
    assert.equal(await find(n)(payment(0, 99_999), OFFER), "unknown");
    assert.equal(n.calls.filter((m) => m === "eth_getLogs").length, 8, "bounded by maxScans");
  });

  it("fails when no endpoint answers, so the seller keeps the payment open", async () => {
    const n = node(500, [used(480, 3), moved(480, 4, 10_000n)], true, { broken: () => true });
    await assert.rejects(find(n)(payment(1400, 1600), OFFER));
  });

  it("asks the next endpoint when one refuses", async () => {
    const good = node(500, [used(480, 3), moved(480, 4, 10_000n)], true);
    const FIRST = "https://first.invalid";
    const SECOND = "https://second.invalid";
    const asked: string[] = [];
    const fetch = ((url: string, init: { body: string }) => {
      asked.push(url);
      return url === FIRST
        ? Promise.resolve(new Response("no", { status: 403 }))
        : (good.fetch as unknown as (u: string, i: { body: string }) => Promise<Response>)(
            url,
            init,
          );
    }) as unknown as typeof globalThis.fetch;
    const look = baseTransfers({
      rpcs: [FIRST, SECOND],
      fetch,
      span: 100,
      maxScans: 8,
    });
    assert.equal(await look(payment(1400, 1600), OFFER), TX);
    assert.equal(asked.at(-1), SECOND, "the answer came from the second endpoint");
  });

  it("refuses a network it was not made for", async () => {
    const n = node(500, [used(480, 3), moved(480, 4, 10_000n)], true);
    assert.equal(await find(n)(payment(1400, 1600), { ...OFFER, network: "eip155:1" }), "unknown");
    assert.equal(n.calls.length, 0);
  });
});
