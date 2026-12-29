import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { URL } from "node:url";
import { checkReceipts } from "./check.mjs";

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const registry = load("./demo/registry.json");
const receipts = load("./demo/receipts.json");
const transactions = load("./demo/transactions.json");
const copy = (v) => JSON.parse(JSON.stringify(v));
const reasons = (r) => r.receipts.map((x) => x.reason);

describe("pos receipt check", () => {
  it("accepts the demo receipts, each backed by a real USDC payment on Base", () => {
    const r = checkReceipts(registry, receipts, transactions);
    assert.equal(r.all_ok, true);
    assert.equal(r.receipts.length, 3);
  });

  it("rejects an amount changed after the terminal signed", () => {
    const rec = copy(receipts);
    rec.receipts[0].amount = "20000";
    assert.equal(
      reasons(checkReceipts(registry, rec, transactions))[0],
      "signature is not from the registered terminal key",
    );
  });

  it("rejects a receipt when the payment went to another wallet", () => {
    const reg = copy(registry);
    reg.terminals[0].pay_to = "0x000000000000000000000000000000000000dEaD";
    assert.equal(
      reasons(checkReceipts(reg, receipts, transactions))[0],
      "no USDC transfer of that amount to the merchant wallet",
    );
  });

  it("rejects a payment the merchant made to itself", () => {
    const pad = (address) => `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`;
    const t = registry.terminals[0];
    for (const payer of [t.pay_to, t.signer]) {
      const txs = copy(transactions);
      for (const tx of Object.values(txs)) {
        for (const log of tx.logs) {
          if (log.topics.length === 3 && log.topics[2] === pad(t.pay_to))
            log.topics[1] = pad(payer);
        }
      }
      assert.equal(
        reasons(checkReceipts(registry, receipts, txs))[0],
        "the payment came from the merchant's own wallet or terminal key",
      );
    }
  });

  it("rejects a second receipt that reuses a transaction", () => {
    const rec = copy(receipts);
    rec.receipts.push(rec.receipts[0]);
    const r = checkReceipts(registry, rec, transactions);
    assert.equal(r.all_ok, false);
    assert.match(reasons(r)[3], /^transaction already backs receipt/);
  });

  it("rejects a failed transaction and a missing one", () => {
    const [first, second] = Object.keys(transactions);
    const txs = Object.fromEntries(
      Object.entries(copy(transactions)).filter(([h]) => h !== second),
    );
    txs[first].status = "0x0";
    const r = reasons(checkReceipts(registry, receipts, txs));
    assert.deepEqual(r.slice(0, 2), ["transaction failed on Base", "transaction not provided"]);
  });

  it("rejects a receipt time far from the settling block", () => {
    const txs = copy(transactions);
    const first = Object.keys(txs)[0];
    txs[first].blockTimestamp =
      `0x${(Number(BigInt(txs[first].blockTimestamp)) + 3600).toString(16)}`;
    assert.equal(
      reasons(checkReceipts(registry, receipts, txs))[0],
      "receipt time is not near the block that settled the payment",
    );
  });

  it("refuses a malformed registry", () => {
    assert.throws(
      () => checkReceipts({ version: "arl-pos-registry/1", terminals: [] }, receipts, transactions),
      /no terminals/,
    );
  });
});
