// Security report 2026-12-13: the jobs, services and signal record tools took every contract
// address from the run file and only checked that code sat there, so an edited run file produced a
// "verified" record naming contracts the signer never deployed. Each CREATE is now proven: its
// address follows from the sender and nonce, and the chain's own receipt for that transaction
// names the same sender and the same new contract (as record.ts already did for the token).

import { getAddress, getContractAddress, type Address, type Hash, type PublicClient } from "viem";

export interface RunCreate {
  transactionType?: string;
  contractName?: string | null;
  contractAddress?: string;
  hash?: string | null;
  transaction?: { from?: string; nonce?: string | number };
}

type Reader = Pick<PublicClient, "getTransactionReceipt"> &
  Partial<Pick<PublicClient, "getTransactionCount" | "getBlockNumber" | "getBlock">>;

/**
 * The hash of the transaction `from` sent with `nonce`, found on chain: the first block after
 * which the sender's nonce passed `nonce` holds it. A dry-run file signed on the Deploy screen has
 * no hashes, so the record tools look them up instead of trusting a hash typed into the file.
 */
export async function findSentTransaction(
  client: Reader,
  from: Address,
  nonce: bigint,
): Promise<Hash | undefined> {
  const { getTransactionCount, getBlockNumber, getBlock } = client;
  if (!getTransactionCount || !getBlockNumber || !getBlock) return undefined;
  const sentBy = async (blockNumber: bigint) =>
    BigInt(await getTransactionCount({ address: from, blockNumber })) > nonce;
  let hi = await getBlockNumber();
  if (!(await sentBy(hi))) return undefined;
  let lo = 0n;
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if (await sentBy(mid)) hi = mid;
    else lo = mid + 1n;
  }
  const block = await getBlock({ blockNumber: hi, includeTransactions: true });
  const tx = block.transactions.find(
    (t) => typeof t !== "string" && getAddress(t.from) === from && BigInt(t.nonce) === nonce,
  );
  return typeof tx === "object" ? tx.hash : undefined;
}

export async function proveCreates(
  client: Reader,
  txs: readonly RunCreate[],
  check: (ok: boolean, what: string) => void,
): Promise<void> {
  for (const t of txs) {
    if (t.transactionType !== "CREATE") continue;
    const name = t.contractName ?? "contract";
    const from = t.transaction?.from;
    const nonce = t.transaction?.nonce;
    if (!from || nonce === undefined || !t.contractAddress) {
      check(false, `${name}: the run file names its sender, nonce and address`);
      continue;
    }
    const derived = getContractAddress({ from: getAddress(from), nonce: BigInt(nonce) });
    const hash = t.hash ?? (await findSentTransaction(client, getAddress(from), BigInt(nonce)));
    if (!hash) {
      check(
        false,
        `${name}: the chain has a transaction from ${getAddress(from)} with nonce ${BigInt(nonce).toString()}`,
      );
      continue;
    }
    check(
      derived === getAddress(t.contractAddress),
      `${name} address ${derived} follows from sender and nonce ${BigInt(nonce).toString()}`,
    );
    try {
      const receipt = await client.getTransactionReceipt({ hash: hash as Hash });
      check(
        receipt.status === "success" &&
          getAddress(receipt.from) === getAddress(from) &&
          receipt.contractAddress !== null &&
          receipt.contractAddress !== undefined &&
          getAddress(receipt.contractAddress) === derived,
        `${name}: the chain's receipt for ${hash} created ${derived} from ${getAddress(from)}`,
      );
    } catch {
      check(false, `${name}: the chain has a receipt for ${hash}`);
    }
  }
}
