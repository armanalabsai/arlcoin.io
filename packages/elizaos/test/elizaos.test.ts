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

import { openTaskAbi } from "../../protocol/src/index.ts";
import type { ArlWalletProvider } from "../../agentkit/src/index.ts";
import arlPlugin, { argsFor, createArlPlugin, type ElizaRuntime } from "../src/index.ts";

const vectors = JSON.parse(
  readFileSync(new URL("../../../spec/arl-task/v0.1.0/vectors.json", import.meta.url), "utf8"),
) as { valid: { name: string; task: Record<string, unknown> }[] };
const task = vectors.valid.find((v) => v.name === "reexec-arl")?.task;
assert.ok(task);

const CLIENT: Address = "0x1111111111111111111111111111111111111111";
const PROVIDER: Address = "0x2222222222222222222222222222222222222222";
const COMMITTEE: Address[] = [
  "0x3333333333333333333333333333333333333333",
  "0x4444444444444444444444444444444444444444",
  "0x5555555555555555555555555555555555555555",
];
const JOB_ID = 42n;

/** A wallet on a fake Base: createJob emits JobCreated for job 42 and getJob then returns it. */
function fakeWallet() {
  const sent: { to: Address; data: Hex }[] = [];
  let created: { provider: Address; evaluator: Address; description: string } | undefined;
  const chain = {
    getChainId: () => Promise.resolve(8453),
    getBlock: (args?: { blockNumber: bigint }) =>
      Promise.resolve({ number: args?.blockNumber ?? 40_000_000n, timestamp: 1_800_000_000n }),
    readContract: (a: { functionName: string }) => {
      if (a.functionName !== "getJob") return Promise.resolve({ phase: 1 });
      if (!created) return Promise.resolve({ id: 0n });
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
      const last = sent[sent.length - 1];
      assert.ok(last);
      if (sent.length !== 1) return Promise.resolve({ status: "success", logs: [] });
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

const runtime = (settings: Record<string, string> = {}): ElizaRuntime => ({
  getSetting: (key) => settings[key],
});
const say = (text: string) => ({ content: { text } });

function setup() {
  const { wallet, sent } = fakeWallet();
  const asked: string[] = [];
  const fetchFn = ((url: string) => {
    asked.push(url);
    return Promise.resolve(new Response(JSON.stringify({ registered: true, score: 9100 })));
  }) as typeof fetch;
  const plugin = createArlPlugin({
    wallet: () => wallet,
    fetch: fetchFn,
    retryDelayMs: 1,
    spendLimits: { maxBudget: 10n ** 30n },
  });
  const action = (name: string) => {
    const a = plugin.actions.find((x) => x.name === name);
    assert.ok(a, name);
    return a;
  };
  return { action, asked, sent };
}

describe("ElizaOS plugin", () => {
  it("offers the ARL actions in ElizaOS's shape", () => {
    assert.equal(arlPlugin.name, "arl");
    assert.deepEqual(
      arlPlugin.actions.map((a) => a.name),
      [
        "ARL_CHECK_TASK",
        "ARL_LIST_POLICIES",
        "ARL_GET_JOB",
        "ARL_CHECK_EVIDENCE",
        "ARL_GET_AGENT",
        "ARL_GET_AGENT_SCORE",
        "ARL_LIST_VALIDATORS",
        "ARL_CHECK_VERDICT",
        "ARL_OPEN_TASK",
      ],
    );
    for (const a of arlPlugin.actions) {
      assert.ok(a.description.length > 20, a.name);
      assert.ok(a.similes.length > 0, a.name);
      assert.equal(a.examples[0]?.[1]?.content.actions?.[0], a.name);
      for (const p of a.parameters) assert.ok(p.required && p.schema.type, p.name);
    }
  });

  it("declares the parameters ElizaOS extracts", () => {
    const names = (n: string) =>
      arlPlugin.actions.find((a) => a.name === n)?.parameters.map((p) => p.name);
    assert.deepEqual(names("ARL_GET_JOB"), ["token", "jobId"]);
    assert.deepEqual(names("ARL_OPEN_TASK"), ["task", "taskUri", "provider", "committee"]);
    assert.deepEqual(names("ARL_LIST_VALIDATORS"), []);
  });

  it("reads the arguments from extracted parameters, JSON or a plain sentence", () => {
    assert.deepEqual(argsFor("arl_get_agent", "x", { parameters: { agentId: "7" } }), {
      agentId: "7",
    });
    assert.deepEqual(argsFor("arl_get_agent", "Is agent 1221687 any good?"), {
      agentId: "1221687",
    });
    assert.deepEqual(argsFor("arl_get_job", "status of USDC job 12 please"), {
      token: "USDC",
      jobId: "12",
    });
    assert.deepEqual(argsFor("arl_get_job", "job 5?"), { token: "ARL", jobId: "5" });
    assert.deepEqual(argsFor("arl_check_task", 'check {"schema":"arl-task/1"} now'), {
      task: { schema: "arl-task/1" },
    });
    assert.deepEqual(argsFor("arl_list_validators", "who validates?"), {});
  });

  it("looks an agent up through the Agent API and answers through the callback", async () => {
    const { action, asked, sent } = setup();
    const said: string[] = [];
    const result = await action("ARL_GET_AGENT").handler(
      runtime(),
      say("Before I pay agent 1221687, what is its record?"),
      undefined,
      undefined,
      (r) => Promise.resolve(said.push(r.text)),
    );
    assert.equal(result.success, true);
    assert.deepEqual(asked, ["https://arlcoin.io/api/v1/agents/1221687"]);
    assert.deepEqual(result.data, { registered: true, score: 9100 });
    assert.equal(said.length, 1);
    assert.equal(sent.length, 0);
  });

  it("checks a task written in the message and lists the policies", async () => {
    const { action } = setup();
    const checked = await action("ARL_CHECK_TASK").handler(
      runtime(),
      say(`Check this task: ${JSON.stringify(task)}`),
    );
    assert.equal(checked.success, true, checked.text);
    assert.equal(typeof checked.data?.taskHash, "string");
    const policies = await action("ARL_LIST_POLICIES").handler(runtime(), say("policies?"));
    assert.equal(policies.success, true, policies.text);
  });

  it("says what is missing instead of calling anything", async () => {
    const { action, asked } = setup();
    const result = await action("ARL_GET_AGENT_SCORE").handler(runtime(), say("what score?"));
    assert.equal(result.success, false);
    assert.equal(result.text, "ARL_GET_AGENT_SCORE needs agentId.");
    assert.equal(asked.length, 0);
  });

  it("offers and runs ARL_OPEN_TASK only when the operator allows spending", async () => {
    const { action, sent } = setup();
    const open = action("ARL_OPEN_TASK");
    const parameters = {
      task,
      taskUri: "https://example.com/task.json",
      provider: PROVIDER,
      committee: COMMITTEE,
    };
    assert.equal(await open.validate(runtime(), say("open it")), false);
    assert.equal(await action("ARL_GET_JOB").validate(runtime(), say("job 5")), true);
    const refused = await open.handler(runtime(), say("open it"), undefined, { parameters });
    assert.equal(refused.success, false);
    assert.equal(sent.length, 0);

    const allowed = runtime({ ARL_ALLOW_SPEND: "true" });
    assert.equal(await open.validate(allowed, say("open it")), true);
    const opened = await open.handler(allowed, say("open it"), undefined, { parameters });
    assert.equal(opened.success, true, opened.text);
    assert.equal(opened.data?.jobId, "42");
    assert.equal(sent.length, 5);
  });

  it("refuses a bad task before anything is sent", async () => {
    const { action, sent } = setup();
    const result = await action("ARL_OPEN_TASK").handler(
      runtime({ ARL_ALLOW_SPEND: "true" }),
      say("open it"),
      undefined,
      {
        parameters: {
          task: { schema: "nope" },
          taskUri: "https://x",
          provider: PROVIDER,
          committee: COMMITTEE,
        },
      },
    );
    assert.equal(result.success, false);
    assert.equal(sent.length, 0);
  });
});
