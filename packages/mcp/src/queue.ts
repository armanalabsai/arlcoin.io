// Verification request queue (arl-attestation/1): a platform posts a request once, staked ARL
// validators pick it up, re-run the task and post their signed verdicts back, and the platform
// reads them and decides with /api/v1/verdicts/check (or checkVerdict in the SDKs). ARL holds no
// money here either; the queue only carries requests and signatures.
//
//   POST /api/v1/requests                       body: { requestId, spec, deliverable, token? }
//   GET  /api/v1/requests                       open requests, newest first (for validators)
//   GET  /api/v1/requests/{requestId}           the request and every signature posted for it
//   POST /api/v1/requests/{requestId}/signatures body: one signed verdict
//   GET  /api/v1/agents/{agentId}/attested       the requests that named this agent, with their votes
//   GET  /api/v1/subjects/{platform}/{account}/attested
//                                               the same, for an agent named by its account on
//                                               another platform (no ERC-8004 id needed)
//   GET  /api/v1/subjects/{platform}/{account}/badge.svg
//                                               that record as an SVG badge for a page or README
//
// A request may name the agent that did the work (`agentId`, its ERC-8004 id). The agent's
// attested record lists those requests and the signed votes on each. It is kept apart from the
// arl-reputation/1 score, which counts on-chain outcomes only: a request is opened by anyone, so
// what it says about an agent is shown as a claim with its signatures, never folded into the score.
// An agent that has no ERC-8004 id is named by `subject`: the platform it works on and its account
// there (a Virtuals ACP wallet, a Fetch.ai agent address, ...). It is the requester's word, shown
// the same way, as a claim with its signatures.
//
// A signature is stored only when it is well formed, signed by the address it names, for the
// request's id and deliverable, on Base Mainnet and for the evaluator of the request's token,
// names the hash of the request's own spec (which must be a valid arl-reexec/1 spec), and is
// dated within the request's life. Whether its signer has enough stake is decided when the
// verdict is checked, at the block read then. A request is open for 7 days; one signature per
// signer is kept, the newest by its `issuedAt`: an older one sent again does not replace it.
//
// Fee (optional, off unless configured): opening a request then costs a fixed amount in USDC or
// ARL, paid by a plain ERC-20 transfer to the fee recipient on Base Mainnet. The platform sends the
// transfer's transaction hash as `paymentTx`; it is accepted once, when the transaction succeeded
// and holds a transfer of at least the fee to the recipient. Without it the queue answers 402 with
// the fee terms. ARL still never holds the platform's payments to its agents.

import type { Address, Hex } from "viem";

import {
  AttestationError,
  BASE_MAINNET_TASK_DEPLOYMENTS,
  checkPostQuantum,
  checkSignature,
  parseSignedVerdict,
} from "../../protocol/src/index.ts";
import { SpecError, parseSpec, specHash } from "../../verifier/src/spec.ts";
import { badgeSvg } from "./http.ts";
import { CLAIM_HOW, paymentClaimMessage, signedBySender, X402_UNSETTLED } from "./paymentClaim.ts";
import { toJson } from "./server.ts";

export const QUEUE_PATH =
  /^\/api\/v1\/(?:requests(?:\/(0x[0-9a-fA-F]{64})(\/signatures)?)?|agents\/([0-9]{1,78})\/attested|subjects\/([a-z0-9][a-z0-9-]{0,31})\/([A-Za-z0-9._:-]{1,128})\/(attested|badge\.svg))$/;

/** How long a request stays open. */
export const REQUEST_TTL_SECONDS = 7 * 24 * 3600;
/** Open requests the queue holds at once; a new one is refused beyond it. */
export const MAX_OPEN_REQUESTS = 500;
/** Signatures kept per request. */
export const MAX_SIGNATURES = 64;
/**
 * Stake a signer must hold on the evaluator for its signature to be stored (100 ARL, the queue's
 * documented default). Without it, 64 signers that stake nothing could fill a request and keep
 * the staked validators out (security report 2026-12-05). Whether a signature counts is still
 * decided when the verdict is checked.
 */
export const MIN_POSTING_STAKE = 100n * 10n ** 18n;
/** Largest request body, in bytes (the spec travels in it). */
export const MAX_QUEUE_BODY = 32 * 1024;
/**
 * How far a verdict's `issuedAt` may lie before the request was opened, or ahead of the queue's
 * clock: the allowance for a validator's clock that runs a little off.
 */
export const VERDICT_CLOCK_SKEW_SECONDS = 300;

export type QueueToken = "ARL" | "USDC";

/** The fee for opening a request, in base units of each accepted token. */
export interface QueueFee {
  recipient: Address;
  /** USDC base units (6 decimals); 0 or absent: USDC not accepted. */
  usdc?: bigint;
  /** ARL base units (18 decimals); 0 or absent: ARL not accepted. */
  arl?: bigint;
}

