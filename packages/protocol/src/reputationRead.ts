// arl-reputation/1 read path (spec/arl-reputation/v0.1.1, "Read path"): turns what the chain
// recorded into the outcomes `reputationScore` takes. Pure: the caller reads the logs and jobs.
//
// Completed and rejected outcomes come only from the feedback the deployed verified evaluators
// wrote to the ERC-8004 ReputationRegistry (tag "arl-verified", value 100 or 0). Each record is
// joined to its job through the evaluator's Finalized event emitted in the same transaction (the
// evaluator writes the feedback while it settles), and that event must carry the same vote hash.
// A vote hash alone is not unique: two jobs with the same committee votes share one, and one
// transaction can settle several of them (anyone may call `finalize` from a batching contract).
// Inside a settlement the evaluator emits Finalized first and writes the feedback after it, so
// a record belongs to the closest Finalized event before it in the transaction's logs. Expired
// outcomes are jobs the agent took (CommitteeApproved with the agent bound) that were refunded
// after their deadline without a committee failure. Anything that does not join is left out and
// reported, never guessed.
//
// A record the registry refused at settlement and `retryFeedback` wrote later sits in a
// transaction with no Finalized event for its job. It joins through the FeedbackRetried event the
// evaluator emits right after that write, which names the job (security report 2026-12-21). A
// settled job falls back to its escrow status unless a record of its own settlement or of its own
// retry exists, so a retry read without FeedbackRetried logs still keeps the outcome.

import type { Outcome } from "./reputation.ts";

export const FEEDBACK_TAG = "arl-verified";

type Address = `0x${string}`;
type Hex = `0x${string}`;

/** A NewFeedback event of the ReputationRegistry. */
export interface FeedbackRecord {
  /** The evaluator that wrote it (the event's clientAddress). */
  evaluator: Address;
  agentId: bigint;
  value: bigint;
  valueDecimals: number;
  tag1: string;
  feedbackHash: Hex;
  /** Unix seconds of the block. */
  timestamp: number;
  /** Transaction that wrote it; joins the record to the Finalized event of the same settlement. */
  tx?: Hex;
  /** Position of the event in its block; orders it against Finalized events of one transaction. */
  logIndex?: number;
  revoked?: boolean;
}

/** Events of one verified evaluator, for the jobs that matter. */
export interface EvaluatorLogs {
  evaluator: Address;
  /** The ARLJobs escrow this evaluator settles. */
  escrow: Address;
  token: Outcome["token"];
  configured: { jobId: bigint; providerAgentId: bigint }[];
  committeeApproved: bigint[];
  /** Jobs whose agent could not be bound at approval (FeedbackFailed before any vote). */
  unbound: bigint[];
  /** `timestamp` (Unix seconds of the block) is needed only for a settlement without feedback. */
  finalized: { jobId: bigint; voteHash: Hex; tx?: Hex; logIndex?: number; timestamp?: number }[];
  /** FeedbackRetried events: the job whose refused outcome a later transaction wrote. */
  retried?: { jobId: bigint; tx?: Hex; logIndex?: number }[];
  disputed: bigint[];
  failed: bigint[];
}

export interface JobRecord {
  escrow: Address;
  jobId: bigint;
  client: Address;
  budget: bigint;
  /** ARLJobs status name. */
  status: string;
  /** Unix seconds of the JobExpired event, when the job was refunded after its deadline. */
  expiredAt?: number;
  /**
   * The provider handed the work in with the whole vote window and both challenge windows left
   * before the deadline (the evaluator's own test for a committee that missed its time). An
   * expiry after that is not the provider's missed deadline.
   */
  handedInOnTime?: boolean;
}

export interface ReadResult {
  outcomes: Outcome[];
  /** Records that could not be joined, with the reason. */
  skipped: { what: string; reason: string }[];
}

