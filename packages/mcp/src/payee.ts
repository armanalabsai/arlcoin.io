// Proof Rail payee check next to the ARL record (https://proofrail.me). Proof Rail sells a signed
// receipt that says whether a current public record proves control of a wallet; the caller buys it
// from Proof Rail directly (x402, POST /api/v1/agent/payee-check). This tool never pays and never
// calls Proof Rail: it checks a receipt the caller already has against Proof Rail's published key
// and hands it back unchanged, so an agent can look at it before it pays that wallet.

import { getAddress, isAddress } from "viem";

import type { Tool } from "./server.ts";

/** Proof Rail's receipt keys (Ed25519, by key id), from https://proofrail.me/.well-known/jwks.json. */
export const PROOF_RAIL_KEYS: Readonly<Record<string, string>> = {
  "rail-proof-prod-1": "Sv6Frs5V4uDt1_LbPeUf-BITF1qK_fyAGbA2khaWh-4",
};

/** Proof Rail's own words for what the check means, as Proof Rail approved them. */
export const PROOF_RAIL_SCOPE =
  "Proof Rail checks the payee only. It says whether a current public record proves control of the address. It never holds, routes or releases funds, and the receipt is not KYC.";

const SCHEMA = "proof_rail.payee_check.v1";
const RECORD_BASE = "https://proofrail.me";

/** JSON with sorted keys and no whitespace: the bytes Proof Rail signs. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

function base64url(s: string): Uint8Array<ArrayBuffer> {
  const b = atob(
    s
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(s.length / 4) * 4, "="),
  );
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

/** True when the receipt's Ed25519 signature checks against Proof Rail's key: the receipt without
 *  its `signature` field, as canonical JSON. */
export async function receiptSignatureValid(receipt: unknown): Promise<boolean> {
  try {
    const r = receipt as {
      signature?: { algorithm?: string; signing_key_id?: string; signature?: string };
    };
    const sig = r.signature;
    const x = sig?.signing_key_id ? PROOF_RAIL_KEYS[sig.signing_key_id] : undefined;
    if (!x || sig?.algorithm !== "Ed25519" || typeof sig.signature !== "string") return false;
    const rest: Record<string, unknown> = { ...(receipt as Record<string, unknown>) };
    delete rest.signature;
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "OKP", crv: "Ed25519", x },
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      base64url(sig.signature),
      new TextEncoder().encode(canonicalJson(rest)),
    );
  } catch {
    return false;
  }
}

export interface PayeeCheck {
  check: "Proof Rail payee check";
  /** True only when every condition below holds. */
  accepted: boolean;
  /** Why it was not accepted; empty when accepted. */
  problems: string[];
  wallet: string;
  signatureValid: boolean;
  onRecord: boolean;
  status: unknown;
  receiptId: unknown;
  recordId: unknown;
  recordUrl: string | null;
  /** When Proof Rail ran the check: the result is as of this time. */
  checkedAt: unknown;
  ageHours: number | null;
  scope: string;
  /** The receipt as Proof Rail issued it, unchanged. */
  receipt: unknown;
}

/** Check a Proof Rail payee-check receipt for `wallet` at `nowMs`. */
export async function checkPayeeReceipt(
  receipt: unknown,
  wallet: string,
  maxAgeHours: number,
  nowMs: number,
): Promise<PayeeCheck> {
  const r = (receipt ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  const signatureValid = await receiptSignatureValid(receipt);
  if (!signatureValid) problems.push("the Proof Rail signature does not check");
  if (r.schema !== SCHEMA) problems.push(`schema is ${String(r.schema)}, not ${SCHEMA}`);
  if (typeof r.wallet !== "string" || r.wallet.toLowerCase() !== wallet.toLowerCase()) {
    problems.push(`the receipt is for ${String(r.wallet)}, not this wallet`);
  }
  const onRecord = r.on_record === true;
  if (!onRecord) problems.push("not on record");
  if (r.status !== "active") problems.push(`record status is ${String(r.status)}`);
  const checkedMs = typeof r.checked_at === "string" ? Date.parse(r.checked_at) : NaN;
  const ageHours = Number.isFinite(checkedMs) ? (nowMs - checkedMs) / 3_600_000 : null;
  if (ageHours === null || ageHours < -0.1 || ageHours > maxAgeHours) {
    problems.push(`the check is not from the last ${String(maxAgeHours)} hours`);
  }
  if (typeof r.expires_at === "string" && Date.parse(r.expires_at) <= nowMs) {
    problems.push("the record has expired");
  }
  const recordUrl =
    typeof r.record_url === "string" && r.record_url.startsWith("/v/")
      ? `${RECORD_BASE}${r.record_url}`
      : null;
  return {
    check: "Proof Rail payee check",
    accepted: problems.length === 0,
    problems,
    wallet: getAddress(wallet),
    signatureValid,
    onRecord,
    status: r.status,
    receiptId: r.receipt_id,
    recordId: r.record_id,
    recordUrl,
    checkedAt: r.checked_at,
    ageHours: ageHours === null ? null : Math.round(ageHours * 100) / 100,
    scope: PROOF_RAIL_SCOPE,
    receipt,
  };
}

export class PayeeInputError extends Error {
  override name = "ToolInputError";
}

/** The MCP tool. `now` is for tests. */
export function payeeTool(now: () => number = Date.now): Tool {
  return {
    name: "arl_check_payee",
    description:
      "Before paying an agent's wallet, check a Proof Rail payee-check receipt for that wallet, next to the agent's ARL record. Proof Rail checks the payee only: whether a current public record proves control of the address; it never holds funds and the receipt is not KYC. Get the receipt from Proof Rail (x402, 0.01 USDC: POST https://proofrail.me/api/v1/agent/payee-check); this tool does not pay or call Proof Rail. It checks the Ed25519 signature against Proof Rail's published key, that the receipt is for this wallet, on record and active, and its age, then returns the result with the receipt time and the receipt unchanged.",
    inputSchema: {
      type: "object",
      properties: {
        wallet: { type: "string", description: "The wallet you are about to pay (0x address)" },
        receipt: {
          type: "object",
          description: "The receipt object Proof Rail returned (schema proof_rail.payee_check.v1)",
        },
        maxAgeHours: { type: "number", minimum: 0, maximum: 720, default: 24 },
      },
      required: ["wallet", "receipt"],
      additionalProperties: false,
    },
    async run(args) {
      const wallet = args.wallet;
      if (typeof wallet !== "string" || !isAddress(wallet)) {
        throw new PayeeInputError("wallet must be a 0x address");
      }
      if (!args.receipt || typeof args.receipt !== "object" || Array.isArray(args.receipt)) {
        throw new PayeeInputError("receipt must be the object Proof Rail returned");
      }
      const max = args.maxAgeHours === undefined ? 24 : Number(args.maxAgeHours);
      if (!Number.isFinite(max) || max < 0 || max > 720) {
        throw new PayeeInputError("maxAgeHours must be between 0 and 720");
      }
      return checkPayeeReceipt(args.receipt, wallet, max, now());
    },
  };
}
