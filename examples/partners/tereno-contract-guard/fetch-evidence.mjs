// Builds a contract-guard evidence file from a Base RPC. Runs outside the job (it needs network);
// the job itself only reads the file this writes.
//
//   node fetch-evidence.mjs <rpc url> <contract address> <block number> > evidence.json

import { check, EIP1967_IMPLEMENTATION_SLOT } from "./check.mjs";

const [rpc, address, blockArg] = process.argv.slice(2);
if (!rpc || !address || !blockArg) {
  console.error("usage: node fetch-evidence.mjs <rpc url> <contract address> <block number>");
  process.exit(2);
}
const block = `0x${BigInt(blockArg).toString(16)}`;

async function call(method, params) {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

const [chainId, header, code, slot] = await Promise.all([
  call("eth_chainId", []),
  call("eth_getBlockByNumber", [block, false]),
  call("eth_getCode", [address, block]),
  call("eth_getStorageAt", [address, EIP1967_IMPLEMENTATION_SLOT, block]),
]);
if (!header) throw new Error("block not found");

const evidence = {
  version: "contract-guard-evidence/1",
  chain_id: Number(BigInt(chainId)),
  block_number: Number(BigInt(blockArg)),
  block_hash: header.hash,
  address: address.toLowerCase(),
  runtime_code: code,
  storage: { [EIP1967_IMPLEMENTATION_SLOT]: slot },
};
// The claim is what the provider asserts; here it is filled from the same computation.
evidence.claimed = check({ ...evidence, claimed: {} }).computed;
process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
