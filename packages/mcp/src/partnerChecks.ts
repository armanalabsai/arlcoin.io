// Partner checks: offline verifiers for the signed or anchored objects ARL's partners produce, so
// an agent can check one before it relies on it or pays for the work it covers. Each tool checks
// an object the caller already has; none of them pays, signs or calls the partner. The same checks
// run inside ARL verified jobs (examples/partners/*), where staked validators re-run them.

import type { Address } from "viem";

import type { ChainReader } from "./tools.ts";
import type { Tool } from "./server.ts";

export class PartnerInputError extends Error {
  override name = "ToolInputError";
}

const enc = new TextEncoder();
const HEX64 = /^[0-9a-f]{64}$/;
const HEX128 = /^[0-9a-f]{128}$/;

function hex(bytes: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(h: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16);
  return out;
}

async function sha256(data: Uint8Array<ArrayBuffer> | string): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = typeof data === "string" ? enc.encode(data) : data;
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

const sha256Hex = async (data: Uint8Array<ArrayBuffer> | string) => hex(await sha256(data));

/** Strict base64 (standard alphabet): it must encode back to itself. */
function strictBase64(value: unknown): Uint8Array<ArrayBuffer> | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  try {
    const b = atob(value);
    const out = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
    return btoa(b) === value ? out : undefined;
  } catch {
    return undefined;
  }
}

