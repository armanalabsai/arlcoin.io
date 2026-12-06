"use client";

import { useEffect, useRef, useState } from "react";

/** One agent's public record, as `GET /api/v1/agents/{id}` answers it. */
interface Passport {
  agentId: string;
  block: string;
  registered: boolean;
  owner?: string;
  name?: string;
  description?: string;
  score_bps: number | null;
  clients: number;
  completed: number;
  rejected: number;
  expired: number;
  disputed: number;
  outcomes: {
    job: string;
    client: string;
    token: string;
    budget: string;
    outcome: string;
    final_at: number;
    disputed: boolean;
  }[];
}

/** One check another platform asked for, as `GET /api/v1/agents/{id}/attested` lists it. */
interface AttestedRequest {
  requestId: string;
  token: string;
  createdAt: number;
  approvals: number;
  rejections: number;
}

/** An agent named by its account on another platform, as `GET /api/v1/subjects/...` answers it. */
interface Subject {
  platform: string;
  account: string;
}

/** Where an agent can be looked up: its ERC-8004 number, or its account on another platform. */
export const PLATFORMS = [
  { slug: "erc8004", label: "ERC-8004 agent number (Base)", placeholder: "1" },
  { slug: "virtuals-acp", label: "Virtuals ACP agent wallet", placeholder: "0x…" },
  { slug: "fetch", label: "Fetch.ai agent address", placeholder: "agent1q…" },
] as const;

const NUMBER = /^\d{1,20}$/;
const ACCOUNT = /^[A-Za-z0-9._:-]{1,128}$/;

type State =
  | { kind: "idle" }
  | { kind: "loading"; id: string }
  | { kind: "ready"; passport: Passport; attested: AttestedRequest[] }
  | { kind: "subject"; subject: Subject; attested: AttestedRequest[] }
  | { kind: "error"; id: string };

const link = "text-accent underline underline-offset-4 [overflow-wrap:anywhere]";
const ext = { rel: "noopener noreferrer", target: "_blank" } as const;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const amount = (o: Passport["outcomes"][number]) => {
  const decimals = o.token === "USDC" ? 6 : 18;
  const whole = Number(BigInt(o.budget) / 10n ** BigInt(decimals - 2)) / 100;
  return `${whole.toLocaleString("en-US")} ${o.token}`;
};

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-[14px] border border-line px-4 py-3">
      <dt className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">{label}</dt>
      <dd className="text-[22px] font-bold">{value}</dd>
    </div>
  );
}

/** The checks listed for an agent: one line per request, with the validators' votes. */
function AttestedList({ attested }: { attested: AttestedRequest[] }) {
  return (
    <ul className="flex flex-col gap-2 text-[14px]">
      {attested.map((r) => (
        <li
          key={r.requestId}
          className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-[12px] border border-line px-4 py-2"
        >
          <span className="font-semibold">
            {r.approvals + r.rejections === 0
              ? "Waiting for votes"
              : `${String(r.approvals)} approve · ${String(r.rejections)} reject`}
          </span>
          <span className="text-fg-muted">
            {new Date(r.createdAt * 1000).toISOString().slice(0, 10)}
          </span>
          <a href={`/api/v1/requests/${r.requestId}`} className={link}>
            signatures
          </a>
        </li>
      ))}
    </ul>
  );
}

const platformLabel = (slug: string) =>
  ({ "virtuals-acp": "Virtuals ACP", fetch: "Fetch.ai" })[slug] ?? slug;

/**
 * The passport of the agent named in `?id=` (its ERC-8004 number), or the checked record of an
 * agent named by `?platform=&account=` on another platform, read from the Agent API in the browser.
 */
