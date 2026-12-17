"use client";

import { useEffect, useState } from "react";

import type { UptimeSummary } from "@/content/uptime.ts";

const card = "glass flex flex-col gap-4 rounded-[22px] p-6";
const link = "text-accent underline underline-offset-4 [overflow-wrap:anywhere]";
const day = (iso: string) => iso.slice(0, 10);

/**
 * The share of Uptime workflow runs that passed over the last 7, 30 and 90 days, as
 * arlcoin.io/api/uptime reports it from the published log. Shown under the live checks so a
 * reader sees the record, not only this minute.
 */
export function UptimeHistory() {
  const [summary, setSummary] = useState<UptimeSummary | null | undefined>(undefined);

  useEffect(() => {
    let stopped = false;
    fetch("/api/uptime")
      .then((r) => (r.ok ? (r.json() as Promise<UptimeSummary>) : null))
      .catch(() => null)
      .then((s) => {
        if (!stopped) setSummary(s);
      });
    return () => {
      stopped = true;
    };
  }, []);

  return (
    <section className={card} aria-labelledby="status-history" data-testid="status-history">
      <h2 id="status-history" className="text-[15px] font-extrabold">
        Uptime record
      </h2>
      {summary === undefined ? (
        <p className="text-[14px] text-fg-muted">Reading the log…</p>
      ) : !summary || !summary.since ? (
        <p className="text-[14px] text-fg-muted">No run is recorded yet.</p>
      ) : (
        <>
          <ul className="grid gap-2 sm:grid-cols-3">
            {summary.windows.map((w) => (
              <li
                key={w.days}
                className="flex flex-col gap-1 rounded-[12px] border border-line px-4 py-3 text-[14px]"
              >
                <span className="font-semibold">Last {String(w.days)} days</span>
                <span className="text-fg-muted">
                  {w.share === null
                    ? "no run"
                    : `${w.share.toFixed(2)} % (${String(w.passed)} of ${String(w.runs)} runs)`}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-[13px] text-fg-subtle">
            Recorded since {day(summary.since)}.{" "}
            {summary.lastFailure
              ? `Last failed run: ${day(summary.lastFailure)}.`
              : "No run has failed."}{" "}
            Each run checks the website, the app, the Agent API, the agent card and Base Mainnet; a
            run passes only if every check passes. The log is public:{" "}
            <a href="/api/uptime" className={link}>
              /api/uptime
            </a>
            .
          </p>
        </>
      )}
    </section>
  );
}
