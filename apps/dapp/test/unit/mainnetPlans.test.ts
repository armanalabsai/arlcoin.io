import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, mock } from "node:test";

import { getContractAddress } from "viem";

import {
  CREATE2_DEPLOYER,
  DeployRunError,
  describeStep,
  parseRun,
  recordCommand,
  zkLibraryAddress,
} from "../../lib/deploySteps.ts";
import { TGE_DATE } from "../../lib/network.ts";
import { EVALUATOR_V4_ARTIFACTS } from "../fixtures/deploy/evaluatorV4Artifacts.ts";
import { EVALUATOR_V6_ARTIFACTS } from "../fixtures/deploy/evaluatorV6Artifacts.ts";
import { EVALUATOR_V7_ARTIFACTS } from "../fixtures/deploy/evaluatorV7Artifacts.ts";
import { EVALUATOR_V8_ARTIFACTS } from "../fixtures/deploy/evaluatorV8Artifacts.ts";
import { EVALUATOR_V10_ARTIFACTS } from "../fixtures/deploy/evaluatorV10Artifacts.ts";
import { EVALUATOR_V11_ARTIFACTS } from "../fixtures/deploy/evaluatorV11Artifacts.ts";
import { EVALUATOR_V9_ARTIFACTS } from "../fixtures/deploy/evaluatorV9Artifacts.ts";
import { JOBS_V2_ARTIFACTS } from "../fixtures/deploy/jobsV2Artifacts.ts";
import { JOBS_V3_ARTIFACTS } from "../fixtures/deploy/jobsV3Artifacts.ts";
import { RELEASE_ARTIFACTS } from "../fixtures/deploy/releaseArtifacts.ts";
import { SIGNAL_ARTIFACTS, SIGNAL_ZK_ARTIFACTS } from "../fixtures/deploy/signalArtifacts.ts";

// The Base Mainnet contract run published for TGE day (apps/dapp/public/plans/8453-deploy.json),
// taken from the mainnet fork rehearsal with the real signers. It must load on the deploy screen
// once Base Mainnet opens and create exactly the addresses in docs/mainnet-plan.md. The Safe run
// names the Safe owners, so it stays out of the repository and is handed to the owner directly.
const plan = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../public/plans/${name}.json`, import.meta.url), "utf8"),
  ) as unknown;
const doc = readFileSync(new URL("../../../../docs/mainnet-plan.md", import.meta.url), "utf8");
const docServices = readFileSync(
  new URL("../../../../docs/mainnet-services.md", import.meta.url),
  "utf8",
);
const planned = (label: string) =>
  new RegExp(`\\| ${label} +\\| \`(0x[0-9a-fA-F]{40})\``).exec(doc)?.[1]?.toLowerCase();

const afterTge = <T>(f: () => T): T => {
  mock.timers.enable({ apis: ["Date"], now: Date.parse(TGE_DATE) + 60_000 });
  try {
    return f();
  } finally {
    mock.timers.reset();
  }
};

describe("Base Mainnet plans for TGE day", () => {
  it("deploys the ARL contracts at nonces 12 to 15, the token at the planned address", () => {
    const run = afterTge(() => parseRun(plan("8453-deploy"), RELEASE_ARTIFACTS));
    assert.equal(run.chainId, 8453);
    assert.deepEqual(
      run.steps.map((s) => (s.kind === "create" ? s.contract : s.kind)),
      ["ARLVestingWallet", "ARLVestingWallet", "ARLTimelock", "ARLToken"],
    );
    const token = run.steps[3];
    assert.equal(token?.kind, "create");
    if (token?.kind === "create") {
      assert.equal(token.nonce, 15);
      assert.equal(token.address, getContractAddress({ from: run.from, nonce: 15n }));
      assert.equal(token.address.toLowerCase(), planned("ARL token"));
    }
    assert.equal(run.from.toLowerCase(), "0xe033104ae32fc7e13263b7aed577ab20d6e47eaa");
    assert.ok(recordCommand(run, "x.json").command.includes(" https://mainnet.base.org "));
  });
});

