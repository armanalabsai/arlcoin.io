"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { scoreText, type GraphAgent } from "@/content/agents.ts";
import {
  formatAmount,
  graphLayout,
  networkTotals,
  parseQuery,
  queryParam,
  type ExplorerQuery,
  type GraphEdge,
  type ValidatorEntry,
} from "@/content/explorer.ts";

interface Network {
  block: string;
  agents: GraphAgent[];
  edges: GraphEdge[];
  validators: ValidatorEntry[];
  checks: { requestId: string; createdAt: number; signatures: number; token: string }[];
}

type Load<T> = { kind: "loading" } | { kind: "ready"; data: T } | { kind: "error" };

const link = "text-accent underline underline-offset-4 [overflow-wrap:anywhere]";
const ext = { rel: "noopener noreferrer", target: "_blank" } as const;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const day = (unix: number) =>
  new Date(unix * 1000).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }) + " UTC";
const scan = (kind: "address" | "tx", value: string) => (
  <a href={`https://basescan.org/${kind}/${value}`} {...ext} className={`${link} font-mono`}>
    {short(value)}
  </a>
);

const json = <T,>(path: string): Promise<T> =>
  fetch(path).then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(new Error(path))));

async function loadNetwork(): Promise<Network> {
  const [graph, vals, reqs] = await Promise.all([
    json<{ block: string; agents: GraphAgent[]; edges: GraphEdge[] }>("/api/v1/graph"),
    json<{ validators: ValidatorEntry[] }>("/api/v1/validators"),
    json<{ requests: Network["checks"] }>("/api/v1/requests?limit=10").catch(() => ({
      requests: [],
    })),
  ]);
  return {
    block: graph.block,
    agents: graph.agents,
    edges: graph.edges,
    validators: vals.validators,
    checks: reqs.requests.slice(0, 10),
  };
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-[14px] border border-line px-4 py-3">
      <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">{label}</dt>
      <dd className="text-[20px] font-bold [overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

function Panel({
  title,
  children,
  testId,
}: {
  title: string;
  children: React.ReactNode;
  testId: string;
}) {
  return (
    <section className="glass flex flex-col gap-4 rounded-[22px] p-6" data-testid={testId}>
      <h2 className="text-[20px] font-bold">{title}</h2>
      {children}
    </section>
  );
}

const amounts = (paid: Readonly<Record<string, bigint | string>>) => {
  const parts = Object.entries(paid)
    .filter(([, v]) => BigInt(v) > 0n)
    .map(([token, v]) => `${formatAmount(BigInt(v), token)} ${token}`);
  return parts.length > 0 ? parts.join(" + ") : "0";
};

/* ---------- search results ---------- */

interface AgentPassport {
  registered: boolean;
  owner?: string;
  name?: string;
  description?: string;
  completed: number;
  rejected: number;
  expired: number;
  clients: number;
  score_bps?: number | null;
}

interface Job {
  jobId: string;
  token: string;
  status: string;
  client: string;
  provider: string;
  budget: string;
  verified?: boolean;
  config?: { providerAgentId?: string; threshold?: number };
}

interface AuditEntry {
  step: string;
  at: number;
  transaction: string;
  actor?: string;
}

interface Check {
  requestId: string;
  status: string;
  meaning?: string;
  approvals?: string[];
}

type Found =
  | { kind: "agent"; id: string; passport: AgentPassport }
  | { kind: "job"; job: Job; audit: AuditEntry[] }
  | { kind: "wallet"; address: string; agents: string[] }
  | { kind: "check"; check: Check };

async function find(q: ExplorerQuery): Promise<Found> {
  switch (q.kind) {
    case "agent":
      return { kind: "agent", id: q.id, passport: await json(`/api/v1/agents/${q.id}`) };
    case "job": {
      const base = `/api/v1/jobs/${q.token}/${q.id}`;
      const [job, audit] = await Promise.all([
        json<Job>(base),
        json<{ entries: AuditEntry[] }>(`${base}/audit`).catch(() => ({ entries: [] })),
      ]);
      return { kind: "job", job, audit: audit.entries };
    }
    case "wallet": {
      const r = await json<{ agents: (string | { agentId: string })[] }>(
        `/api/v1/agents/by-wallet/${q.address}`,
      );
      const agents = r.agents.map((a) => (typeof a === "string" ? a : a.agentId));
      return { kind: "wallet", address: q.address, agents };
    }
    case "check":
      return { kind: "check", check: await json(`/api/v1/verifications/${q.id}`) };
    case "none":
      throw new Error("nothing to look up");
  }
}

function Result({ found, network }: { found: Found; network?: Network }) {
  if (found.kind === "agent") {
    const p = found.passport;
    if (!p.registered) {
      return <p className="text-[15px]">Agent {found.id} is not registered in ERC-8004.</p>;
    }
    const record = network?.agents.find((a) => a.agentId === found.id);
    return (
      <div className="flex flex-col gap-4">
        <p className="font-mono text-[13px] font-semibold text-accent">ERC-8004 agent {found.id}</p>
        <h3 className="text-[22px] font-bold [overflow-wrap:anywhere]">
          {p.name ?? `Agent ${found.id}`}
        </h3>
        {p.description ? <p className="text-[14px] text-fg-muted">{p.description}</p> : null}
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Trust score" value={scoreText(record)} />
          <Stat label="Paid jobs" value={p.completed} />
          <Stat label="Rejected" value={p.rejected} />
          <Stat label="Clients" value={p.clients} />
        </dl>
        <p className="text-[14px] text-fg-muted">
          {p.owner ? <>Owner {scan("address", p.owner)}. </> : null}
          <Link href={`/agent?id=${found.id}`} prefetch={false} className={link}>
            Full passport
          </Link>
          {" · "}
          <a href={`/api/v1/agents/${found.id}/score`} {...ext} className={link}>
            Score as JSON
          </a>
        </p>
      </div>
    );
  }
  if (found.kind === "job") {
    const j = found.job;
    return (
      <div className="flex flex-col gap-4">
        <p className="font-mono text-[13px] font-semibold text-accent">
          {j.token} job {j.jobId}
        </p>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Status" value={j.status} />
          <Stat label="Budget" value={`${formatAmount(j.budget, j.token)} ${j.token}`} />
          <Stat label="Client" value={scan("address", j.client)} />
          <Stat
            label="Agent"
            value={
              j.config?.providerAgentId ? (
                <Link
                  href={`/explorer?q=${j.config.providerAgentId}`}
                  prefetch={false}
                  className={link}
                >
                  {j.config.providerAgentId}
                </Link>
              ) : (
                scan("address", j.provider)
              )
            }
          />
        </dl>
        {found.audit.length > 0 ? (
          <ol className="flex flex-col gap-2" data-testid="explorer-audit">
            {found.audit.map((e) => (
              <li
                key={`${e.transaction}-${e.step}`}
                className="flex flex-col gap-1 border-l-2 border-line pl-4 text-[14px]"
              >
                <span>{e.step}</span>
                <span className="text-[12px] text-fg-muted">
                  {day(e.at)} · {scan("tx", e.transaction)}
                </span>
              </li>
            ))}
          </ol>
        ) : null}
        <p className="text-[14px] text-fg-muted">
          <a href={`/api/v1/jobs/${j.token}/${j.jobId}/audit.csv`} {...ext} className={link}>
            Audit trail as CSV
          </a>
          {" · "}
          <a href={`/api/v1/jobs/${j.token}/${j.jobId}/receipt`} {...ext} className={link}>
            Receipt
          </a>
        </p>
      </div>
    );
  }
  if (found.kind === "wallet") {
    const asClient = network?.edges.filter(
      (e) => e.client.toLowerCase() === found.address.toLowerCase(),
    );
    return (
      <div className="flex flex-col gap-3 text-[15px]">
        <p>Wallet {scan("address", found.address)}</p>
        <p>
          Agents it stands behind:{" "}
          {found.agents.length === 0
            ? "none with a verified ARL job."
            : found.agents.map((id, i) => (
                <span key={id}>
                  {i > 0 ? ", " : ""}
                  <Link href={`/explorer?q=${id}`} prefetch={false} className={link}>
                    {id}
                  </Link>
                </span>
              ))}
        </p>
        {asClient && asClient.length > 0 ? (
          <p>
            As a client:{" "}
            {asClient
              .map(
                (e) =>
                  `${String(e.completed)} paid job${e.completed === 1 ? "" : "s"} with agent ${e.agentId} (${amounts(e.paid)})`,
              )
              .join("; ")}
            .
          </p>
        ) : null}
      </div>
    );
  }
  const c = found.check;
  return (
    <div className="flex flex-col gap-3 text-[15px]">
      <p className="font-mono text-[13px] font-semibold text-accent">Check {short(c.requestId)}</p>
      <p>
        Outcome: <strong>{c.status}</strong>
        {c.approvals ? ` · approved by ${String(c.approvals.length)} validators` : ""}
      </p>
      {c.meaning ? <p className="text-[14px] text-fg-muted">{c.meaning}</p> : null}
      <Link href={`/verify?id=${c.requestId}`} prefetch={false} className={link}>
        Open the proof page
      </Link>
    </div>
  );
}

/* ---------- the explorer ---------- */

type ResultState = Load<Found> | { kind: "idle" } | { kind: "invalid" };

/** Reads the search box, puts the query in the address bar when `push`, and looks it up. */
function runLookup(raw: string, push: boolean, set: (s: ResultState) => void) {
  const q = parseQuery(raw);
  if (q.kind === "none") {
    set(raw.trim() ? { kind: "invalid" } : { kind: "idle" });
    return;
  }
  if (push) window.history.replaceState(null, "", `?q=${encodeURIComponent(queryParam(q))}`);
  set({ kind: "loading" });
  find(q).then(
    (data) => set({ kind: "ready", data }),
    () => set({ kind: "error" }),
  );
}

/**
 * The trust explorer, read in the browser from the Agent API: a search box for an agent, a job, a
 * wallet or a check, the network's totals, the trust graph drawn from verified work, the staked
 * validators and the latest checks.
 */
export function TrustExplorer() {
  const [network, setNetwork] = useState<Load<Network>>({ kind: "loading" });
  const [input, setInput] = useState("");
  const [result, setResult] = useState<ResultState>({ kind: "idle" });

  const lookUp = (raw: string, push: boolean) => {
    runLookup(raw, push, setResult);
  };

  useEffect(() => {
    let alive = true;
    loadNetwork().then(
      (data) => {
        if (alive) setNetwork({ kind: "ready", data });
      },
      () => {
        if (alive) setNetwork({ kind: "error" });
      },
    );
    const first = new URLSearchParams(window.location.search).get("q") ?? "";
    if (first) {
      void Promise.resolve().then(() => {
        setInput(first);
        runLookup(first, false, setResult);
      });
    }
    return () => {
      alive = false;
    };
  }, []);

  const net = network.kind === "ready" ? network.data : undefined;
  return (
    <div className="flex flex-col gap-8">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(ev) => {
          ev.preventDefault();
          lookUp(input, true);
        }}
      >
        <label className="flex min-w-[240px] flex-1 flex-col gap-1 text-[13px] text-fg-muted">
          Agent number, job (ARL 5), wallet or check id
          <input
            type="search"
            value={input}
            onChange={(ev) => setInput(ev.target.value)}
            placeholder="1221687 · ARL 5 · 0x…"
            className="glass-pill h-11 rounded-full px-4 font-mono text-[15px] text-fg"
            data-testid="explorer-search"
          />
        </label>
        <button
          type="submit"
          className="glass-pill h-11 rounded-full px-5 text-[14px] font-semibold text-fg"
        >
          Look up
        </button>
      </form>

      {result.kind === "idle" ? null : (
        <Panel title="Result" testId="explorer-result">
          {result.kind === "loading" ? (
            <p role="status" className="text-fg-muted">
              Reading from Base…
            </p>
          ) : result.kind === "invalid" ? (
            <p className="text-fg-muted">
              Type an agent number, a job such as ARL 5, a wallet address or a check id.
            </p>
          ) : result.kind === "error" ? (
            <p role="alert" className="text-fg-muted">
              Nothing was found for that, or the API did not answer. Check the number and try again.
            </p>
          ) : (
            <Result found={result.data} network={net} />
          )}
        </Panel>
      )}

      {network.kind === "loading" ? (
        <p role="status" className="text-[15px] text-fg-muted">
          Reading the network from Base…
        </p>
      ) : network.kind === "error" || !net ? (
        <p role="alert" className="text-[15px] text-fg-muted">
          The network could not be read just now. Try again in a moment.
        </p>
      ) : (
        <NetworkView
          net={net}
          onPick={(q) => {
            setInput(q);
            lookUp(q, true);
          }}
        />
      )}
    </div>
  );
}

