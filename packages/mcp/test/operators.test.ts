import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import {
  INDEPENDENCE_CRITERIA,
  OPERATOR_TYPES,
  handleOperators,
  independenceReport,
  memoryOperatorStore,
  operatorDomain,
  operatorKeys,
} from "../src/operators.ts";
import { MIN_POSTING_STAKE } from "../src/queue.ts";
import { operatorStatement } from "../../verifier/src/start.ts";

const KEYS = [
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
  "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba",
  "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e",
] as const;
const [v1, v2, v3, v4, v5, v6] = KEYS.map((k) => privateKeyToAccount(k));
const NOW = 1_800_000_000;
const BASE = "https://arlcoin.io/api/v1/validators";
const staked = () => Promise.resolve(MIN_POSTING_STAKE);

async function statement(
  who: (typeof v1 & object) | undefined,
  fields: { operator: string; network: string; url?: string; at?: number },
) {
  assert.ok(who);
  const at = fields.at ?? NOW;
  const url = fields.url ?? "";
  const signature = await who.signTypedData({
    domain: operatorDomain(),
    types: OPERATOR_TYPES,
    primaryType: "Operator",
    message: { operator: fields.operator, network: fields.network, url, at: BigInt(at) },
  });
  return { operator: fields.operator, network: fields.network, url, at, signature };
}
const post = (body: unknown) =>
  new Request(`${BASE}/operator`, { method: "POST", body: JSON.stringify(body) });

describe("validator operator statements", () => {
  it("stores a staked validator's signed statement and lists it", async () => {
    const store = memoryOperatorStore();
    const res = await handleOperators(
      post(await statement(v1, { operator: "Northwind Labs", network: "Hetzner FSN1" })),
      store,
      { now: NOW, readStake: staked },
    );
    assert.equal(res.status, 200);
    const list = (await (
      await handleOperators(new Request(`${BASE}/operator`), store, { now: NOW })
    ).json()) as { operators: unknown[] };
    assert.deepEqual(list.operators, [
      {
        validator: v1?.address,
        operator: "Northwind Labs",
        network: "Hetzner FSN1",
        declaredAt: NOW,
      },
    ]);
  });

  it("accepts the statement that arl-verifier operator sends", async () => {
    const store = memoryOperatorStore();
    const sent = await operatorStatement(
      KEYS[1],
      { operator: "Northwind Labs", network: "Hetzner FSN1", url: "https://northwind.example" },
      NOW,
    );
    const res = await handleOperators(post(sent), store, { now: NOW, readStake: staked });
    assert.equal(res.status, 200);
    assert.deepEqual(await store.list(), [
      {
        validator: v2?.address,
        operator: "Northwind Labs",
        network: "Hetzner FSN1",
        url: "https://northwind.example",
        declaredAt: NOW,
      },
    ]);
  });

  it("refuses a statement whose signer has no stake", async () => {
    const res = await handleOperators(
      post(await statement(v1, { operator: "Northwind Labs", network: "Hetzner FSN1" })),
      memoryOperatorStore(),
      { now: NOW, readStake: () => Promise.resolve(0n) },
    );
    assert.equal(res.status, 403);
  });

  it("refuses a statement whose fields were changed after signing", async () => {
    const store = memoryOperatorStore();
    const signed = await statement(v1, { operator: "Northwind Labs", network: "Hetzner FSN1" });
    // The signature recovers to another address, which has no stake.
    const res = await handleOperators(post({ ...signed, operator: "Someone Else" }), store, {
      now: NOW,
      readStake: (_e, signer) => Promise.resolve(signer === v1?.address ? MIN_POSTING_STAKE : 0n),
    });
    assert.equal(res.status, 403);
    assert.deepEqual(await store.list(), []);
  });

  it("refuses an old statement, an empty name and a link that is not https", async () => {
    const store = memoryOperatorStore();
    const o = { now: NOW, readStake: staked };
    const old = await statement(v1, { operator: "Northwind Labs", network: "x1", at: NOW - 3600 });
    assert.equal((await handleOperators(post(old), store, o)).status, 400);
    const empty = await statement(v1, { operator: " ", network: "Hetzner FSN1" });
    assert.equal((await handleOperators(post(empty), store, o)).status, 400);
    const link = await statement(v1, {
      operator: "Northwind Labs",
      network: "Hetzner FSN1",
      url: "http://example.com",
    });
    assert.equal((await handleOperators(post(link), store, o)).status, 400);
  });

  it("keeps only the newest statement of a validator", async () => {
    const store = memoryOperatorStore();
    const o = { readStake: staked };
    await handleOperators(
      post(await statement(v1, { operator: "Northwind Labs", network: "Hetzner FSN1" })),
      store,
      { ...o, now: NOW },
    );
    await handleOperators(
      post(await statement(v1, { operator: "Northwind Labs", network: "OVH GRA", at: NOW + 60 })),
      store,
      { ...o, now: NOW + 60 },
    );
    const rows = await store.list();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.network, "OVH GRA");
  });
});

