import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeEventTopics,
  type Address,
  type Hex,
} from "viem";

import {
  BASE_MAINNET_TASK_DEPLOYMENTS,
  openTaskAbi,
  parseTask,
  taskHash,
} from "../../protocol/src/index.ts";
import { arlActions, type ArlWalletProvider } from "../src/index.ts";
import { fakeZod, type FakeSchema } from "./fake-zod.ts";

const vectors = JSON.parse(
  readFileSync(new URL("../../../spec/arl-task/v0.1.0/vectors.json", import.meta.url), "utf8"),
) as { valid: { name: string; task: Record<string, unknown> }[] };
const task = vectors.valid.find((v) => v.name === "reexec-arl")?.task;
assert.ok(task);

const ARL = BASE_MAINNET_TASK_DEPLOYMENTS.ARL;
const CLIENT: Address = "0x1111111111111111111111111111111111111111";
const PROVIDER: Address = "0x2222222222222222222222222222222222222222";
const COMMITTEE: Address[] = [
  "0x3333333333333333333333333333333333333333",
  "0x4444444444444444444444444444444444444444",
  "0x5555555555555555555555555555555555555555",
];
const NOW = 1_800_000_000n;
const JOB_ID = 42n;
const TASK_URI = "https://example.com/task.json";

/**
 * A wallet on a fake Base: createJob emits JobCreated for job 42, and getJob then returns what
 * that createJob asked for, `lag` reads late (an RPC a block behind).
 */
function fakeWallet(opts: { lag?: number; revertStep?: number } = {}) {
  const sent: { to: Address; data: Hex }[] = [];
  let created: { provider: Address; evaluator: Address; description: string } | undefined;
  let lag = opts.lag ?? 0;
  const chain = {
    getChainId: () => Promise.resolve(8453),
    getBlock: (args?: { blockNumber: bigint }) =>
      Promise.resolve({ number: args?.blockNumber ?? 40_000_000n, timestamp: NOW }),
    readContract: (a: { functionName: string }) => {
      if (a.functionName !== "getJob") return Promise.resolve({ phase: 1 });
      if (!created || lag-- > 0) return Promise.resolve({ id: 0n });
      return Promise.resolve({ id: JOB_ID, client: CLIENT, ...created });
    },
  };
  const wallet: ArlWalletProvider = {
    getAddress: () => CLIENT,
    getPublicClient: () => chain,
    sendTransaction: (tx) => {
      sent.push({ to: tx.to, data: tx.data });
      return Promise.resolve<Hex>(`0x${sent.length.toString(16).padStart(64, "0")}`);
    },
    waitForTransactionReceipt: () => {
      const n = sent.length;
      const last = sent[n - 1];
      assert.ok(last);
      if (opts.revertStep === n) return Promise.resolve({ status: "reverted", logs: [] });
      if (n !== 1) return Promise.resolve({ status: "success", logs: [] });
      const call = decodeFunctionData({ abi: openTaskAbi, data: last.data });
      if (call.functionName !== "createJob") throw new Error("the first transaction is createJob");
      const [provider, evaluator, expiredAt, description] = call.args;
      created = { provider, evaluator, description };
      const log = {
        address: last.to,
        topics: encodeEventTopics({
          abi: openTaskAbi,
          eventName: "JobCreated",
          args: { jobId: JOB_ID, client: CLIENT, provider },
        }),
        data: encodeAbiParameters(
          [{ type: "address" }, { type: "uint256" }, { type: "address" }],
          [evaluator, expiredAt, "0x0000000000000000000000000000000000000000"],
        ),
      };
      return Promise.resolve({ status: "success", logs: [log] });
    },
  };
  return { wallet, sent };
}

const LIMITS = { maxBudget: 10n ** 30n };
const actions = arlActions(fakeZod, { retryDelayMs: 1, spendLimits: LIMITS });
const action = (name: string) => {
  const a = actions.find((x) => x.name === name);
  assert.ok(a, name);
  return a;
};
const args = { task, taskUri: TASK_URI, provider: PROVIDER, committee: COMMITTEE };

