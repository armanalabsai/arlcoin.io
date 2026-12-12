import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  nextStep,
  startConfig,
  START_DEFAULTS,
  statusLine,
  type ValidatorStatus,
} from "../src/start.ts";

const ARL = 10n ** 18n;
const ready: ValidatorStatus = {
  address: "0x1111111111111111111111111111111111111111",
  docker: true,
  eth: 10n ** 15n,
  wallet: 0n,
  stake: 100n * ARL,
  locked: 0n,
  minBond: 100n * ARL,
  decimals: 18,
  symbol: "ARL",
};

describe("startConfig", () => {
  it("defaults to Base Mainnet and stakes what arrives", () => {
    assert.deepEqual(startConfig({}), {
      ...START_DEFAULTS,
      stateDir: ".",
      autoStake: true,
      queueOnly: false,
    });
    assert.equal(startConfig({ ARL_MODE: "queue" }).queueOnly, true);
  });

  it("reads the overrides and refuses a bad evaluator", () => {
    const config = startConfig({
      ARL_RPC: "http://127.0.0.1:8545",
      ARL_EVALUATOR: "0x2222222222222222222222222222222222222222",
      ARL_STATE_DIR: "state",
      ARL_AUTO_STAKE: "0",
    });
    assert.equal(config.rpc, "http://127.0.0.1:8545");
    assert.equal(config.evaluator, "0x2222222222222222222222222222222222222222");
    assert.equal(config.stateDir, "state");
    assert.equal(config.autoStake, false);
    assert.throws(() => startConfig({ ARL_EVALUATOR: "0x12" }), /ARL_EVALUATOR/);
  });
});

describe("nextStep", () => {
  it("works once Docker runs, gas is there and the stake covers the minimum bond", () => {
    assert.deepEqual(nextStep(ready, true), { kind: "work" });
  });

  it("asks for Docker first, then for gas", () => {
    const noDocker = nextStep({ ...ready, docker: false, eth: 0n }, true);
    assert.equal(noDocker.kind, "wait");
    assert.match((noDocker as { message: string }).message, /Docker/);
    const noGas = nextStep({ ...ready, eth: 0n }, true);
    assert.match((noGas as { message: string }).message, /ETH on Base .* to 0x1111/);
  });

  it("names the chain and its gas token off Base", () => {
    const noGas = nextStep({ ...ready, eth: 0n, chainId: 137 }, true);
    assert.match((noGas as { message: string }).message, /POL on Polygon .* to 0x1111/);
    const short = nextStep(
      { ...ready, chainId: 42_161, stake: 0n, wallet: 0n, symbol: "USDC" },
      true,
    );
    assert.match((short as { message: string }).message, /USDC on Arbitrum to 0x1111/);
  });

  it("asks for exactly the ARL that is still missing", () => {
    const step = nextStep({ ...ready, stake: 30n * ARL, wallet: 20n * ARL }, true);
    assert.equal(step.kind, "wait");
    assert.match((step as { message: string }).message, /at least 50 ARL on Base to 0x1111/);
  });

  it("stakes everything in the account once it covers the minimum", () => {
    assert.deepEqual(nextStep({ ...ready, stake: 0n, wallet: 250n * ARL }, true), {
      kind: "stake",
      amount: 250n * ARL,
    });
  });

  it("does not stake when the operator turned that off", () => {
    const step = nextStep({ ...ready, stake: 0n, wallet: 250n * ARL }, false);
    assert.equal(step.kind, "wait");
    assert.match((step as { message: string }).message, /ARL_AUTO_STAKE is off/);
  });
});

describe("statusLine", () => {
  it("shows the stake, the balances and Docker in whole units", () => {
    assert.equal(
      statusLine({ ...ready, locked: 100n * ARL, wallet: 5n * ARL }),
      "validator 0x1111111111111111111111111111111111111111: staked 100 ARL (100 ARL locked in jobs), " +
        "5 ARL unstaked, 0.001 ETH for gas, Docker running",
    );
  });
});
