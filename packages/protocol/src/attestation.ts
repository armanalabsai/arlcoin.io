// arl-attestation/1: a verdict on a piece of work, signed by staked ARL validators, that a platform
// can act on without moving any money through ARL. The platform keeps its own payments; it sends a
// task (pinned by its spec hash) and the deliverable it received, ARL validators re-run the work
// and each signs an EIP-712 `Verdict`. The platform accepts the verdict once enough signatures come
// from addresses with enough stake on the ARL verified evaluator, read on Base at check time.
//
// Signing binds the verdict to one evaluator (the EIP-712 domain's verifyingContract), so a stake
// on another evaluator or another chain never counts.

import {
  hashTypedData,
  isAddress,
  isHex,
  recoverTypedDataAddress,
  type Address,
  type Hex,
} from "viem";

import {
  checkPostQuantumProof,
  parsePostQuantumProof,
  type PostQuantumProof,
} from "./postQuantum.ts";

export const ATTESTATION_VERSION = "arl-attestation/1";

export const VERDICT_TYPES = {
  Verdict: [
    { name: "requestId", type: "bytes32" },
    { name: "specHash", type: "bytes32" },
    { name: "deliverable", type: "bytes32" },
    { name: "approve", type: "bool" },
    { name: "evidence", type: "bytes32" },
    { name: "issuedAt", type: "uint64" },
  ],
} as const;

/** What a validator signs. */
export interface Verdict {
  /** The platform's own id for the request (any 32 bytes); ties the verdict to one request. */
  requestId: Hex;
  /** The task's spec hash: what was to be done. */
  specHash: Hex;
  /** The deliverable the platform received and asked about. */
  deliverable: Hex;
  /** True when the re-run reproduced the deliverable and it met the task's acceptance rules. */
  approve: boolean;
  /** The validator's evidence hash (its own result hash), or zero. */
  evidence: Hex;
  /** Unix seconds when the validator signed. */
  issuedAt: bigint;
}

export interface SignedVerdict {
  version: typeof ATTESTATION_VERSION;
  chainId: number;
  evaluator: Address;
  verdict: Verdict;
  signer: Address;
  signature: Hex;
  /** Optional arl-pq/1 proof: an ML-DSA-87 signature over the same digest (postQuantum.ts). */
  pq?: PostQuantumProof;
}

export class AttestationError extends Error {
  override name = "AttestationError";
}

export function verdictDomain(chainId: number, evaluator: Address) {
  return { name: "ARL Verification", version: "1", chainId, verifyingContract: evaluator } as const;
}

/** The EIP-712 digest a validator signs. */
export function verdictDigest(chainId: number, evaluator: Address, verdict: Verdict): Hex {
  return hashTypedData({
    domain: verdictDomain(chainId, evaluator),
    types: VERDICT_TYPES,
    primaryType: "Verdict",
    message: verdict,
  });
}

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;

/** Checks the shape of one signed verdict; throws AttestationError when it is malformed. */
export function parseSignedVerdict(value: unknown): SignedVerdict {
  if (typeof value !== "object" || value === null) throw new AttestationError("not an object");
  const v = value as Record<string, unknown>;
  if (v.version !== ATTESTATION_VERSION) throw new AttestationError("unknown version");
  if (typeof v.chainId !== "number" || !Number.isSafeInteger(v.chainId) || v.chainId <= 0) {
    throw new AttestationError("bad chainId");
  }
  if (typeof v.evaluator !== "string" || !isAddress(v.evaluator)) {
    throw new AttestationError("bad evaluator");
  }
  if (typeof v.signer !== "string" || !isAddress(v.signer))
    throw new AttestationError("bad signer");
  if (typeof v.signature !== "string" || !isHex(v.signature)) {
    throw new AttestationError("bad signature");
  }
  if (typeof v.verdict !== "object" || v.verdict === null) {
    throw new AttestationError("missing verdict");
  }
  const m = v.verdict as Record<string, unknown>;
  for (const k of ["requestId", "specHash", "deliverable", "evidence"] as const) {
    if (typeof m[k] !== "string" || !BYTES32.test(m[k])) throw new AttestationError(`bad ${k}`);
  }
  if (typeof m.approve !== "boolean") throw new AttestationError("bad approve");
  const issuedAt =
    typeof m.issuedAt === "bigint"
      ? m.issuedAt
      : typeof m.issuedAt === "string" && /^\d{1,20}$/.test(m.issuedAt)
        ? BigInt(m.issuedAt)
        : typeof m.issuedAt === "number" && Number.isSafeInteger(m.issuedAt) && m.issuedAt >= 0
          ? BigInt(m.issuedAt)
          : null;
  if (issuedAt === null || issuedAt >= 2n ** 64n) throw new AttestationError("bad issuedAt");
  let pq: PostQuantumProof | undefined;
  if (v.pq !== undefined) {
    const parsed = parsePostQuantumProof(v.pq);
    if (parsed === null) throw new AttestationError("bad post-quantum proof");
    pq = parsed;
  }
  return {
    version: ATTESTATION_VERSION,
    chainId: v.chainId,
    evaluator: v.evaluator,
    signer: v.signer,
    signature: v.signature,
    verdict: {
      requestId: m.requestId as Hex,
      specHash: m.specHash as Hex,
      deliverable: m.deliverable as Hex,
      approve: m.approve,
      evidence: m.evidence as Hex,
      issuedAt,
    },
    ...(pq ? { pq } : {}),
  };
}

