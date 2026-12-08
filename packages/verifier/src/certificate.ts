// The work certificate (ARLWorkCertificate, docs/mainnet-services.md "Work certificate"): a
// soulbound token for each job that the verified evaluator approved and the escrow paid out.
// Anyone may mint it and it always goes to the job's provider, so a validator that sets
// ARL_CERTIFICATE mints it as part of its keeper work: once for every completed job of its
// escrow it has not been minted for yet, and again whenever one of its jobs settles.

import { parseAbi, type Address, type Hex, type PublicClient } from "viem";

import { checkChain, jobsAbi, type Wallet } from "./chain.ts";

export const certificateAbi = parseAbi([
  "function escrowCount() view returns (uint256)",
  "function escrowAt(uint256 index) view returns (address jobs, address evaluator)",
  "function tokenIdOf(uint256 escrow, uint256 jobId) pure returns (uint256)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function mint(uint256 escrow, uint256 jobId) returns (uint256)",
]);

/** ARLJobs.JobStatus.Completed: the escrow paid the provider. */
export const COMPLETED = 3;

/** The certificate contract and the index under which it lists this validator's escrow. */
export interface CertificateTarget {
  certificate: Address;
  escrowIndex: bigint;
  jobs: Address;
  evaluator: Address;
}

/**
 * The index under which `certificate` lists the escrow of `evaluator`, or null when it does not
 * list that evaluator (a certificate for other escrows: this validator mints nothing).
 */
export async function certificateTarget(
  client: PublicClient,
  certificate: Address,
  evaluator: Address,
): Promise<CertificateTarget | null> {
  const count = await client.readContract({
    address: certificate,
    abi: certificateAbi,
    functionName: "escrowCount",
  });
  for (let i = 0n; i < count; i++) {
    const [jobs, listed] = await client.readContract({
      address: certificate,
      abi: certificateAbi,
      functionName: "escrowAt",
      args: [i],
    });
    if (listed.toLowerCase() === evaluator.toLowerCase()) {
      return { certificate, escrowIndex: i, jobs, evaluator };
    }
  }
  return null;
}

/** Whether job `jobId` is completed through this evaluator and has no certificate yet. */
export async function certificateDue(
  client: PublicClient,
  target: CertificateTarget,
  jobId: bigint,
): Promise<boolean> {
  const job = await client.readContract({
    address: target.jobs,
    abi: jobsAbi,
    functionName: "getJob",
    args: [jobId],
  });
  if (job.status !== COMPLETED || job.evaluator.toLowerCase() !== target.evaluator.toLowerCase()) {
    return false;
  }
  const tokenId = await client.readContract({
    address: target.certificate,
    abi: certificateAbi,
    functionName: "tokenIdOf",
    args: [target.escrowIndex, jobId],
  });
  // ownerOf reverts for a token that does not exist yet.
  return client
    .readContract({
      address: target.certificate,
      abi: certificateAbi,
      functionName: "ownerOf",
      args: [tokenId],
    })
    .then(
      () => false,
      () => true,
    );
}

/** Mints the certificate of job `jobId` (to its provider). */
export async function mintCertificate(
  wallet: Wallet,
  client: PublicClient,
  target: CertificateTarget,
  jobId: bigint,
): Promise<Hex> {
  checkChain(await client.getChainId());
  const hash = await wallet.writeContract({
    address: target.certificate,
    abi: certificateAbi,
    functionName: "mint",
    args: [target.escrowIndex, jobId],
  });
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
  return hash;
}

/**
 * Mints every missing certificate of the escrow, job 1 upwards until the first id the escrow does
 * not hold. A mint that fails is logged and tried again on the next run.
 */
export async function mintMissingCertificates(
  wallet: Wallet,
  client: PublicClient,
  target: CertificateTarget,
  log: (event: Record<string, unknown>) => void = () => undefined,
): Promise<number> {
  let minted = 0;
  for (let jobId = 1n; ; jobId++) {
    const job = await client
      .readContract({ address: target.jobs, abi: jobsAbi, functionName: "getJob", args: [jobId] })
      .catch(() => null);
    if (job === null || /^0x0{40}$/i.test(job.client)) return minted;
    if (!(await certificateDue(client, target, jobId))) continue;
    try {
      const tx = await mintCertificate(wallet, client, target, jobId);
      minted++;
      log({ jobId: jobId.toString(), event: "certificate", tx });
    } catch (e) {
      log({
        jobId: jobId.toString(),
        event: "certificate-pending",
        reason: e instanceof Error ? e.message : String(e),
      });
    }
  }
}
