import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import type { Address, Hex } from "viem";

import { checkFundedJob } from "../src/escrowProvider.ts";
import type { EscrowOffer } from "../src/payVerified.ts";
import { VerifiedJobError, type VerifiedClients } from "../src/verified.ts";

const JOBS: Address = "0x00000000000000000000000000000000000000A1";
const EVALUATOR: Address = "0x00000000000000000000000000000000000000b2";
const PROVIDER: Address = "0x00000000000000000000000000000000000000C3";
const CLIENT: Address = "0x00000000000000000000000000000000000000d4";
const COMMITTEE: Address[] = [
  "0x0000000000000000000000000000000000000011",
  "0x0000000000000000000000000000000000000022",
  "0x0000000000000000000000000000000000000033",
];
const SPEC_HASH: Hex = `0x${"5".repeat(64)}`;
const NOW = 1_800_000_000n;

const offer: EscrowOffer = {
  scheme: "arl-escrow",
  network: "eip155:8453",
  jobs: JOBS,
  evaluator: EVALUATOR,
  provider: PROVIDER,
  specUri: "https://example.org/spec.json",
  specHash: SPEC_HASH,
  budget: 5n * 10n ** 18n,
  committee: COMMITTEE,
  threshold: 2,
  voteWindow: 3_600n,
  challengeWindow: 86_400n,
  bond: 100n * 10n ** 18n,
  expiresIn: 400_000n,
};

const job = {
  id: 7n,
  client: CLIENT,
  provider: PROVIDER,
  evaluator: EVALUATOR,
  description: offer.specUri,
  budget: offer.budget,
  expiredAt: NOW + 400_000n,
  status: 1,
  hook: "0x0000000000000000000000000000000000000000",
};
const config = {
  // ARLVerifiedEvaluator.Tier.Reexecution, the tier a pay-on-proof client configures.
  tier: 1,
  threshold: 2,
  voteWindow: 3_600n,
  challengeWindow: 86_400n,
  bond: offer.bond,
  providerAgentId: 0n,
  specHash: SPEC_HASH,
  committee: COMMITTEE,
};

function chain(over: { job?: Partial<typeof job>; config?: Partial<typeof config> } = {}) {
  return {
    getChainId: () => Promise.resolve(8453),
    getBlock: () => Promise.resolve({ timestamp: NOW }),
    readContract: ({ functionName }: { functionName: string }) =>
      Promise.resolve(
        functionName === "getJob" ? { ...job, ...over.job } : { ...config, ...over.config },
      ),
  } as unknown as VerifiedClients["publicClient"];
}

const HEADER = `8453:${JOBS}:7`;

describe("checkFundedJob", () => {
  it("accepts a funded job that carries the offer's terms", async () => {
    const paid = await checkFundedJob(chain(), offer, HEADER);
    assert.equal(paid.jobId, 7n);
    assert.equal(paid.client.toLowerCase(), CLIENT.toLowerCase());
  });

  it("refuses a job whose windows, bond or spec address differ from the offer", async () => {
    const refused = async (over: Parameters<typeof chain>[0], reason: RegExp) =>
      assert.rejects(checkFundedJob(chain(over), offer, HEADER), (e: unknown) => {
        assert.ok(e instanceof VerifiedJobError);
        assert.match(e.message, reason);
        return true;
      });
    // A bond no validator will lock, or windows no validator accepts: the committee never
    // forms, the answer would be given and the escrow returned at the deadline.
    await refused({ config: { bond: 10n ** 27n } }, /another bond/);
    await refused({ config: { bond: 0n } }, /another bond/);
    await refused({ config: { voteWindow: 60n } }, /another vote window/);
    await refused({ config: { challengeWindow: 3_600n } }, /another challenge window/);
    await refused(
      { job: { description: "https://example.org/other.json" } },
      /another spec address/,
    );
    await refused({ job: { budget: 1n } }, /another budget/);
  });

  // Security report 2026-12-26: the tier is written into the provider's reputation record
  // ("reexecution", "attested"), and the check did not read it, so a client could have a
  // re-executed answer recorded as an attested one.
  it("refuses a job configured in another tier than re-execution", async () => {
    for (const tier of [0, 2]) {
      await assert.rejects(checkFundedJob(chain({ config: { tier } }), offer, HEADER), (e) => {
        assert.ok(e instanceof VerifiedJobError);
        assert.match(e.message, /another tier/);
        return true;
      });
    }
  });
});
