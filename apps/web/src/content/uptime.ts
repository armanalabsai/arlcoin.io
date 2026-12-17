// The uptime history: one entry per run of the Uptime workflow (.github/workflows/uptime.yml),
// appended by scripts/uptime-record.mjs and published as the asset uptime-log.json of the
// `uptime-log` release. GitHub starts scheduled runs less often than the ten minutes asked for,
// so the share below is the share of runs that passed, not a measurement of every minute.

export interface UptimeEntry {
  /** When the run checked, ISO 8601 UTC. */
  t: string;
  /** Every check of the run passed. */
  ok: boolean;
}

export interface UptimeWindow {
  days: number;
  runs: number;
  passed: number;
  /** passed / runs in percent with two decimals, or null when there was no run. */
  share: number | null;
}

export interface UptimeSummary {
  /** The first recorded run, or null when the log is empty. */
  since: string | null;
  last: UptimeEntry | null;
  lastFailure: string | null;
  windows: UptimeWindow[];
}

const DAY_MS = 86_400_000;
/** The log keeps a little more than the longest window it is read for. */
export const KEEP_DAYS = 100;

export function isEntry(value: unknown): value is UptimeEntry {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.t === "string" && !Number.isNaN(Date.parse(v.t)) && typeof v.ok === "boolean";
}

/** The log with one more run, in time order, without runs older than KEEP_DAYS. */
export function appendRun(log: unknown, entry: UptimeEntry, keepDays = KEEP_DAYS): UptimeEntry[] {
  const now = Date.parse(entry.t);
  const kept = (Array.isArray(log) ? log : []).filter(isEntry);
  return [...kept, entry]
    .filter((e) => now - Date.parse(e.t) <= keepDays * DAY_MS)
    .sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
}

export function summarize(log: unknown, nowMs: number, windows = [7, 30, 90]): UptimeSummary {
  const entries = (Array.isArray(log) ? log : [])
    .filter(isEntry)
    .sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const failures = entries.filter((e) => !e.ok);
  return {
    since: entries[0]?.t ?? null,
    last: entries.at(-1) ?? null,
    lastFailure: failures.at(-1)?.t ?? null,
    windows: windows.map((days) => {
      const inWindow = entries.filter((e) => nowMs - Date.parse(e.t) <= days * DAY_MS);
      const passed = inWindow.filter((e) => e.ok).length;
      return {
        days,
        runs: inWindow.length,
        passed,
        share: inWindow.length ? Math.floor((passed / inWindow.length) * 10_000) / 100 : null,
      };
    }),
  };
}