describe("AgentKit actions", () => {
  it("are the MCP read tools plus arl_open_task, each taking the wallet provider", () => {
    assert.deepEqual(
      actions.map((a) => a.name),
      [
        "arl_check_task",
        "arl_list_policies",
        "arl_get_job",
        "arl_check_evidence",
        "arl_get_agent",
        "arl_get_agent_score",
        "arl_list_validators",
        "arl_check_verdict",
        "arl_open_task",
      ],
    );
    // AgentKit hands the wallet provider only to an invoke that declares two parameters.
    for (const a of actions) assert.equal(a.invoke.length, 2, a.name);
  });

  it("have zod schemas that accept a valid call and refuse a bad one", () => {
    const schema = action("arl_open_task").schema as FakeSchema;
    assert.equal(schema.safeParse(args).success, true);
    assert.equal(schema.safeParse({ ...args, provider: "nobody" }).success, false);
    assert.equal(schema.safeParse({ ...args, committee: "0x33" }).success, false);
    const get = action("arl_get_job").schema as FakeSchema;
    assert.equal(get.safeParse({ token: "USDC", jobId: "7" }).success, true);
    assert.equal(get.safeParse({ token: "DAI", jobId: "7" }).success, false);
  });

  it("checks a task without sending anything", async () => {
    const { wallet, sent } = fakeWallet();
    const out = JSON.parse(await action("arl_check_task").invoke(wallet, { task })) as {
      taskHash: string;
      policyCheck: string;
    };
    assert.equal(out.taskHash, taskHash(parseTask(task)));
    assert.equal(out.policyCheck, "ok");
    assert.equal(sent.length, 0);
  });

  it("opens a task: createJob, then configure, setBudget, approve and fund for that job", async () => {
    const { wallet, sent } = fakeWallet({ lag: 1 });
    const out = JSON.parse(await action("arl_open_task").invoke(wallet, args)) as {
      jobId: string;
      taskHash: string;
      escrow: string;
      transactions: Record<string, string>;
    };
    assert.equal(out.jobId, "42");
    assert.equal(out.taskHash, taskHash(parseTask(task)));
    assert.equal(out.escrow, ARL.jobs);
    assert.deepEqual(Object.keys(out.transactions), [
      "createJob",
      "configure",
      "setBudget",
      "approve",
      "fund",
    ]);
    assert.deepEqual(
      sent.map((t) => t.to),
      [ARL.jobs, ARL.evaluator, ARL.jobs, ARL.token, ARL.jobs],
    );
    const fund = decodeFunctionData({ abi: openTaskAbi, data: sent[4]?.data ?? "0x" });
    assert.equal(fund.functionName, "fund");
    assert.equal(fund.args[0], JOB_ID);
  });

  it("sends nothing for a task its policy refuses", async () => {
    const { wallet, sent } = fakeWallet();
    await assert.rejects(
      action("arl_open_task").invoke(wallet, { ...args, task: { ...task, title: "" } }),
    );
    await assert.rejects(
      action("arl_open_task").invoke(wallet, { ...args, committee: COMMITTEE.slice(0, 1) }),
    );
    assert.equal(sent.length, 0);
  });

  it("stops at a reverted transaction", async () => {
    const { wallet, sent } = fakeWallet({ revertStep: 3 });
    await assert.rejects(action("arl_open_task").invoke(wallet, args), /setBudget reverted/);
    assert.equal(sent.length, 3);
  });
});