// The network services on Base Mainnet (docs/mainnet-services.md): the arbiter Safe of the
// verified evaluator at nonce 19, the escrow paid in ARL at nonce 21 (nonce 20 was a plain transfer)
// and its evaluator at nonce 22 (signed from the earlier plan), then the escrow paid in USDC and its
// evaluator, bonded in ARL, at nonces 23 and 24.
describe("Base Mainnet plans for the verified jobs", () => {
  it("creates the 2-of-3 arbiter Safe of the three arbiters", () => {
    const run = afterTge(() => parseRun(plan("8453-arbiter-safe"), RELEASE_ARTIFACTS));
    assert.equal(run.chainId, 8453);
    assert.equal(run.steps.length, 1);
    const safe = run.steps[0];
    assert.equal(safe?.kind, "safe");
    if (safe?.kind === "safe") {
      assert.equal(safe.nonce, 19);
      assert.equal(safe.threshold, 2n);
      assert.equal(safe.owners.length, 3);
    }
    const record = recordCommand(run, "x.json");
    assert.equal(record.kind, "arbiter");
    assert.ok(!record.command.includes("8453-safes.json"));
  });

  // Both plans were built before the audit fixes of 2026-10-28 (F-3: one-year cap on a job's
  // deadline) and were never signed. The current build refuses them; their -v2 replacements are
  // built from the fixed code.
  for (const name of ["8453-verified-jobs-usdc", "8453-verified-jobs-arl"]) {
    it(`refuses ${name}: pre-audit bytecode, do not use`, () => {
      assert.throws(() => afterTge(() => parseRun(plan(name))), /ARLJobs|code/);
    });
  }

  // Built from the code with the 2026-10-28 audit fixes (F-2, F-3) at the same nonces, and
  // executed. Their evaluators predate the fix of the 2026-10-31 report (acceptance closed when
  // voting started), so the current build refuses them; the tests read them against the build
  // they were made from.
  const pairs = [
    {
      name: "8453-verified-jobs-usdc-v2",
      nonce: 23,
      token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      jobs: "0xc833140D2eE8607fd41662cffFAc557f3D535bE6",
      evaluator: "0x4f7f61916d65ff9E7C5F62468a18E37d4Fb07FA7",
      record: "8453-jobs-usdc.json",
    },
    {
      name: "8453-verified-jobs-arl-v2",
      nonce: 25,
      token: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
      jobs: "0x4664d58FAFFb6ab1cf36717c70058a323E2A98f9",
      evaluator: "0xa2f8945f301C46f2649b79Cd42A7eb1102e9009E",
      record: "8453-jobs.json",
    },
  ];
  for (const p of pairs) {
    it(`creates ${p.name}: escrow at nonce ${String(p.nonce)} and its evaluator bonded in ARL`, () => {
      assert.throws(
        () => afterTge(() => parseRun(plan(p.name))),
        /ARLVerifiedEvaluator code|code too short/,
      );
      const run = afterTge(() => parseRun(plan(p.name), JOBS_V2_ARTIFACTS));
      assert.deepEqual(
        run.steps.map((s) => (s.kind === "create" ? s.contract : s.kind)),
        ["ARLJobs", "ARLVerifiedEvaluator"],
      );
      const [jobs, evaluator] = run.steps;
      assert.equal(jobs?.kind, "create");
      assert.equal(evaluator?.kind, "create");
      if (jobs?.kind === "create" && evaluator?.kind === "create") {
        assert.equal(jobs.nonce, p.nonce);
        assert.equal(evaluator.nonce, p.nonce + 1);
        assert.equal(jobs.address, getContractAddress({ from: run.from, nonce: BigInt(p.nonce) }));
        assert.equal(jobs.address.toLowerCase(), p.jobs.toLowerCase());
        assert.equal(evaluator.address.toLowerCase(), p.evaluator.toLowerCase());
        assert.equal(String(jobs.args[0]).toLowerCase(), p.token.toLowerCase());
        assert.equal(String(evaluator.args[0]).toLowerCase(), p.jobs.toLowerCase());
        assert.equal(String(evaluator.args[1]), "0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f");
        assert.equal(evaluator.args[3], 100n * 10n ** 18n);
        assert.ok(doc.includes(p.jobs) || docServices.includes(p.jobs));
      }
      const record = recordCommand(run, "x.json");
      assert.equal(record.kind, "jobs");
      assert.ok(record.command.endsWith(p.record));
    });
  }
  // Report 2026-10-31: evaluators with acceptance open until the vote window ends, for the
  // escrows already on chain (nonces 25 and 23), executed on 2026-11-01. Evaluator v4 replaces
  // them, so the current build refuses them; the tests read them against the build they were
  // made from.
  const evaluators = [
    {
      name: "8453-verified-evaluator-arl-v3",
      nonce: 27,
      jobs: "0x4664d58FAFFb6ab1cf36717c70058a323E2A98f9",
      evaluator: "0x817E13e512fF810B0ECe0EE278bf112a3947DAd6",
      stake: "0x0000000000000000000000000000000000000000",
      record: "8453-jobs.json",
    },
    {
      name: "8453-verified-evaluator-usdc-v3",
      nonce: 28,
      jobs: "0xc833140D2eE8607fd41662cffFAc557f3D535bE6",
      evaluator: "0x3F4EA7f388bcFf00267aEB21446ef005Fea784c9",
      stake: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
      record: "8453-jobs-usdc.json",
    },
    // Evaluator v4 (bug bounty reports of 2026-11-03): approvals per deliverable, release and
    // rulings after the deadline. The 2026-11-14 fixes replace its code in the current build, so
    // these are read against the build they were made from too.
    {
      name: "8453-verified-evaluator-arl-v4",
      nonce: 29,
      jobs: "0x4664d58FAFFb6ab1cf36717c70058a323E2A98f9",
      evaluator: "0x5cA6dab18E6b9a5Cd44a4FfFBdf2c5BA3Cd87DfF",
      stake: "0x0000000000000000000000000000000000000000",
      record: "8453-jobs.json",
    },
    {
      name: "8453-verified-evaluator-usdc-v4",
      nonce: 30,
      jobs: "0xc833140D2eE8607fd41662cffFAc557f3D535bE6",
      evaluator: "0x8C017f24615AC749Ec7297FB07b14E558B670CFC",
      stake: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
      record: "8453-jobs-usdc.json",
    },
    // Evaluator v6 (bug bounty reports of 2026-11-16 to 2026-11-18), for the ARLJobs v3 escrows
    // already on chain (nonces 33 and 35). Deployed on 2026-11-19; read against their own build.
    {
      name: "8453-verified-evaluator-arl-v6",
      nonce: 38,
      jobs: "0x9aE99bF9a59aF47E81346B7c0b93Cd2B610455fC",
      evaluator: "0xcF87CF8751648919b5A7F3b45795999dFDeE5861",
      stake: "0x0000000000000000000000000000000000000000",
      record: "8453-jobs.json",
    },
    {
      name: "8453-verified-evaluator-usdc-v6",
      nonce: 39,
      jobs: "0xE3eA0EAEc3Cf9DA2d0856A0f784A4B1671AeFD04",
      evaluator: "0xc121c4fE9460c55d85dE0175C1C7045235f94c07",
      stake: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
      record: "8453-jobs-usdc.json",
    },
    // Evaluator v7 (bug bounty reports of 2026-11-19), for the same escrows. The current build
    // accepts them.
    {
      name: "8453-verified-evaluator-arl-v7",
      nonce: 40,
      jobs: "0x9aE99bF9a59aF47E81346B7c0b93Cd2B610455fC",
      evaluator: "0x0D160C869bd2a7AaEDd29e11fc60fdAEf21c3E28",
      stake: "0x0000000000000000000000000000000000000000",
      record: "8453-jobs.json",
    },
    {
      name: "8453-verified-evaluator-usdc-v7",
      nonce: 41,
      jobs: "0xE3eA0EAEc3Cf9DA2d0856A0f784A4B1671AeFD04",
      evaluator: "0x7A00D45598Da7C13feEA8962fc1110FC4Db4D850",
      stake: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
      record: "8453-jobs-usdc.json",
    },
    // Evaluator v8 (bug bounty reports of 2026-11-19 and 2026-11-20): for the ARL escrow v3 and
    // the USDC escrow v4 (nonce 61). The 2026-11-27 fixes replace its code in the current build,
    // so these are read against the build they were made from.
    {
      name: "8453-verified-evaluator-arl-v8",
      nonce: 63,
      jobs: "0x9aE99bF9a59aF47E81346B7c0b93Cd2B610455fC",
      evaluator: "0xEA538EFb20a254a6Bd6a02FdEe651AE38F14C52e",
      stake: "0x0000000000000000000000000000000000000000",
      record: "8453-jobs.json",
    },
    {
      name: "8453-verified-evaluator-usdc-v8",
      nonce: 64,
      jobs: "0xD6dB1b6CDe5b7f02556A387CE6d111e2A960a448",
      evaluator: "0xB1E469DB9b9203514E7ff93E8b77f60CC74fbC29",
      stake: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
      record: "8453-jobs-usdc.json",
    },
  ];
  for (const p of evaluators) {
    it(`creates ${p.name}: only the evaluator, at nonce ${String(p.nonce)}`, () => {
      const artifacts = p.name.endsWith("-v3")
        ? JOBS_V3_ARTIFACTS
        : p.name.endsWith("-v4")
          ? EVALUATOR_V4_ARTIFACTS
          : p.name.endsWith("-v6")
            ? EVALUATOR_V6_ARTIFACTS
            : p.name.endsWith("-v7")
              ? EVALUATOR_V7_ARTIFACTS
              : p.name.endsWith("-v8")
                ? EVALUATOR_V8_ARTIFACTS
                : undefined;
      if (artifacts) {
        assert.throws(
          () => afterTge(() => parseRun(plan(p.name))),
          /ARLVerifiedEvaluator code|code too short/,
        );
      }
      const run = afterTge(() => parseRun(plan(p.name), artifacts));
      assert.equal(run.steps.length, 1);
      const [evaluator] = run.steps;
      assert.equal(evaluator?.kind, "create");
      if (evaluator?.kind === "create") {
        assert.equal(evaluator.contract, "ARLVerifiedEvaluator");
        assert.equal(evaluator.nonce, p.nonce);
        assert.equal(evaluator.address.toLowerCase(), p.evaluator.toLowerCase());
        assert.equal(String(evaluator.args[0]).toLowerCase(), p.jobs.toLowerCase());
        assert.equal(String(evaluator.args[1]), "0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f");
        assert.equal(evaluator.args[2], 86_400n);
        assert.equal(evaluator.args[3], 100n * 10n ** 18n);
        assert.equal(String(evaluator.args[6]).toLowerCase(), p.stake.toLowerCase());
        assert.ok(docServices.includes(p.evaluator));
      }
      const record = recordCommand(run, "x.json");
      assert.equal(record.kind, "jobs");
      assert.ok(record.command.endsWith(p.record));
    });
  }
  // ARL escrow v4 and USDC escrow v5, each with its evaluator v9 (reports of 2026-11-27: configure
  // after funding, the escrow refused as refund or payment recipient). Executed; the 2026-12-05
  // evaluator fix and the escrow change of the 2026-12-13 review replace their code in the current
  // build, so these are read against the build they were made from.
  const current = [
    {
      name: "8453-verified-jobs-arl-v4",
      nonce: 65,
      token: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
      jobs: "0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f",
      evaluator: "0x752B276908cBAd2646144d5363Af89690682Fc29",
    },
    {
      name: "8453-verified-jobs-usdc-v5",
      nonce: 67,
      token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      jobs: "0xcF00D2Df276D179234A75582eCaa9185342A61B8",
      evaluator: "0x5341Eb853d864B4E9968C855CCcB778a7B1EB0B3",
    },
  ];
  // The v10 release (owner decision of 2026-12-17: every fix ships, the escrow too): a new ARL
  // escrow and a new USDC escrow, each with its evaluator v10. Executed on 2026-12-18; the next
  // revision replaces their code in the current build, so these are read against the build they
  // were made from.
  const v10 = [
    {
      name: "8453-verified-jobs-arl-v5",
      nonce: 76,
      token: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
      jobs: "0xDeF617Db8b0B031AD08Ff1F7F83c0c88753E67Ce",
      evaluator: "0xa1EC6b1b64C406D978761CfFCE6cafbBE1D2410E",
      stake: "0x0000000000000000000000000000000000000000",
    },
    {
      name: "8453-verified-jobs-usdc-v6",
      nonce: 78,
      token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      jobs: "0xED33E6DB11d2cD639e89dbC9a1f790E45326aA85",
      evaluator: "0x21AC269d680E300986C1CfD9934F8F6aD436f055",
      stake: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
    },
  ];
  for (const p of v10) {
    it(`creates ${p.name}: escrow at nonce ${String(p.nonce)} and its evaluator v10`, () => {
      assert.throws(() => afterTge(() => parseRun(plan(p.name))), /code/);
      const run = afterTge(() => parseRun(plan(p.name), EVALUATOR_V10_ARTIFACTS));
      assert.equal(run.from, "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA");
      const [jobs, evaluator] = run.steps;
      assert.equal(run.steps.length, 2);
      if (jobs?.kind !== "create" || evaluator?.kind !== "create") assert.fail("unexpected step");
      assert.equal(jobs.contract, "ARLJobs");
      assert.equal(evaluator.contract, "ARLVerifiedEvaluator");
      assert.equal(jobs.nonce, p.nonce);
      assert.equal(evaluator.nonce, p.nonce + 1);
      assert.equal(jobs.address, getContractAddress({ from: run.from, nonce: BigInt(p.nonce) }));
      assert.equal(jobs.address.toLowerCase(), p.jobs.toLowerCase());
      assert.equal(evaluator.address.toLowerCase(), p.evaluator.toLowerCase());
      assert.equal(String(jobs.args[0]).toLowerCase(), p.token.toLowerCase());
      assert.equal(String(evaluator.args[0]).toLowerCase(), p.jobs.toLowerCase());
      assert.equal(String(evaluator.args[1]), "0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f");
      assert.equal(evaluator.args[2], 86_400n);
      assert.equal(evaluator.args[3], 100n * 10n ** 18n);
      assert.equal(String(evaluator.args[6]).toLowerCase(), p.stake.toLowerCase());
      assert.ok(docServices.includes(p.jobs) && docServices.includes(p.evaluator));
      assert.equal(recordCommand(run, "x.json").kind, "jobs");
    });
  }
  // The v11 release (bug bounty sweep of 2026-12-19): a new ARL escrow and a new USDC escrow, each
  // with its evaluator v11, built from the current code. Executed on 2026-12-19.
  const v11 = [
    {
      name: "8453-verified-jobs-arl-v6",
      nonce: 81,
      token: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
      jobs: "0xb1Ce4aad231F35fEDa052a0baBD997153B8E69D1",
      evaluator: "0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0",
      stake: "0x0000000000000000000000000000000000000000",
    },
    {
      name: "8453-verified-jobs-usdc-v7",
      nonce: 83,
      token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      jobs: "0x5c1F7cD72B9Bd215D2b10f1517a41af5C816B39f",
      evaluator: "0xE139D5822Ef69be67427b0AA60C1572f3A0a909b",
      stake: "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4",
    },
  ];
  for (const p of v11) {
    it(`creates ${p.name}: escrow at nonce ${String(p.nonce)} and its evaluator v11`, () => {
      assert.throws(() => afterTge(() => parseRun(plan(p.name))), /code/);
      const run = afterTge(() => parseRun(plan(p.name), EVALUATOR_V11_ARTIFACTS));
      assert.equal(run.from, "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA");
      const [jobs, evaluator] = run.steps;
      assert.equal(run.steps.length, 2);
      if (jobs?.kind !== "create" || evaluator?.kind !== "create") assert.fail("unexpected step");
      assert.equal(jobs.contract, "ARLJobs");
      assert.equal(evaluator.contract, "ARLVerifiedEvaluator");
      assert.equal(jobs.nonce, p.nonce);
      assert.equal(evaluator.nonce, p.nonce + 1);
      assert.equal(jobs.address.toLowerCase(), p.jobs.toLowerCase());
      assert.equal(evaluator.address.toLowerCase(), p.evaluator.toLowerCase());
      assert.equal(String(jobs.args[0]).toLowerCase(), p.token.toLowerCase());
      assert.equal(String(evaluator.args[0]).toLowerCase(), p.jobs.toLowerCase());
      assert.equal(String(evaluator.args[1]), "0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f");
      assert.equal(evaluator.args[2], 86_400n);
      assert.equal(evaluator.args[3], 100n * 10n ** 18n);
      assert.equal(String(evaluator.args[6]).toLowerCase(), p.stake.toLowerCase());
      assert.ok(docServices.includes(p.jobs) && docServices.includes(p.evaluator));
      assert.equal(recordCommand(run, "x.json").kind, "jobs");
    });
  }
  for (const p of current) {
    it(`creates ${p.name}: escrow at nonce ${String(p.nonce)} and its evaluator`, () => {
      assert.throws(() => afterTge(() => parseRun(plan(p.name))), /code/);
      const run = afterTge(() => parseRun(plan(p.name), EVALUATOR_V9_ARTIFACTS));
      const [jobs, evaluator] = run.steps;
      assert.equal(run.steps.length, 2);
      assert.equal(jobs?.kind, "create");
      assert.equal(evaluator?.kind, "create");
      if (jobs?.kind === "create" && evaluator?.kind === "create") {
        assert.equal(jobs.contract, "ARLJobs");
        assert.equal(evaluator.contract, "ARLVerifiedEvaluator");
        assert.equal(jobs.nonce, p.nonce);
        assert.equal(evaluator.nonce, p.nonce + 1);
        assert.equal(jobs.address.toLowerCase(), p.jobs.toLowerCase());
        assert.equal(evaluator.address.toLowerCase(), p.evaluator.toLowerCase());
        assert.equal(String(jobs.args[0]).toLowerCase(), p.token.toLowerCase());
        assert.equal(String(evaluator.args[0]).toLowerCase(), p.jobs.toLowerCase());
        assert.equal(String(evaluator.args[1]), "0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f");
        assert.ok(docServices.includes(p.jobs) && docServices.includes(p.evaluator));
      }
    });
  }
  // Network services (owner decision of 2026-11-01): compute payment and staking rewards, after
  // the v4 evaluators (nonces 29 and 30).
  it("creates 8453-services: compute payment and staking at nonces 31 and 32", () => {
    assert.throws(() => afterTge(() => parseRun(plan("8453-services"))), /code/);
    const run = afterTge(() => parseRun(plan("8453-services"), EVALUATOR_V11_ARTIFACTS));
    assert.deepEqual(
      run.steps.map((s) => (s.kind === "create" ? s.contract : s.kind)),
      ["ComputePayment", "ARLStakingRewards"],
    );
    const [payment, staking] = run.steps;
    if (payment?.kind === "create" && staking?.kind === "create") {
      assert.equal(payment.nonce, 31);
      assert.equal(staking.nonce, 32);
      assert.equal(payment.address, "0x1bFE932896fdd32175836a7364dcaf53d49EE464");
      assert.equal(staking.address, "0x15e257009BE9B1875fbfa69D291320aaFE3fa102");
      const arl = "0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4";
      assert.equal(String(payment.args[0]), arl);
      assert.equal(String(staking.args[0]), arl);
      assert.equal(String(staking.args[1]), arl);
      assert.equal(String(staking.args[2]), "0xfF12597A671ebAF0cAe37999EE659e03c4f444B5");
      assert.equal(staking.args[3], 180n * 86_400n);
      assert.ok(docServices.includes(payment.address) && docServices.includes(staking.address));
    } else {
      assert.fail("both steps must be creations");
    }
    const record = recordCommand(run, "x.json");
    assert.equal(record.kind, "services");
    assert.ok(record.command.endsWith("8453-services.json"));
  });
});