const key = (escrow: string, jobId: bigint) => `${escrow.toLowerCase()}:${jobId.toString()}`;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function outcomesFromChain(
  agentId: bigint,
  feedback: readonly FeedbackRecord[],
  evaluators: readonly EvaluatorLogs[],
  jobs: readonly JobRecord[],
): ReadResult {
  const jobByKey = new Map(jobs.map((j) => [key(j.escrow, j.jobId), j]));
  const outcomes: Outcome[] = [];
  const skipped: ReadResult["skipped"] = [];
  const counted = new Set<string>();

  for (const f of feedback) {
    const what = `feedback ${f.feedbackHash} from ${f.evaluator}`;
    if (f.agentId !== agentId || f.tag1 !== FEEDBACK_TAG || f.revoked) continue;
    const ev = evaluators.find((e) => same(e.evaluator, f.evaluator));
    if (!ev) continue; // only the deployed evaluators are allowed clients
    if (f.valueDecimals !== 0 || (f.value !== 100n && f.value !== 0n)) {
      skipped.push({ what, reason: "value is not 100 or 0" });
      continue;
    }
    // Same transaction first: the settlement that wrote this feedback. Without transaction hashes
    // the vote hash is the only link, and a hash shared by several jobs cannot be resolved.
    let fin = ev.finalized.filter(
      (x) =>
        same(x.voteHash, f.feedbackHash) &&
        (f.tx === undefined || x.tx === undefined || same(x.tx, f.tx)),
    );
    // Several settlements with this vote hash in one transaction: the record belongs to the
    // closest Finalized event before it. Without log positions it stays unresolved.
    const at = f.logIndex;
    if (new Set(fin.map((x) => x.jobId)).size > 1 && at !== undefined) {
      const positioned = fin.every((x) => x.logIndex !== undefined);
      const before = fin.filter((x) => x.logIndex !== undefined && x.logIndex < at);
      const closest = before.reduce<(typeof fin)[number] | undefined>(
        (best, x) => (best === undefined || (x.logIndex ?? 0) > (best.logIndex ?? 0) ? x : best),
        undefined,
      );
      if (positioned && closest) fin = [closest];
    }
    // A retried write: FeedbackRetried follows it in the same transaction and names the job, whose
    // settlement carried this vote hash. When both kinds of event could own the record, the one
    // nearest to it does (Finalized just before a settlement write, FeedbackRetried just after a
    // retry write).
    if (f.tx !== undefined) {
      const tx = f.tx;
      const hashOf = (jobId: bigint) => ev.finalized.find((x) => x.jobId === jobId)?.voteHash;
      const rt = (ev.retried ?? []).filter((r) => {
        const vh = hashOf(r.jobId);
        return r.tx !== undefined && same(r.tx, tx) && vh !== undefined && same(vh, f.feedbackHash);
      });
      const positioned =
        at !== undefined &&
        rt.every((r) => r.logIndex !== undefined) &&
        fin.every((x) => x.tx === undefined || x.logIndex !== undefined);
      if (rt.length > 0 && positioned) {
        const gap = (n: number) => Math.abs(n - at);
        const retryAfter = rt
          .filter((r) => (r.logIndex as number) > at)
          .sort((a, b) => (a.logIndex as number) - (b.logIndex as number))[0];
        const finBefore = fin
          .filter((x) => x.logIndex !== undefined && x.logIndex < at)
          .sort((a, b) => (b.logIndex as number) - (a.logIndex as number))[0];
        if (
          retryAfter &&
          (!finBefore || gap(retryAfter.logIndex as number) < gap(finBefore.logIndex as number))
        ) {
          fin = [{ jobId: retryAfter.jobId, voteHash: f.feedbackHash }];
        }
      } else if (rt.length > 0) {
        fin = [...fin, ...rt.map((r) => ({ jobId: r.jobId, voteHash: f.feedbackHash }))];
      }
    }
    const jobIds = [...new Set(fin.map((x) => x.jobId))];
    if (jobIds.length !== 1) {
      skipped.push({
        what,
        reason: `${String(jobIds.length)} finalized jobs carry this vote hash`,
      });
      continue;
    }
    const jobId = jobIds[0] as bigint;
    const conf = ev.configured.find((c) => c.jobId === jobId);
    if (!conf || conf.providerAgentId !== agentId) {
      skipped.push({ what, reason: `job ${jobId.toString()} is not configured for this agent` });
      continue;
    }
    const job = jobByKey.get(key(ev.escrow, jobId));
    if (!job) {
      skipped.push({ what, reason: `job ${jobId.toString()} was not read` });
      continue;
    }
    const k = key(ev.escrow, jobId);
    if (counted.has(k)) {
      skipped.push({ what, reason: `job ${jobId.toString()} already counted` });
      continue;
    }
    counted.add(k);
    outcomes.push({
      job: `${ev.escrow}:${jobId.toString()}`,
      client: job.client,
      token: ev.token,
      budget: job.budget.toString(),
      outcome: f.value === 100n ? "completed" : "rejected",
      final_at: f.timestamp,
      disputed: ev.disputed.includes(jobId),
    });
  }

  // The evaluator reads a providerAgentId of 0 as "no agent": it binds nothing and never writes
  // feedback for it. A job configured with 0 therefore names no agent, and its escrow status says
  // nothing about the registry's agent 0 (security report 2026-12-26).
  if (agentId === 0n) {
    const without = evaluators.reduce(
      (n, ev) => n + ev.configured.filter((c) => c.providerAgentId === 0n).length,
      0,
    );
    if (without > 0) {
      skipped.push({
        what: `${String(without)} jobs configured with agent id 0`,
        reason: "configured without an agent: the evaluator reads id 0 as no agent",
      });
    }
  }

  for (const ev of evaluators) {
    for (const c of ev.configured) {
      if (agentId === 0n || c.providerAgentId !== agentId) continue;
      const k = key(ev.escrow, c.jobId);
      if (counted.has(k)) continue;
      if (!ev.committeeApproved.includes(c.jobId) || ev.unbound.includes(c.jobId)) continue;
      if (ev.failed.includes(c.jobId)) continue; // the committee did not decide: excluded
      const job = jobByKey.get(k);
      if (!job) continue;
      // Settled by the evaluator but without a feedback record: the registry refused the write
      // (security report 2026-12-14, H-03: the agent's owner approved the evaluator to keep a
      // rejection off its record). The escrow's status is the outcome.
      // Only a record of this job's own settlement or own retry counts as recorded: another job's
      // record with the same vote hash, or a retried record read without its FeedbackRetried
      // event, must not switch the fallback off.
      const settled = ev.finalized.find((x) => x.jobId === c.jobId);
      const ownTx = (tx: Hex | undefined) =>
        settled !== undefined &&
        (tx === undefined ||
          settled.tx === undefined ||
          same(tx, settled.tx) ||
          (ev.retried ?? []).some(
            (r) => r.jobId === c.jobId && r.tx !== undefined && same(r.tx, tx),
          ));
      const recorded =
        settled !== undefined &&
        feedback.some(
          (f) =>
            f.agentId === agentId &&
            same(f.evaluator, ev.evaluator) &&
            same(f.feedbackHash, settled.voteHash) &&
            ownTx(f.tx),
        );
      if (settled && !recorded && (job.status === "Completed" || job.status === "Rejected")) {
        if (settled.timestamp === undefined) {
          skipped.push({
            what: `job ${c.jobId.toString()}`,
            reason: "settled without feedback and without a Finalized time",
          });
          continue;
        }
        counted.add(k);
        outcomes.push({
          job: `${ev.escrow}:${c.jobId.toString()}`,
          client: job.client,
          token: ev.token,
          budget: job.budget.toString(),
          outcome: job.status === "Completed" ? "completed" : "rejected",
          final_at: settled.timestamp,
          disputed: ev.disputed.includes(c.jobId),
        });
        continue;
      }
      if (job.status !== "Expired") continue;
      if (job.handedInOnTime === true) {
        skipped.push({
          what: `job ${c.jobId.toString()}`,
          reason: "expired after the work was handed in on time: not the provider's deadline",
        });
        continue;
      }
      if (job.expiredAt === undefined) {
        skipped.push({
          what: `job ${c.jobId.toString()}`,
          reason: "expired without a JobExpired time",
        });
        continue;
      }
      counted.add(k);
      outcomes.push({
        job: `${ev.escrow}:${c.jobId.toString()}`,
        client: job.client,
        token: ev.token,
        budget: job.budget.toString(),
        outcome: "expired",
        final_at: job.expiredAt,
        disputed: ev.disputed.includes(c.jobId),
      });
    }
  }

  outcomes.sort((a, b) => a.final_at - b.final_at || a.job.localeCompare(b.job));
  return { outcomes, skipped };
}