/** Recovers the signer and checks it matches the stated one. */
export async function checkSignature(s: SignedVerdict): Promise<boolean> {
  try {
    const recovered = await recoverTypedDataAddress({
      domain: verdictDomain(s.chainId, s.evaluator),
      types: VERDICT_TYPES,
      primaryType: "Verdict",
      message: s.verdict,
      signature: s.signature,
    });
    return recovered.toLowerCase() === s.signer.toLowerCase();
  } catch {
    return false;
  }
}

/** True when the verdict carries an arl-pq/1 proof that verifies for its signer and digest. */
export async function checkPostQuantum(s: SignedVerdict): Promise<boolean> {
  if (!s.pq) return false;
  return checkPostQuantumProof(s.pq, s.signer, verdictDigest(s.chainId, s.evaluator, s.verdict));
}

/** Reads a validator's free stake (stake minus locked bonds) on the evaluator. */
export type StakeReader = (evaluator: Address, validator: Address) => Promise<bigint>;

export interface VerdictRules {
  chainId: number;
  evaluator: Address;
  requestId: Hex;
  specHash: Hex;
  deliverable: Hex;
  /** Distinct staked signers that must agree. */
  threshold: number;
  /** Smallest free stake, in base units, for a signature to count. */
  minStake: bigint;
  /** Oldest accepted signature, unix seconds; older ones are ignored. */
  notBefore?: bigint;
  /**
   * Count only signatures that also carry a valid arl-pq/1 (ML-DSA-87) proof: the verdict then
   * stays sound after elliptic-curve signatures can be forged.
   */
  requirePostQuantum?: boolean;
}

export interface VerdictDecision {
  /** "approved" or "rejected" once `threshold` qualified signers agree; else "undecided". */
  outcome: "approved" | "rejected" | "undecided";
  approvals: Address[];
  rejections: Address[];
  /** The counted signers whose vote also carries a valid post-quantum (ML-DSA-87) signature. */
  postQuantum: Address[];
  /** Signatures that did not count, with the reason. */
  ignored: { signer: string; reason: string }[];
}

/**
 * Decides a verdict from signatures: each must be well formed, signed by the address it names,
 * about exactly this request, spec and deliverable, for this evaluator and chain, and from a
 * signer whose free stake is at least `minStake`. One vote per signer; a signer who signed both
 * ways is ignored. If both sides reach the threshold the outcome is "undecided".
 */
export async function decideVerdict(
  signed: unknown[],
  rules: VerdictRules,
  readStake: StakeReader,
): Promise<VerdictDecision> {
  if (!Number.isSafeInteger(rules.threshold) || rules.threshold < 1) {
    throw new AttestationError("threshold must be at least 1");
  }
  const ignored: VerdictDecision["ignored"] = [];
  const votes = new Map<string, { signer: Address; approve: boolean; pq: boolean }>();
  const conflicted = new Set<string>();
  for (const raw of signed) {
    let s: SignedVerdict;
    try {
      s = parseSignedVerdict(raw);
    } catch (e) {
      ignored.push({ signer: "?", reason: e instanceof Error ? e.message : "malformed" });
      continue;
    }
    const key = s.signer.toLowerCase();
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    if (s.chainId !== rules.chainId || !same(s.evaluator, rules.evaluator)) {
      ignored.push({ signer: s.signer, reason: "other chain or evaluator" });
      continue;
    }
    if (
      !same(s.verdict.requestId, rules.requestId) ||
      !same(s.verdict.specHash, rules.specHash) ||
      !same(s.verdict.deliverable, rules.deliverable)
    ) {
      ignored.push({ signer: s.signer, reason: "about another request" });
      continue;
    }
    if (rules.notBefore !== undefined && s.verdict.issuedAt < rules.notBefore) {
      ignored.push({ signer: s.signer, reason: "too old" });
      continue;
    }
    if (!(await checkSignature(s))) {
      ignored.push({ signer: s.signer, reason: "bad signature" });
      continue;
    }
    // A post-quantum part that does not verify voids the vote: it is never just dropped.
    const pq = s.pq !== undefined && (await checkPostQuantum(s));
    if (s.pq !== undefined && !pq) {
      ignored.push({ signer: s.signer, reason: "bad post-quantum signature" });
      continue;
    }
    if (rules.requirePostQuantum === true && !pq) {
      ignored.push({ signer: s.signer, reason: "no post-quantum signature" });
      continue;
    }
    const prior = votes.get(key);
    if (prior && prior.approve !== s.verdict.approve) {
      conflicted.add(key);
      continue;
    }
    votes.set(key, { signer: s.signer, approve: s.verdict.approve, pq: (prior?.pq ?? true) && pq });
  }
  const approvals: Address[] = [];
  const rejections: Address[] = [];
  const postQuantum: Address[] = [];
  for (const [key, v] of votes) {
    if (conflicted.has(key)) {
      ignored.push({ signer: v.signer, reason: "signed both ways" });
      continue;
    }
    const stake = await readStake(rules.evaluator, v.signer);
    if (stake < rules.minStake) {
      ignored.push({ signer: v.signer, reason: "stake below minimum" });
      continue;
    }
    (v.approve ? approvals : rejections).push(v.signer);
    if (v.pq) postQuantum.push(v.signer);
  }
  const a = approvals.length >= rules.threshold;
  const r = rejections.length >= rules.threshold;
  const outcome = a && !r ? "approved" : r && !a ? "rejected" : "undecided";
  return { outcome, approvals, rejections, postQuantum, ignored };
}