// The anonymous signals on Base Mainnet (docs/zk-privacy.md): the verifier's RelationsLib through
// the CREATE2 deployer at nonce 53, the verifier at nonce 54 and the contract at nonce 55.
// ZKTranscriptLib is already on Base Mainnet at the address that follows from its code, so the
// run does not create it.
describe("Base Mainnet plan for the anonymous signals", () => {
  const RELATIONS = "0xA7c9Dcd8dad85022f3F3ddA21a470C9c7765F368";
  const TRANSCRIPT = "0xb3d028c39A88bBFbB56973FBB44638345749E96b";
  const parse = (run: unknown) =>
    afterTge(() => parseRun(run, SIGNAL_ARTIFACTS, SIGNAL_ZK_ARTIFACTS));
  interface Tx {
    transactionType: string;
    contractName: string;
    transaction: { to: string | null; input: string };
  }
  const changed = (index: number, change: (t: Tx) => void) => {
    const run = structuredClone(plan("8453-signal")) as { transactions: Tx[] };
    const tx = run.transactions[index];
    if (!tx) throw new Error("no such transaction");
    change(tx);
    return run;
  };
  const refused = (run: unknown, pattern: RegExp) =>
    assert.throws(
      () => parse(run),
      (e: unknown) => e instanceof DeployRunError && pattern.test(e.message),
    );
  // Flips one hex digit of the input at `byte`.
  const flip = (t: Tx, byte: number) => {
    const at = 2 + byte * 2;
    const digit = t.transaction.input[at] === "0" ? "1" : "0";
    t.transaction.input =
      t.transaction.input.slice(0, at) + digit + t.transaction.input.slice(at + 1);
  };

  it("creates the library, the verifier linked to both libraries, and the contract", () => {
    const run = parse(plan("8453-signal"));
    assert.equal(run.chainId, 8453);
    assert.equal(run.from.toLowerCase(), "0xe033104ae32fc7e13263b7aed577ab20d6e47eaa");
    assert.deepEqual(
      run.steps.map((s) => (s.kind === "create" ? s.contract : s.kind)),
      ["library", "verifier", "ARLAnonymousSignal"],
    );
    const [library, verifier, signal] = run.steps;
    if (library?.kind !== "library" || verifier?.kind !== "verifier" || signal?.kind !== "create") {
      assert.fail("unexpected steps");
    }
    assert.equal(library.library, "RelationsLib");
    assert.equal(library.address, RELATIONS);
    assert.equal(library.nonce, 53);
    assert.equal(zkLibraryAddress("RelationsLib", SIGNAL_ZK_ARTIFACTS), RELATIONS);
    assert.equal(zkLibraryAddress("ZKTranscriptLib", SIGNAL_ZK_ARTIFACTS), TRANSCRIPT);
    assert.deepEqual(verifier.libraries, { ZKTranscriptLib: TRANSCRIPT, RelationsLib: RELATIONS });
    assert.equal(verifier.address, getContractAddress({ from: run.from, nonce: 54n }));
    assert.equal(signal.address, getContractAddress({ from: run.from, nonce: 55n }));
    // The contract is created with exactly the verifier of the step before it.
    assert.equal(String(signal.args[0]), verifier.address);

    assert.match(describeStep(library).detail, /CREATE2 deployer/);
    assert.match(
      describeStep(verifier).detail,
      /0xb3d0[0-9a-fA-F]{32}E96b and 0xA7c9[0-9a-fA-F]{32}F368/,
    );
    assert.match(describeStep(signal).detail, /no owner and holds no tokens/);
    const record = recordCommand(run, "x.json");
    assert.equal(record.kind, "signal");
    assert.ok(record.command.includes("signal-record-cli.ts x.json https://mainnet.base.org "));
    assert.ok(record.command.endsWith("8453-signal.json"));
  });

  it("refuses a library that is not the ARL build, salted, or sent elsewhere", () => {
    refused(
      changed(0, (t) => flip(t, 32 + 100)),
      /RelationsLib code is not the ARL build/,
    );
    refused(
      changed(0, (t) => flip(t, 31)),
      /RelationsLib does not use the zero salt/,
    );
    refused(
      changed(0, (t) => {
        t.transaction.input += "00";
      }),
      /RelationsLib has the wrong length/,
    );
    refused(
      changed(0, (t) => {
        t.transaction.to = "0x1111111111111111111111111111111111111111";
      }),
      /not sent to the CREATE2 deployer/,
    );
    refused(
      changed(0, (t) => {
        t.contractName = "OtherLib";
      }),
      /creates an unknown library/,
    );
    assert.equal(CREATE2_DEPLOYER, "0x4e59b44847b379578588920cA78FbF26c0B4956C");
  });

  it("refuses a verifier linked to another library or with changed code", () => {
    for (const link of SIGNAL_ZK_ARTIFACTS.HonkVerifier.links) {
      refused(
        changed(1, (t) => flip(t, link.start + 5)),
        new RegExp(`HonkVerifier is linked to another ${link.library}`),
      );
    }
    refused(
      changed(1, (t) => flip(t, 2000)),
      /HonkVerifier code is not the ARL build/,
    );
    refused(
      changed(1, (t) => {
        t.transaction.input += "00";
      }),
      /HonkVerifier has the wrong length/,
    );
  });

  it("refuses a changed contract, and the same run under another build", () => {
    refused(
      changed(2, (t) => flip(t, 1000)),
      /ARLAnonymousSignal code is not the ARL build/,
    );
    const otherBuild = {
      ...SIGNAL_ZK_ARTIFACTS,
      HonkVerifier: {
        ...SIGNAL_ZK_ARTIFACTS.HonkVerifier,
        blankedCreationHash: `0x${"11".repeat(32)}`,
      },
    };
    assert.throws(
      () => afterTge(() => parseRun(plan("8453-signal"), SIGNAL_ARTIFACTS, otherBuild)),
      (e: unknown) =>
        e instanceof DeployRunError && /HonkVerifier code is not the ARL build/.test(e.message),
    );
  });

  it("refuses a run that mixes the anonymous signals with other contracts", () => {
    const run = parse(plan("8453-signal"));
    const token = afterTge(() => parseRun(plan("8453-deploy"), RELEASE_ARTIFACTS));
    const first = token.steps[0];
    if (!first) assert.fail("no token step");
    assert.throws(
      () => recordCommand({ ...run, steps: [...run.steps, first] }, "x.json"),
      (e: unknown) => e instanceof DeployRunError && /mixes the anonymous signals/.test(e.message),
    );
  });
});

