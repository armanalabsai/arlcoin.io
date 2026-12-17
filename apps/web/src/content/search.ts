// The site search (Ctrl+K): what can be found and how a query is ranked. This module holds what
// can be tested without a browser. The index itself is built from the site's content in
// searchIndex.ts, on the server, so the client only receives the short list of entries.

import { parseQuery, queryParam } from "./explorer.ts";

/** The groups the results are shown in, in this order. */
export const GROUPS = ["Records", "Actions", "Pages", "Use cases", "Integrations", "Docs"] as const;
export type SearchGroup = (typeof GROUPS)[number];

export interface SearchEntry {
  readonly title: string;
  readonly href: string;
  /** One short line under the title. */
  readonly hint: string;
  readonly group: SearchGroup;
  /** Extra words that should find this entry ("refund" finds Order Proof). */
  readonly keywords?: string;
}

/** How many results a query shows at most. */
export const MAX_RESULTS = 12;

const fold = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

const words = (s: string) =>
  fold(s)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Scores one entry for the query words: 0 when a word matches nowhere. A word at the start of the
 * title counts most, then the start of a title word, then the start of a keyword or of the hint.
 */
export function scoreEntry(entry: SearchEntry, terms: readonly string[]): number {
  if (terms.length === 0) return 0;
  const title = fold(entry.title);
  const titleWords = words(entry.title);
  const otherWords = words(`${entry.keywords ?? ""} ${entry.hint}`);
  let score = 0;
  for (const t of terms) {
    if (title.startsWith(t)) score += 12;
    else if (titleWords.some((w) => w.startsWith(t))) score += 8;
    else if (title.includes(t)) score += 5;
    else if (otherWords.some((w) => w.startsWith(t))) score += 3;
    else if (t.length >= 3 && otherWords.some((w) => w.includes(t))) score += 1;
    else return 0;
  }
  // Prefer actions and short titles when the words match equally well.
  if (entry.group === "Actions") score += 2;
  return score - titleWords.length * 0.1;
}

/**
 * The record a query names, if it reads as one: an agent number, a job ("ARL 5", "USDC 3"), a
 * wallet or a check id. Each opens the page that shows it; that page reads the Agent API.
 */
export function recordEntries(raw: string): SearchEntry[] {
  const q = parseQuery(raw);
  switch (q.kind) {
    case "agent":
      return [
        {
          title: `Agent ${q.id}`,
          href: `/agent?id=${q.id}`,
          hint: "Open this agent's passport: score, verified jobs, badge",
          group: "Records",
        },
        {
          title: `Agent ${q.id} in the Trust Explorer`,
          href: `/explorer?q=${encodeURIComponent(queryParam(q))}`,
          hint: "Clients, jobs and validators around this agent",
          group: "Records",
        },
      ];
    case "job":
      return [
        {
          title: `${q.token} job ${q.id}`,
          href: `/explorer?q=${encodeURIComponent(queryParam(q))}`,
          hint: "Open the job: verdict, validators, receipt",
          group: "Records",
        },
      ];
    case "wallet":
      return [
        {
          title: `Wallet ${q.address.slice(0, 6)}…${q.address.slice(-4)}`,
          href: `/explorer?q=${encodeURIComponent(queryParam(q))}`,
          hint: "Jobs and checks of this wallet",
          group: "Records",
        },
      ];
    case "check":
      return [
        {
          title: `Check ${q.id.slice(0, 10)}…`,
          href: `/verify?id=${q.id}`,
          hint: "Open the signed proof of this check",
          group: "Records",
        },
      ];
    case "none":
      return [];
  }
}

/** The entries shown before anything is typed: the actions, in their own order. */
export function startEntries(index: readonly SearchEntry[]): SearchEntry[] {
  return index.filter((e) => e.group === "Actions");
}

/** Results for a query: records first, then the best matches, at most MAX_RESULTS. */
export function search(index: readonly SearchEntry[], raw: string): SearchEntry[] {
  const query = raw.trim();
  if (!query) return startEntries(index);
  const records = recordEntries(query);
  const terms = words(query);
  const seen = new Set<string>();
  const ranked = index
    .map((entry, i) => ({ entry, i, score: scoreEntry(entry, terms) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((r) => r.entry)
    .filter((e) => (seen.has(e.href) ? false : (seen.add(e.href), true)));
  return [...records, ...ranked].slice(0, MAX_RESULTS);
}