function NetworkView({ net, onPick }: { net: Network; onPick: (q: string) => void }) {
  const t = networkTotals(net.agents, net.edges, net.validators);
  const layout = graphLayout(net.edges);
  return (
    <>
      <Panel title="The network" testId="explorer-totals">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Agents with a record" value={t.agents} />
          <Stat label="Clients" value={t.clients} />
          <Stat label="Verified jobs ended" value={t.jobs} />
          <Stat label="Paid to agents" value={amounts(t.paid)} />
          <Stat label="Staked validators" value={t.validators} />
          <Stat label="Validator stake" value={amounts(t.staked)} />
          <Stat label="Disputes" value={t.disputed} />
          <Stat label="Slashes" value={t.slashes} />
        </dl>
        <p className="text-[13px] text-fg-muted">
          Read at Base block {net.block}.{" "}
          <a href="/api/v1/graph" {...ext} className={link}>
            Trust graph as JSON
          </a>
        </p>
      </Panel>

      <Panel title="Trust graph" testId="explorer-graph">
        <p className="text-[14px] text-fg-muted">
          Clients on the left, agents on the right. A line is verified work between them; it is
          thicker for more jobs and red when a job was rejected, not delivered or disputed. Select a
          point to look it up.
        </p>
        {layout.lines.length === 0 ? (
          <p className="text-[15px]">No verified job has ended yet.</p>
        ) : (
          <svg
            viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
            className="w-full"
            role="img"
            aria-label={`Trust graph: ${String(t.clients)} clients and ${String(t.agents)} agents`}
          >
            {layout.lines.map((l) => (
              <line
                key={`${l.from.id}-${l.to.id}`}
                x1={l.from.x}
                y1={l.from.y}
                x2={l.to.x}
                y2={l.to.y}
                strokeWidth={l.width}
                strokeLinecap="round"
                className={l.troubled ? "stroke-red-400/70" : "stroke-accent/60"}
              >
                <title>{`${String(l.jobs)} job${l.jobs === 1 ? "" : "s"}`}</title>
              </line>
            ))}
            {layout.nodes.map((n) => (
              <g
                key={`${n.side}-${n.id}`}
                role="button"
                tabIndex={0}
                className="cursor-pointer"
                onClick={() => onPick(n.id)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") onPick(n.id);
                }}
              >
                <circle cx={n.x} cy={n.y} r={9} className="fill-current text-fg" />
                <text
                  x={n.side === "client" ? n.x - 16 : n.x + 16}
                  y={n.y + 4}
                  textAnchor={n.side === "client" ? "end" : "start"}
                  className="fill-current font-mono text-[12px] text-fg-muted"
                >
                  {n.side === "client" ? short(n.id) : `agent ${n.id}`}
                </text>
              </g>
            ))}
          </svg>
        )}
      </Panel>

      <Panel title="Validators" testId="explorer-validators">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[14px]">
            <thead className="text-[12px] text-fg-muted">
              <tr>
                <th className="py-2 pr-4 font-semibold">Validator</th>
                <th className="py-2 pr-4 font-semibold">Stake</th>
                <th className="py-2 pr-4 font-semibold">Jobs</th>
                <th className="py-2 pr-4 font-semibold">Approved</th>
                <th className="py-2 pr-4 font-semibold">Rejected</th>
                <th className="py-2 font-semibold">Slashed</th>
              </tr>
            </thead>
            <tbody>
              {net.validators.map((v) => (
                <tr key={`${v.evaluator}-${v.validator}`} className="border-t border-line">
                  <td className="py-2 pr-4">{scan("address", v.validator)}</td>
                  <td className="py-2 pr-4">{`${formatAmount(v.stake, v.token)} ${v.token}`}</td>
                  <td className="py-2 pr-4">{v.accepted}</td>
                  <td className="py-2 pr-4">{v.approved}</td>
                  <td className="py-2 pr-4">{v.rejected}</td>
                  <td className="py-2">{v.slashes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[13px] text-fg-muted">
          <Link href="/validator" prefetch={false} className={link}>
            Run a validator
          </Link>
        </p>
      </Panel>

      {net.checks.length > 0 ? (
        <Panel title="Latest checks" testId="explorer-checks">
          <ul className="flex flex-col gap-2 text-[14px]">
            {net.checks.map((c) => (
              <li key={c.requestId} className="flex flex-wrap gap-x-3">
                <Link
                  href={`/verify?id=${c.requestId}`}
                  prefetch={false}
                  className={`${link} font-mono`}
                >
                  {short(c.requestId)}
                </Link>
                <span className="text-fg-muted">
                  {day(c.createdAt)} · {c.signatures} validator signature
                  {c.signatures === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </>
  );
}
