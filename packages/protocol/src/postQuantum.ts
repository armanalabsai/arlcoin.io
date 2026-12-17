// arl-pq/1: post-quantum signatures on ARL verdicts. A validator signs each verdict twice: with
// its Ethereum key (EIP-712, arl-attestation/1, what the stake on Base is tied to) and with an
// ML-DSA-87 key (FIPS 204, NIST security category 5, the size the US NSA's CNSA 2.0 suite requires) over the same EIP-712 digest. A verdict
// signed today therefore stays unforgeable after an attacker can break the elliptic-curve
// signature: the ML-DSA signature cannot be produced without the ML-DSA secret key.
//
// The ML-DSA key is tied to the validator's address once, by a `binding`: an EIP-191 signature of
// the validator's Ethereum key over the key's fingerprint. A binding made while elliptic-curve
// signatures are still safe proves which ML-DSA key belongs to which staked address; afterwards
// the ML-DSA signature alone carries the proof.
//
// The ML-DSA secret key is generated from its own random seed and kept apart from the Ethereum
// key. It must never be derived from the Ethereum key: whoever recovers that key would then
// recover this one too.

import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import {
  bytesToHex,
  hexToBytes,
  isHex,
  keccak256,
  recoverMessageAddress,
  type Address,
  type Hex,
} from "viem";

export const POST_QUANTUM_VERSION = "arl-pq/1";

/** ML-DSA-87 sizes in bytes (FIPS 204, table 2). */
export const PQ_PUBLIC_KEY_BYTES = 2592;
export const PQ_SIGNATURE_BYTES = 4627;
const BINDING_BYTES = 65;

/** The FIPS 204 context string: an ML-DSA signature made for ARL verdicts verifies nowhere else. */
const CONTEXT = new TextEncoder().encode("arl-pq/1 verdict");

/** The post-quantum part of a signed verdict. */
export interface PostQuantumProof {
  /** The ML-DSA-87 public key, hex. */
  publicKey: Hex;
  /** The ML-DSA-87 signature over the verdict's EIP-712 digest, hex. */
  signature: Hex;
  /** The validator's EIP-191 signature over `pqKeyBindingMessage(signer, publicKey)`. */
  binding: Hex;
}

/** A validator's ML-DSA key pair. Keep `secretKey` (and the seed) private. */
export interface PostQuantumKey {
  publicKey: Hex;
  secretKey: Hex;
}

/** Creates an ML-DSA-87 key pair from a 32-byte random seed (crypto.getRandomValues when absent). */
export function pqKeygen(seed?: Uint8Array): PostQuantumKey {
  const s = seed ?? crypto.getRandomValues(new Uint8Array(32));
  if (s.length !== 32) throw new Error("the seed must be 32 bytes");
  const { publicKey, secretKey } = ml_dsa87.keygen(s);
  return { publicKey: bytesToHex(publicKey), secretKey: bytesToHex(secretKey) };
}

/** The fingerprint of an ML-DSA public key: keccak256 of its bytes. */
export function pqKeyFingerprint(publicKey: Hex): Hex {
  return keccak256(publicKey);
}

/** The text a validator's Ethereum key signs (EIP-191) to bind its ML-DSA key to its address. */
export function pqKeyBindingMessage(signer: Address, publicKey: Hex): string {
  return `${POST_QUANTUM_VERSION} key\naddress: ${signer.toLowerCase()}\nkey: ${pqKeyFingerprint(publicKey)}`;
}

/** Signs a verdict digest (`verdictDigest`) with the ML-DSA secret key. */
export function pqSignDigest(secretKey: Hex, digest: Hex): Hex {
  return bytesToHex(ml_dsa87.sign(hexToBytes(digest), hexToBytes(secretKey), { context: CONTEXT }));
}

function hexOfLength(value: unknown, bytes: number): value is Hex {
  return typeof value === "string" && isHex(value) && value.length === 2 + 2 * bytes;
}

/** Checks the shape of a post-quantum proof; returns null when it is malformed. */
export function parsePostQuantumProof(value: unknown): PostQuantumProof | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (
    !hexOfLength(v.publicKey, PQ_PUBLIC_KEY_BYTES) ||
    !hexOfLength(v.signature, PQ_SIGNATURE_BYTES) ||
    !hexOfLength(v.binding, BINDING_BYTES)
  ) {
    return null;
  }
  return { publicKey: v.publicKey, signature: v.signature, binding: v.binding };
}

/**
 * True when `proof` is valid for `signer` and `digest`: the binding was signed by `signer` for this
 * ML-DSA key, and the ML-DSA signature verifies over the digest.
 */
export async function checkPostQuantumProof(
  proof: PostQuantumProof,
  signer: Address,
  digest: Hex,
): Promise<boolean> {
  try {
    const bound = await recoverMessageAddress({
      message: pqKeyBindingMessage(signer, proof.publicKey),
      signature: proof.binding,
    });
    if (bound.toLowerCase() !== signer.toLowerCase()) return false;
    return ml_dsa87.verify(
      hexToBytes(proof.signature),
      hexToBytes(digest),
      hexToBytes(proof.publicKey),
      { context: CONTEXT },
    );
  } catch {
    return false;
  }
}
