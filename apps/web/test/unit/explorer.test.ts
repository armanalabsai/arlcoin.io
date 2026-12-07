import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  formatAmount,
  graphLayout,
  networkTotals,
  parseQuery,
  queryParam,
  type GraphEdge,
  type ValidatorEntry,
} from "../../src/content/explorer.ts";

const A = "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA";
const B = "0x2907Ca4052d792c64f0a72c98E4d1d354DC7a871";
const edge = (client: string, agentId: string, completed: number, more = {}): GraphEdge => ({
  client,
  agentId,
  completed,
  rejected: 0,
  expired: 0,
  disputed: 0,
  paid: { ARL: (BigInt(completed) * 100n * 10n ** 18n).toString() },
  first: 1,
  latest: 2,
  ...more,
});
const validator = (validator: string, stake: string, slashes = 0): ValidatorEntry => ({
  token: "ARL",
  evaluator: "0x752B276908cBAd2646144d5363Af89690682Fc29",
  validator,
  accepted: 1,
  approved: 1,
  rejected: 0,
  slashes,
  since: 1,
  stake,
  locked: "0",
});

describe("Explorer search", () => {
  it("reads agents, jobs, wallets and checks", () => {
    assert.deepEqual(parseQuery("1221687"), { kind: "agent", id: "1221687" });
    assert.deepEqual(parseQuery(" agent #42 "), { kind: "agent", id: "42" });
    assert.deepEqual(parseQuery("ARL 5"), { kind: "job", token: "ARL", id: "5" });
    assert.deepEqual(parseQuery("usdc-3"), { kind: "job", token: "USDC", id: "3" });
    assert.deepEqual(parseQuery("job 7"), { kind: "job", token: "ARL", id: "7" });
    assert.deepEqual(parseQuery("USDC job 2"), { kind: "job", token: "USDC", id: "2" });
    assert.deepEqual(parseQuery(A), { kind: "wallet", address: A });
    const id = `0x${"AB".repeat(32)}`;
    assert.deepEqual(parseQuery(id), { kind: "check", id: id.toLowerCase() });
  });

  it("refuses anything else", () => {
    for (const q of ["", "hello", "0x1234", "ARL", "-5", "1.5"]) {
      assert.equal(parseQuery(q).kind, "none", q);
    }
  });

  it("round-trips through the address bar", () => {
    for (const q of ["1221687", "ARL 5", "USDC 3", A]) {
      assert.deepEqual(parseQuery(queryParam(parseQuery(q))), parseQuery(q));
    }
  });
});

describe("Explorer figures", () => {
  it("formats token amounts", () => {
    assert.equal(formatAmount("1300000000000000000000", "ARL"), "1,300");
    assert.equal(formatAmount("12500000", "USDC"), "12.5");
    assert.equal(formatAmount(1_050_000n, "USDC"), "1.05");
    assert.equal(formatAmount("0", "ARL"), "0");
  });

  it("totals the network", () => {
    const t = networkTotals(
      [{ agentId: "1" }, { agentId: "2" }],
      [
        edge(A, "1", 1),
        edge(B, "1", 4, { rejected: 1, disputed: 1 }),
        edge(B.toLowerCase(), "2", 0, { expired: 1 }),
      ],
      [validator(A, "300", 1), validator(B, "0")],
    );
    assert.equal(t.agents, 2);
    assert.equal(t.clients, 2);
    assert.equal(t.jobs, 7);
    assert.equal(t.paidJobs, 5);
    assert.equal(t.disputed, 1);
    assert.equal(t.paid.ARL, 500n * 10n ** 18n);
    assert.equal(t.validators, 1);
    assert.equal(t.staked.ARL, 300n);
    assert.equal(t.slashes, 1);
  });
});

describe("Trust graph drawing", () => {
  it("puts clients left and agents right, busiest first, one line per pair", () => {
    const g = graphLayout([edge(A, "1", 1), edge(B, "1", 4), edge(B, "2", 1, { rejected: 1 })]);
    const clients = g.nodes.filter((n) => n.side === "client");
    const agents = g.nodes.filter((n) => n.side === "agent");
    assert.deepEqual(
      clients.map((n) => n.id),
      [B.toLowerCase(), A.toLowerCase()],
    );
    assert.deepEqual(
      agents.map((n) => n.id),
      ["1", "2"],
    );
    assert.ok(clients.every((n) => n.x < (agents[0]?.x ?? 0)));
    assert.equal(g.lines.length, 3);
    const busiest = g.lines.find((l) => l.jobs === 4);
    assert.equal(busiest?.width, 8);
    assert.equal(g.lines.find((l) => l.to.id === "2")?.troubled, true);
    assert.ok(g.lines.every((l) => l.from && l.to));
  });

  it("draws nothing without edges", () => {
    const g = graphLayout([]);
    assert.equal(g.lines.length, 0);
    assert.ok(g.height > 0);
  });
});
