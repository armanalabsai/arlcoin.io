import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const script: string = new URL("../../../../scripts/x402-report.mjs", import.meta.url).href;

const { byHost, onBase, summarise } = await import(script);

const A = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const pay = (payTo: string, amount: string, network = "eip155:8453") => ({
  network,
  payTo,
  amount,
  asset: "0xUSDC",
});
const item = (resource: string, calls: number, payers: number, accepts = [pay(A, "1000")]) => ({
  resource,
  accepts,
  quality: { l30DaysTotalCalls: calls, l30DaysUniquePayers: payers },
});

describe("the x402 report", () => {
  it("counts a service once per host and asks its busiest callable endpoint", () => {
    const hosts = byHost([
      item("https://a.example/x", 5, 1),
      item("https://a.example/y", 7, 3),
      item("https://a.example/{id}", 90, 2),
      item("https://b.example/x", 50, 4, [pay(A, "1", "eip155:137")]),
    ]);
    assert.equal(hosts.length, 1);
    assert.deepEqual([hosts[0].calls, hosts[0].payers, hosts[0].endpoints], [102, 3, 3]);
    assert.equal(hosts[0].item.resource, "https://a.example/y");
  });

  it("reads the price of an x402 v1 option", () => {
    const [option] = onBase([{ network: "base", payTo: A, asset: "0xU", maxAmountRequired: "9" }]);
    assert.equal(option.amount, "9");
  });

  it("counts a difference only when both repeat answers show it", () => {
    const hosts = byHost([
      item("https://same.example/", 60, 20),
      item("https://dearer.example/", 30, 2),
      item("https://once.example/", 10, 1),
      item("https://moved.example/", 0, 0),
      item("https://gone.example/", 0, 0),
    ]);
    const ok = onBase([pay(A, "1000")]);
    const dear = onBase([pay(A, "5000")]);
    const moved = onBase([pay(B, "1000")]);
    const r = summarise(
      hosts,
      new Map([
        ["same.example", { live: ok }],
        ["dearer.example", { live: dear, again: [dear, dear] }],
        ["once.example", { live: dear, again: [dear, ok] }],
        ["moved.example", { live: moved, again: [moved, moved] }],
        ["gone.example", { live: [] }],
      ]),
    );
    assert.deepEqual([r.services, r.answered], [5, 4]);
    assert.deepEqual([r.priceDiffers, r.walletDiffers, r.priceDiffersLargestWallet], [1, 1, 1]);
    assert.deepEqual([r.atMostTwoPayers, r.tenPayersOrMore], [4, 1]);
    assert.equal(r.topShare.one, 60);
  });

  it("publishes counts that fit each other", () => {
    const file = new URL("../../src/content/x402-report.json", import.meta.url);
    const r = JSON.parse(readFileSync(file, "utf8"));
    assert.match(r.readAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(r.answered <= r.services && r.services <= r.endpoints);
    assert.ok(r.atMostTwoPayers + r.tenPayersOrMore <= r.services);
    assert.ok(r.priceDiffersLargestWallet <= r.priceDiffers && r.priceDiffers <= r.answered);
  });
});