async function ed25519Verify(
  rawKey: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
  message: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("raw", rawKey, { name: "Ed25519" }, false, [
      "verify",
    ]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, signature, message);
  } catch {
    return false;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/** The work a check is about: given as text, or as its SHA-256 when the caller keeps the bytes. */
async function subjectSha256(text: unknown, digest: unknown, name: string): Promise<string> {
  if (typeof text === "string") return sha256Hex(text);
  if (typeof digest === "string" && HEX64.test(digest.toLowerCase().replace(/^0x/, ""))) {
    return digest.toLowerCase().replace(/^0x/, "");
  }
  throw new PartnerInputError(`give ${name} (text) or ${name}Sha256 (64 hex)`);
}

// ---------------------------------------------------------------------------------------------
// FairSeal notarize receipt: a payload hash committed into a Merkle batch anchored on Base.

/** FairSeal's anchor contract on Base Mainnet (chain id 8453). */
export const FAIRSEAL_ANCHOR: Address = "0xEE09671Bbc6B932BF1461CAff360bfDD9bEA55ca";
export const FAIRSEAL_SCOPE =
  "A FairSeal notarize receipt proves that this exact payload hash was committed into a Merkle batch anchored on Base at that block: existence and integrity at a verifiable time. It does not carry randomness; FairSeal's RNG receipts are a separate family.";

const fairsealAbi = [
  {
    type: "function",
    name: "getBatchRoot",
    stateMutability: "view",
    inputs: [{ name: "batchId", type: "string" }],
    outputs: [{ name: "", type: "bytes32" }],
  },
] as const;

/** One Merkle path step: a sibling hash, as a hex string or an object holding one. */
function sibling(step: unknown): string | null {
  const v = isObject(step) ? (step.hash ?? step.sibling ?? step.node) : step;
  return typeof v === "string" && HEX64.test(v.toLowerCase()) ? v.toLowerCase() : null;
}

/** Recomputes the leaf and folds the path: node = SHA256(min(node,sib) + max(node,sib)), hex text. */
export async function fairsealProof(receipt: Record<string, unknown>): Promise<{
  leaf: string;
  root: string | null;
}> {
  const leaf = await sha256Hex(`${String(receipt.receipt_id)}||${String(receipt.payload_hash)}`);
  const proof = isObject(receipt.proof) ? receipt.proof : {};
  const path = Array.isArray(proof.merkle_path) ? proof.merkle_path : [];
  let node = leaf;
  for (const step of path) {
    const sib = sibling(step);
    if (sib === null) return { leaf, root: null };
    node = await sha256Hex(node < sib ? node + sib : sib + node);
  }
  return { leaf, root: node };
}

export async function checkFairsealReceipt(
  receipt: Record<string, unknown>,
  opts: { payloadSha256?: string | undefined; chain?: ChainReader | undefined },
): Promise<Record<string, unknown>> {
  const problems: string[] = [];
  const proof = isObject(receipt.proof) ? receipt.proof : {};
  if (typeof receipt.receipt_id !== "string" || !receipt.receipt_id) {
    problems.push("receipt_id is missing");
  }
  const payload = typeof receipt.payload_hash === "string" ? receipt.payload_hash : "";
  if (!HEX64.test(payload)) problems.push("payload_hash is not 64 lowercase hex");
  const { leaf, root } = await fairsealProof(receipt);
  const leafMatches = proof.leaf_hash === leaf;
  if (!leafMatches) problems.push("leaf_hash is not SHA256(receipt_id || payload_hash)");
  const rootMatches = root !== null && proof.merkle_root === root;
  if (!rootMatches) problems.push("the Merkle path does not fold to merkle_root");
  let payloadMatches: boolean | null = null;
  if (opts.payloadSha256 !== undefined) {
    payloadMatches = payload === opts.payloadSha256;
    if (!payloadMatches) problems.push("payload_hash is not the hash you expected");
  }
  let anchor: Record<string, unknown> = { checked: false };
  if (opts.chain) {
    const sameContract =
      typeof proof.anchor_contract === "string" &&
      proof.anchor_contract.toLowerCase() === FAIRSEAL_ANCHOR.toLowerCase();
    if (!sameContract) problems.push("anchor_contract is not FairSeal's contract on Base");
    else if (proof.anchor_chain_id !== 8453) problems.push("anchor_chain_id is not Base (8453)");
    else if (typeof proof.batch_id !== "string" || !proof.batch_id) {
      problems.push("batch_id is missing");
    } else {
      const chainId = await opts.chain.getChainId();
      if (chainId !== 8453) problems.push(`the server reads chain ${String(chainId)}, not Base`);
      else {
        const onChain = (await opts.chain.readContract({
          address: FAIRSEAL_ANCHOR,
          abi: fairsealAbi,
          functionName: "getBatchRoot",
          args: [proof.batch_id],
        })) as string;
        const matches = onChain.toLowerCase() === `0x${String(proof.merkle_root)}`;
        if (!matches) problems.push("the root anchored on Base is not merkle_root");
        anchor = {
          checked: true,
          contract: FAIRSEAL_ANCHOR,
          batchId: proof.batch_id,
          rootOnChain: onChain,
          matches,
          // The transaction and block are the receipt's own word: only the root is read on chain.
          receiptStates: {
            checked: false,
            anchorTx: proof.anchor_tx,
            anchorBlock: proof.anchor_block,
          },
        };
      }
    }
  }
  return {
    check: "FairSeal notarize receipt",
    accepted: problems.length === 0,
    problems,
    receiptId: receipt.receipt_id,
    schema: receipt.schema,
    payloadHash: payload,
    payloadMatches,
    leafHash: leaf,
    leafMatches,
    merkleRoot: root,
    rootMatches,
    anchor,
    scope: FAIRSEAL_SCOPE,
  };
}

export function fairsealTool(chain: ChainReader): Tool {
  return {
    name: "arl_check_fairseal_receipt",
    description:
      "Check a FairSeal notarize receipt (https://fairseal.io) before relying on the input it covers: recomputes the leaf SHA256(receipt_id || payload_hash), folds the Merkle path to merkle_root, and (by default) reads FairSeal's anchor contract on Base to confirm that root is anchored for the receipt's batch. Optionally compares payload_hash with the hash you expect. The receipt proves existence and integrity of the payload hash at a verifiable time, not randomness. Does not call FairSeal.",
    inputSchema: {
      type: "object",
      properties: {
        receipt: {
          type: "object",
          description: "The receipt as FairSeal returns it (GET /v1/notarize/{id})",
        },
        payloadSha256: {
          type: "string",
          description: "Optional: the SHA-256 (64 hex) you expect as payload_hash",
        },
        checkAnchor: { type: "boolean", default: true, description: "Read the root on Base" },
      },
      required: ["receipt"],
      additionalProperties: false,
    },
    async run(args) {
      if (!isObject(args.receipt)) throw new PartnerInputError("receipt must be an object");
      const p = args.payloadSha256;
      if (p !== undefined && (typeof p !== "string" || !HEX64.test(p.toLowerCase()))) {
        throw new PartnerInputError("payloadSha256 must be 64 hex");
      }
      return checkFairsealReceipt(args.receipt, {
        payloadSha256: typeof p === "string" ? p.toLowerCase() : undefined,
        chain: args.checkAnchor === false ? undefined : chain,
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Signed stamp: an outside checker's Ed25519-signed verdict on a piece of work.

/** JSON with sorted keys and no whitespace; whole numbers only. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(",")}}`;
  }
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new Error("only whole numbers have one canonical form");
  }
  return JSON.stringify(value);
}

export async function checkStamp(
  stamp: unknown,
  workSha256: string,
  pinnedKey: string,
): Promise<Record<string, unknown>> {
  const s = isObject(stamp) ? stamp : null;
  const shaped =
    s !== null &&
    typeof s.entry_hash === "string" &&
    typeof s.signature === "string" &&
    typeof s.output_sha256 === "string" &&
    typeof s.verdict === "string";
  const checks = {
    stamp_well_formed: shaped,
    entry_hash_matches: false,
    signature_valid: false,
    stamp_is_about_this_work: false,
    verdict_is_pass: false,
  };
  if (shaped) {
    try {
      const signed = { ...s };
      delete signed.entry_hash;
      delete signed.signature;
      checks.entry_hash_matches = (await sha256Hex(canonical(signed))) === s.entry_hash;
    } catch {
      checks.entry_hash_matches = false;
    }
    const key = strictBase64(pinnedKey);
    const sig = strictBase64(s.signature);
    checks.signature_valid =
      checks.entry_hash_matches &&
      key?.length === 32 &&
      sig?.length === 64 &&
      (await ed25519Verify(key, sig, enc.encode(s.entry_hash as string)));
    checks.stamp_is_about_this_work = s.output_sha256 === workSha256;
    checks.verdict_is_pass = s.verdict === "pass";
  }
  return {
    check: "Signed stamp",
    accepted: Object.values(checks).every(Boolean),
    checks,
    verdict: shaped && checks.signature_valid ? s.verdict : null,
    stampId: shaped && typeof s.id === "string" ? s.id : null,
    workSha256,
  };
}

export function signedStampTool(): Tool {
  return {
    name: "arl_check_signed_stamp",
    description:
      "Check an outside checker's signed stamp on a piece of work before you accept or pay for it: that the stamp's entry_hash is the SHA-256 of its canonical JSON, that the pinned Ed25519 key signed it, that it covers exactly this work (output_sha256), and that its verdict is pass. Give the checker's public key yourself (32 bytes, base64), from a source you trust, never from the stamp. Offline; calls nobody.",
    inputSchema: {
      type: "object",
      properties: {
        stamp: { type: "object", description: "The stamp object the checker signed" },
        publicKey: { type: "string", description: "The checker's Ed25519 key, 32 bytes, base64" },
        work: { type: "string", description: "The work as text (UTF-8)" },
        workSha256: { type: "string", description: "Or the SHA-256 of the work (64 hex)" },
      },
      required: ["stamp", "publicKey"],
      additionalProperties: false,
    },
    async run(args) {
      if (typeof args.publicKey !== "string" || strictBase64(args.publicKey)?.length !== 32) {
        throw new PartnerInputError("publicKey must be 32 bytes in base64");
      }
      return checkStamp(
        args.stamp,
        await subjectSha256(args.work, args.workSha256, "work"),
        args.publicKey,
      );
    },
  };
}

// ---------------------------------------------------------------------------------------------
// EpochRail signed point-in-time response.

export const EPOCHRAIL_EVIDENCE = "pit-signed-response-evidence/1";
/** EpochRail's published signing keys (https://epochrail.com/.well-known/pit-public-key.json). */
export const EPOCHRAIL_KEYS: Readonly<Record<string, string>> = {
  "pit-ed25519-2026-01": "HGtY/ffIBZzTcclXkAP5mvwVPzZ/u21sPP2IfZK69Lc=",
};
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** What the caller asked EpochRail for. The signature alone says only that EpochRail once signed it. */
export interface EpochRailExpectation {
  /** The route the data was requested from, without its query string. */
  expectedPathname?: string;
  /** Unix seconds: an answer signed earlier is refused. */
  notBefore?: bigint;
}

export async function checkEpochRail(
  evidence: unknown,
  expected: EpochRailExpectation = {},
): Promise<Record<string, unknown>> {
  const no = (reason: string) => ({ check: "EpochRail signed response", accepted: false, reason });
  if (!isObject(evidence)) return no("evidence is not an object");
  if (evidence.version !== EPOCHRAIL_EVIDENCE) return no("unknown evidence version");
  const { key_id: keyId, pathname, timestamp } = evidence;
  if (typeof keyId !== "string" || !Object.hasOwn(EPOCHRAIL_KEYS, keyId)) {
    return no("key_id is not a trusted EpochRail key");
  }
  if (typeof pathname !== "string" || !pathname.startsWith("/") || /[?#]/.test(pathname)) {
    return no("pathname must be a path without a query string");
  }
  if (pathname.length > 1 && pathname.endsWith("/")) return no("pathname has a trailing slash");
  if (typeof timestamp !== "string" || !ISO_UTC.test(timestamp)) {
    return no("timestamp is not ISO 8601 UTC");
  }
  const body = strictBase64(evidence.body_base64);
  if (body === undefined) return no("body_base64 is not valid base64");
  const sig = strictBase64(evidence.signature_base64);
  if (sig?.length !== 64) return no("signature_base64 is not a 64-byte signature");
  const key = strictBase64(EPOCHRAIL_KEYS[keyId]);
  if (key?.length !== 32) return no("trusted key is not 32 bytes");
  const head = enc.encode(`${timestamp}\n${pathname}\n`);
  const signed = new Uint8Array(head.length + body.length);
  signed.set(head);
  signed.set(body, head.length);
  if (!(await ed25519Verify(key, sig, signed))) return no("signature does not verify");
  if (expected.expectedPathname !== undefined && pathname !== expected.expectedPathname) {
    return no("pathname is not the expected one");
  }
  if (expected.notBefore !== undefined) {
    const at = Date.parse(timestamp);
    if (Number.isNaN(at)) return no("timestamp is not a real date");
    if (BigInt(Math.floor(at / 1000)) < expected.notBefore) {
      return no("the response was signed before notBefore");
    }
  }
  const bodySha256 = `0x${await sha256Hex(body)}`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return no("signed body is not JSON");
  }
  const events =
    isObject(parsed) && Array.isArray(parsed.events) ? (parsed.events as unknown[]).length : null;
  const claimed = isObject(evidence.claimed) ? evidence.claimed : {};
  if (claimed.body_sha256 !== undefined && claimed.body_sha256 !== bodySha256) {
    return no("claimed body_sha256 is not reproduced");
  }
  if (claimed.events !== undefined && claimed.events !== events) {
    return no("claimed events count is not reproduced");
  }
  return {
    check: "EpochRail signed response",
    accepted: true,
    keyId,
    pathname,
    timestamp,
    bodySha256,
    bodyBytes: body.length,
    events,
    notCompared: [
      ...(expected.expectedPathname === undefined ? ["pathname"] : []),
      ...(expected.notBefore === undefined ? ["timestamp"] : []),
    ],
  };
}

export function epochRailTool(): Tool {
  return {
    name: "arl_check_epochrail_response",
    description:
      "Check an EpochRail signed point-in-time response (https://epochrail.com) before relying on the data: verifies the Ed25519 signature over timestamp, path and the raw body against EpochRail's published key (pinned in ARL, never taken from the evidence), then reproduces the body's SHA-256 and event count and compares them with any claimed values. The signature alone also fits an old answer or one of another route, so set expectedPathname to the route you asked and notBefore to the time you asked; notCompared lists what you left out. The query string is not part of what EpochRail signs. Evidence format pit-signed-response-evidence/1. Offline; calls nobody.",
    inputSchema: {
      type: "object",
      properties: {
        evidence: {
          type: "object",
          description:
            "{version, key_id, pathname, timestamp, body_base64, signature_base64, claimed?}",
        },
        expectedPathname: {
          type: "string",
          description:
            "The route you requested, without the query string; another route is refused",
        },
        notBefore: {
          type: "string",
          description: "Unix seconds, as a string; an answer signed earlier is refused",
        },
      },
      required: ["evidence"],
      additionalProperties: false,
    },
    async run(args) {
      const { expectedPathname, notBefore } = args;
      if (
        expectedPathname !== undefined &&
        (typeof expectedPathname !== "string" || !expectedPathname.startsWith("/"))
      ) {
        throw new PartnerInputError("expectedPathname must be a path that starts with /");
      }
      if (
        notBefore !== undefined &&
        (typeof notBefore !== "string" || !/^[0-9]{1,20}$/.test(notBefore))
      ) {
        throw new PartnerInputError("notBefore must be unix seconds, as a string");
      }
      return checkEpochRail(args.evidence, {
        ...(typeof expectedPathname === "string" ? { expectedPathname } : {}),
        ...(typeof notBefore === "string" ? { notBefore: BigInt(notBefore) } : {}),
      });
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Signed review verdict: a Nostr event (NIP-01 id, BIP-340 Schnorr signature over secp256k1).

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G: [bigint, bigint] = [
  0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
];
type Point = [bigint, bigint] | null;
const mod = (a: bigint, m = P) => ((a % m) + m) % m;
function pow(base: bigint, exp: bigint, m = P): bigint {
  let r = 1n;
  let b = mod(base, m);
  for (let e = exp; e > 0n; e >>= 1n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
  }
  return r;
}
const inv = (a: bigint) => pow(a, P - 2n);
export function add(a: Point, b: Point): Point {
  if (a === null) return b;
  if (b === null) return a;
  const [x1, y1] = a;
  const [x2, y2] = b;
  if (x1 === x2 && mod(y1 + y2) === 0n) return null;
  const l = x1 === x2 ? mod(3n * x1 * x1 * inv(2n * y1)) : mod((y2 - y1) * inv(mod(x2 - x1)));
  const x3 = mod(l * l - x1 - x2);
  return [x3, mod(l * (x1 - x3) - y1)];
}
export function mul(point: Point, k: bigint): Point {
  let r: Point = null;
  let p = point;
  for (let e = mod(k, N); e > 0n; e >>= 1n) {
    if (e & 1n) r = add(r, p);
    p = add(p, p);
  }
  return r;
}
export function liftX(x: bigint): Point {
  if (x >= P) return null;
  const c = mod(x * x * x + 7n);
  const y = pow(c, (P + 1n) / 4n);
  if (mod(y * y) !== c) return null;
  return [x, y & 1n ? P - y : y];
}

/** BIP-340 verification of a 32-byte message; all three arguments are lowercase hex. */
export async function verifySchnorr(sig: string, msg: string, pub: string): Promise<boolean> {
  if (!HEX128.test(sig) || !HEX64.test(msg) || !HEX64.test(pub)) return false;
  const point = liftX(BigInt(`0x${pub}`));
  const r = BigInt(`0x${sig.slice(0, 64)}`);
  const s = BigInt(`0x${sig.slice(64)}`);
  if (point === null || r >= P || s >= N) return false;
  const tag = await sha256("BIP0340/challenge");
  const data = new Uint8Array(64 + 96);
  data.set(tag);
  data.set(tag, 32);
  data.set(fromHex(sig.slice(0, 64)), 64);
  data.set(fromHex(pub), 96);
  data.set(fromHex(msg), 128);
  const e = mod(BigInt(`0x${await sha256Hex(data)}`), N);
  const R = add(mul(G, s), mul(point, N - e));
  return R !== null && (R[1] & 1n) === 0n && R[0] === r;
}

const NIP01_ESCAPES = new Map([
  ["\n", "\\n"],
  ['"', '\\"'],
  ["\\", "\\\\"],
  ["\r", "\\r"],
  ["\t", "\\t"],
  ["\b", "\\b"],
  ["\f", "\\f"],
]);

/** One value of the NIP-01 serialization: a string, an integer or an array of them. */
export function nip01(value: unknown): string {
  if (typeof value === "string") {
    return `"${value.replace(/[\n"\\\r\t\b\f]/g, (c) => NIP01_ESCAPES.get(c) ?? c)}"`;
  }
  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);
  if (Array.isArray(value)) return `[${value.map(nip01).join(",")}]`;
  throw new TypeError("NIP-01 serializes strings, integers and arrays only");
}

const isText = (s: unknown): s is string =>
  typeof s === "string" &&
  !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);

/** The verdict values under which the work goes ahead. */
export const APPROVING = ["approve", "approve_with_concerns"];

export async function checkVerdictEvent(
  document: unknown,
  termsSha256: string,
  pinnedKey: string,
): Promise<Record<string, unknown>> {
  const d = isObject(document) ? document : null;
  const e = d && isObject(d.signed_event) ? d.signed_event : d;
  const shaped =
    e !== null &&
    typeof e.pubkey === "string" &&
    typeof e.id === "string" &&
    typeof e.sig === "string" &&
    isText(e.content) &&
    Number.isSafeInteger(e.created_at) &&
    (e.created_at as number) >= 0 &&
    Number.isSafeInteger(e.kind) &&
    (e.kind as number) >= 0 &&
    Array.isArray(e.tags) &&
    (e.tags as unknown[]).every((t) => Array.isArray(t) && t.every(isText));
  const checks = {
    event_well_formed: shaped,
    key_is_pinned: false,
    event_id_matches: false,
    signature_valid: false,
    verdict_is_about_these_terms: false,
    verdict_lets_the_work_go_ahead: false,
  };
  let content: Record<string, unknown> | null = null;
  if (shaped) {
    checks.key_is_pinned = HEX64.test(pinnedKey) && e.pubkey === pinnedKey;
    const id = await sha256Hex(nip01([0, e.pubkey, e.created_at, e.kind, e.tags, e.content]));
    checks.event_id_matches = id === e.id;
    checks.signature_valid =
      checks.event_id_matches &&
      (await verifySchnorr(e.sig as string, e.id as string, e.pubkey as string));
    try {
      const c: unknown = JSON.parse(e.content as string);
      content = isObject(c) ? c : null;
    } catch {
      content = null;
    }
    checks.verdict_is_about_these_terms = content?.artifact_hash === termsSha256;
  }
  const authentic =
    checks.event_well_formed &&
    checks.key_is_pinned &&
    checks.event_id_matches &&
    checks.signature_valid &&
    checks.verdict_is_about_these_terms;
  const verdict = authentic && typeof content?.verdict === "string" ? content.verdict : null;
  checks.verdict_lets_the_work_go_ahead = verdict !== null && APPROVING.includes(verdict);
  return {
    check: "Signed review verdict",
    accepted: Object.values(checks).every(Boolean),
    checks,
    verdict,
    eventId: shaped ? e.id : null,
    termsSha256,
  };
}

export function signedVerdictTool(): Tool {
  return {
    name: "arl_check_signed_verdict",
    description:
      "Check a reviewer's signed verdict on a job's terms before funding or paying: the verdict is a Nostr event (NIP-01 id, BIP-340 Schnorr signature). Confirms the event id, that your pinned key signed it, that its content.artifact_hash is the SHA-256 of exactly these terms, and that the verdict lets the work go ahead (approve or approve_with_concerns). Give the reviewer's public key yourself (64 hex x-only), never from the event. Offline; calls nobody.",
    inputSchema: {
      type: "object",
      properties: {
        verdict: {
          type: "object",
          description: "The reviewer's response (with signed_event) or the bare signed event",
        },
        publicKey: { type: "string", description: "The reviewer's x-only key, 64 lowercase hex" },
        terms: { type: "string", description: "The terms the verdict is about, as text (UTF-8)" },
        termsSha256: { type: "string", description: "Or the SHA-256 of the terms (64 hex)" },
      },
      required: ["verdict", "publicKey"],
      additionalProperties: false,
    },
    async run(args) {
      if (typeof args.publicKey !== "string" || !HEX64.test(args.publicKey)) {
        throw new PartnerInputError("publicKey must be 64 lowercase hex");
      }
      return checkVerdictEvent(
        args.verdict,
        await subjectSha256(args.terms, args.termsSha256, "terms"),
        args.publicKey,
      );
    },
  };
}

/** All partner check tools, in the order tools/list shows them. */
export function partnerTools(chain: ChainReader): Tool[] {
  return [fairsealTool(chain), signedStampTool(), signedVerdictTool(), epochRailTool()];
}