/** One ERC-20 transfer read from a successful transaction. */
export interface Transfer {
  token: Address;
  /** The wallet the tokens left: the one that may claim the transfer as a fee payment. */
  from: Address;
  to: Address;
  amount: bigint;
}

/** Reads the ERC-20 transfers of a transaction; [] when it failed or does not exist. */
export type TransferReader = (tx: Hex) => Promise<Transfer[]>;

/** The ARL a signer has staked on an evaluator, at the latest block. */
export type StakeReader = (evaluator: Address, signer: Address) => Promise<bigint>;

export interface QueueOptions {
  now?: number;
  fee?: QueueFee;
  readTransfers?: TransferReader;
  /** When set, a signature is stored only from a signer holding MIN_POSTING_STAKE. */
  readStake?: StakeReader;
  /**
   * The operator of each signer, in the same order (packages/mcp/src/operators.ts). When set, a
   * request's view says how many distinct operators approved it. It changes no verdict.
   */
  operatorOf?: (signers: Address[]) => Promise<string[]>;
}

export interface QueuedRequest {
  requestId: Hex;
  /** The arl-task/1 re-execution spec, as the platform sent it. */
  spec: unknown;
  deliverable: Hex;
  token: QueueToken;
  /** The ERC-8004 id of the agent that did the work, when the platform names it (decimal). */
  agentId?: string;
  /** The agent's account on another platform, when the platform names it that way. */
  subject?: Subject;
  /** What the requester says wrote the work ("chatgpt", "claude", ...): its own word, unchecked. */
  assistant?: string;
  createdAt: number;
  expiresAt: number;
}

/** An agent named by its account on a platform, when it has no ERC-8004 id. */
export interface Subject {
  /** The platform, as a short lowercase slug: "virtuals-acp", "fetch", "base", ... */
  platform: string;
  /** The agent's account there; an 0x address is kept lowercase. */
  account: string;
}

export const SUBJECT_PLATFORM = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const SUBJECT_ACCOUNT = /^[A-Za-z0-9._:-]{1,128}$/;

/** The subject in its stored form, or undefined when it is not one. */
export function normalizeSubject(platform: unknown, account: unknown): Subject | undefined {
  if (typeof platform !== "string" || typeof account !== "string") return undefined;
  const p = platform.trim().toLowerCase();
  let a = account.trim();
  if (!SUBJECT_PLATFORM.test(p) || !SUBJECT_ACCOUNT.test(a)) return undefined;
  if (/^0x[0-9a-fA-F]{40}$/.test(a)) a = a.toLowerCase();
  return { platform: p, account: a };
}

/** A requester's label for what wrote the work: short, lowercase, no markup. */
export const ASSISTANT_LABEL = /^[a-z0-9][a-z0-9 ._-]{0,39}$/;

export interface StoredSignature {
  signer: Address;
  /** The signed verdict as posted (arl-attestation/1 JSON). */
  verdict: unknown;
  postedAt: number;
}

/** Where the queue keeps its rows: a D1 database in production, memory in tests. */
export interface QueueStore {
  countOpen(now: number): Promise<number>;
  insertRequest(r: QueuedRequest, paymentTx?: Hex): Promise<boolean>;
  paymentUsed(tx: Hex): Promise<boolean>;
  getRequest(requestId: Hex): Promise<QueuedRequest | undefined>;
  listOpen(now: number, limit: number): Promise<(QueuedRequest & { signatures: number })[]>;
  /**
   * Writes a signer's verdict. Answers false when the stored one was kept: it was issued later,
   * or at the same time with a post-quantum signature the new one lacks.
   */
  putSignature(requestId: Hex, s: StoredSignature): Promise<boolean>;
  countSignatures(requestId: Hex): Promise<number>;
  hasSignature(requestId: Hex, signer: Address): Promise<boolean>;
  listSignatures(requestId: Hex): Promise<StoredSignature[]>;
  /** Requests that named this agent, newest first, with their signatures. */
  listByAgent(
    agentId: string,
    limit: number,
  ): Promise<(QueuedRequest & { sigs: StoredSignature[] })[]>;
  /** Requests that named this subject, newest first, with their signatures. */
  listBySubject(
    subject: Subject,
    limit: number,
  ): Promise<(QueuedRequest & { sigs: StoredSignature[] })[]>;
}

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

