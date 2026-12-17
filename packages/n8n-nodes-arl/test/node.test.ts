import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { keccak256, stringToHex } from "viem";

import { ArlWalletApi } from "../src/credentials/ArlWalletApi.credentials.ts";
import {
  ArlJobError,
  ESCROWS,
  checkAddress,
  openArlTask,
  parseAmount,
  parseJobId,
  toBytes32,
  USDC_CHAIN_ESCROW,
  escrowFor,
  resolveEscrow,
} from "../src/jobs.ts";
import { Arl } from "../src/nodes/Arl/Arl.node.ts";

describe("inputs", () => {
  it("hashes text and keeps a 32-byte hash", () => {
    assert.equal(toBytes32("report.pdf"), keccak256(stringToHex("report.pdf")));
    const h = `0x${"ab".repeat(32)}`;
    assert.equal(toBytes32(h), h);
    assert.throws(() => toBytes32("  "), ArlJobError);
  });

  it("reads amounts in token units", () => {
    assert.equal(parseAmount("10", 18), 10n * 10n ** 18n);
    assert.equal(parseAmount("2.5", 6), 2_500_000n);
    for (const bad of ["0", "-1", "1e3", "abc", ""]) assert.throws(() => parseAmount(bad, 18));
  });

  it("reads job ids", () => {
    assert.equal(parseJobId("7"), 7n);
    assert.equal(parseJobId(12), 12n);
    for (const bad of ["0", "-3", "1.5", "x", ""]) assert.throws(() => parseJobId(bad));
  });

  it("checks addresses", () => {
    assert.equal(
      checkAddress(" 0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f ", "x"),
      "0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f",
    );
    assert.throws(() => checkAddress("0x1234", "the provider"), /the provider/);
  });

  it("points at the Base Mainnet escrows", () => {
    assert.equal(ESCROWS.ARL, "0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f");
    assert.equal(ESCROWS.USDC, "0xcF00D2Df276D179234A75582eCaa9185342A61B8");
  });
});

describe("open task", () => {
  // Every input is checked before the RPC is touched: this client throws if it is used.
  const offline = new Proxy(
    {},
    {
      get() {
        throw new Error("the RPC was used");
      },
    },
  );
  const c = { publicClient: offline, walletClient: offline } as never;
  const task = { spec: "arl-task/1", payment: { token: "ARL", budget: "1" } };
  const base = {
    task: JSON.stringify(task),
    taskUri: "https://example.com/task.json",
    provider: "0x2222222222222222222222222222222222222222",
    committee: "0x3333333333333333333333333333333333333333",
  };

  it("refuses bad input before sending anything", async () => {
    for (const [bad, why] of [
      [{ task: "{not json" }, /not valid JSON/],
      [{ task: JSON.stringify({ ...task, payment: { token: "DAI" } }) }, /ARL" or "USDC/],
      [{ taskUri: "http://example.com/task.json" }, /https/],
      [{ committee: "0x1234" }, /committee member 1/],
      [{ provider: "nobody" }, /the provider/],
    ] as const) {
      await assert.rejects(openArlTask(c, { ...base, ...bad }), why);
    }
  });

  it("accepts the task as an object too", async () => {
    await assert.rejects(openArlTask(c, { ...base, task }), /the RPC was used/);
  });
});

