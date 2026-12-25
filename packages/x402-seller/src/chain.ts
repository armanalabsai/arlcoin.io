// The look-up the seller uses for a payment whose /settle answer was lost (app.ts, `findTransfer`):
// did this signed EIP-3009 authorization move the price to the seller, and in which transaction?
//
// Read from Base over JSON-RPC, with no key and no state of its own:
//   1. the token's `authorizationState(payer, nonce)`. Unused: nothing moved; and once a block at
//      or after `validBefore` has been read, nothing can any more.
//   2. used: the token's `AuthorizationUsed(payer, nonce)` log, searched backwards from the block
//      where the authorization ended (or the head, when it has not ended). The transfer that
//      counts is the token's NEXT log after it in that transaction: from this payer, to the
//      seller, of at least the price. "Same transaction" would be too wide, since one transaction
//      can carry several authorizations. A nonce is used once, so a used nonce whose transfer is
//      not that one never pays the seller.
//   3. used and no such log although every block in which the authorization was valid was read
//      (the payer cancelled it): never.
// Everything else is "unknown": the search did not reach back far enough, or a node lags. A call
// that no endpoint answers throws, which the seller treats as unknown too.
//
// Block times are read, never assumed: the jump to the block where the authorization ended is an
// estimate that is checked against that block's own timestamp.

import type { FindTransfer } from "./app.ts";

export const AUTHORIZATION_USED =
  "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
export const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
/** `authorizationState(address,bytes32)`. */
const AUTHORIZATION_STATE = "0xe94a0102";

export interface TransferLookup {
  /** JSON-RPC endpoints of the chain, asked in order until one answers. */
  rpcs: readonly string[];
  /** CAIP-2 network the endpoints serve; Base Mainnet by default. */
  network?: string;
  fetch?: typeof fetch;
  /**
   * Blocks per log request. The filter names the payer and the nonce, so a wide range returns at
   * most one log; 10,000 is what the public Base endpoints that serve logs accept.
   */
  span?: number;
  /**
   * Log requests per look-up at most. With the defaults a look-up reads 60,000 blocks back from
   * the authorization's end (or the head) in at most 19 calls, inside a Worker's 50 subrequests.
   */
  maxScans?: number;
  /** Milliseconds one endpoint may take. */
  timeoutMs?: number;
}

interface Block {
  number: number;
  timestamp: bigint;
}

interface ChainLog {
  address: string;
  topics: string[];
  data: string;
  transactionHash: string;
  logIndex: string;
  removed?: boolean;
}

const topicOf = (address: string): string =>
  `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
const same = (a: string | undefined, b: string): boolean =>
  a !== undefined && a.toLowerCase() === b.toLowerCase();
const quantity = (n: number): string => `0x${n.toString(16)}`;

export function baseTransfers(opts: TransferLookup): FindTransfer {
  const fetchFn = opts.fetch ?? fetch;
  const network = opts.network ?? "eip155:8453";
  const span = opts.span ?? 10_000;
  const maxScans = opts.maxScans ?? 6;
  const timeoutMs = opts.timeoutMs ?? 4000;

  /** One JSON-RPC call, answered by the first endpoint that gives a result. */
  async function call(method: string, params: unknown[]): Promise<unknown> {
    let last: unknown = new Error("no endpoint");
    for (const url of opts.rpcs) {
      try {
        const res = await fetchFn(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
        const said = (await res.json()) as { result?: unknown; error?: { message?: string } };
        if (said.error !== undefined || said.result === undefined || said.result === null) {
          throw new Error(`${method}: ${said.error?.message ?? "no result"}`);
        }
        return said.result;
      } catch (error) {
        last = error;
      }
    }
    throw last;
  }

  async function block(tag: number | "latest"): Promise<Block> {
    const b = (await call("eth_getBlockByNumber", [
      tag === "latest" ? tag : quantity(tag),
      false,
    ])) as { number: string; timestamp: string };
    return { number: Number(b.number), timestamp: BigInt(b.timestamp) };
  }

  /** The block to search back from: the head, or a block shortly after the authorization ended. */
  async function end(head: Block, validBefore: bigint): Promise<Block> {
    if (head.timestamp <= validBefore || head.number <= span) return head;
    const earlier = await block(head.number - span);
    const seconds = Number(head.timestamp - earlier.timestamp);
    if (seconds <= 0) return head;
    const back = Math.floor((Number(head.timestamp - validBefore) * span) / seconds);
    let at = Math.max(0, head.number - back);
    for (let tried = 0; tried < 4; tried++) {
      const b = await block(at);
      // A block at or after the authorization's end: every use of it lies at or before this one.
      if (b.timestamp >= validBefore) return b;
      at = Math.min(head.number, at + span);
    }
    return head;
  }

  return async (payment, offer) => {
    if (offer.network !== network) return "unknown";
    const head = await block("latest");
    const ended = head.timestamp >= payment.validBefore;
    const state = (await call("eth_call", [
      {
        to: offer.asset,
        data: `${AUTHORIZATION_STATE}${topicOf(payment.from).slice(2)}${payment.nonce.slice(2)}`,
      },
      quantity(head.number),
    ])) as string;
    if (BigInt(state) === 0n) return ended ? "never" : "unknown";

    let hi = (await end(head, payment.validBefore)).number;
    for (let scan = 0; scan < maxScans; scan++) {
      const lo = Math.max(0, hi - span + 1);
      const logs = (await call("eth_getLogs", [
        {
          address: offer.asset,
          fromBlock: quantity(lo),
          toBlock: quantity(hi),
          topics: [AUTHORIZATION_USED, topicOf(payment.from), payment.nonce],
        },
      ])) as ChainLog[];
      for (const log of logs) {
        if (log.removed === true) continue;
        const receipt = (await call("eth_getTransactionReceipt", [log.transactionHash])) as {
          status: string;
          logs: ChainLog[];
        };
        if (BigInt(receipt.status) !== 1n) continue;
        const token = receipt.logs.filter((l) => same(l.address, offer.asset));
        const at = token.findIndex((l) => BigInt(l.logIndex) === BigInt(log.logIndex));
        const next = at < 0 ? undefined : token[at + 1];
        const pays =
          next !== undefined &&
          same(next.topics[0], TRANSFER) &&
          same(next.topics[1], topicOf(payment.from)) &&
          same(next.topics[2], topicOf(offer.payTo)) &&
          BigInt(next.data) >= offer.amount;
        // The nonce is used once: this was its use, whoever it paid.
        return pays ? (log.transactionHash as `0x${string}`) : "never";
      }
      if (lo === 0 || (await block(lo)).timestamp <= payment.validAfter) {
        // Every block in which the authorization was valid has been read, and it is not there.
        return ended ? "never" : "unknown";
      }
      hi = lo - 1;
    }
    return "unknown";
  };
}
