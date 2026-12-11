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
const HEX = /^0x[0-9a-fA-F]*$/;
const hex = (v, what) => {
  if (typeof v !== "string" || !HEX.test(v) || v.length > 2 + 2 * 4096) {
    throw new Error(`unexpected ${what} from the RPC`);
  }
  return v.toLowerCase();
};
const out = {};
for (const hash of hashes) {
  hex(hash, "tx_hash in receipts");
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
  if (!Array.isArray(logs)) throw new Error("unexpected logs from the RPC");
  // Only hex strings from the RPC reach the file.
  out[hash] = {
    transactionHash: hex(transactionHash, "transactionHash"),
    status: hex(status, "status"),
    blockNumber: hex(blockNumber, "blockNumber"),
    blockTimestamp: logs[0]?.blockTimestamp ? hex(logs[0].blockTimestamp, "blockTimestamp") : null,
    logs: logs.map(({ address, topics, data }) => ({
      address: hex(address, "log address"),
      topics: (Array.isArray(topics) ? topics : []).map((t) => hex(t, "log topic")),
      data: hex(data, "log data"),
    })),
  };
}
writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`);
console.log(`${String(hashes.length)} transactions written to ${outPath}`);
