import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it, mock } from "node:test";

import {
  decodeFunctionData,
  encodeFunctionData,
  getContractAddress,
  parseAbi,
  type Hex,
} from "viem";

import {
  DeployRunError,
  SAFE_FACTORY_V150,
  checkBeforeSend,
  describeStep,
  parseRun,
  recordCommand,
  publishedPlanPath,
} from "../../lib/deploySteps.ts";
import { NetworkLocked, NetworkUnsupported, TGE_DATE } from "../../lib/network.ts";
import { RELEASE_ARTIFACTS } from "../fixtures/deploy/releaseArtifacts.ts";

// The fixtures and published plans were made from the released build (see releaseArtifacts.ts).
const parse = (run: unknown) => parseRun(run, RELEASE_ARTIFACTS);

// Dry-run files from the local deployment rehearsal (Anvil development accounts, no keys).
const load = (name: string) =>
  JSON.parse(readFileSync(new URL(`../fixtures/deploy/${name}.json`, import.meta.url), "utf8")) as {
    chain: number;
    transactions: {
      transactionType: string;
      contractName: string | null;
      contractAddress: string;
      transaction: Record<string, unknown>;
    }[];
  };

const refused = (run: unknown, pattern: RegExp) =>
  assert.throws(
    () => parse(run),
    (e: unknown) => e instanceof DeployRunError && pattern.test(e.message),
  );

describe("deployment run file", () => {
  it("reads the ARL contract creations and checks their code and addresses", () => {
    const run = parse(load("DeployARL"));
    assert.equal(run.chainId, 31337);
    assert.deepEqual(
      run.steps.map((s) => (s.kind === "create" ? s.contract : s.kind)),
      ["ARLVestingWallet", "ARLVestingWallet", "ARLTimelock", "ARLToken"],
    );
    for (const s of run.steps) {
      assert.equal(s.kind, "create");
      if (s.kind === "create") {
        assert.equal(s.address, getContractAddress({ from: run.from, nonce: BigInt(s.nonce) }));
      }
    }
    const [vesting, , timelock, token] = run.steps.map(describeStep);
    assert.equal(vesting?.title, "Create a vesting wallet");
    assert.match(
      vesting?.detail ?? "",
      /nothing vests before 2028-01-01, then linearly until 2031-01-01/,
    );
    assert.match(timelock?.detail ?? "", /delay of 48 hours/);
    assert.match(token?.detail ?? "", /21,000,000 ARL once/);
  });

  it("refuses a run of the released contracts: only the current build is signed", () => {
    // Audit 2026-10-28: the released ARLVestingWallet lacks the fixes, so the deploy screen
    // must not offer it for signing again.
    assert.throws(
      () => parseRun(load("DeployARL")),
      (e: unknown) =>
        e instanceof DeployRunError && /ARLVestingWallet code is not the ARL build/.test(e.message),
    );
  });

  it("reads Safe creations with their owners and threshold", () => {
    const run = parse(load("CreateSafes"));
    assert.equal(run.steps.length, 12);
    const first = run.steps[0];
    assert.equal(first?.kind, "safe");
    if (first?.kind === "safe") {
      assert.equal(first.owners.length, 3);
      assert.equal(first.threshold, 2n);
      assert.match(describeStep(first).title, /Create a Safe \(2 of 3\)/);
    }
  });

  it("refuses Base Mainnet, other code, ETH transfers, nonce gaps and unknown contracts", () => {
    mock.timers.enable({ apis: ["Date"], now: Date.parse(TGE_DATE) - 1 });
    try {
      assert.throws(() => parse({ ...load("DeployARL"), chain: 8453 }), NetworkLocked);
    } finally {
      mock.timers.reset();
    }
    const tamper = (f: (r: ReturnType<typeof load>) => void) => {
      const r = load("DeployARL");
      f(r);
      return r;
    };
    refused(
      tamper((r) => {
        const t = r.transactions[3]!.transaction;
        t.input = `${String(t.input).slice(0, 100)}ff${String(t.input).slice(102)}`;
      }),
      /ARLToken code is not the ARL build/,
    );
    refused(
      tamper((r) => (r.transactions[0]!.transaction.value = "0x1")),
      /sends ETH/,
    );
    refused(
      tamper((r) => (r.transactions[1]!.transaction.nonce = "0x99")),
      /not consecutive/,
    );
    refused(
      tamper((r) => (r.transactions[0]!.contractName = "Evil")),
      /unknown contract/,
    );
    refused(
      tamper((r) => (r.transactions[1]!.transaction.from = SAFE_FACTORY_V150)),
      /another sender/,
    );
    refused(
      tamper((r) => (r.transactions[0]!.contractAddress = SAFE_FACTORY_V150)),
      /does not follow from sender and nonce/,
    );
    refused({ chain: 31337, transactions: [] }, /no transactions/);
  });

  it("refuses a token minted to the deployer and a Safe setup that pays or calls out", () => {
    // Security reports 2026-11-15 (deploy screen).
    const token = load("DeployARL");
    const t = token.transactions[3]!.transaction;
    const input = String(t.input);
    const from = String(t.from).toLowerCase().slice(2).padStart(64, "0");
    const recipients = input.length - 11 * 64;
    t.input = `${input.slice(0, recipients)}${from}${input.slice(recipients + 64)}`;
    refused(token, /ARLToken publicLaunch is the deployer/);

    const factoryAbi = parseAbi([
      "function createProxyWithNonce(address singleton, bytes initializer, uint256 saltNonce) returns (address)",
    ]);
    const safeAbi = parseAbi([
      "function setup(address[] owners, uint256 threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)",
    ]);
    const tamperSetup = (payment: bigint) => {
      const safes = load("CreateSafes");
      const tx = safes.transactions[0]!.transaction;
      const call = decodeFunctionData({ abi: factoryAbi, data: tx.input as Hex });
      const setup = decodeFunctionData({ abi: safeAbi, data: call.args[1] });
      const a = setup.args;
      const initializer = encodeFunctionData({
        abi: safeAbi,
        functionName: "setup",
        args: [a[0], a[1], a[2], a[3], a[4], a[5], payment, a[7]],
      });
      tx.input = encodeFunctionData({
        abi: factoryAbi,
        functionName: "createProxyWithNonce",
        args: [call.args[0], initializer, call.args[2]],
      });
      return safes;
    };
    assert.equal(parse(tamperSetup(0n)).steps.length, 12);
    refused(tamperSetup(1n), /the Safe setup makes a payment/);
  });

  it("refuses a run for Base Sepolia", () => {
    const r = load("CreateSafes");
    r.chain = 84532;
    for (const t of r.transactions) t.transaction.chainId = "0x14a34";
    assert.throws(() => parse(r), NetworkUnsupported);
  });
});

