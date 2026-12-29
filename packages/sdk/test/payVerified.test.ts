import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BASE_MAINNET_VERIFIED,
  ESCROW_SCHEME,
  VerifiedJobError,
  parseEscrowOffer,
  payVerified,
  pinnedDeployments,
  verifiedDeployment,
} from "../src/index.ts";

const offer = {
  scheme: ESCROW_SCHEME,
  network: "eip155:8453",
  amount: "100000000000000000000",
  payTo: "0x00000000000000000000000000000000000000aa",
  extra: {
    jobs: BASE_MAINNET_VERIFIED.jobs,
    evaluator: BASE_MAINNET_VERIFIED.evaluator,
    specUri: "https://example.com/spec.json",
    specHash: `0x${"1".repeat(64)}`,
    committee: [
      "0x0000000000000000000000000000000000000001",
      "0x0000000000000000000000000000000000000002",
      "0x0000000000000000000000000000000000000003",
    ],
    threshold: 2,
    voteWindow: "3600",
    challengeWindow: "86400",
    bond: "100000000000000000000",
    expiresIn: "259200",
  },
};

describe("arl-escrow offers", () => {
  it("reads an offer from a 402 body", () => {
    const o = parseEscrowOffer({ x402Version: 2, accepts: [{ scheme: "upto" }, offer] });
    assert.equal(o.budget, 100n * 10n ** 18n);
    assert.equal(o.provider, "0x00000000000000000000000000000000000000AA");
    assert.equal(o.committee.length, 3);
    assert.equal(o.challengeWindow, 86_400n);
  });

  it("refuses a body without an arl-escrow offer or with malformed fields", () => {
    const bad: unknown[] = [
      {},
      { accepts: [{ scheme: "upto" }] },
      { accepts: [{ ...offer, network: "base" }] },
      { accepts: [{ ...offer, amount: "-1" }] },
      { accepts: [{ ...offer, payTo: "0x1234" }] },
      { accepts: [{ ...offer, extra: { ...offer.extra, specHash: "0x12" } }] },
      { accepts: [{ ...offer, extra: { ...offer.extra, committee: "x" } }] },
      { accepts: [{ ...offer, extra: { ...offer.extra, threshold: 1.5 } }] },
    ];
    for (const b of bad)
      assert.throws(() => {
        parseEscrowOffer(b);
      });
  });

  it("knows the Base Mainnet deployment, none on other chains", () => {
    assert.equal(verifiedDeployment(8453)?.jobs, BASE_MAINNET_VERIFIED.jobs);
    assert.equal(verifiedDeployment(84_532), undefined);
    assert.equal(verifiedDeployment(31_337), undefined);
  });

  it("pins an escrow on every allowed chain, so a 402 cannot name its own (report 2026-12-13)", () => {
    for (const chain of [8453, 42_220, 56, 42_161, 10, 137, 1]) {
      const pinned = pinnedDeployments(chain);
      assert.ok(pinned && pinned.length > 0, String(chain));
    }
    assert.deepEqual(pinnedDeployments(84_532), []);
    assert.equal(pinnedDeployments(31_337), undefined);
  });

  it("refuses an offer paid in another token than maxBudget counts in (report 2026-12-14)", async () => {
    const usdc = {
      ...offer,
      extra: {
        ...offer.extra,
        jobs: "0x5c1F7cD72B9Bd215D2b10f1517a41af5C816B39f",
        evaluator: "0xE139D5822Ef69be67427b0AA60C1572f3A0a909b",
      },
    };
    let read = 0;
    const publicClient = {
      getChainId: () => Promise.resolve(8453),
      readContract: () => {
        read++;
        return Promise.resolve("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
      },
    };
    const fetchFn = () =>
      Promise.resolve(new Response(JSON.stringify({ accepts: [usdc] }), { status: 402 }));
    await assert.rejects(
      payVerified(
        { publicClient, walletClient: {} } as unknown as Parameters<typeof payVerified>[0],
        "https://seller.example/x",
        { maxBudget: 10n ** 20n, fetch: fetchFn },
      ),
      (e: unknown) => e instanceof VerifiedJobError && /another token/.test(e.message),
    );
    assert.equal(read, 1);
  });
});

describe("payVerified, the offer's bond and expiry (report 2026-12-26)", () => {
  const clients = (calls: { sent: number; follows?: boolean; decimals?: number }) =>
    ({
      publicClient: {
        getChainId: () => Promise.resolve(8453),
        readContract: (a: { functionName: string }) =>
          Promise.resolve(
            a.functionName === "bondFollowsBudget"
              ? (calls.follows ?? true)
              : a.functionName === "decimals" && calls.decimals !== undefined
                ? calls.decimals
                : BASE_MAINNET_VERIFIED.token,
          ),
      },
      walletClient: {
        writeContract: () => {
          calls.sent++;
          return Promise.reject(new Error("a transaction was sent"));
        },
      },
    }) as unknown as Parameters<typeof payVerified>[0];
  const serve =
    (extra: Record<string, unknown>, amount = offer.amount) =>
    () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            accepts: [{ ...offer, amount, extra: { ...offer.extra, ...extra } }],
          }),
          {
            status: 402,
          },
        ),
      );
  const options = { maxBudget: 10n ** 20n, validators: offer.extra.committee as `0x${string}`[] };

  it("sizes the default limit in the stake token's own units (USDC bonds)", async () => {
    // 10,000 USDC is 10^10 base units: far below 1,000 * 10^18, far above 1,000 USDC.
    const calls = { sent: 0, follows: false, decimals: 6 };
    await assert.rejects(
      payVerified(clients(calls), "https://seller.example/x", {
        ...options,
        fetch: serve({ bond: "10000000000" }),
      }),
      (e: unknown) => e instanceof VerifiedJobError && /bond is above maxBond/.test(e.message),
    );
    assert.equal(calls.sent, 0);
    await assert.rejects(
      payVerified(clients({ sent: 0, follows: false, decimals: 6 }), "https://seller.example/x", {
        ...options,
        fetch: serve({ bond: "20000000" }),
      }),
      (e: unknown) => !(e instanceof VerifiedJobError && /maxBond/.test(e.message)),
    );
  });

  it("refuses a bond above the default limit before any transaction", async () => {
    const calls = { sent: 0 };
    await assert.rejects(
      payVerified(clients(calls), "https://seller.example/x", {
        ...options,
        fetch: serve({ bond: "22000000000000000000000000" }),
      }),
      (e: unknown) => e instanceof VerifiedJobError && /bond is above maxBond/.test(e.message),
    );
    assert.equal(calls.sent, 0);
  });

  it("refuses an expiry above the default limit before any transaction", async () => {
    const calls = { sent: 0 };
    await assert.rejects(
      payVerified(clients(calls), "https://seller.example/x", {
        ...options,
        fetch: serve({ expiresIn: "31536000" }),
      }),
      (e: unknown) =>
        e instanceof VerifiedJobError && /expiry is above maxExpiresIn/.test(e.message),
    );
    assert.equal(calls.sent, 0);
  });

  it("applies the limits the client names", async () => {
    const calls = { sent: 0 };
    await assert.rejects(
      payVerified(clients(calls), "https://seller.example/x", {
        ...options,
        maxBond: 99n * 10n ** 18n,
        fetch: serve({}),
      }),
      (e: unknown) => e instanceof VerifiedJobError && /bond is above maxBond/.test(e.message),
    );
    await assert.rejects(
      payVerified(clients(calls), "https://seller.example/x", {
        ...options,
        maxExpiresIn: 259_199n,
        fetch: serve({}),
      }),
      (e: unknown) =>
        e instanceof VerifiedJobError && /expiry is above maxExpiresIn/.test(e.message),
    );
    assert.equal(calls.sent, 0);
  });

  it("judges the bond a validator really locks: a tenth of the budget when that is larger", async () => {
    // Security report 2026-12-27: the evaluator locks max(floor, budget / 10) where the stake
    // and the payment are the same token, so a floor of 100 ARL on a 20,000 ARL budget is a
    // bond of 2,000 ARL.
    const calls = { sent: 0 };
    await assert.rejects(
      payVerified(clients(calls), "https://seller.example/x", {
        ...options,
        maxBudget: 20_000n * 10n ** 18n,
        fetch: serve({}, "20000000000000000000000"),
      }),
      (e: unknown) => e instanceof VerifiedJobError && /bond is above maxBond/.test(e.message),
    );
    assert.equal(calls.sent, 0);
  });

  it("keeps to the floor where the bond does not follow the budget", async () => {
    const calls = { sent: 0, follows: false };
    await assert.rejects(
      payVerified(clients(calls), "https://seller.example/x", {
        ...options,
        maxBudget: 20_000n * 10n ** 18n,
        fetch: serve({}, "20000000000000000000000"),
      }),
      (e: unknown) => !(e instanceof VerifiedJobError && /maxBond|maxExpiresIn/.test(e.message)),
    );
  });

  it("lets the seller's default offer past both limits", async () => {
    const calls = { sent: 0 };
    await assert.rejects(
      payVerified(clients(calls), "https://seller.example/x", { ...options, fetch: serve({}) }),
      (e: unknown) => !(e instanceof VerifiedJobError && /maxBond|maxExpiresIn/.test(e.message)),
    );
  });
});

