// The validators' share of fee income (owner, 17 Dec 2026; 20% since 21 Dec 2026): 20% of what ARL earns from fees each
// calendar month (UTC) goes to the validators who checked work that month, in proportion to the
// days each one worked, and is paid out once a month. Each share is paid in the currency the
// income came in (owner, 21 Dec 2026): the part from fees paid in USDC is paid in USDC, the part
// from fees paid in ARL is paid in ARL, at the ARL/USDC pool price.
//
//   GET /api/v1/validators/rewards?month=2026-12
//
// Income counted: paid record checks (paid in USDC, or in ARL counted at their USDC value), records
// billed to invoice accounts and paid verification requests (both paid in USDC).
//
// A day worked (security report 2026-12-27) is a day (UTC) on which the validator posted at least
// one verdict that matches what the request's signers decided: more of them approved than
// rejected, or the other way round. Opening a request is free, so the number of verdicts says how
// many requests were open, not how much work was done: a day counts once however many verdicts
// were signed on it, and a verdict against the others, or on a request left undecided, counts for
// nothing. Every verdict is from a signer with at least 100 ARL of stake on the evaluator when it
// was posted. The number of verdicts stays in the report for reference.
// Addresses in `exclude` (the team's own validators) take no share; their part goes to the others.
// The report is public, so every validator can check its share before the payout.

import type { Address } from "viem";

import { usdPerArl } from "./arlPrice.ts";
import type { D1Like } from "./queue.ts";

export const VALIDATOR_SHARE_PERCENT = 20n;
export const REWARDS_PATH = /^\/api\/v1\/validators\/rewards\/?$/;

/** What the report reads for one month, between `from` (inclusive) and `to` (exclusive). */
export interface RewardSources {
  /** The paid record checks paid in USDC, in USDC base units. */
  paidChecksUsdc(from: number, to: number): Promise<bigint>;
  /** The USDC value of the paid record checks paid in ARL. */
  paidChecksArl(from: number, to: number): Promise<bigint>;
  /** Records billed to invoice accounts in `month` (YYYY-MM). */
  invoicedRecords(month: string): Promise<number>;
  /** Verification requests opened with a paid fee. */
  paidRequests(from: number, to: number): Promise<number>;
  /**
   * Per signer (lower case): the verdict signatures stored (`count`) and the days worked (`days`),
   * the days on which at least one of them matched what the request's signers decided.
   */
  signatures(from: number, to: number): Promise<{ signer: string; count: number; days: number }[]>;
}

export interface RewardOptions {
  /** USDC base units an invoiced record is billed at (one cent: 10000). */
  usdcPerRecord: bigint;
  /** USDC base units of one paid verification request; 0 when the fee is off. */
  requestFeeUsdc: bigint;
  /** The team's validators: they take no share. Lower case. */
  exclude: ReadonlySet<string>;
  /** The pool tick for the ARL amounts; omitted, the report gives USDC values only. */
  tick?: number;
}

export interface ValidatorShare {
  validator: Address;
  /** Days worked: what the share is in proportion to. */
  days: number;
  /** Verdicts signed, for reference. */
  verdicts: number;
  /** Paid in USDC: the share of the income that came in USDC. */
  usdc: string;
  /** The USDC value of the share of the income that came in ARL. */
  arlValueUsdc: string;
  /** Paid in ARL: that share at the pool price. */
  arl?: string;
}

export interface MonthRewards {
  month: string;
  sharePercent: number;
  /** All income, in USDC value. */
  incomeUsdc: string;
  /** Income paid in USDC. */
  incomePaidInUsdc: string;
  /** The USDC value of the income paid in ARL. */
  incomePaidInArlUsdc: string;
  /** The validators' 20%, in USDC value. */
  poolUsdc: string;
  usdPerArl?: number;
  /** Days worked by the validators that take a share, added up. */
  days: number;
  /** Their verdicts, for reference. */
  verdicts: number;
  validators: ValidatorShare[];
}

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** The month's bounds in unix seconds, or undefined when `month` is not YYYY-MM. */
export function monthBounds(month: string): { from: number; to: number } | undefined {
  const m = MONTH.exec(month);
  if (!m) return undefined;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return { from: Date.UTC(y, mo - 1, 1) / 1000, to: Date.UTC(y, mo, 1) / 1000 };
}