// Celo, BNB Chain, Arbitrum, Optimism and Polygon (contracts/script/DeployChainJobs.s.sol): the same
// escrow and evaluator code as on Base, paid and bonded in the chain's USDC, behind the same 2-of-3
// arbiter Safe, created at the same address. Built from the current code, from the deployer's first three nonces.
describe("Other-chain plans for the verified jobs", () => {
  const chains = [
    {
      name: "42220-verified-jobs-usdc",
      chainId: 42_220,
      rpc: "https://forno.celo.org",
      token: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C",
      minBond: 20_000_000n,
    },
    {
      name: "56-verified-jobs-usdc",
      chainId: 56,
      rpc: "https://bsc-dataseed.bnbchain.org",
      token: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
      minBond: 20n * 10n ** 18n,
    },
    {
      name: "42161-verified-jobs-usdc",
      chainId: 42_161,
      rpc: "https://arb1.arbitrum.io/rpc",
      token: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
      minBond: 20_000_000n,
    },
    {
      name: "10-verified-jobs-usdc",
      chainId: 10,
      rpc: "https://mainnet.optimism.io",
      token: "0x0b2C639c533813f4Aa9D7837cAf62653d097Ff85",
      minBond: 20_000_000n,
    },
    {
      name: "137-verified-jobs-usdc",
      chainId: 137,
      rpc: "https://polygon-bor-rpc.publicnode.com",
      token: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
      minBond: 20_000_000n,
    },
    {
      name: "1-verified-jobs-usdc",
      chainId: 1,
      rpc: "https://ethereum-rpc.publicnode.com",
      token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      minBond: 20_000_000n,
    },
  ];
  const arbiter = "0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f";
  const arbiters = [
    "0x6dcBD851E982C4f2196D85005A7A9a104C4C9DAd",
    "0x5598E36b61b8F513e163D289E3092DF0F9f990a4",
    "0x9065d7e4E5e63e91174A275Aae1a693082Edd0a1",
  ];
  // Built from the v10 build (2026-12-18; Optimism, BNB Chain and Polygon executed); the next
  // revision replaces that code in the current build, so they are read against the v10 set.
  for (const c of chains) {
    it(`${c.name}: arbiter Safe, escrow and evaluator in USDC`, () => {
      const run = parseRun(plan(c.name), EVALUATOR_V10_ARTIFACTS);
      assert.equal(run.chainId, c.chainId);
      assert.equal(run.from, "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA");
      assert.deepEqual(
        run.steps.map((s) => (s.kind === "create" ? s.contract : s.kind)),
        ["safe", "ARLJobs", "ARLVerifiedEvaluator"],
      );
      const [safe, jobs, evaluator] = run.steps;
      if (safe?.kind !== "safe" || jobs?.kind !== "create" || evaluator?.kind !== "create") {
        assert.fail("unexpected steps");
      }
      assert.equal(safe.nonce, 0);
      assert.equal(safe.safe, arbiter);
      assert.equal(safe.threshold, 2n);
      assert.deepEqual(safe.owners, arbiters);
      assert.equal(jobs.nonce, 1);
      assert.equal(String(jobs.args[0]).toLowerCase(), c.token.toLowerCase());
      assert.equal(evaluator.nonce, 2);
      assert.equal(String(evaluator.args[0]), jobs.address);
      assert.equal(String(evaluator.args[1]), arbiter);
      assert.equal(evaluator.args[2], 86_400n);
      assert.equal(evaluator.args[3], c.minBond);
      assert.equal(String(evaluator.args[4]), "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432");
      assert.equal(String(evaluator.args[5]), "0x8004BAa17C55a88189AE136b182e5fdA19dE9b63");
      assert.equal(String(evaluator.args[6]), "0x0000000000000000000000000000000000000000");
      const record = recordCommand(run, "x.json");
      assert.equal(record.kind, "jobs");
      assert.ok(record.command.includes(c.rpc));
      assert.ok(record.command.includes(`deployments/${String(c.chainId)}-jobs.json`));
    });
  }
});

