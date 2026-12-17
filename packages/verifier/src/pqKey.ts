// The validator's arl-pq/1 key (ML-DSA-87): read from its own file, or made on first start from a
// fresh random seed and written there with owner-only permissions. It is never derived from the
// Ethereum key, so recovering that key does not recover this one. The binding (the Ethereum key's
// EIP-191 signature over the ML-DSA key's fingerprint) is made once here and sent with every
// verdict.

import { readFile, rename, writeFile } from "node:fs/promises";

import type { Hex, LocalAccount } from "viem";
import { isHex } from "viem";

import { pqKeyBindingMessage, pqKeygen, type PostQuantumKey } from "@arl/protocol";

export interface ValidatorPqKey {
  key: PostQuantumKey;
  binding: Hex;
}

function parseKeyFile(text: string): PostQuantumKey {
  const v = JSON.parse(text) as Record<string, unknown>;
  if (v.version !== "arl-pq/1" || !isHex(v.publicKey) || !isHex(v.secretKey)) {
    throw new Error("the post-quantum key file is not an arl-pq/1 key");
  }
  return { publicKey: v.publicKey, secretKey: v.secretKey };
}

/** Reads the ML-DSA key at `path`, making and saving a new one when the file does not exist. */
export async function loadPqKey(path: string, account: LocalAccount): Promise<ValidatorPqKey> {
  let key: PostQuantumKey;
  try {
    key = parseKeyFile(await readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    key = pqKeygen();
    const body = JSON.stringify({ version: "arl-pq/1", algorithm: "ML-DSA-87", ...key });
    await writeFile(`${path}.tmp`, body, { mode: 0o600 });
    await rename(`${path}.tmp`, path);
  }
  const binding = await account.signMessage({
    message: pqKeyBindingMessage(account.address, key.publicKey),
  });
  return { key, binding };
}
