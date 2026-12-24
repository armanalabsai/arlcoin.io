// Base Mainnet fork: buys ARL from the official Uniswap v3 ARL/USDC pool through acquireArl.
// Needs Foundry (anvil) on PATH and ARL_FORK_RPC (a Base Mainnet RPC); skipped without it.
//   ARL_FORK_RPC=https://mainnet.base.org node --test test-fork/acquireArl.fork.test.ts
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { after, before, describe, it } from "node:test";

import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  defineChain,
  erc20Abi,
  http,
  parseAbi,
  parseEther,
  parseUnits,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { ARL_SWAP, acquireArl, quoteArl } from "../src/index.ts";

const FORK = process.env.ARL_FORK_RPC;
const PORT = 8548;
const RPC = `http://127.0.0.1:${PORT}`;
// Anvil's first development key, funded on the fork only.
const buyer = privateKeyToAccount(
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
);
// Plain chain definition with the Base Mainnet id (a fork answers 8453).
const chain = defineChain({
  id: 8453,
  name: "base-fork",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
const publicClient = createPublicClient({ chain, transport: http(RPC) });
const walletClient = createWalletClient({ account: buyer, chain, transport: http(RPC) });
const testClient = createTestClient({ chain, mode: "anvil", transport: http(RPC) });
const WETH = "0x4200000000000000000000000000000000000006";
const routerAbi = parseAbi([
  "struct ExactOutputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountOut; uint256 amountInMaximum; uint160 sqrtPriceLimitX96; }",
  "function exactOutputSingle(ExactOutputSingleParams params) payable returns (uint256 amountIn)",
]);

const balance = (token: `0x${string}`) =>
  publicClient.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [buyer.address],
  });

let anvil: ChildProcess | undefined;

describe(
  "acquireArl on a Base Mainnet fork",
  { skip: FORK ? false : "ARL_FORK_RPC not set" },
  () => {
    before(async () => {
      anvil = spawn("anvil", ["--fork-url", FORK ?? "", "--port", String(PORT), "--silent"], {
        stdio: "ignore",
      });
      for (let i = 0; ; i++) {
        try {
          await publicClient.getBlockNumber();
          break;
        } catch (error) {
          if (i > 100) throw error;
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      await testClient.setBalance({ address: buyer.address, value: parseEther("10") });
      // The buyer's USDC comes from the WETH/USDC 0.05% pool, bought with the fork's ETH.
      const hash = await walletClient.writeContract({
        address: ARL_SWAP.router,
        abi: routerAbi,
        functionName: "exactOutputSingle",
        args: [
          {
            tokenIn: WETH,
            tokenOut: ARL_SWAP.tokens.USDC,
            fee: 500,
            recipient: buyer.address,
            amountOut: parseUnits("500", 6),
            amountInMaximum: parseEther("5"),
            sqrtPriceLimitX96: 0n,
          },
        ],
        value: parseEther("5"),
      });
      await publicClient.waitForTransactionReceipt({ hash });
    });

    after(() => {
      anvil?.kill();
    });

    it("quotes and buys exactly the ARL asked for with USDC, within the cap", async () => {
      const amountOut = parseUnits("100", 18);
      const quoted = await quoteArl(publicClient, "USDC", amountOut);
      assert.ok(quoted > 0n);
      const cap = (quoted * 101n) / 100n;
      const [beforeArl, beforeUsdc] = [
        await balance(ARL_SWAP.arl),
        await balance(ARL_SWAP.tokens.USDC),
      ];
      const { amountIn } = await acquireArl(
        { publicClient, walletClient },
        { amountOut, tokenIn: "USDC", maxAmountIn: cap },
      );
      assert.equal((await balance(ARL_SWAP.arl)) - beforeArl, amountOut);
      assert.equal(beforeUsdc - (await balance(ARL_SWAP.tokens.USDC)), amountIn);
      assert.ok(amountIn <= cap);
    });

    it("refuses when the quote is above maxAmountIn", async () => {
      await assert.rejects(
        acquireArl(
          { publicClient, walletClient },
          { amountOut: parseUnits("100", 18), tokenIn: "USDC", maxAmountIn: 1n },
        ),
        /above maxAmountIn/,
      );
    });
  },
);