describe("before the operators table exists", () => {
  const missing = {
    put: () => Promise.reject(new Error("D1_ERROR: no such table: operators: SQLITE_ERROR")),
    list: () => Promise.reject(new Error("D1_ERROR: no such table: operators: SQLITE_ERROR")),
  };

  it("still answers the report and the list, with no statements", async () => {
    const report = await handleOperators(new Request(`${BASE}/independence`), missing, {
      now: NOW,
      activity: () =>
        Promise.resolve({ signatures: [{ signer: v1?.address ?? "0x", count: 2 }], online: [] }),
    });
    assert.equal(report.status, 200);
    const body = (await report.json()) as { validators: { operator: string }[] };
    assert.deepEqual(
      body.validators.map((v) => v.operator),
      ["not stated"],
    );
    const list = await handleOperators(new Request(`${BASE}/operator`), missing, { now: NOW });
    assert.equal(list.status, 200);
  });

  it("answers 503 to a statement, and passes any other failure on", async () => {
    const signed = await statement(v1, { operator: "Northwind Labs", network: "Hetzner FSN1" });
    const res = await handleOperators(post(signed), missing, { now: NOW, readStake: staked });
    assert.equal(res.status, 503);
    const broken = {
      put: () => Promise.reject(new Error("disk I/O error")),
      list: () => Promise.reject(new Error("disk I/O error")),
    };
    await assert.rejects(
      handleOperators(new Request(`${BASE}/operator`), broken, { now: NOW }),
      /disk I\/O error/,
    );
  });
});

describe("operator of a signer", () => {
  it("groups team validators, stated operators and the rest", () => {
    const a = [v1, v2, v3, v4, v5].map((v) => v?.address ?? "0x");
    const keys = operatorKeys(a, {
      statements: [
        { validator: a[2] ?? "0x", operator: "Northwind  Labs", network: "n1", declaredAt: NOW },
      ],
      team: { operator: "ARL Protocol", validators: [a[0] ?? "0x", a[1] ?? "0x"] },
    });
    assert.deepEqual(keys, [
      "arl protocol",
      "arl protocol",
      "northwind labs",
      "not stated",
      "not stated",
    ]);
    assert.equal(new Set(keys).size, 3);
  });
});

