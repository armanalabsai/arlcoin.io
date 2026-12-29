// Check in-store receipts from payment terminals against the stablecoin payments on Base they
// claim. Node only, no packages.
//
// A terminal (for example an Android POS terminal that takes USDC on Base) signs every receipt
// with its own key. Before a company reimburses an expense, a loyalty program pays a reward or an
// agent's owner accepts that a purchase happened, ARL validators check each receipt:
//   - it is signed (EIP-191 personal_sign) by the key the registry lists for that terminal,
//   - the transaction it names succeeded on Base and moved exactly that much USDC from the
//     buyer to the merchant wallet the registry lists for that terminal,
//   - the receipt time is within ten minutes of the block that settled the payment,
//   - no transaction backs two receipts.
//
//   node check.mjs <registry.json> <receipts.json> <transactions.json> <result.json>
//
// transactions.json holds the eth_getTransactionReceipt answers for the named transactions, so the
// check itself runs offline. fetch-transactions.mjs writes it from any Base RPC. The check trusts
// that file: whoever relies on the result fetches it, and never takes it from the party whose
// receipts are being checked.
// Exit 0 when every receipt checks out, 1 when one does not, 2 on malformed input.

import console from "node:console";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { canonicalJson, recoverPersonalSign } from "../partners/fizzl-guard/check.mjs";

export const USDC_BASE = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TX = /^0x[0-9a-fA-F]{64}$/;
/** Largest gap, in seconds, between the receipt time and the block time. */
export const MAX_SKEW = 600;

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const lower = (s) => String(s).toLowerCase();
const topicAddress = (t) => `0x${String(t).slice(-40)}`.toLowerCase();

/** The exact message a terminal signs for one receipt. */
export const receiptMessage = (r) =>
  canonicalJson({
    amount: r.amount,
    asset: r.asset,
    chain_id: r.chain_id,
    merchant: r.merchant,
    receipt_id: r.receipt_id,
    terminal_id: r.terminal_id,
    ts: r.ts,
    tx_hash: r.tx_hash,
  });

function validateRegistry(reg) {
  if (!isObject(reg) || reg.version !== "arl-pos-registry/1") throw new Error("unknown registry");
  if (!Array.isArray(reg.terminals) || reg.terminals.length === 0) {
    throw new Error("registry lists no terminals");
  }
  const ids = new Set();
  for (const t of reg.terminals) {
    if (!isObject(t) || typeof t.terminal_id !== "string" || ids.has(t.terminal_id)) {
      throw new Error("terminal ids must be unique strings");
    }
    if (!ADDRESS.test(t.signer) || !ADDRESS.test(t.pay_to)) {
      throw new Error(`bad signer or pay_to for ${t.terminal_id}`);
    }
    if (typeof t.merchant !== "string" || t.merchant === "") {
      throw new Error(`no merchant for ${t.terminal_id}`);
    }
    ids.add(t.terminal_id);
  }
}

/** The USDC transfers to `payTo` in one transaction receipt, as [from, value] pairs. */
function usdcTransfers(tx, payTo) {
  return (tx.logs ?? [])
    .filter(
      (l) =>
        lower(l.address) === USDC_BASE &&
        Array.isArray(l.topics) &&
        lower(l.topics[0]) === TRANSFER &&
        topicAddress(l.topics[2]) === lower(payTo),
    )
    .map((l) => [topicAddress(l.topics[1]), BigInt(l.data === "0x" ? 0 : l.data)]);
}