// The v11 release on BNB Chain, Optimism and Polygon (2026-12-19): the escrow and evaluator rebuilt
// from the current code at the deployer's nonces 3 and 4, the same address on each chain.
describe("Other-chain plans of the v11 release", () => {
  const chains = [
    {
      name: "56-verified-jobs-usdc-v2",
      chainId: 56,
      minBond: 20n * 10n ** 18n,
      token: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
    },
    {
      name: "10-verified-jobs-usdc-v2",
      chainId: 10,
      minBond: 20_000_000n,
      token: "0x0b2C639c533813f4Aa9D7837cAf62653d097Ff85",
    },
    {
      name: "137-verified-jobs-usdc-v2",
      chainId: 137,
      minBond: 20_000_000n,
      token: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
    },
  ];
  for (const c of chains) {
    it(`${c.name}: escrow and evaluator v11 at nonces 3 and 4`, () => {
      assert.throws(() => parseRun(plan(c.name)), /code/);
      const run = parseRun(plan(c.name), EVALUATOR_V11_ARTIFACTS);
      assert.equal(run.chainId, c.chainId);
      assert.equal(run.from, "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA");
      const [jobs, evaluator] = run.steps;
      assert.equal(run.steps.length, 2);
      if (jobs?.kind !== "create" || evaluator?.kind !== "create") assert.fail("unexpected step");
      assert.equal(jobs.nonce, 3);
      assert.equal(evaluator.nonce, 4);
      assert.equal(jobs.address, "0x3A38E4Bb20bb88766fd3E814bb1F0203cd3C3268");
      assert.equal(evaluator.address, "0x936D86E3b79E42Bb38B5BE5ccda128b35b868090");
      assert.equal(String(jobs.args[0]).toLowerCase(), c.token.toLowerCase());
      assert.equal(String(evaluator.args[0]), jobs.address);
      assert.equal(String(evaluator.args[1]), "0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f");
      assert.equal(evaluator.args[3], c.minBond);
      assert.equal(recordCommand(run, "x.json").kind, "jobs");
    });
  }
});

