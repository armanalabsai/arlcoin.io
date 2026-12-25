// Builds apps/web/src/content/x402-report.json: what a buying agent meets when it follows the
// public x402 directory to the services that settle on Base.
//
// 1. Reads every resource of Coinbase's x402 discovery list, with the paid calls and paying
//    wallets of the last 30 days that the list itself reports.
// 2. A service is one host. Each gets one unpaid request, to its busiest endpoint. A service
//    answers when it returns HTTP 402 with a payment option on Base. Nothing is paid.
// 3. Where the price or the receiving wallet is not the listed one, the service is asked twice
//    more with the list's own example input. Only a difference in both answers is counted.
//
// The file holds counts only: no service is named.
//
//   node scripts/x402-report.mjs

/* global fetch, AbortSignal */
import { Buffer } from "node:buffer";
import console from "node:console";
import { writeFileSync } from "node:fs";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { URL, pathToFileURL } from "node:url";

const LIST = "https://api.cdp.coinbase.com/platform/v2/x402/discovery/resources";
const UA = { "User-Agent": "arl-trust-index/1.0 (+https://arlcoin.io/sellers)" };
const OUT = new URL("../apps/web/src/content/x402-report.json", import.meta.url);
const BASE = new Set(["eip155:8453", "base"]);
const lower = (s) => String(s ?? "").toLowerCase();

/** The payment options on Base, in one shape for x402 v1 and v2. */
export function onBase(accepts) {
  return (Array.isArray(accepts) ? accepts : [])
    .filter((a) => BASE.has(a?.network))
    .map((a) => ({
      asset: lower(a.asset),
      payTo: lower(a.payTo),
      amount: String(a.amount ?? a.maxAmountRequired ?? ""),
    }));
}

/** Whether an answer offers a listed wallet, and a listed price in the same token. */
export function matches(live, listed) {
  return {
    wallet: live.some((a) => listed.some((l) => l.payTo === a.payTo)),
    price: live.some((a) => listed.some((l) => l.asset === a.asset && l.amount === a.amount)),
  };
}

/** One entry per host: its calls, the most payers any endpoint had, and its busiest endpoint. */
export function byHost(items) {
  const hosts = new Map();
  for (const item of items) {
    const listed = onBase(item.accepts);
    if (listed.length === 0 || !URL.canParse(item.resource)) continue;
    const host = new URL(item.resource).host.toLowerCase();
    const calls = Number(item.quality?.l30DaysTotalCalls ?? 0);
    const payers = Number(item.quality?.l30DaysUniquePayers ?? 0);
    // An address with a placeholder cannot be called as listed: used only when there is no other.
    const rank = calls - (/[{}<>]|%7B|\/:[a-z]/i.test(item.resource) ? 1e12 : 0);
    const h = hosts.get(host) ?? { host, calls: 0, payers: 0, endpoints: 0, rank: -Infinity };
    h.calls += calls;
    h.payers = Math.max(h.payers, payers);
    h.endpoints += 1;
    if (rank > h.rank) Object.assign(h, { rank, item, listed });
    hosts.set(host, h);
  }
  return [...hosts.values()].sort((a, b) => b.calls - a.calls);
}

/** The published counts. `answers` maps a host to { live, again: [a, b] | undefined }. */
export function summarise(hosts, answers) {
  const total = hosts.reduce((s, h) => s + h.calls, 0);
  const share = (n) =>
    Math.round((hosts.slice(0, n).reduce((s, h) => s + h.calls, 0) / total) * 1000) / 10;
  const differs = { price: [], wallet: [] };
  let answered = 0;
  for (const h of hosts) {
    const { live, again } = answers.get(h.host) ?? {};
    if (!live?.length) continue;
    answered += 1;
    if (!again || again.some((a) => !a.length)) continue;
    const seen = again.map((a) => matches(a, h.listed));
    if (seen.every((m) => !m.price)) differs.price.push(again[0][0].payTo);
    if (seen.every((m) => !m.wallet)) differs.wallet.push(again[0][0].payTo);
  }
  const perWallet = new Map();
  for (const w of differs.price) perWallet.set(w, (perWallet.get(w) ?? 0) + 1);
  return {
    services: hosts.length,
    endpoints: hosts.reduce((s, h) => s + h.endpoints, 0),
    answered,
    calls30d: total,
    atMostTwoPayers: hosts.filter((h) => h.payers <= 2).length,
    tenPayersOrMore: hosts.filter((h) => h.payers >= 10).length,
    hundredPayersOrMore: hosts.filter((h) => h.payers >= 100).length,
    medianCalls: hosts[Math.floor(hosts.length / 2)]?.calls ?? 0,
    topShare: { one: share(1), ten: share(10), hundred: share(100) },
    priceDiffers: differs.price.length,
    priceDiffersLargestWallet: Math.max(0, ...perWallet.values()),
    walletDiffers: differs.wallet.length,
  };
}

async function readList() {
  const items = [];
  for (let offset = 0; ; offset += 1000) {
    let page;
    for (let i = 0; !page; i++) {
      if (i === 6) throw new Error(`the list did not answer at offset ${String(offset)}`);
      try {
        const r = await fetch(`${LIST}?limit=1000&offset=${String(offset)}`, {
          headers: UA,
          signal: AbortSignal.timeout(90_000),
        });
        if (r.ok) page = await r.json();
      } catch {
        // asked again below
      }
      if (!page) await sleep(4000 * (i + 1));
    }
    items.push(...(page.items ?? []));
    if (!page.items?.length || items.length >= page.pagination.total) return items;
    await sleep(300);
  }
}

async function ask(item, withExample) {
  const input = item.extensions?.bazaar?.info?.input ?? {};
  const method = String(input.method ?? "GET").toUpperCase();
  const url = new URL(item.resource);
  if (withExample) {
    for (const [k, v] of Object.entries(input.queryParams ?? {})) {
      if (!url.searchParams.has(k) && typeof v !== "object") url.searchParams.set(k, String(v));
    }
  }
  const bodyless = method === "GET" || method === "HEAD";
  try {
    const r = await fetch(url, {
      method,
      headers: { ...UA, Accept: "application/json", "Content-Type": "application/json" },
      ...(bodyless ? {} : { body: JSON.stringify(withExample ? (input.body ?? {}) : {}) }),
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    const text = await r.text();
    if (r.status !== 402) return [];
    const header = r.headers.get("payment-required") ?? r.headers.get("x-payment-required");
    const json = header ? Buffer.from(header, "base64").toString("utf8") : text;
    return onBase(JSON.parse(json).accepts);
  } catch {
    return [];
  }
}

async function main() {
  const readAt = new Date().toISOString().slice(0, 10);
  const hosts = byHost(await readList());
  const answers = new Map();
  let next = 0;
  await Promise.all(
    Array.from({ length: 150 }, async () => {
      while (next < hosts.length) {
        const h = hosts[next++];
        const answer = { live: await ask(h.item, false) };
        const m = matches(answer.live, h.listed);
        if (answer.live.length > 0 && (!m.price || !m.wallet)) {
          const first = await ask(h.item, true);
          await sleep(1500);
          answer.again = [first, await ask(h.item, true)];
        }
        answers.set(h.host, answer);
      }
    }),
  );
  const report = { readAt, ...summarise(hosts, answers) };
  writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(report);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