describe("Agent API actions", () => {
  const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;
  type Call = { url: string; method: string; body: string | undefined };
  function fakeApi(status = 200, body: unknown = { ok: true }) {
    const calls: Call[] = [];
    const f = ((url: string, init?: { method?: string; body?: string }) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body });
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }) as unknown as typeof fetch;
    return { f, calls };
  }
  function pick(acts: ReturnType<typeof arlActions>, name: string) {
    const a = acts.find((x) => x.name === name);
    assert.ok(a, name);
    return a;
  }
  const { wallet } = fakeWallet();

  it("read the agent, its score and the validators from the Agent API", async () => {
    const { f, calls } = fakeApi(200, { block: "1", agentId: "1221687" });
    const acts = arlActions(fakeZod, { fetch: f, api: "https://api.test/v1/" });
    const agent = JSON.parse(
      await pick(acts, "arl_get_agent").invoke(wallet, { agentId: "1221687" }),
    ) as { agentId: string };
    assert.equal(agent.agentId, "1221687");
    await pick(acts, "arl_get_agent_score").invoke(wallet, { agentId: "1221687" });
    await pick(acts, "arl_list_validators").invoke(wallet, {});
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url}`),
      [
        "GET https://api.test/v1/agents/1221687",
        "GET https://api.test/v1/agents/1221687/score",
        "GET https://api.test/v1/validators",
      ],
    );
  });

  it("checks a verdict with one POST and passes the API's refusal on as an error", async () => {
    const ok = fakeApi(200, { outcome: "approved" });
    const check = pick(arlActions(fakeZod, { fetch: ok.f }), "arl_check_verdict");
    const call = {
      signatures: [{ signer: "0x1" }],
      requestId: H(1),
      specHash: H(2),
      deliverable: H(3),
    };
    const schema = check.schema as FakeSchema;
    assert.equal(schema.safeParse(call).success, true);
    assert.equal(schema.safeParse({ ...call, requestId: "0x12" }).success, false);
    const out = JSON.parse(await check.invoke(wallet, call)) as { outcome: string };
    assert.equal(out.outcome, "approved");
    assert.equal(ok.calls.length, 1);
    const [sent] = ok.calls;
    assert.ok(sent);
    assert.equal(sent.method, "POST");
    assert.equal(sent.url, "https://arlcoin.io/api/v1/verdicts/check");
    assert.deepEqual(JSON.parse(sent.body ?? "{}"), call);

    const refused = fakeApi(400, { error: "requestId must be 32 bytes" });
    const bad = pick(arlActions(fakeZod, { fetch: refused.f }), "arl_check_verdict");
    await assert.rejects(bad.invoke(wallet, call), /requestId must be 32 bytes/);
  });
});

describe("arl_open_task with the optional Proof Rail payee check", () => {
  const receipt = JSON.parse(
    readFileSync(
      new URL("../../mcp/test/fixtures/proofrail-receipt.json", import.meta.url),
      "utf8",
    ),
  ) as { checked_at: string; wallet: string };
  const WALLET: Address = "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf";
  const now = () => Date.parse(receipt.checked_at) + 3_600_000;
  const gated = (r: unknown) =>
    arlActions(fakeZod, {
      retryDelayMs: 1,
      spendLimits: LIMITS,
      proofRail: { receipt: () => Promise.resolve(r), now },
    }).find((a) => a.name === "arl_open_task");

  it("opens the task when the provider's receipt passes, and names it", async () => {
    const { wallet, sent } = fakeWallet();
    const out = JSON.parse(
      (await gated(receipt)?.invoke(wallet, { ...args, provider: WALLET })) ?? "{}",
    ) as { proofRail?: { receiptId: string } };
    assert.equal(sent.length, 5);
    assert.equal(out.proofRail?.receiptId, "PRC-dDb0K26D4QVLrItAsQYxEMJ7");
  });

  it("sends nothing without a receipt or with one for another wallet", async () => {
    const { wallet, sent } = fakeWallet();
    await assert.rejects(
      gated(undefined)?.invoke(wallet, { ...args, provider: WALLET }) ?? Promise.resolve(),
      /no Proof Rail payee check receipt/,
    );
    await assert.rejects(
      gated(receipt)?.invoke(wallet, args) ?? Promise.resolve(),
      /not this wallet/,
    );
    assert.equal(sent.length, 0);
  });
});

describe("arl_open_task spend limits (security report 2026-12-13)", () => {
  const open = (spendLimits?: {
    maxBudget: bigint;
    maxTotal?: bigint;
    providers?: string[];
    validators?: string[];
    token?: "ARL" | "USDC";
  }) =>
    arlActions(fakeZod, { retryDelayMs: 1, ...(spendLimits ? { spendLimits } : {}) }).find(
      (a) => a.name === "arl_open_task",
    );
  const budget = BigInt((task as { payment: { budget: string } }).payment.budget);

  it("sends nothing without limits, above the budget limit or to another provider", async () => {
    const { wallet, sent } = fakeWallet();
    await assert.rejects(open()?.invoke(wallet, args) ?? Promise.resolve(), /spend limits/);
    await assert.rejects(
      open({ maxBudget: budget - 1n })?.invoke(wallet, args) ?? Promise.resolve(),
      /above the limit/,
    );
    await assert.rejects(
      open({
        maxBudget: budget,
        providers: ["0x0000000000000000000000000000000000000001"],
      })?.invoke(wallet, args) ?? Promise.resolve(),
      /not an allowed provider/,
    );
    assert.equal(sent.length, 0);
  });

  it("refuses a task paid in another token than the limit counts in (report 2026-12-14)", async () => {
    const { wallet, sent } = fakeWallet();
    await assert.rejects(
      open({ maxBudget: budget, providers: [PROVIDER], token: "USDC" })?.invoke(wallet, args) ??
        Promise.resolve(),
      /paid in ARL, but the spend limit counts in USDC/,
    );
    assert.equal(sent.length, 0);
  });

  // Report 2026-12-31: the limit held for one job, so repeated calls could spend the whole wallet
  // on jobs whose committee the message itself named.
  it("stops at the total over all jobs, and counts a job that failed after it was sent", async () => {
    const limits = { maxBudget: budget, maxTotal: budget * 2n };
    const { wallet, sent } = fakeWallet();
    const act = open(limits);
    assert.ok(act);
    await act.invoke(wallet, args);
    await act.invoke(wallet, args);
    assert.equal(sent.length, 10);
    await assert.rejects(act.invoke(wallet, args), /total/);
    assert.equal(sent.length, 10);

    const failing = fakeWallet({ revertStep: 5 });
    const once = open({ maxBudget: budget, maxTotal: budget });
    assert.ok(once);
    await assert.rejects(once.invoke(failing.wallet, args), /reverted/);
    await assert.rejects(once.invoke(fakeWallet().wallet, args), /total/);
  });

  it("does not count a call that sent nothing, and holds for calls made at the same time", async () => {
    const act = open({ maxBudget: budget, maxTotal: budget });
    assert.ok(act);
    const { wallet, sent } = fakeWallet();
    await assert.rejects(act.invoke(wallet, { ...args, task: { payment: { budget: "1" } } }));
    const both = await Promise.allSettled([act.invoke(wallet, args), act.invoke(wallet, args)]);
    assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(sent.length, 5);
  });

  it("refuses a committee member the operator did not list", async () => {
    const { wallet, sent } = fakeWallet();
    await assert.rejects(
      open({ maxBudget: budget, validators: COMMITTEE.slice(1) })?.invoke(wallet, args) ??
        Promise.resolve(),
      /not an allowed validator/,
    );
    assert.equal(sent.length, 0);
    await open({ maxBudget: budget, validators: COMMITTEE })?.invoke(wallet, args);
    assert.equal(sent.length, 5);
  });

  it("opens the job within the limits", async () => {
    const { wallet, sent } = fakeWallet();
    await open({ maxBudget: budget, providers: [PROVIDER] })?.invoke(wallet, args);
    assert.equal(sent.length, 5);
  });
});