describe("payVerified, the offer's windows (security report 2026-12-27)", () => {
  // The evaluator refuses these at configure, which runs after createJob: the client paid for a
  // job that could never be configured. They are refused before any transaction.
  const client = (calls: { sent: number }) =>
    ({
      publicClient: {
        getChainId: () => Promise.resolve(8453),
        getCode: () => Promise.resolve("0x60"),
        getBlock: () => Promise.resolve({ timestamp: 1_800_000_000n }),
        readContract: (a: { functionName: string }) =>
          Promise.resolve(
            a.functionName === "bondFollowsBudget"
              ? true
              : a.functionName === "minChallengeWindow"
                ? 86_400n
                : a.functionName === "minBond"
                  ? 100n * 10n ** 18n
                  : BASE_MAINNET_VERIFIED.token,
          ),
      },
      walletClient: {
        account: { address: "0x00000000000000000000000000000000000000c1" },
        writeContract: () => {
          calls.sent++;
          return Promise.reject(new Error("a transaction was sent"));
        },
      },
    }) as unknown as Parameters<typeof payVerified>[0];
  const serve = (extra: Record<string, unknown>) => () =>
    Promise.resolve(
      new Response(
        JSON.stringify({ accepts: [{ ...offer, extra: { ...offer.extra, ...extra } }] }),
        {
          status: 402,
        },
      ),
    );
  const options = { maxBudget: 10n ** 20n, validators: offer.extra.committee as `0x${string}`[] };
  const refused = async (extra: Record<string, unknown>, why: RegExp) => {
    const calls = { sent: 0 };
    await assert.rejects(
      payVerified(client(calls), "https://seller.example/x", { ...options, fetch: serve(extra) }),
      (e: unknown) => e instanceof VerifiedJobError && why.test(e.message),
      JSON.stringify(extra),
    );
    assert.equal(calls.sent, 0);
  };

  it("refuses a vote window outside 10 minutes to 7 days", async () => {
    await refused({ voteWindow: "1" }, /vote window/);
    await refused({ voteWindow: "604801", expiresIn: "604800" }, /vote window/);
  });

  it("refuses a challenge window below the evaluator's minimum or above 30 days", async () => {
    await refused({ challengeWindow: "1" }, /challenge window/);
    await refused({ challengeWindow: "2592001" }, /challenge window/);
  });

  it("refuses windows that do not fit before the deadline", async () => {
    await refused(
      { voteWindow: "604800", challengeWindow: "86400", expiresIn: "604800" },
      /do not fit/,
    );
  });

  it("sends the seller's default offer on to createJob", async () => {
    const calls = { sent: 0 };
    await assert.rejects(
      payVerified(client(calls), "https://seller.example/x", { ...options, fetch: serve({}) }),
      /a transaction was sent/,
    );
    assert.equal(calls.sent, 1);
  });
});
