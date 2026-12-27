// fundJob escrows the price the caller agreed to, and nothing else. Security report 2026-12-27:
// the helper read the budget on chain and funded that, so a provider who raised the budget after
// the price was agreed got the raised amount approved and escrowed.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Address } from "viem";

import { ESCROWS, fundJob } from "../src/index.ts";
import type { Clients } from "../src/jobs.ts";

const ME: Address = "0x00000000000000000000000000000000000000A1";
const TOKEN: Address = "0x00000000000000000000000000000000000000C3";
const ARL = 10n ** 18n;

/** Clients over a job whose budget on chain is `budget`; `sent` lists what the wallet signed. */
function clients(budget: bigint) {
  const sent: { functionName: string; args: readonly unknown[] }[] = [];
  const c = {
    publicClient: {
      getChainId: () => Promise.resolve(8453),
      readContract: ({ functionName }: { functionName: string }) => {
        if (functionName === "getJob") return Promise.resolve({ budget });
        if (functionName === "paymentToken") return Promise.resolve(TOKEN);
        if (functionName === "allowance") return Promise.resolve(0n);
        return Promise.resolve(18);
      },
      simulateContract: (request: { functionName: string; args: readonly unknown[] }) =>
        Promise.resolve({ request }),
      waitForTransactionReceipt: () => Promise.resolve({ status: "success" }),
    },
    walletClient: {
      account: { address: ME },
      writeContract: (request: { functionName: string; args: readonly unknown[] }) => {
        sent.push({ functionName: request.functionName, args: request.args });
        return Promise.resolve(`0x${"11".repeat(32)}`);
      },
    },
  } as unknown as Clients;
  return { c, sent };
}

describe("fundJob", () => {
  it("escrows the agreed amount when the budget on chain is that amount", async () => {
    const { c, sent } = clients(10n * ARL);
    const funded = await fundJob(c, ESCROWS.ARL, 7n, "10");
    assert.equal(funded.budget, "10");
    assert.deepEqual(sent, [
      { functionName: "approve", args: [ESCROWS.ARL, 10n * ARL] },
      { functionName: "fund", args: [7n, 10n * ARL, "0x"] },
    ]);
  });

  it("signs nothing when the budget on chain is not the agreed amount", async () => {
    const { c, sent } = clients(10_000n * ARL);
    await assert.rejects(
      fundJob(c, ESCROWS.ARL, 7n, "10"),
      /the budget on chain is 10000, not the agreed 10/,
    );
    assert.deepEqual(sent, []);
  });

  it("asks for the agreed amount", async () => {
    const { c, sent } = clients(10n * ARL);
    await assert.rejects(
      (fundJob as (...a: unknown[]) => Promise<unknown>)(c, ESCROWS.ARL, 7n),
      /the agreed amount/,
    );
    assert.deepEqual(sent, []);
  });
});
