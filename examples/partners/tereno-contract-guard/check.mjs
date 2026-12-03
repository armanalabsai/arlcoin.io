// Re-checks a contract-guard evidence file with no network and no dependencies.
//
//   node check.mjs <evidence.json> <result.json>
//
// The evidence pins one contract at one block: its runtime code, the EIP-1967 implementation slot
// and what the provider claims about it. This script recomputes every claimed field from the
// pinned data, writes the result as canonical JSON and exits 0 only when the claim is reproduced.
// It runs inside an ARL re-execution job (arl-reexec/1), so a validator approves the job only when
// its own run gives the same result file.

import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// --- keccak256 (Ethereum's, not NIST SHA3) -------------------------------------------------------

const MASK = (1n << 64n) - 1n;
const RC = [
  0x0000000000000001n,
  0x0000000000008082n,
  0x800000000000808an,
  0x8000000080008000n,
  0x000000000000808bn,
  0x0000000080000001n,
  0x8000000080008081n,
  0x8000000000008009n,
  0x000000000000008an,
  0x0000000000000088n,
  0x0000000080008009n,
  0x000000008000000an,
  0x000000008000808bn,
  0x800000000000008bn,
  0x8000000000008089n,
  0x8000000000008003n,
  0x8000000000008002n,
  0x8000000000000080n,
  0x000000000000800an,
  0x800000008000000an,
  0x8000000080008081n,
  0x8000000000008080n,
  0x0000000080000001n,
  0x8000000080008008n,
];
// Rotation of lane x + 5y.
const ROT = [
  0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14,
];
const rotl = (v, n) => (n === 0 ? v : ((v << BigInt(n)) | (v >> BigInt(64 - n))) & MASK);

function permute(a) {
  for (let round = 0; round < 24; round++) {
    const c = [0, 1, 2, 3, 4].map((x) => a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20]);
    for (let x = 0; x < 5; x++) {
      const d = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1);
      for (let y = 0; y < 25; y += 5) a[x + y] ^= d;
    }
    const b = new Array(25);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(a[x + 5 * y], ROT[x + 5 * y]);
      }
    }
    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x++) {
        a[x + y] = b[x + y] ^ (~b[((x + 1) % 5) + y] & MASK & b[((x + 2) % 5) + y]);
      }
    }
    a[0] ^= RC[round];
  }
}

export function keccak256(bytes) {
  const rate = 136;
  const padded = new Uint8Array(Math.ceil((bytes.length + 1) / rate) * rate);
  padded.set(bytes);
  padded[bytes.length] ^= 0x01;
  padded[padded.length - 1] ^= 0x80;
  const a = new Array(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) {
      let lane = 0n;
      for (let j = 7; j >= 0; j--) lane = (lane << 8n) | BigInt(padded[off + 8 * i + j]);
      a[i] ^= lane;
    }
    permute(a);
  }
  let hex = "";
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 8; j++) {
      hex += Number((a[i] >> BigInt(8 * j)) & 0xffn)
        .toString(16)
        .padStart(2, "0");
    }
  }
  return `0x${hex}`;
}

// --- the check -----------------------------------------------------------------------------------

/** bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1) */
export const EIP1967_IMPLEMENTATION_SLOT =
  "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

/** Functions whose presence in the dispatcher is a signal worth reporting. */
export const SIGNALS = [
  "pause()",
  "unpause()",
  "paused()",
  "owner()",
  "upgradeTo(address)",
  "upgradeToAndCall(address,bytes)",
  "mint(address,uint256)",
];

const HEX = /^0x([0-9a-fA-F]{2})*$/;

function hexToBytes(hex, what) {
  if (typeof hex !== "string" || !HEX.test(hex)) throw new Error(`${what} is not 0x hex`);
  const out = new Uint8Array((hex.length - 2) / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(2 + 2 * i, 4 + 2 * i), 16);
  return out;
}

/** The 4-byte values pushed by PUSH4 in the code, walking opcodes so push data is skipped. */
export function pushedSelectors(code) {
  const found = new Set();
  for (let pc = 0; pc < code.length; pc++) {
    const op = code[pc];
    if (op >= 0x60 && op <= 0x7f) {
      const n = op - 0x5f;
      if (n === 4 && pc + 4 < code.length) {
        let s = "0x";
        for (let k = 1; k <= 4; k++) s += code[pc + k].toString(16).padStart(2, "0");
        found.add(s);
      }
      pc += n;
    }
  }
  return found;
}

export function check(evidence) {
  if (evidence.version !== "contract-guard-evidence/1") throw new Error("unknown evidence version");
  const code = hexToBytes(evidence.runtime_code, "runtime_code");
  const slotValue = evidence.storage?.[EIP1967_IMPLEMENTATION_SLOT];
  const slot = hexToBytes(slotValue ?? `0x${"00".repeat(32)}`, "implementation slot");
  if (slot.length !== 32) throw new Error("implementation slot is not 32 bytes");
  const implementation = `0x${[...slot.slice(12)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const isProxy = slot.some((b) => b !== 0);

  const pushed = pushedSelectors(code);
  const selectors = {};
  for (const sig of SIGNALS) {
    selectors[sig] = pushed.has(keccak256(new TextEncoder().encode(sig)).slice(0, 10));
  }

  const computed = {
    code_keccak256: keccak256(code),
    code_size: code.length,
    has_code: code.length > 0,
    is_eip1967_proxy: isProxy,
    eip1967_implementation: isProxy ? implementation : null,
    selectors,
  };
  const claimed = evidence.claimed ?? {};
  const mismatches = Object.keys(claimed)
    .filter((k) => canonical(claimed[k]) !== canonical(computed[k]))
    .sort();
  return {
    version: "contract-guard-check/1",
    chain_id: evidence.chain_id,
    block_number: evidence.block_number,
    block_hash: evidence.block_hash,
    address: String(evidence.address).toLowerCase(),
    computed,
    claimed_fields: Object.keys(claimed).sort(),
    mismatches,
    matches_claim: Object.keys(claimed).length > 0 && mismatches.length === 0,
  };
}

/** Canonical JSON: keys sorted, no whitespace. */
export function canonical(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  return `{${Object.keys(v)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
    .join(",")}}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [evidencePath, resultPath] = process.argv.slice(2);
  if (!evidencePath || !resultPath) {
    console.error("usage: node check.mjs <evidence.json> <result.json>");
    process.exit(2);
  }
  const result = check(JSON.parse(readFileSync(evidencePath, "utf8")));
  writeFileSync(resultPath, `${canonical(result)}\n`);
  process.exit(result.matches_claim ? 0 : 1);
}