export function checkReceipts(registry, receipts, transactions) {
  validateRegistry(registry);
  if (!isObject(receipts) || !Array.isArray(receipts.receipts)) {
    throw new Error("no receipts");
  }
  if (!isObject(transactions)) throw new Error("transactions must be an object by hash");
  const terminals = new Map(registry.terminals.map((t) => [t.terminal_id, t]));
  const txs = new Map(Object.entries(transactions).map(([h, t]) => [lower(h), t]));
  const usedTx = new Map();

  const results = receipts.receipts.map((r, i) => {
    const out = (ok, reason, extra = {}) => ({
      index: i,
      receipt_id: r?.receipt_id ?? null,
      ok,
      reason,
      ...extra,
    });
    if (!isObject(r)) return out(false, "not an object");
    const t = terminals.get(r.terminal_id);
    if (!t) return out(false, "terminal not in the registry");
    if (r.merchant !== t.merchant) return out(false, "merchant does not match the terminal");
    if (r.chain_id !== 8453 || lower(r.asset) !== USDC_BASE) {
      return out(false, "only USDC on Base is checked");
    }
    if (typeof r.amount !== "string" || !/^[0-9]{1,30}$/.test(r.amount) || r.amount === "0") {
      return out(false, "amount must be atomic USDC units");
    }
    if (!TX.test(String(r.tx_hash)) || !Number.isInteger(r.ts)) {
      return out(false, "bad tx_hash or ts");
    }
    const signer = recoverPersonalSign(receiptMessage(r), r.signature);
    if (!signer || lower(signer) !== lower(t.signer)) {
      return out(false, "signature is not from the registered terminal key");
    }
    const hash = lower(r.tx_hash);
    if (usedTx.has(hash)) {
      return out(false, `transaction already backs receipt ${String(usedTx.get(hash))}`);
    }
    const tx = txs.get(hash);
    if (!isObject(tx)) return out(false, "transaction not provided");
    if (lower(tx.transactionHash) !== hash) return out(false, "transaction data does not match");
    if (tx.status !== "0x1") return out(false, "transaction failed on Base");
    if (tx.blockTimestamp == null) return out(false, "block time not provided");
    const blockTs = Number(BigInt(tx.blockTimestamp));
    if (Math.abs(blockTs - r.ts) > MAX_SKEW) {
      return out(false, "receipt time is not near the block that settled the payment");
    }
    const paid = usdcTransfers(tx, t.pay_to);
    const match = paid.find(([, v]) => v === BigInt(r.amount));
    if (!match) {
      return out(false, "no USDC transfer of that amount to the merchant wallet", {
        transfers_to_merchant: paid.map(([from, v]) => ({ from, value: v.toString() })),
      });
    }
    // A sale has a buyer: a transfer from the merchant's own wallet, or from the terminal's key,
    // is the merchant paying itself.
    if (match[0] === lower(t.pay_to) || match[0] === lower(t.signer)) {
      return out(false, "the payment came from the merchant's own wallet or terminal key", {
        payer: match[0],
      });
    }
    usedTx.set(hash, r.receipt_id ?? i);
    return out(true, "paid on Base as signed", {
      payer: match[0],
      block: tx.blockNumber ? Number(BigInt(tx.blockNumber)) : null,
    });
  });

  return {
    version: "arl-pos-receipts/1",
    registry_sha256: sha256(canonicalJson(registry)),
    receipts_sha256: sha256(canonicalJson(receipts)),
    transactions_sha256: sha256(canonicalJson(transactions)),
    receipts: results,
    all_ok: results.length > 0 && results.every((x) => x.ok),
  };
}

function main(argv) {
  if (argv.length !== 4) {
    console.error(
      "usage: node check.mjs <registry.json> <receipts.json> <transactions.json> <result.json>",
    );
    return 2;
  }
  let result;
  try {
    const [reg, rec, txs] = argv.slice(0, 3).map((p) => JSON.parse(readFileSync(p, "utf8")));
    result = checkReceipts(reg, rec, txs);
  } catch (e) {
    console.error(`bad input: ${e.message}`);
    return 2;
  }
  writeFileSync(argv[3], `${JSON.stringify(result, null, 2)}\n`);
  console.log(
    JSON.stringify({ all_ok: result.all_ok, failed: result.receipts.filter((x) => !x.ok).length }),
  );
  return result.all_ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