// The work certificate (contracts/script/DeployWorkCertificate.s.sol): one creation from the
// mainnet deployer, bound to the two live escrows of contracts/deploy/base-mainnet-jobs.json.
describe("Base Mainnet plan for the work certificate", () => {
  it("creates ARLWorkCertificate for the escrows paid in ARL and in USDC", () => {
    const run = parseRun(plan("8453-work-certificate"));
    assert.equal(run.chainId, 8453);
    assert.equal(run.from, "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA");
    assert.equal(run.steps.length, 1);
    const cert = run.steps[0];
    if (cert?.kind !== "create") assert.fail("unexpected step");
    assert.equal(cert.contract, "ARLWorkCertificate");
    assert.equal(cert.address, getContractAddress({ from: run.from, nonce: BigInt(cert.nonce) }));
    assert.deepEqual(cert.args, [
      ["0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f", "0xcF00D2Df276D179234A75582eCaa9185342A61B8"],
      ["0x752B276908cBAd2646144d5363Af89690682Fc29", "0x5341Eb853d864B4E9968C855CCcB778a7B1EB0B3"],
    ]);
    assert.match(describeStep(cert).detail, /can never be transferred/);
    const record = recordCommand(run, "x.json");
    assert.equal(record.kind, "certificate");
    assert.ok(record.command.includes(cert.address));
    assert.ok(record.command.includes("--rpc-url https://mainnet.base.org "));
  });
  // The certificate v2 (nonce 80, after the v10 escrows and evaluators): the v9 pairs keep their
  // indexes 0 and 1, the v10 pairs follow at 2 and 3.
  it("creates 8453-work-certificate-v2 at nonce 80 with the v9 and v10 pairs", () => {
    const run = parseRun(plan("8453-work-certificate-v2"));
    assert.equal(run.chainId, 8453);
    assert.equal(run.from, "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA");
    assert.equal(run.steps.length, 1);
    const cert = run.steps[0];
    if (cert?.kind !== "create") assert.fail("unexpected step");
    assert.equal(cert.contract, "ARLWorkCertificate");
    assert.equal(cert.nonce, 80);
    assert.equal(cert.address, getContractAddress({ from: run.from, nonce: 80n }));
    assert.deepEqual(cert.args, [
      [
        "0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f",
        "0xcF00D2Df276D179234A75582eCaa9185342A61B8",
        "0xDeF617Db8b0B031AD08Ff1F7F83c0c88753E67Ce",
        "0xED33E6DB11d2cD639e89dbC9a1f790E45326aA85",
      ],
      [
        "0x752B276908cBAd2646144d5363Af89690682Fc29",
        "0x5341Eb853d864B4E9968C855CCcB778a7B1EB0B3",
        "0xa1EC6b1b64C406D978761CfFCE6cafbBE1D2410E",
        "0x21AC269d680E300986C1CfD9934F8F6aD436f055",
      ],
    ]);
    assert.ok(docServices.includes(cert.address));
  });
  // The certificate v3 (nonce 85, after the v11 escrows and evaluators): the v9 and v10 pairs keep
  // their indexes 0 to 3, the v11 pairs follow at 4 and 5.
  it("creates 8453-work-certificate-v3 at nonce 85 with the v9, v10 and v11 pairs", () => {
    const run = parseRun(plan("8453-work-certificate-v3"));
    assert.equal(run.chainId, 8453);
    assert.equal(run.from, "0xe033104AE32fc7e13263B7AED577Ab20d6E47eAA");
    const cert = run.steps[0];
    if (cert?.kind !== "create") assert.fail("unexpected step");
    assert.equal(cert.contract, "ARLWorkCertificate");
    assert.equal(cert.nonce, 85);
    assert.equal(cert.address, "0xeB82d0E796D9882eBf2db133D3Bc9352560F861a");
    const [escrows, evaluators] = cert.args as [string[], string[]];
    assert.equal(escrows[4], "0xb1Ce4aad231F35fEDa052a0baBD997153B8E69D1");
    assert.equal(escrows[5], "0x5c1F7cD72B9Bd215D2b10f1517a41af5C816B39f");
    assert.equal(evaluators[4], "0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0");
    assert.equal(evaluators[5], "0xE139D5822Ef69be67427b0AA60C1572f3A0a909b");
    assert.equal(escrows.length, 6);
    assert.ok(docServices.includes(cert.address));
  });
});