describe("node description", () => {
  const node = new Arl();
  const ops = node.description.properties.find((p) => p.name === "operation")?.options ?? [];
  const values = new Set(ops.map((o) => o.value));

  it("offers the job lifecycle", () => {
    assert.deepEqual(
      [...values],
      [
        "create",
        "openTask",
        "setBudget",
        "fund",
        "submit",
        "complete",
        "reject",
        "claimRefund",
        "get",
      ],
    );
    for (const o of ops) assert.ok(o.action && o.description, o.value);
  });

  it("shows every field only for operations that exist", () => {
    for (const p of node.description.properties) {
      for (const op of p.displayOptions?.show.operation ?? []) assert.ok(values.has(op), op);
    }
  });

  it("uses the wallet credential, which hides the key", () => {
    assert.deepEqual(node.description.credentials, [{ name: "arlWalletApi", required: true }]);
    const cred = new ArlWalletApi();
    assert.equal(cred.name, "arlWalletApi");
    const key = cred.properties.find((p) => p.name === "privateKey");
    assert.equal(key?.typeOptions?.password, true);
    assert.equal(
      cred.properties.find((p) => p.name === "rpcUrl")?.default,
      "https://mainnet.base.org",
    );
  });

  it("ships a valid hire-an-agent example workflow with placeholder credentials", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const raw = readFileSync(join(here, "../examples/hire-an-agent.json"), "utf8");
    const wf = JSON.parse(raw) as {
      name: string;
      nodes: {
        name: string;
        type: string;
        typeVersion: number;
        parameters: Record<string, unknown>;
        credentials?: Record<string, { id: string; name: string }>;
      }[];
    };
    const arlNodes = wf.nodes.filter((n) => n.type === "n8n-nodes-arl.arl");
    assert.ok(arlNodes.length >= 6);
    const seenOps = new Set(arlNodes.map((n) => String(n.parameters.operation)));
    for (const op of ["create", "setBudget", "fund", "submit", "complete", "reject"]) {
      assert.ok(seenOps.has(op), op);
      assert.ok(values.has(op), op);
    }
    for (const n of arlNodes) {
      assert.equal(n.typeVersion, 1);
      assert.ok(n.credentials?.arlWalletApi?.id.startsWith("REPLACE_WITH_"));
    }
  });
});

describe("chains", () => {
  it("picks the escrow from the RPC's chain: ARL or USDC on Base, USDC only elsewhere", () => {
    assert.equal(escrowFor(8453, "ARL"), ESCROWS.ARL);
    assert.equal(escrowFor(8453, "USDC"), ESCROWS.USDC);
    for (const id of [42_220, 56, 42_161, 10, 137, 1]) {
      assert.equal(escrowFor(id, "USDC"), USDC_CHAIN_ESCROW);
      assert.throws(() => escrowFor(id, "ARL"), /USDC only/);
    }
    assert.throws(() => escrowFor(5, "USDC"), /chain 5/);
    const docs = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../../../docs/celo-bnb.md"),
      "utf8",
    );
    assert.ok(docs.includes(USDC_CHAIN_ESCROW));
  });

  it("stops before any transaction when the chain has no escrow yet", async () => {
    const on = (code: string) =>
      ({
        publicClient: {
          getChainId: () => Promise.resolve(42_161),
          getCode: () => Promise.resolve(code),
        },
      }) as unknown as Parameters<typeof resolveEscrow>[0];
    await assert.rejects(resolveEscrow(on("0x"), "USDC"), /not deployed on Arbitrum yet/);
    assert.equal(await resolveEscrow(on("0x6080"), "USDC"), USDC_CHAIN_ESCROW);
  });
});

describe("the node as an AI agent tool (security report 2026-12-13)", () => {
  const ctx = (type: string, operation: string) =>
    ({
      getNode: () => ({ type }),
      getInputData: () => [{ json: {} }],
      getNodeParameter: (name: string) => (name === "operation" ? operation : ""),
      getCredentials: () => Promise.reject(new Error("credentials were read")),
      continueOnFail: () => false,
    }) as never;

  it("refuses every money operation before it reads the wallet", async () => {
    for (const op of ["fund", "complete", "reject", "openTask", "setBudget", "create"]) {
      await assert.rejects(
        new Arl().execute.call(ctx("n8n-nodes-arl.arlTool", op)),
        /not available to an AI agent/,
        op,
      );
    }
  });

  it("leaves the same operations to an ordinary workflow step", async () => {
    await assert.rejects(
      new Arl().execute.call(ctx("n8n-nodes-arl.arl", "fund")),
      /credentials were read/,
    );
  });
});