/** Six decimals as text: 1234567 -> "1.234567". */
const units = (v: bigint, decimals: number): string => {
  const s = v.toString().padStart(decimals + 1, "0");
  return `${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
};

export async function monthRewards(
  month: string,
  sources: RewardSources,
  o: RewardOptions,
): Promise<MonthRewards> {
  const b = monthBounds(month);
  if (!b) throw new RangeError("month must be YYYY-MM");
  const [checks, checksArl, invoiced, requests, sigs] = await Promise.all([
    sources.paidChecksUsdc(b.from, b.to),
    sources.paidChecksArl(b.from, b.to),
    sources.invoicedRecords(month),
    sources.paidRequests(b.from, b.to),
    sources.signatures(b.from, b.to),
  ]);
  const inUsdc = checks + BigInt(invoiced) * o.usdcPerRecord + BigInt(requests) * o.requestFeeUsdc;
  const inArl = checksArl;
  const poolUsdcPart = (inUsdc * VALIDATOR_SHARE_PERCENT) / 100n;
  const poolArlPart = (inArl * VALIDATOR_SHARE_PERCENT) / 100n;
  const counted = sigs.filter((s) => s.days > 0 && !o.exclude.has(s.signer.toLowerCase()));
  const total = counted.reduce((n, s) => n + s.days, 0);
  // Shares are rounded down; what rounding leaves stays in the Treasury.
  const validators = counted
    .sort((a, b) => b.days - a.days || a.signer.localeCompare(b.signer))
    .map((s) => {
      const part = (pool: bigint) => (total === 0 ? 0n : (pool * BigInt(s.days)) / BigInt(total));
      const usdc = part(poolUsdcPart);
      const arlValue = part(poolArlPart);
      const share: ValidatorShare = {
        validator: s.signer.toLowerCase() as Address,
        days: s.days,
        verdicts: s.count,
        usdc: units(usdc, 6),
        arlValueUsdc: units(arlValue, 6),
      };
      if (o.tick !== undefined) {
        // ARL base units worth `arlValue` at the pool price, rounded down.
        share.arl = units(BigInt(Math.floor(Number(arlValue) * Math.pow(1.0001, o.tick))), 18);
      }
      return share;
    });
  return {
    month,
    sharePercent: Number(VALIDATOR_SHARE_PERCENT),
    incomeUsdc: units(inUsdc + inArl, 6),
    incomePaidInUsdc: units(inUsdc, 6),
    incomePaidInArlUsdc: units(inArl, 6),
    poolUsdc: units(poolUsdcPart + poolArlPart, 6),
    ...(o.tick !== undefined ? { usdPerArl: Number(usdPerArl(o.tick).toFixed(6)) } : {}),
    days: total,
    verdicts: counted.reduce((n, s) => n + s.count, 0),
    validators,
  };
}

export function d1RewardSources(db: D1Like): RewardSources {
  const num = async (sql: string, ...args: unknown[]) => {
    const row = (await db
      .prepare(sql)
      .bind(...args)
      .first()) as { n: number | null } | null;
    return row?.n ?? 0;
  };
  return {
    paidChecksUsdc: async (from, to) =>
      BigInt(
        await num(
          "SELECT SUM(value_usdc) AS n FROM paid_checks WHERE paid_at >= ? AND paid_at < ? AND token IS NOT 'ARL'",
          from,
          to,
        ),
      ),
    paidChecksArl: async (from, to) =>
      BigInt(
        await num(
          "SELECT SUM(value_usdc) AS n FROM paid_checks WHERE paid_at >= ? AND paid_at < ? AND token = 'ARL'",
          from,
          to,
        ),
      ),
    invoicedRecords: (month) =>
      num("SELECT SUM(billable) AS n FROM check_usage WHERE month = ?", month),
    paidRequests: (from, to) =>
      num(
        "SELECT COUNT(*) AS n FROM requests WHERE payment_tx IS NOT NULL AND created_at >= ? AND created_at < ?",
        from,
        to,
      ),
    async signatures(from, to) {
      // A request's outcome is what more of its signers said; a verdict's day is its UTC day.
      const { results } = await db
        .prepare(
          `WITH votes AS (
             SELECT request_id, signer, posted_at,
                    CASE WHEN json_extract(verdict, '$.verdict.approve') THEN 1 ELSE 0 END AS yes
             FROM signatures
           ),
           outcome AS (
             SELECT request_id, SUM(yes) AS approvals, COUNT(*) - SUM(yes) AS rejections
             FROM votes GROUP BY request_id
           )
           SELECT v.signer AS signer,
                  COUNT(*) AS count,
                  COUNT(DISTINCT CASE
                    WHEN (o.approvals > o.rejections AND v.yes = 1)
                      OR (o.rejections > o.approvals AND v.yes = 0)
                    THEN v.posted_at / 86400 END) AS days
           FROM votes v JOIN outcome o ON o.request_id = v.request_id
           WHERE v.posted_at >= ? AND v.posted_at < ?
           GROUP BY v.signer`,
        )
        .bind(from, to)
        .all();
      return results as { signer: string; count: number; days: number }[];
    },
  };
}

/** The team's validator addresses from a comma-separated Pages variable, lower case. */
export function teamValidatorsFromEnv(value: unknown): Set<string> {
  if (typeof value !== "string") return new Set();
  return new Set(
    value
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^0x[0-9a-f]{40}$/.test(s)),
  );
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "cache-control": "public, max-age=300",
    },
  });

/** GET /api/v1/validators/rewards?month=YYYY-MM (default: the current month, UTC). */
export async function handleValidatorRewards(
  request: Request,
  sources: RewardSources,
  o: Omit<RewardOptions, "tick"> & { tick?: () => Promise<number> },
  now = Date.now(),
): Promise<Response> {
  if (request.method !== "GET") return reply(405, { error: "use GET" });
  const month =
    new URL(request.url).searchParams.get("month") ?? new Date(now).toISOString().slice(0, 7);
  if (!monthBounds(month)) return reply(400, { error: "month must be YYYY-MM" });
  const tick = o.tick ? await o.tick().catch(() => undefined) : undefined;
  const options: RewardOptions = {
    usdcPerRecord: o.usdcPerRecord,
    requestFeeUsdc: o.requestFeeUsdc,
    exclude: o.exclude,
    ...(tick !== undefined ? { tick } : {}),
  };
  try {
    return reply(200, await monthRewards(month, sources, options));
  } catch {
    // The tables are not there yet (migrations 0009 and 0010) or the database is unreachable.
    return reply(503, { error: "the report is not available right now" });
  }
}