describe("independence report", () => {
  const row = (who: typeof v1, operator: string, network: string) => {
    assert.ok(who);
    return { validator: who.address, operator, network, declaredAt: NOW };
  };
  const addr = (who: typeof v1) => {
    assert.ok(who);
    return who.address;
  };

  it("counts validators without a statement as one operator on one network", () => {
    const r = independenceReport({
      now: NOW,
      statements: [],
      signatures: [
        { signer: addr(v1), count: 10 },
        { signer: addr(v2), count: 10 },
        { signer: addr(v3), count: 10 },
      ],
      online: [],
    });
    assert.equal(r.criteria.operators.value, 1);
    assert.equal(r.criteria.networks.value, 1);
    assert.equal(r.criteria.largestShare.value, 1);
    assert.equal(r.independent, false);
    assert.deepEqual(
      r.operators.map((o) => [o.operator, o.validators, o.signatures]),
      [["not stated", 3, 30]],
    );
  });

  it("names the team's validators as one operator even when they state nothing", () => {
    const r = independenceReport({
      now: NOW,
      statements: [row(v3, "Northwind Labs", "Hetzner FSN1")],
      signatures: [
        { signer: addr(v1), count: 4 },
        { signer: addr(v2), count: 4 },
        { signer: addr(v3), count: 2 },
      ],
      online: [],
      team: { operator: "ARL Protocol", validators: [addr(v1), addr(v2)] },
    });
    assert.deepEqual(
      r.operators.map((o) => [o.operator, o.validators, o.signatures, o.share]),
      [
        ["ARL Protocol", 2, 8, 0.8],
        ["Northwind Labs", 1, 2, 0.2],
      ],
    );
    assert.equal(r.criteria.operators.value, 2);
    // The team's network is not stated, Northwind's is: two.
    assert.equal(r.criteria.networks.value, 2);
  });

  it("treats two spellings of one operator name as one operator", () => {
    const r = independenceReport({
      now: NOW,
      statements: [
        row(v1, "Northwind Labs", "Hetzner FSN1"),
        row(v2, "  northwind  labs ", "OVH GRA"),
      ],
      signatures: [],
      online: [
        { validator: addr(v1), seenAt: NOW },
        { validator: addr(v2), seenAt: NOW },
      ],
    });
    assert.equal(r.criteria.operators.value, 1);
    assert.equal(r.criteria.networks.value, 2);
    // Nobody signed in the window: the share cannot be met.
    assert.equal(r.criteria.largestShare.value, null);
    assert.equal(r.criteria.largestShare.met, false);
  });

  it("leaves out a validator that stated an operator but neither signs nor is online", () => {
    const r = independenceReport({
      now: NOW,
      statements: [row(v1, "Northwind Labs", "Hetzner FSN1"), row(v2, "Idle Ltd", "OVH GRA")],
      signatures: [{ signer: addr(v1), count: 1 }],
      online: [],
    });
    assert.deepEqual(
      r.validators.map((v) => v.operator),
      ["Northwind Labs"],
    );
    assert.equal(r.criteria.operators.value, 1);
  });

  it("is independent only when every criterion is met", () => {
    const five = [v1, v2, v3, v4, v5].map((v, i) =>
      row(v, `Operator ${String(i + 1)}`, `Network ${String((i % 3) + 1)}`),
    );
    const input = {
      now: NOW,
      statements: five,
      signatures: [v1, v2, v3, v4, v5].map((v) => ({ signer: addr(v), count: 6 })),
      online: [],
    };
    const off = independenceReport(input);
    assert.equal(off.criteria.operators.met, true);
    assert.equal(off.criteria.networks.met, true);
    assert.equal(off.criteria.largestShare.met, true);
    // The rule "two distinct operators per approval" is not switched on yet.
    assert.equal(off.criteria.distinctOperatorRule.met, false);
    assert.equal(off.independent, false);

    const on = independenceReport({ ...input, distinctOperatorRule: true });
    assert.equal(on.independent, true);

    // One operator signing more than a third breaks it.
    const skewed = independenceReport({
      ...input,
      distinctOperatorRule: true,
      signatures: [...input.signatures, { signer: addr(v6), count: 0 }].map((s, i) =>
        i === 0 ? { ...s, count: 30 } : s,
      ),
    });
    assert.equal(skewed.criteria.largestShare.met, false);
    assert.equal(skewed.independent, false);
    assert.equal(INDEPENDENCE_CRITERIA.operators, 5);
  });

  it("answers GET /validators/independence from the stores", async () => {
    const store = memoryOperatorStore();
    await handleOperators(
      post(await statement(v1, { operator: "Northwind Labs", network: "Hetzner FSN1" })),
      store,
      { now: NOW, readStake: staked },
    );
    const res = await handleOperators(new Request(`${BASE}/independence`), store, {
      now: NOW,
      activity: () =>
        Promise.resolve({
          signatures: [{ signer: addr(v1), count: 3 }],
          online: [{ validator: addr(v1), seenAt: NOW - 30 }],
        }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      version: string;
      independent: boolean;
      validators: { validator: string; operator: string; online: boolean; signatures: number }[];
    };
    assert.equal(body.version, "arl-independence/1");
    assert.equal(body.independent, false);
    assert.deepEqual(body.validators, [
      {
        validator: addr(v1),
        operator: "Northwind Labs",
        network: "Hetzner FSN1",
        stated: true,
        signatures: 3,
        online: true,
        lastSeen: NOW - 30,
      },
    ]);
  });
});
