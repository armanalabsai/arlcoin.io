// Builds apps/web/src/content/base-sellers.json: the most used x402 services on Base, each
// checked live and looked up on ARL.
//
// 1. Reads every service from Agentic.Market (https://api.agentic.market/v1/services) and keeps
//    those that settle on Base, ordered by paid calls in the last 30 days.
// 2. Sends one unpaid request to each service's first endpoint and reads the x402 payment
//    requirement it answers with (HTTP 402): payTo, network and asset. Nothing is paid.
// 3. Looks each payTo up on ARL (https://arlcoin.io/api/v1/agents/by-wallet/<address>) and,
//    for a wallet with an agent, reads its verified score.
//
//   node scripts/base-seller-index.mjs [count=300]

/* global fetch, AbortSignal */
import { Buffer } from "node:buffer";
import console from "node:console";
import { writeFileSync } from "node:fs";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { URL } from "node:url";

const COUNT = Number(process.argv[2] ?? 300);
const UA = { "User-Agent": "arl-trust-index/1.0 (+https://arlcoin.io/sellers)" };
const OUT = new URL("../apps/web/src/content/base-sellers.json", import.meta.url);
const BASE = new Set(["eip155:8453", "base"]);

async function getJson(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60_000) });
      if (r.ok) return await r.json();
    } catch {
      // retry below
    }
    await sleep(2000 * (i + 1));
  }
  throw new Error(`failed: ${url}`);
}

async function allServices() {
  const out = [];
  for (let offset = 0; ; offset += 100) {
    const d = await getJson(`https://api.agentic.market/v1/services?limit=100&offset=${offset}`);
    const page = d.services ?? [];
    out.push(...page);
    if (page.length < 100 || offset > 20_000) return out;
  }
}

const usage = (s) =>
  (s.endpoints ?? []).reduce(
    (a, e) => {
      const q = e.quality ?? {};
      return {
        calls: a.calls + Number(q.l30DaysTotalCalls ?? 0),
        payers: Math.max(a.payers, Number(q.l30DaysUniquePayers ?? 0)),
      };
    },
    { calls: 0, payers: 0 },
  );

function requirement(headers, body) {
  for (const [k, v] of headers) {
    if (k === "payment-required" || k === "x-payment-required") {
      try {
        return JSON.parse(Buffer.from(v, "base64").toString("utf8"));
      } catch {
        // fall through to the body
      }
    }
  }
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

async function probe(s) {
  const e = (s.endpoints ?? [])[0];
  if (!e?.url) return null;
  const method = (e.method ?? "GET").toUpperCase();
  try {
    const r = await fetch(e.url, {
      method,
      headers: { ...UA, "Content-Type": "application/json", Accept: "application/json" },
      ...(method === "GET" ? {} : { body: "{}" }),
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
    const text = (await r.text()).slice(0, 200_000);
    if (r.status !== 402) return null;
    const req = requirement(r.headers, text);
    const accepts = Array.isArray(req?.accepts) ? req.accepts : [];
    const onBase = accepts.find((a) => BASE.has(String(a?.network)));
    if (!onBase || !/^0x[0-9a-fA-F]{40}$/.test(String(onBase.payTo))) return null;
    return { payTo: onBase.payTo, asset: onBase.asset ?? null };
  } catch {
    return null;
  }
}

async function arlRecord(payTo) {
  try {
    const d = await getJson(`https://arlcoin.io/api/v1/agents/by-wallet/${payTo}`, 2);
    let best = null;
    for (const a of d.agents ?? []) {
      const s = await getJson(`https://arlcoin.io/api/v1/agents/${a.agentId}/score`, 2);
      if (typeof s.score_bps === "number" && (best === null || s.score_bps > best.scoreBps)) {
        best = { agentId: String(a.agentId), scoreBps: s.score_bps };
      }
    }
    return (
      best ?? (d.agents?.length ? { agentId: String(d.agents[0].agentId), scoreBps: null } : null)
    );
  } catch {
    return null;
  }
}

async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

// Agentic.Market can list one domain more than once; keep its busiest entry.
const byDomain = new Map();
for (const s of (await allServices()).filter((x) => (x.networks ?? []).includes("Base"))) {
  const entry = { s, ...usage(s) };
  const key = String(s.domain ?? "").toLowerCase();
  const prev = byDomain.get(key);
  if (!prev || entry.calls > prev.calls) byDomain.set(key, entry);
}
const services = [...byDomain.values()].sort((a, b) => b.calls - a.calls).slice(0, COUNT);

const probes = await pool(services, 12, ({ s }) => probe(s));
const wallets = [...new Set(probes.filter(Boolean).map((p) => p.payTo.toLowerCase()))];
const records = new Map(
  (await pool(wallets, 6, async (w) => [w, await arlRecord(w)])).map(([w, r]) => [w, r]),
);

const sellers = services.map(({ s, calls, payers }, i) => {
  const p = probes[i];
  return {
    name: s.name || s.serviceName || s.domain,
    domain: s.domain,
    category: s.category || null,
    calls30d: calls,
    payers30d: payers,
    live: p !== null,
    payTo: p?.payTo ?? null,
    arl: p ? (records.get(p.payTo.toLowerCase()) ?? null) : null,
  };
});

const index = {
  version: "arl-base-sellers/1",
  checkedAt: new Date().toISOString().slice(0, 10),
  source: "https://agentic.market",
  sellers,
};
writeFileSync(OUT, `${JSON.stringify(index, null, 2)}\n`);
console.log(
  `${sellers.length} sellers, ${sellers.filter((s) => s.live).length} live on Base, ${sellers.filter((s) => s.arl).length} with an ARL record`,
);
