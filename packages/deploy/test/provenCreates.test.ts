import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { getContractAddress } from "viem";

import { proveCreates } from "../src/provenCreates.ts";

const FROM = "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA";
const REAL = getContractAddress({ from: FROM, nonce: 76n });
const HASH = `0x${"ab".repeat(32)}`;

const receipt = (contractAddress: string) => ({
  getTransactionReceipt: () =>
    Promise.resolve({ status: "success", from: FROM, contractAddress }) as never,
});

async function run(contractAddress: string, onChain = REAL) {
  const results: [boolean, string][] = [];
  await proveCreates(
    receipt(onChain),
    [
      {
        transactionType: "CREATE",
        contractName: "ARLVerifiedEvaluator",
        contractAddress,
        hash: HASH,
        transaction: { from: FROM, nonce: "0x4c" },
      },
    ],
    (ok, what) => results.push([ok, what]),
  );
  return results;
}

describe("proveCreates (security report 2026-12-13)", () => {
  it("passes a create whose address follows from sender and nonce and matches the receipt", async () => {
    const r = await run(REAL);
    assert.ok(r.length === 2 && r.every(([ok]) => ok));
  });

  it("fails a run file that names another address", async () => {
    const r = await run("0x1111111111111111111111111111111111111111");
    assert.ok(r.some(([ok]) => !ok));
  });

  it("fails when the chain's receipt created another contract", async () => {
    const r = await run(REAL, "0x2222222222222222222222222222222222222222");
    assert.ok(r.some(([ok]) => !ok));
  });

  it("fails a create without its transaction", async () => {
    const results: boolean[] = [];
    await proveCreates(
      receipt(REAL),
      [{ transactionType: "CREATE", contractAddress: REAL }],
      (ok) => results.push(ok),
    );
    assert.deepEqual(results, [false]);
  });
});

describe("a run file without hashes (the dry run signed on the Deploy screen)", () => {
  // Nonce 76 was sent in block 1000: before it the sender's nonce is 76, from it on 77.
  const chain = (sentIn: bigint | undefined, createdAt = REAL) => ({
    getBlockNumber: () => Promise.resolve(5000n),
    getTransactionCount: ({ blockNumber }: { blockNumber: bigint }) =>
      Promise.resolve(sentIn !== undefined && blockNumber >= sentIn ? 77 : 76),
    getBlock: ({ blockNumber }: { blockNumber: bigint }) =>
      Promise.resolve({
        transactions: blockNumber === sentIn ? [{ from: FROM, nonce: 76, hash: HASH }] : [],
      }),
    getTransactionReceipt: ({ hash }: { hash: string }) =>
      hash === HASH
        ? Promise.resolve({ status: "success", from: FROM, contractAddress: createdAt })
        : Promise.reject(new Error("no receipt")),
  });
  const create = {
    transactionType: "CREATE",
    contractName: "ARLVerifiedEvaluator",
    contractAddress: REAL,
    hash: null,
    transaction: { from: FROM, nonce: "0x4c" },
  };

  it("finds the transaction by sender and nonce and proves it from its receipt", async () => {
    const results: boolean[] = [];
    await proveCreates(chain(1000n) as never, [create], (ok) => results.push(ok));
    assert.deepEqual(results, [true, true]);
  });

  it("fails when the sender has not sent that nonce", async () => {
    const results: boolean[] = [];
    await proveCreates(chain(undefined) as never, [create], (ok) => results.push(ok));
    assert.deepEqual(results, [false]);
  });
});