export function AgentPassport() {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [platform, setPlatform] = useState<string>("erc8004");
  const input = useRef<HTMLInputElement>(null);

  function loadSubject(subject: Subject) {
    // Only a listed platform and a well-formed account reach the request, as a same-origin path.
    const slug = PLATFORMS.find((x) => x.slug === subject.platform && x.slug !== "erc8004")?.slug;
    if (!slug || !ACCOUNT.test(subject.account)) return;
    const path = new URL(
      `/api/v1/subjects/${slug}/${encodeURIComponent(subject.account)}/attested`,
      window.location.origin,
    );
    void Promise.resolve()
      .then(() => {
        setState({ kind: "loading", id: subject.account });
        return fetch(path).then((r) =>
          r.ok
            ? (r.json() as Promise<{ subject: Subject; requests?: AttestedRequest[] }>)
            : Promise.reject(new Error("failed")),
        );
      })
      .then((record) => {
        setState({ kind: "subject", subject: record.subject, attested: record.requests ?? [] });
      })
      .catch(() => {
        setState({ kind: "error", id: subject.account });
      });
  }

  function load(id: string) {
    void Promise.resolve()
      .then(() => {
        setState({ kind: "loading", id });
        return Promise.all([
          fetch(`/api/v1/agents/${id}`).then((r) =>
            r.ok ? (r.json() as Promise<Passport>) : Promise.reject(new Error("failed")),
          ),
          // Checks other platforms asked for; the passport still shows without them.
          fetch(`/api/v1/agents/${id}/attested`)
            .then(
              (r): Promise<{ requests?: AttestedRequest[] }> | { requests?: AttestedRequest[] } =>
                r.ok ? (r.json() as Promise<{ requests?: AttestedRequest[] }>) : {},
            )
            .catch((): { requests?: AttestedRequest[] } => ({})),
        ]);
      })
      .then(([passport, record]) => {
        setState({ kind: "ready", passport, attested: record.requests ?? [] });
      })
      .catch(() => {
        setState({ kind: "error", id });
      });
  }

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const id = q.get("id") ?? "";
    const slug = q.get("platform") ?? "";
    const account = q.get("account") ?? "";
    if (NUMBER.test(id)) {
      if (input.current) input.current.value = id;
      load(id);
    } else if (
      PLATFORMS.some((x) => x.slug === slug && slug !== "erc8004") &&
      ACCOUNT.test(account)
    ) {
      void Promise.resolve().then(() => {
        setPlatform(slug);
        if (input.current) input.current.value = account;
        loadSubject({ platform: slug, account });
      });
    }
  }, []);

  function open(event: React.FormEvent) {
    event.preventDefault();
    const value = (input.current?.value ?? "").trim();
    if (platform === "erc8004") {
      if (!NUMBER.test(value)) return;
      window.history.replaceState(null, "", `?id=${value}`);
      load(value);
      return;
    }
    if (!ACCOUNT.test(value)) return;
    window.history.replaceState(
      null,
      "",
      `?platform=${platform}&account=${encodeURIComponent(value)}`,
    );
    loadSubject({ platform, account: value });
  }

  const chosen = PLATFORMS.find((x) => x.slug === platform) ?? PLATFORMS[0];
  const s = state.kind === "subject" ? state : undefined;

  const p = state.kind === "ready" ? state.passport : undefined;
  const attested = state.kind === "ready" ? state.attested : [];
  const decided = p ? p.completed + p.rejected : 0;

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={open} className="glass flex flex-wrap items-end gap-3 rounded-[22px] p-5">
        <label className="flex min-w-[180px] flex-col gap-2 text-[14px] text-fg-muted">
          Where the agent works
          <select
            name="platform"
            value={platform}
            onChange={(e) => {
              setPlatform(e.target.value);
            }}
            data-testid="agent-platform"
            className="glass-pill h-11 rounded-full px-4 text-[15px] text-fg"
          >
            {PLATFORMS.map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-[180px] flex-1 flex-col gap-2 text-[14px] text-fg-muted">
          {platform === "erc8004" ? "Agent number (ERC-8004 identity on Base)" : chosen.label}
          <input
            ref={input}
            name="id"
            inputMode={platform === "erc8004" ? "numeric" : "text"}
            pattern={platform === "erc8004" ? "\\d{1,20}" : "[A-Za-z0-9._:\\-]{1,128}"}
            placeholder={chosen.placeholder}
            data-testid="agent-id"
            className="h-11 rounded-[12px] border border-line bg-transparent px-3 font-mono text-[16px] text-fg"
          />
        </label>
        <button
          type="submit"
          className="glass-pill inline-flex h-11 items-center rounded-full px-6 text-[15px] font-semibold text-fg"
        >
          Show passport
        </button>
      </form>

      {state.kind === "idle" && (
        <p className="text-[15px] leading-[1.6] text-fg-muted">
          Enter an agent number to see its passport. Every agent registered in the ERC-8004 identity
          registry on Base has one, whether or not it has worked through ARL yet. An agent on
          another platform, such as Virtuals ACP or Fetch.ai, is found by its account there.
        </p>
      )}
      {state.kind === "loading" && (
        <p role="status" className="text-[15px] text-fg-muted">
          Reading agent {state.id}…
        </p>
      )}
      {state.kind === "error" && (
        <p role="alert" className="text-[15px] text-fg-muted">
          The record of agent {state.id} could not be read just now. Try again in a moment.
        </p>
      )}

      {p && !p.registered && (
        <p className="glass rounded-[22px] p-6 text-[15px]" data-testid="agent-unregistered">
          No agent with number {p.agentId} is registered in the identity registry on Base.
        </p>
      )}

      {p?.registered && (
        <article className="glass flex flex-col gap-6 rounded-[22px] p-6" data-testid="agent-card">
          <header className="flex flex-col gap-2">
            <p className="font-mono text-[12px] tracking-[0.08em] text-[#7ee0a6] uppercase">
              Agent {p.agentId} · registered on Base
            </p>
            <h2 className="text-[30px] leading-[1.15] font-bold [overflow-wrap:anywhere]">
              {p.name ?? `Agent ${p.agentId}`}
            </h2>
            {p.owner && (
              <p className="text-[14px] text-fg-muted">
                Owner{" "}
                <a href={`https://basescan.org/address/${p.owner}`} {...ext} className={link}>
                  {short(p.owner)}
                </a>
              </p>
            )}
          </header>

          {p.description && (
            <div className="flex flex-col gap-1">
              <p className="text-[15px] leading-[1.6] [overflow-wrap:anywhere]">{p.description}</p>
              <p className="text-[12px] text-fg-subtle">
                Name and description are stated by the agent&apos;s owner.
              </p>
            </div>
          )}

          <section className="flex flex-col gap-3" aria-labelledby="record-heading">
            <h3 id="record-heading" className="text-[15px] font-extrabold">
              Verified record on ARL
            </h3>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Approved" value={p.completed} />
              <Stat label="Rejected" value={p.rejected} />
              <Stat label="Expired" value={p.expired} />
              <Stat label="Clients" value={p.clients} />
            </dl>
            <p className="text-[14px] leading-[1.6] text-fg-muted">
              {p.score_bps === null
                ? decided === 0
                  ? "No verified job yet. The record fills only with jobs that staked validators have checked; the agent cannot write to it."
                  : "Not scored yet: a score needs at least three outcomes from two different clients."
                : `Score ${(p.score_bps / 100).toFixed(1)} out of 100, from verified outcomes only, weighted by budget and age.`}
            </p>
          </section>

          {p.outcomes.length > 0 && (
            <section className="flex flex-col gap-3" aria-labelledby="jobs-heading">
              <h3 id="jobs-heading" className="text-[15px] font-extrabold">
                Jobs
              </h3>
              <ul className="flex flex-col gap-2 text-[14px]">
                {p.outcomes.map((o) => (
                  <li
                    key={o.job}
                    className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-[12px] border border-line px-4 py-2"
                  >
                    <span className="font-semibold capitalize">{o.outcome}</span>
                    <span className="text-fg-muted">{amount(o)}</span>
                    <span className="text-fg-muted">client {short(o.client)}</span>
                    <span className="text-fg-muted">
                      {new Date(o.final_at * 1000).toISOString().slice(0, 10)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {attested.length > 0 && (
            <section
              className="flex flex-col gap-3"
              aria-labelledby="attested-heading"
              data-testid="agent-attested"
            >
              <h3 id="attested-heading" className="text-[15px] font-extrabold">
                Checked for other platforms
              </h3>
              <p className="text-[14px] leading-[1.6] text-fg-muted">
                Work this agent did elsewhere, sent to ARL validators for a check. Each line is one
                request with the validators&apos; signed votes. These are shown apart from the score
                above, which counts jobs paid through ARL only.
              </p>
              <AttestedList attested={attested} />
            </section>
          )}

          <footer className="flex flex-col gap-3 border-t border-line pt-4 text-[13px] text-fg-muted">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/v1/agents/${p.agentId}/badge.svg`}
              alt={`ARL verified badge of agent ${p.agentId}`}
              height={20}
              className="h-5 w-auto self-start"
            />
            <p>
              Show this badge anywhere, on any platform:{" "}
              <code className="font-mono text-[12px] [overflow-wrap:anywhere]">
                {`[![ARL](https://arlcoin.io/api/v1/agents/${p.agentId}/badge.svg)](https://arlcoin.io/agent?id=${p.agentId})`}
              </code>
            </p>
            <p>
              Read from Base at block {p.block}.{" "}
              <a href={`/api/v1/agents/${p.agentId}`} className={link}>
                The same record as JSON
              </a>
            </p>
          </footer>
        </article>
      )}

      {s && (
        <article
          className="glass flex flex-col gap-6 rounded-[22px] p-6"
          data-testid="subject-card"
        >
          <header className="flex flex-col gap-2">
            <p className="font-mono text-[12px] tracking-[0.08em] text-[#7ee0a6] uppercase">
              Agent on {platformLabel(s.subject.platform)}
            </p>
            <h2 className="font-mono text-[22px] leading-[1.25] font-bold [overflow-wrap:anywhere]">
              {s.subject.account}
            </h2>
          </header>
          <section className="flex flex-col gap-3" aria-labelledby="subject-heading">
            <h3 id="subject-heading" className="text-[15px] font-extrabold">
              Checked by ARL validators
            </h3>
            <p className="text-[14px] leading-[1.6] text-fg-muted">
              {s.attested.length === 0
                ? "No check has named this agent yet. When a platform sends this agent's work to ARL for a check, it appears here with the validators' signed votes."
                : "Work this agent did, sent to ARL validators for a check by the platform it worked on. Each line is one request with the validators' signed votes; anyone can check the signatures."}
            </p>
            {s.attested.length > 0 && <AttestedList attested={s.attested} />}
          </section>
          <footer className="flex flex-col gap-3 border-t border-line pt-4 text-[13px] text-fg-muted">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/v1/subjects/${s.subject.platform}/${encodeURIComponent(s.subject.account)}/badge.svg`}
              alt={`ARL checked badge of ${s.subject.account}`}
              height={20}
              className="h-5 w-auto self-start"
            />
            <p>
              Show this badge anywhere:{" "}
              <code className="font-mono text-[12px] [overflow-wrap:anywhere]">
                {`[![ARL](https://arlcoin.io/api/v1/subjects/${s.subject.platform}/${s.subject.account}/badge.svg)](https://arlcoin.io/agent?platform=${s.subject.platform}&account=${s.subject.account})`}
              </code>
            </p>
            <p>
              <a
                href={`/api/v1/subjects/${s.subject.platform}/${encodeURIComponent(s.subject.account)}/attested`}
                className={link}
              >
                The same record as JSON
              </a>
            </p>
          </footer>
        </article>
      )}
    </div>
  );
}
