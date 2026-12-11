// Writes transactions.json for check.mjs: the eth_getTransactionReceipt answer for every
// transaction the receipts name, read from a Base RPC (default https://mainnet.base.org).
//
//   node fetch-transactions.mjs <receipts.json> <transactions.json> [rpc url]

/* global fetch */
import console from "node:console";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";

const [receiptsPath, outPath, rpc = "https://mainnet.base.org"] = process.argv.slice(2);
if (!receiptsPath || !outPath) {
  console.error("usage: node fetch-transactions.mjs <receipts.json> <transactions.json> [rpc]");
  process.exit(2);
}
const hashes = [
  ...new Set(
    JSON.parse(readFileSync(receiptsPath, "utf8")).receipts.map((r) => r.tx_hash.toLowerCase()),
  ),
];
const out = {};
for (const hash of hashes) {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getTransactionReceipt",
      params: [hash],
    }),
  });
  const body = await res.json();
  if (!body.result) throw new Error(`no receipt for ${hash}`);
  const { transactionHash, status, blockNumber, logs } = body.result;
  out[hash] = {
    transactionHash,
    status,
    blockNumber,
    blockTimestamp: logs[0]?.blockTimestamp ?? null,
    logs: logs.map(({ address, topics, data }) => ({ address, topics, data })),
  };
}
writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`);
console.log(`${String(hashes.length)} transactions written to ${outPath}`);
