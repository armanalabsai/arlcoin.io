import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  BASE_MAINNET_RETIRED_EVALUATORS,
  BASE_MAINNET_TASK_DEPLOYMENTS,
  OTHER_CHAIN_TASK_DEPLOYMENTS,
  deploymentOf,
} from "../src/index.ts";

describe("deploymentOf: which ARL deployment a record names", () => {
  const arl = BASE_MAINNET_TASK_DEPLOYMENTS.ARL;
  const usdc = BASE_MAINNET_TASK_DEPLOYMENTS.USDC;
  const other = "0x00000000000000000000000000000000000000b2";

  it("knows the current pairs on Base, whatever the letter case", () => {
    assert.equal(deploymentOf(8453, arl.jobs, arl.evaluator), "current");
    assert.equal(
      deploymentOf(8453, usdc.jobs.toLowerCase(), usdc.evaluator.toUpperCase().replace("0X", "0x")),
      "current",
    );
  });

  it("does not accept a current evaluator with another escrow, or the ARL escrow with the USDC evaluator", () => {
    assert.equal(deploymentOf(8453, other, arl.evaluator), "unknown");
    assert.equal(deploymentOf(8453, arl.jobs, usdc.evaluator), "unknown");
  });

  it("knows a retired evaluator on Base", () => {
    const retired = BASE_MAINNET_RETIRED_EVALUATORS.ARL[0];
    assert.ok(retired);
    assert.equal(deploymentOf(8453, other, retired), "retired");
  });

  it("knows the USDC pair on another chain and nothing on a chain without one", () => {
    const op = OTHER_CHAIN_TASK_DEPLOYMENTS[10];
    assert.ok(op);
    assert.equal(deploymentOf(10, op.jobs, op.evaluator), "current");
    assert.equal(deploymentOf(10, op.jobs, other), "unknown");
    assert.equal(deploymentOf(84_532, arl.jobs, arl.evaluator), "unknown");
    assert.equal(deploymentOf(8453, other, other), "unknown");
  });
});