describe("before each signature", () => {
  const run = parse(load("DeployARL"));
  const step = run.steps[0]!;
  const ok = { account: run.from, chainId: 31337, nonce: step.nonce };

  it("needs the planned wallet, chain and nonce", () => {
    assert.equal(checkBeforeSend(step, ok, run.chainId), undefined);
    assert.match(checkBeforeSend(step, { ...ok, chainId: 8453 }, run.chainId) ?? "", /switch/);
    assert.match(
      checkBeforeSend(step, { ...ok, account: SAFE_FACTORY_V150 }, run.chainId) ?? "",
      /prepared for that address/,
    );
    assert.match(
      checkBeforeSend(step, { ...ok, nonce: step.nonce + 1 }, run.chainId) ?? "",
      /prepared again/,
    );
  });
});

describe("published plans", () => {
  it("accepts only plain names under the site's plans folder", () => {
    assert.equal(publishedPlanPath("8453-services"), "/plans/8453-services.json");
    assert.equal(publishedPlanPath("8453-services", "/app"), "/app/plans/8453-services.json");
    for (const bad of ["", "../secret", "a/b", "https://evil.example/x", "A", "x".repeat(65)]) {
      assert.throws(() => publishedPlanPath(bad), /not valid/);
    }
  });
});

describe("after signing", () => {
  it("never puts a crafted file name into the shell command (report 2026-12-13)", () => {
    const local = parse(load("DeployARL"));
    assert.throws(() => recordCommand(local, "DeployARL.json;touch /tmp/x;#"));
    assert.throws(() => recordCommand(local, "a$(id).json"));
    assert.doesNotThrow(() => recordCommand(local, "<path to the run file>"));
  });

  it("points to the verified-record tool; Safe addresses come only from its record", () => {
    const local = parse(load("DeployARL"));
    assert.match(recordCommand(local, "x.json").command, /--local-anvil/);
    assert.equal(
      recordCommand({ ...local, chainId: 8453 }, "run.json").command,
      "node packages/deploy/src/record-cli.ts arl run.json https://mainnet.base.org contracts/deploy/deployments/8453.json",
    );
    const safes = parse(load("CreateSafes"));
    assert.ok(
      recordCommand({ ...safes, chainId: 8453 }, "safes.json").command.includes(
        "safes safes.json https://mainnet.base.org contracts/deploy/deployments/8453-safes.json",
      ),
    );
  });
});