const reply = (status: number, body: unknown) =>
  new Response(`${toJson(body)}\n`, { status, headers: HEADERS });

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_QUEUE_BODY) {
    throw new QueueError(413, `the body is larger than ${String(MAX_QUEUE_BODY)} bytes`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new QueueError(400, "the body is not JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new QueueError(400, "the body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

/** The fee terms of a 402, with the text to sign once a payment is named. */
type FeeTerms = ReturnType<typeof feeTerms> & { sign?: string };

class QueueError extends Error {
  readonly status: number;
  readonly fee: FeeTerms | undefined;
  constructor(status: number, message: string, fee?: FeeTerms) {
    super(message);
    this.status = status;
    this.fee = fee;
  }
}

const view = (r: QueuedRequest) => ({
  requestId: r.requestId,
  spec: r.spec,
  deliverable: r.deliverable,
  token: r.token,
  ...(r.agentId !== undefined ? { agentId: r.agentId } : {}),
  ...(r.subject !== undefined ? { subject: r.subject } : {}),
  ...(r.assistant !== undefined ? { assistant: r.assistant } : {}),
  evaluator: BASE_MAINNET_TASK_DEPLOYMENTS[r.token].evaluator,
  chainId: 8453,
  createdAt: r.createdAt,
  expiresAt: r.expiresAt,
});

/** The fee terms as sent in a 402 answer. */
export function feeTerms(fee: QueueFee) {
  const accepts: { token: QueueToken; address: Address; amount: string }[] = [];
  if (fee.usdc) {
    accepts.push({
      token: "USDC",
      address: BASE_MAINNET_TASK_DEPLOYMENTS.USDC.token,
      amount: fee.usdc.toString(),
    });
  }
  if (fee.arl) {
    accepts.push({
      token: "ARL",
      address: BASE_MAINNET_TASK_DEPLOYMENTS.ARL.token,
      amount: fee.arl.toString(),
    });
  }
  return {
    chainId: 8453,
    recipient: fee.recipient,
    accepts,
    how: "transfer one of these amounts to the recipient on Base, then send the transaction hash as paymentTx and, as paymentSig, the sending wallet's signature (personal_sign) of the text `ARL fee payment <that hash in lower case>`",
  };
}

/** Answers a /api/v1/requests route. A number for `options` is the time (unix seconds). */
export async function handleQueue(
  request: Request,
  store: QueueStore,
  options: QueueOptions | number = {},
): Promise<Response> {
  const o = typeof options === "number" ? { now: options } : options;
  const now = o.now ?? Math.floor(Date.now() / 1000);
  const m = QUEUE_PATH.exec(new URL(request.url).pathname);
  if (!m) return reply(404, { error: "not found" });
  const requestId = m[1]?.toLowerCase() as Hex | undefined;
  const signatures = m[2] !== undefined;
  const agentId = m[3];
  try {
    if (agentId !== undefined) {
      if (request.method !== "GET") return reply(405, { error: "use GET" });
      const id = agentId.replace(/^0+(?=\d)/, "");
      return reply(200, {
        agentId: id,
        ...attestedRecord(await store.listByAgent(id, 50), "agent"),
      });
    }
    if (m[4] !== undefined) {
      if (request.method !== "GET") return reply(405, { error: "use GET" });
      const subject = normalizeSubject(m[4], m[5]);
      if (!subject) return reply(404, { error: "not found" });
      if (m[6] === "badge.svg") return subjectBadge(await store.listBySubject(subject, 50));
      return reply(200, {
        subject,
        ...attestedRecord(await store.listBySubject(subject, 50), "subject"),
      });
    }
    if (!requestId) {
      if (request.method === "GET") {
        const open = await store.listOpen(now, 50);
        return reply(200, {
          requests: open.map((r) => ({ ...view(r), signatures: r.signatures })),
        });
      }
      if (request.method === "POST") return await openRequest(request, store, now, o);
      return reply(405, { error: "use GET or POST" });
    }
    if (!signatures) {
      if (request.method !== "GET") return reply(405, { error: "use GET" });
      const r = await store.getRequest(requestId);
      if (!r) return reply(404, { error: "no such request" });
      const sigs = await store.listSignatures(requestId);
      const approving = sigs.filter((s) => voteOf(s).approve).map((s) => s.signer);
      const operators =
        o.operatorOf && approving.length > 0 ? await o.operatorOf(approving) : undefined;
      return reply(200, {
        ...view(r),
        open: r.expiresAt > now,
        signatures: sigs.map((s) => s.verdict),
        ...(o.operatorOf ? { distinctOperators: new Set(operators ?? []).size } : {}),
        check:
          "POST /api/v1/verdicts/check with these signatures, the requestId, your specHash and the deliverable",
      });
    }
    if (request.method !== "POST") return reply(405, { error: "use POST" });
    return await addSignature(request, store, requestId, now, o);
  } catch (e) {
    if (e instanceof QueueError) {
      return reply(e.status, { error: e.message, ...(e.fee ? { fee: e.fee } : {}) });
    }
    throw e;
  }
}

/** What a subject's badge says: requests the validators voted on, and how many they approved. */
export function subjectBadgeText(requests: { approvals: number; rejections: number }[]): string {
  const voted = requests.filter((r) => r.approvals + r.rejections > 0);
  if (voted.length === 0) return "no checks yet";
  const approved = voted.filter((r) => r.approvals > r.rejections).length;
  return `${String(voted.length)} ${voted.length === 1 ? "check" : "checks"}, ${String(approved)} approved`;
}

function subjectBadge(rows: (QueuedRequest & { sigs: StoredSignature[] })[]): Response {
  const { requests } = attestedRecord(rows, "subject");
  const text = subjectBadgeText(requests);
  const color = requests.some((r) => r.approvals + r.rejections > 0) ? "#15803d" : "#6b7280";
  return new Response(badgeSvg(text, color, "ARL checked"), {
    status: 200,
    headers: {
      "content-type": "image/svg+xml; charset=utf-8",
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff",
      "cache-control": "public, max-age=300",
    },
  });
}

/** One vote as the attested record shows it: who signed, which way, when. */
export function voteOf(s: StoredSignature) {
  const v = s.verdict as { verdict?: { approve?: unknown; issuedAt?: unknown } };
  return {
    signer: s.signer,
    approve: v.verdict?.approve === true,
    issuedAt: typeof v.verdict?.issuedAt === "string" ? v.verdict.issuedAt : undefined,
  };
}

function attestedRecord(rows: (QueuedRequest & { sigs: StoredSignature[] })[], who: string) {
  const requests = rows.map((r) => {
    const votes = r.sigs.map(voteOf);
    return {
      requestId: r.requestId,
      deliverable: r.deliverable,
      token: r.token,
      evaluator: BASE_MAINNET_TASK_DEPLOYMENTS[r.token].evaluator,
      createdAt: r.createdAt,
      approvals: votes.filter((v) => v.approve).length,
      rejections: votes.filter((v) => !v.approve).length,
      votes,
    };
  });
  return {
    version: "arl-attestation/1",
    requests,
    note: `Claims a platform made about this ${who}, with the validators' signed votes. Not part of the arl-reputation/1 score. Check a request's signatures with POST /api/v1/verdicts/check (stake at the block read).`,
  };
}

async function checkPayment(
  b: Record<string, unknown>,
  store: QueueStore,
  fee: QueueFee,
  read: TransferReader | undefined,
): Promise<Hex> {
  const tx = b.paymentTx;
  if (tx === undefined) throw new QueueError(402, "a fee is due", feeTerms(fee));
  if (typeof tx !== "string" || !BYTES32.test(tx)) {
    throw new QueueError(400, "paymentTx must be a transaction hash (0x + 64 characters)");
  }
  const hash = tx.toLowerCase() as Hex;
  if (await store.paymentUsed(hash)) throw new QueueError(409, "this payment was already used");
  if (!read) throw new QueueError(503, "payments cannot be checked right now");
  const transfers = await read(hash);
  const to = fee.recipient.toLowerCase();
  const usdc = BASE_MAINNET_TASK_DEPLOYMENTS.USDC.token.toLowerCase();
  const arl = BASE_MAINNET_TASK_DEPLOYMENTS.ARL.token.toLowerCase();
  const paying = transfers.filter((t) => {
    if (t.to.toLowerCase() !== to) return false;
    const token = t.token.toLowerCase();
    if (token === usdc && fee.usdc) return t.amount >= fee.usdc;
    if (token === arl && fee.arl) return t.amount >= fee.arl;
    return false;
  });
  if (paying.length === 0)
    throw new QueueError(402, "the transaction does not pay the fee", feeTerms(fee));
  // The hash is public: only the wallet that sent the transfer may spend it (paymentClaim.ts).
  for (const t of paying) if (await signedBySender(hash, t.from, b.paymentSig)) return hash;
  throw new QueueError(402, "sign for the payment with the sending wallet", {
    ...feeTerms(fee),
    sign: paymentClaimMessage(hash),
    how: CLAIM_HOW,
  });
}

async function openRequest(
  request: Request,
  store: QueueStore,
  now: number,
  o: QueueOptions,
): Promise<Response> {
  const b = await readBody(request);
  const requestId = b.requestId;
  const deliverable = b.deliverable;
  if (typeof requestId !== "string" || !BYTES32.test(requestId)) {
    throw new QueueError(400, "requestId must be 32 bytes of hex (0x + 64 characters)");
  }
  if (typeof deliverable !== "string" || !BYTES32.test(deliverable)) {
    throw new QueueError(400, "deliverable must be 32 bytes of hex (0x + 64 characters)");
  }
  const token = b.token ?? "ARL";
  if (token !== "ARL" && token !== "USDC") throw new QueueError(400, "token must be ARL or USDC");
  const agentRaw = b.agentId;
  if (
    agentRaw !== undefined &&
    !(typeof agentRaw === "string" && /^[0-9]{1,78}$/.test(agentRaw)) &&
    !(typeof agentRaw === "number" && Number.isSafeInteger(agentRaw) && agentRaw >= 0)
  ) {
    throw new QueueError(400, "agentId must be the agent's ERC-8004 id as a decimal string");
  }
  const agentId = agentRaw === undefined ? undefined : String(agentRaw).replace(/^0+(?=\d)/, "");
  const subjectRaw = b.subject;
  let subject: Subject | undefined;
  if (subjectRaw !== undefined) {
    if (typeof subjectRaw === "object" && subjectRaw !== null && !Array.isArray(subjectRaw)) {
      const sr = subjectRaw as Record<string, unknown>;
      subject = normalizeSubject(sr.platform, sr.account);
    }
    if (!subject) {
      throw new QueueError(
        400,
        "subject must be { platform, account }: platform a short lowercase slug, account up to 128 letters, digits, dot, colon, dash or underscore",
      );
    }
  }
  const assistantRaw = b.assistant;
  const assistant =
    typeof assistantRaw === "string" ? assistantRaw.trim().toLowerCase() : undefined;
  if (assistantRaw !== undefined && !(assistant !== undefined && ASSISTANT_LABEL.test(assistant))) {
    throw new QueueError(
      400,
      "assistant must be a short label (letters, digits, space, dot, dash; at most 40 characters)",
    );
  }
  const spec = b.spec;
  if (typeof spec !== "object" || spec === null || Array.isArray(spec)) {
    throw new QueueError(400, "spec must be the arl-task/1 re-execution spec object");
  }
  if ((await store.countOpen(now)) >= MAX_OPEN_REQUESTS) {
    throw new QueueError(503, "the queue is full, ask again later");
  }
  if (await store.getRequest(requestId.toLowerCase() as Hex)) {
    throw new QueueError(409, "a request with this requestId exists; pick a new requestId");
  }
  const paymentTx = o.fee ? await checkPayment(b, store, o.fee, o.readTransfers) : undefined;
  const r: QueuedRequest = {
    requestId: requestId.toLowerCase() as Hex,
    spec,
    deliverable: deliverable.toLowerCase() as Hex,
    token,
    ...(agentId !== undefined ? { agentId } : {}),
    ...(subject !== undefined ? { subject } : {}),
    ...(assistant !== undefined ? { assistant } : {}),
    createdAt: now,
    expiresAt: now + REQUEST_TTL_SECONDS,
  };
  if (!(await store.insertRequest(r, paymentTx))) {
    throw new QueueError(409, "a request with this requestId exists; pick a new requestId");
  }
  return reply(201, view(r));
}

async function addSignature(
  request: Request,
  store: QueueStore,
  requestId: Hex,
  now: number,
  o: QueueOptions,
): Promise<Response> {
  const r = await store.getRequest(requestId);
  if (!r) throw new QueueError(404, "no such request");
  if (r.expiresAt <= now) throw new QueueError(410, "the request has closed");
  const raw = await readBody(request);
  let signed;
  try {
    signed = parseSignedVerdict(raw);
  } catch (e) {
    if (e instanceof AttestationError) throw new QueueError(400, e.message);
    throw e;
  }
  const evaluator = BASE_MAINNET_TASK_DEPLOYMENTS[r.token].evaluator;
  if (signed.chainId !== 8453 || signed.evaluator.toLowerCase() !== evaluator.toLowerCase()) {
    throw new QueueError(
      400,
      `the verdict must be signed for chain 8453 and evaluator ${evaluator}`,
    );
  }
  if (
    signed.verdict.requestId.toLowerCase() !== requestId ||
    signed.verdict.deliverable.toLowerCase() !== r.deliverable
  ) {
    throw new QueueError(400, "the verdict is about another request or deliverable");
  }
  // The verdict must be about the spec the request holds. A request's spec is taken as the
  // platform sent it, so it is read here the way a validator reads it before a run: a spec that
  // no validator can run has no honest verdict, and a verdict that names another spec's hash says
  // nothing about this request (it would still be counted on the attested record and the badge).
  let ownSpecHash: Hex;
  try {
    ownSpecHash = specHash(parseSpec(r.spec));
  } catch (e) {
    if (e instanceof SpecError) {
      throw new QueueError(
        400,
        `the request's spec is not a valid arl-reexec/1 spec (${e.message}), so no verdict is stored for it`,
      );
    }
    throw e;
  }
  if (signed.verdict.specHash.toLowerCase() !== ownSpecHash.toLowerCase()) {
    throw new QueueError(400, "the verdict's specHash is not the hash of the request's spec");
  }
  // A verdict is given while the request is open: not before it was opened, not ahead of now.
  const issuedAt = signed.verdict.issuedAt;
  if (
    issuedAt < BigInt(r.createdAt - VERDICT_CLOCK_SKEW_SECONDS) ||
    issuedAt > BigInt(now + VERDICT_CLOCK_SKEW_SECONDS)
  ) {
    throw new QueueError(
      400,
      "the verdict's issuedAt is before the request was opened or ahead of the current time",
    );
  }
  if (!(await checkSignature(signed)))
    throw new QueueError(400, "the signature does not match the signer");
  if (signed.pq !== undefined && !(await checkPostQuantum(signed)))
    throw new QueueError(400, "the post-quantum (arl-pq/1) signature does not verify");
  const signer = signed.signer.toLowerCase() as Address;
  if (o.readStake) {
    let staked: bigint;
    try {
      staked = await o.readStake(evaluator, signer);
    } catch {
      throw new QueueError(503, "the signer's stake cannot be read right now, post again later");
    }
    if (staked < MIN_POSTING_STAKE) {
      throw new QueueError(403, "the signer holds less than 100 ARL of stake on the evaluator");
    }
  }
  const earlier = (await store.listSignatures(requestId)).find(
    (x) => x.signer.toLowerCase() === signer,
  );
  if (earlier === undefined) {
    if ((await store.countSignatures(requestId)) >= MAX_SIGNATURES) {
      throw new QueueError(409, `the request already holds ${String(MAX_SIGNATURES)} signatures`);
    }
  } else {
    // One signature per signer is kept, the newest by its own `issuedAt`: a verdict sent again
    // later (a replay) cannot put an older decision back over a newer one.
    const kept = voteOf(earlier).issuedAt;
    if (kept !== undefined && /^[0-9]+$/.test(kept) && issuedAt < BigInt(kept)) {
      throw new QueueError(409, "this signer already posted a newer verdict");
    }
    // The same verdict without the post-quantum signature the stored one carries: refused, the
    // store would keep the stored one anyway (security report 2026-12-27).
    if (kept === issuedAt.toString() && hasPq(earlier) && signed.pq === undefined) {
      throw new QueueError(
        409,
        "this signer already posted this verdict with its post-quantum signature",
      );
    }
  }
  // Stored as JSON-safe values: issuedAt as a decimal string.
  const verdict = {
    ...signed,
    verdict: { ...signed.verdict, issuedAt: signed.verdict.issuedAt.toString() },
  };
  let written: boolean;
  try {
    written = await store.putSignature(requestId, { signer, verdict, postedAt: now });
  } catch {
    // The database refused the row or could not be reached. The validator posts again on its next
    // pass, so it is told so in JSON; an uncaught error would answer with an HTML error page.
    throw new QueueError(503, "the verdict could not be stored; post it again later");
  }
  // The checks above read the stored verdict a moment before the write. One that arrived in
  // between is kept by the write itself, and the answer says so (security report 2026-12-27).
  if (!written) throw new QueueError(409, "this signer already posted a newer verdict");
  return reply(200, { stored: true, requestId, signer });
}

/** When a stored verdict says it was issued, as SQLite reads it (0 when it does not say). */
const ISSUED = (column: string): string =>
  `COALESCE(CAST(json_extract(${column}, '$.verdict.issuedAt') AS INTEGER), 0)`;
/** Whether a stored verdict carries a post-quantum signature, as SQLite reads it. */
const HAS_PQ = (column: string): string => `json_extract(${column}, '$.pq') IS NOT NULL`;
const hasPq = (s: StoredSignature): boolean => {
  const pq = (s.verdict as { pq?: unknown }).pq;
  return pq !== undefined && pq !== null;
};
/** The issue time, for the memory store. */
function issuedOf(s: StoredSignature): bigint {
  const at = voteOf(s).issuedAt;
  return at !== undefined && /^[0-9]+$/.test(at) ? BigInt(at) : 0n;
}

/** The parts of a Cloudflare D1 binding the queue uses. */
export interface D1Like {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first(): Promise<unknown>;
      all(): Promise<{ results: unknown[] }>;
      run(): Promise<{ meta: { changes: number } }>;
    };
  };
}

interface RequestRow {
  request_id: string;
  spec: string;
  deliverable: string;
  token: string;
  created_at: number;
  expires_at: number;
  agent_id?: string | null;
  subject_platform?: string | null;
  subject_account?: string | null;
  assistant?: string | null;
  signatures?: number;
}

const fromRow = (row: RequestRow): QueuedRequest => ({
  requestId: row.request_id as Hex,
  spec: JSON.parse(row.spec) as unknown,
  deliverable: row.deliverable as Hex,
  token: row.token === "USDC" ? "USDC" : "ARL",
  ...(row.agent_id ? { agentId: row.agent_id } : {}),
  ...(row.subject_platform && row.subject_account
    ? { subject: { platform: row.subject_platform, account: row.subject_account } }
    : {}),
  ...(row.assistant ? { assistant: row.assistant } : {}),
  createdAt: row.created_at,
  expiresAt: row.expires_at,
});

/** The queue on the D1 database `arl-verification` (schema in db/verification/). */
/** The last open-requests list, kept between requests in one worker. */
export interface OpenListCache {
  at: number;
  limit: number;
  value?: (QueuedRequest & { signatures: number })[] | undefined;
}

export const openListCache = (): OpenListCache => ({ at: 0, limit: 0 });

/**
 * The same store, but the open-requests list (which validators poll every few seconds) is read
 * from the database at most once per `ttl` seconds; a new request or signature clears it.
 */
export function withOpenListCache(
  store: QueueStore,
  cache: OpenListCache,
  ttl: number,
): QueueStore {
  const clear = () => {
    cache.value = undefined;
  };
  return {
    ...store,
    async listOpen(now, limit) {
      if (cache.value && cache.limit === limit && now >= cache.at && now - cache.at < ttl) {
        return cache.value.filter((r) => r.expiresAt > now);
      }
      const value = await store.listOpen(now, limit);
      Object.assign(cache, { at: now, limit, value });
      return value;
    },
    async insertRequest(r, paymentTx) {
      const ok = await store.insertRequest(r, paymentTx);
      if (ok) clear();
      return ok;
    },
    async putSignature(requestId, s) {
      const written = await store.putSignature(requestId, s);
      if (written) clear();
      return written;
    },
  };
}

export function d1Store(db: D1Like): QueueStore {
  return {
    async countOpen(now) {
      const row = (await db
        .prepare("SELECT COUNT(*) AS n FROM requests WHERE expires_at > ?")
        .bind(now)
        .first()) as { n: number } | null;
      return row?.n ?? 0;
    },
    async insertRequest(r, paymentTx) {
      // The paid checks are paid to the same recipient and keep their own table: a payment one of
      // them holds is refused here, in the same statement that stores the request (security
      // report 2026-12-27). A request without a payment does not look at that table.
      const columns =
        "(request_id, spec, deliverable, token, created_at, expires_at, payment_tx, agent_id, assistant, subject_platform, subject_account)";
      const res = await db
        .prepare(
          paymentTx === undefined
            ? `INSERT OR IGNORE INTO requests ${columns} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            : `INSERT OR IGNORE INTO requests ${columns} SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM paid_checks WHERE payment_tx = ?) AND ${X402_UNSETTLED}`,
        )
        .bind(
          r.requestId,
          JSON.stringify(r.spec),
          r.deliverable,
          r.token,
          r.createdAt,
          r.expiresAt,
          paymentTx ?? null,
          r.agentId ?? null,
          r.assistant ?? null,
          r.subject?.platform ?? null,
          r.subject?.account ?? null,
          ...(paymentTx === undefined ? [] : [paymentTx, paymentTx]),
        )
        .run();
      return res.meta.changes > 0;
    },
    async paymentUsed(tx) {
      const row = await db
        .prepare(
          `SELECT 1 AS x FROM requests WHERE payment_tx = ? UNION ALL SELECT 1 AS x FROM paid_checks WHERE payment_tx = ? UNION ALL SELECT 1 AS x WHERE NOT ${X402_UNSETTLED}`,
        )
        .bind(tx, tx, tx)
        .first();
      return row !== null;
    },
    async getRequest(requestId) {
      const row = (await db
        .prepare("SELECT * FROM requests WHERE request_id = ?")
        .bind(requestId)
        .first()) as RequestRow | null;
      return row ? fromRow(row) : undefined;
    },
    async listOpen(now, limit) {
      const { results } = (await db
        .prepare(
          "SELECT r.*, (SELECT COUNT(*) FROM signatures s WHERE s.request_id = r.request_id) AS signatures FROM requests r WHERE r.expires_at > ? ORDER BY r.created_at DESC LIMIT ?",
        )
        .bind(now, limit)
        .all()) as { results: RequestRow[] };
      return results.map((row) => ({ ...fromRow(row), signatures: row.signatures ?? 0 }));
    },
    async putSignature(requestId, s) {
      // A signature keeps the time it was first posted: the monthly validator report counts by
      // it, and a public verdict posted again must not move (security report 2026-12-27). The
      // verdict is replaced only by one issued at the same time or later, in the one statement:
      // two posts at the same moment cannot leave the older decision in place. At the same issue
      // time a verdict that carries the post-quantum signature is never replaced by one without:
      // that field stands beside the signed verdict, so anyone could post a copy that drops it.
      const res = await db
        .prepare(
          `INSERT INTO signatures (request_id, signer, verdict, posted_at) VALUES (?, ?, ?, ?) ON CONFLICT (request_id, signer) DO UPDATE SET verdict = excluded.verdict WHERE ${ISSUED("signatures.verdict")} < ${ISSUED("excluded.verdict")} OR (${ISSUED("signatures.verdict")} = ${ISSUED("excluded.verdict")} AND NOT (${HAS_PQ("signatures.verdict")} AND NOT ${HAS_PQ("excluded.verdict")}))`,
        )
        .bind(requestId, s.signer, JSON.stringify(s.verdict), s.postedAt)
        .run();
      return res.meta.changes > 0;
    },
    async countSignatures(requestId) {
      const row = (await db
        .prepare("SELECT COUNT(*) AS n FROM signatures WHERE request_id = ?")
        .bind(requestId)
        .first()) as { n: number } | null;
      return row?.n ?? 0;
    },
    async hasSignature(requestId, signer) {
      const row = await db
        .prepare("SELECT 1 AS x FROM signatures WHERE request_id = ? AND signer = ?")
        .bind(requestId, signer)
        .first();
      return row !== null;
    },
    async listSignatures(requestId) {
      const { results } = (await db
        .prepare(
          "SELECT signer, verdict, posted_at FROM signatures WHERE request_id = ? ORDER BY posted_at",
        )
        .bind(requestId)
        .all()) as { results: { signer: string; verdict: string; posted_at: number }[] };
      return results.map((row) => ({
        signer: row.signer as Address,
        verdict: JSON.parse(row.verdict) as unknown,
        postedAt: row.posted_at,
      }));
    },
    async listByAgent(agentId, limit) {
      const { results } = (await db
        .prepare("SELECT * FROM requests WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?")
        .bind(agentId, limit)
        .all()) as { results: RequestRow[] };
      return Promise.all(
        results.map(async (row) => ({
          ...fromRow(row),
          sigs: await this.listSignatures(row.request_id as Hex),
        })),
      );
    },
    async listBySubject(subject, limit) {
      const { results } = (await db
        .prepare(
          "SELECT * FROM requests WHERE subject_platform = ? AND subject_account = ? ORDER BY created_at DESC LIMIT ?",
        )
        .bind(subject.platform, subject.account, limit)
        .all()) as { results: RequestRow[] };
      return Promise.all(
        results.map(async (row) => ({
          ...fromRow(row),
          sigs: await this.listSignatures(row.request_id as Hex),
        })),
      );
    },
  };
}

/** The queue in memory, for tests and local runs. */
export function memoryStore(): QueueStore {
  const requests = new Map<string, QueuedRequest>();
  const sigs = new Map<string, Map<string, StoredSignature>>();
  const payments = new Set<string>();
  return {
    countOpen: (now) =>
      Promise.resolve([...requests.values()].filter((r) => r.expiresAt > now).length),
    insertRequest(r, paymentTx) {
      if (requests.has(r.requestId)) return Promise.resolve(false);
      if (paymentTx !== undefined && payments.has(paymentTx)) return Promise.resolve(false);
      requests.set(r.requestId, r);
      if (paymentTx !== undefined) payments.add(paymentTx);
      return Promise.resolve(true);
    },
    paymentUsed: (tx) => Promise.resolve(payments.has(tx)),
    getRequest: (id) => Promise.resolve(requests.get(id)),
    listOpen: (now, limit) =>
      Promise.resolve(
        [...requests.values()]
          .filter((r) => r.expiresAt > now)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, limit)
          .map((r) => ({ ...r, signatures: sigs.get(r.requestId)?.size ?? 0 })),
      ),
    putSignature(id, s) {
      const m = sigs.get(id) ?? new Map<string, StoredSignature>();
      const kept = m.get(s.signer);
      if (kept !== undefined) {
        const [was, is] = [issuedOf(kept), issuedOf(s)];
        if (was > is || (was === is && hasPq(kept) && !hasPq(s))) return Promise.resolve(false);
      }
      m.set(s.signer, { ...s, postedAt: kept?.postedAt ?? s.postedAt });
      sigs.set(id, m);
      return Promise.resolve(true);
    },
    countSignatures: (id) => Promise.resolve(sigs.get(id)?.size ?? 0),
    hasSignature: (id, signer) => Promise.resolve(sigs.get(id)?.has(signer) ?? false),
    listSignatures: (id) => Promise.resolve([...(sigs.get(id)?.values() ?? [])]),
    listByAgent: (agentId, limit) =>
      Promise.resolve(
        [...requests.values()]
          .filter((r) => r.agentId === agentId)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, limit)
          .map((r) => ({ ...r, sigs: [...(sigs.get(r.requestId)?.values() ?? [])] })),
      ),
    listBySubject: (subject, limit) =>
      Promise.resolve(
        [...requests.values()]
          .filter(
            (r) =>
              r.subject?.platform === subject.platform && r.subject.account === subject.account,
          )
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, limit)
          .map((r) => ({ ...r, sigs: [...(sigs.get(r.requestId)?.values() ?? [])] })),
      ),
  };
}
