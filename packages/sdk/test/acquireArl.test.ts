import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ARL_SWAP,
  VerifiedJobError,
  acquireArl,
  quoteArl,
  type VerifiedClients,
} from "../src/index.ts";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const BUYER = "0x00000000000000000000000000000000000000bb";
const ARL_100 = 100n * 10n ** 18n;
const QUOTE = 20_000_000n; // 20 USDC

interface Call {
  functionName: string;
  address: string;
  args: readonly unknown[];
  value?: bigint;
}

/** Base Mainnet as the swap sees it: every call is recorded, a quote and a swap cost 20 USDC. */
function chain(chainId = 8453) {
  const asked: string[] = [];
  const sent: Call[] = [];
  const publicClient = {
    getChainId: () => {
      asked.push("chainId");
      return Promise.resolve(chainId);
    },
    simulateContract: (call: Call) => {
      asked.push(call.functionName);
      return Promise.resolve(
        call.functionName === "quoteExactOutputSingle"
          ? { result: [QUOTE, 0n, 0, 0n] }
          : { result: QUOTE, request: call },
      );
    },
    waitForTransactionReceipt: () => Promise.resolve({ status: "success" }),
  };
  const walletClient = {
    account: { address: BUYER },
    chain: { id: chainId },
    writeContract: (call: Call) => {
      sent.push(call);
      return Promise.resolve(`0x${String(sent.length).padStart(64, "0")}`);
    },
  };
  const clients = { publicClient, walletClient } as unknown as VerifiedClients;
  return { clients, asked, sent };
}

describe("buying ARL", () => {
  it("is paid in USDC, the one token ARL trades against", () => {
    assert.deepEqual(ARL_SWAP.tokens, { USDC });
  });

  it("quotes against the ARL/USDC pool", async () => {
    const { clients, asked } = chain();
    assert.equal(await quoteArl(clients.publicClient, "USDC", ARL_100), QUOTE);
    assert.deepEqual(asked, ["chainId", "quoteExactOutputSingle"]);
  });

  it("approves the router for the cap, then swaps for exactly the ARL asked for", async () => {
    const { clients, sent } = chain();
    const { amountIn } = await acquireArl(clients, {
      amountOut: ARL_100,
      tokenIn: "USDC",
      maxAmountIn: 21_000_000n,
    });
    assert.equal(amountIn, QUOTE);
    assert.deepEqual(
      sent.map((c) => [c.functionName, c.address]),
      [
        ["approve", USDC],
        ["exactOutputSingle", ARL_SWAP.router],
      ],
    );
    assert.deepEqual(sent[0]?.args, [ARL_SWAP.router, 21_000_000n]);
    assert.deepEqual(sent[1]?.args, [
      {
        tokenIn: USDC,
        tokenOut: ARL_SWAP.arl,
        fee: 10_000,
        recipient: BUYER,
        amountOut: ARL_100,
        amountInMaximum: 21_000_000n,
        sqrtPriceLimitX96: 0n,
      },
    ]);
    assert.equal(sent[1].value ?? 0n, 0n);
  });

  it("sends nothing when the quote is above the cap", async () => {
    const { clients, sent } = chain();
    await assert.rejects(
      acquireArl(clients, { amountOut: ARL_100, tokenIn: "USDC", maxAmountIn: QUOTE - 1n }),
      /above maxAmountIn/,
    );
    assert.equal(sent.length, 0);
  });

  for (const token of ["ETH", "WETH", "USDT", "cbBTC"]) {
    it(`refuses ${token} before asking the chain: no pool trades ARL against it`, async () => {
      const { clients, asked, sent } = chain();
      const refused = (error: unknown) =>
        error instanceof VerifiedJobError && /ARL is bought with USDC/.test(error.message);
      await assert.rejects(quoteArl(clients.publicClient, token as never, ARL_100), refused);
      await assert.rejects(
        acquireArl(clients, { amountOut: ARL_100, tokenIn: token as never, maxAmountIn: 1n }),
        refused,
      );
      assert.deepEqual(asked, []);
      assert.equal(sent.length, 0);
    });
  }
});
