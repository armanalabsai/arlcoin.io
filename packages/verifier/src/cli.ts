#!/usr/bin/env node
// arl-verifier: hash a spec, run it (a provider's deliverable), check a deliverable, or check a
// job on chain and vote on it.
//
//   node src/cli.ts make-spec <repository https url> <commit> [directory]   > spec.json
//   node src/cli.ts hash <spec.json>
//   node src/cli.ts run <spec.json>
//   node src/cli.ts check <spec.json> <deliverable>
//   ARL_VALIDATOR_KEY=0x… node src/cli.ts vote <rpc> <evaluator> <jobId> <spec.json>
//   ARL_VALIDATOR_KEY=0x… node src/cli.ts watch <rpc> <evaluator> <fromBlock> [state.json]
//   ARL_VALIDATOR_KEY=0x… node src/cli.ts attest <evaluator> <requestId> <spec.json> <deliverable> [chainId]
//
// `attest` is verification without escrow (arl-attestation/1): it re-runs the spec, decides as
// `check` does and prints a verdict signed with the validator key, for a platform that keeps its own
// payments. The platform counts signatures from staked validators (decideVerdict in @arl/protocol).
//
//   ARL_VALIDATOR_KEY=0x… node src/cli.ts serve-queue <api> <evaluator[,evaluator]> [state.json]
//   node src/cli.ts observe <api> [state.json]   (no key, no stake: re-run and log, never vote)
//
// `serve-queue` is the unattended side of `attest`: every 30 seconds it reads the open requests of
// the verification queue at <api> (https://arlcoin.io/api/v1), re-runs each new one whose
// evaluator is listed, and posts the signed verdict back. Handled request ids are kept in
// state.json (default .arl-queue-state.json); ARL_WATCH_ONCE=1 makes one pass and exits.
//
//   ARL_VALIDATOR_KEY=0x… node src/cli.ts start
//   ARL_VALIDATOR_KEY=0x… node src/cli.ts status
//   ARL_VALIDATOR_KEY=0x… node src/cli.ts withdraw <address>
//
// `start` is the whole validator in one command, on Base Mainnet unless ARL_RPC and ARL_EVALUATOR
// say otherwise: it says what is missing (Docker, gas, ARL), stakes the ARL that arrives in the
// validator account (ARL_AUTO_STAKE=0 turns that off), then runs `watch` and `serve-queue`
// together with their state in ARL_STATE_DIR. `status` prints the balances, the stake and the
// next thing to do, and exits. `withdraw` unstakes everything no job has locked and sends the
// account's ARL to the address.
//
// `make-spec` prints the spec of a test run with Node's built-in runner at an exact commit: the
// job is accepted only when every test passes, and its result is the runner's summary counts.
//
// `watch` runs unattended: every 15 seconds it accepts the funded jobs whose committee names this
// validator and votes on the submitted ones, fetching each spec from the job's description
// (https or ipfs). Its progress is kept in state.json (default .arl-verifier-state.json). A
// negative fromBlock counts back from the head; ARL_WATCH_ONCE=1 makes one pass and exits.
// Research-sources jobs need a pinned open model for their `answers-question` rule: set
// ARL_RESEARCH_MODEL_URL (an OpenAI-compatible endpoint, e.g. http://127.0.0.1:11434/v1),
// ARL_RESEARCH_MODEL (its model name) and ARL_RESEARCH_MODEL_SHA256 (the weights' SHA-256).
// ARL_RESEARCH_MODEL_API_KEY is optional: it is sent as a Bearer token, for an endpoint behind an
// access-token proxy.
// Without them those jobs are still checked, and the vote rejects for want of that outcome.
//
//   ARL_PROVIDER_KEY=0x… ARL_MIN_BUDGET=<base units> node src/cli.ts provide <rpc> <evaluator> <fromBlock> [state.json]
//
// `provide` is the provider's side of `watch`: it takes the funded jobs that name this account as
// provider, approves the committee, runs the spec and submits the result hash once enough
// committee members have accepted. Its progress is kept in state.json (default
// .arl-provider-state.json), so a job's work runs once across restarts. With the research model
// (ARL_RESEARCH_MODEL_*) and ARL_RESEARCH_PUBLISH_DIR / ARL_RESEARCH_JOBS_URI set, it also takes
// research-sources jobs: the research desk writes the brief, publishes it and submits its proof.
//
//   node src/cli.ts bundle <rpc> <evaluator> <jobId> <fromBlock>        > evidence.json
//   node src/cli.ts verify-bundle <rpc> <evidence.json> <fromBlock>
//
// `bundle` writes one job's evidence (arl-evidence/1: spec hash, submission, votes, decision,
// finalize, escrow settlement, each with block and tx). `verify-bundle` checks it for internal
// consistency and re-reads every field from the chain; it exits 1 on any mismatch.
//
// `vote` reads the job, refuses a spec whose hash differs from the job's specHash, re-runs it,
// and votes approve or reject (the validator must have accepted the job). Base Mainnet, Base
// Sepolia and the local chain only. The key is read from the environment, never from arguments.

import { readFile, rename, writeFile } from "node:fs/promises";
import process from "node:process";

import {
  createPublicClient,
  createWalletClient,
  formatUnits,
  isAddress,
  isHex,
  type Chain,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { arbitrum, base, baseSepolia, bsc, celo, optimism, polygon } from "viem/chains";

import { ATTESTATION_VERSION, VERDICT_TYPES, deploymentOf, verdictDomain } from "@arl/protocol";

import {
  builderSuffix,
  castVote,
  MemberState,
  readJob,
  rpcTransport,
  stakeTokenDecimals,
} from "./chain.ts";
import { DockerRunner } from "./docker.ts";
import {
  DEFAULT_PROVIDE_POLICY,
  parseProvideState,
  provideStep,
  serializeProvideState,
  type ProvidePolicy,
  type ProvideState,
} from "./provide.ts";
import { parseWatchState, saveWatchState } from "./state.ts";
import { networkFetcher } from "./inputs.ts";
import { validatorKey } from "./key.ts";
import { nodeTestSpec } from "./make.ts";
import { parseSpecText, runPolicyFromEnv, specHash, type RunPolicy } from "./spec.ts";
import { decide, execute } from "./verify.ts";
import { queueStep } from "./queueWorker.ts";
import { loadPqKey, type ValidatorPqKey } from "./pqKey.ts";
import { buildBundle, verifyBundle, type EvidenceBundle } from "./bundle.ts";
import { gitPublisher } from "./publish.ts";
import { networkSourceFetcher, openAiCompatibleJudge } from "./research.ts";
import { wikipediaFinder } from "./researchDesk.ts";
import {
  nextStep,
  readStatus,
  sayOperator,
  runValidator,
  startConfig,
  statusLine,
  withdrawAll,
} from "./start.ts";
import {
  DEFAULT_ACCEPT_POLICY,
  defaultMaxBond,
  step,
  type AcceptPolicy,
  type WatchState,
} from "./watch.ts";
import {
  certificateTarget,
  mintMissingCertificates,
  type CertificateTarget,
} from "./certificate.ts";

/** viem chain for signing: a known mainnet as is, otherwise Base Sepolia's settings with the id. */
const SIGNING_CHAINS: readonly Chain[] = [base, celo, bsc, arbitrum, optimism, polygon];
const chainFor = (id: number): Chain =>
  SIGNING_CHAINS.find((c) => c.id === id) ?? { ...baseSepolia, id };

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function fail(message: string): never {
  process.stderr.write(`arl-verifier: ${message}\n`);
  process.exit(2);
}

async function loadSpec(path: string | undefined) {
  if (path === undefined) fail("missing spec path");
  return parseSpecText(await readFile(path, "utf8"));
}

const opts = { runner: new DockerRunner(), fetcher: networkFetcher };

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...args] = argv;
  switch (command) {
    case "make-spec": {
      const [repository, commit, directory] = args;
      if (repository === undefined || commit === undefined) {
        fail("usage: make-spec <repository https url> <commit> [directory]");
      }
      const spec = nodeTestSpec({ repository, commit, ...(directory ? { directory } : {}) });
      print(spec);
      process.stderr.write(`specHash ${specHash(spec)}\n`);
      return;
    }
    case "hash": {
      print({ specHash: specHash(await loadSpec(args[0])) });
      return;
    }
    case "run": {
      const { result, hash } = await execute(await loadSpec(args[0]), opts);
      print({ deliverable: hash, result });
      return;
    }
    case "check": {
      const spec = await loadSpec(args[0]);
      const deliverable = args[1];
      if (
        deliverable === undefined ||
        !isHex(deliverable, { strict: true }) ||
        deliverable.length !== 66
      ) {
        fail("deliverable must be 0x + 64 hex");
      }
      print(await decide(spec, specHash(spec), deliverable, opts));
      return;
    }
    case "attest": {
      const [evaluator, requestId, specPath, deliverable, chainText = "8453"] = args;
      const b32 = (v: string | undefined): v is `0x${string}` =>
        v !== undefined && isHex(v, { strict: true }) && v.length === 66;
      if (
        evaluator === undefined ||
        !isAddress(evaluator) ||
        !b32(requestId) ||
        !b32(deliverable)
      ) {
        fail(
          "usage: attest <evaluator> <requestId 0x+64 hex> <spec.json> <deliverable 0x+64 hex> [chainId]",
        );
      }
      const chainId = Number(chainText);
      if (!Number.isSafeInteger(chainId) || chainId <= 0) fail("bad chainId");
      let key: `0x${string}`;
      try {
        key = validatorKey(process.env.ARL_VALIDATOR_KEY);
      } catch (error) {
        fail((error as Error).message);
      }
      const account = privateKeyToAccount(key);
      const spec = await loadSpec(specPath);
      const hash = specHash(spec);
      const decision = await decide(spec, hash, deliverable, opts);
      const verdict = {
        requestId,
        specHash: hash,
        deliverable,
        approve: decision.approve,
        evidence: decision.evidence,
        issuedAt: BigInt(Math.floor(Date.now() / 1000)),
      };
      const signature = await account.signTypedData({
        domain: verdictDomain(chainId, evaluator),
        types: VERDICT_TYPES,
        primaryType: "Verdict",
        message: verdict,
      });
      print({
        version: ATTESTATION_VERSION,
        chainId,
        evaluator,
        verdict: { ...verdict, issuedAt: verdict.issuedAt.toString() },
        signer: account.address,
        signature,
        reason: decision.reason,
      });
      return;
    }
    case "observe":
    case "serve-queue": {
      // observe: the same loop with no key and no stake. Every open request is re-run in the
      // pinned container and the result is logged; nothing is signed or posted.
      const observe = command === "observe";
      const api = args[0];
      const evaluatorList = observe ? "" : args[1];
      const statePathArg = observe ? args[1] : args[2];
      const statePath =
        statePathArg ?? (observe ? ".arl-observe-state.json" : ".arl-queue-state.json");
      const evaluators = (evaluatorList ?? "").split(",").filter((e) => e !== "");
      if (
        api === undefined ||
        !/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(api) ||
        (!observe && (evaluators.length === 0 || !evaluators.every((e) => isAddress(e))))
      ) {
        fail(
          observe
            ? "usage: observe <api https url> [state.json]"
            : "usage: serve-queue <api https url> <evaluator[,evaluator]> [state.json]",
        );
      }
      let account: ReturnType<typeof privateKeyToAccount> | undefined;
      let pq: ValidatorPqKey | undefined;
      if (!observe) {
        try {
          account = privateKeyToAccount(validatorKey(process.env.ARL_VALIDATOR_KEY));
        } catch (error) {
          fail((error as Error).message);
        }
        // Every verdict is also signed with the validator's ML-DSA-87 key (arl-pq/1), kept in its
        // own file; ARL_PQ_KEY_FILE=off signs with the Ethereum key only.
        const pqPath = process.env.ARL_PQ_KEY_FILE ?? `${statePath}.pq-key.json`;
        if (pqPath !== "off") pq = await loadPqKey(pqPath, account);
      }
      // The largest run this validator re-executes: ARL_MAX_RUN_SECONDS (default 600),
      // ARL_MAX_RUN_MEMORY_MB (default 2048) and ARL_MAX_RUN_CPUS (default 2).
      let runPolicy: RunPolicy;
      try {
        runPolicy = runPolicyFromEnv(process.env);
      } catch (error) {
        fail((error as Error).message);
      }
      const done = new Set<string>();
      try {
        for (const id of JSON.parse(await readFile(statePath, "utf8")) as string[])
          done.add(id.toLowerCase());
      } catch {
        // No state yet: every open request is new.
      }
      const base = api.replace(/\/$/, "");
      // Decisions whose verdict the queue refused for now: posted again, not run again.
      const decided: NonNullable<Parameters<typeof queueStep>[0]["decided"]> = new Map();
      for (;;) {
        try {
          const { handled, log } = await queueStep({
            api: base,
            account,
            pq,
            evaluators: observe ? null : (evaluators as `0x${string}`[]),
            observe,
            done,
            decided,
            runPolicy,
            decide: (spec, hash, deliverable) => decide(spec, hash, deliverable, opts),
          });
          for (const line of log)
            process.stdout.write(`${new Date().toISOString()} ${line}
`);
          if (handled.length > 0) {
            for (const id of handled) done.add(id.toLowerCase());
            await writeFile(`${statePath}.tmp`, JSON.stringify([...done]));
            await rename(`${statePath}.tmp`, statePath);
          }
        } catch (error) {
          process.stderr.write(`${new Date().toISOString()} ${(error as Error).message}
`);
        }
        if (process.env.ARL_WATCH_ONCE === "1") return;
        await new Promise((r) => setTimeout(r, 30_000));
      }
    }
    case "vote": {
      const [rpc, evaluator, jobIdText, specPath] = args;
      if (
        rpc === undefined ||
        evaluator === undefined ||
        !isAddress(evaluator) ||
        jobIdText === undefined
      ) {
        fail("usage: vote <rpc> <evaluator> <jobId> <spec.json>");
      }
      let key: `0x${string}`;
      try {
        key = validatorKey(process.env.ARL_VALIDATOR_KEY);
      } catch (error) {
        fail((error as Error).message);
      }
      const account = privateKeyToAccount(key);
      const client = createPublicClient({ transport: rpcTransport(rpc) });
      const chainId = await client.getChainId();
      const chain = chainFor(chainId);
      const wallet = createWalletClient({
        account,
        chain,
        transport: rpcTransport(rpc),
        dataSuffix: builderSuffix(chain.id),
      });
      const jobId = BigInt(jobIdText);
      const job = await readJob(client, evaluator, jobId, account.address);
      if (job.memberState !== MemberState.Accepted) fail("this validator has not accepted the job");
      if (job.deliverable === null) fail("the job has no submitted deliverable");
      const decision = await decide(await loadSpec(specPath), job.specHash, job.deliverable, opts);
      const tx = await castVote(
        wallet,
        client,
        evaluator,
        jobId,
        decision.approve,
        job.deliverable,
        decision.evidence,
      );
      print({ ...decision, tx });
      return;
    }
    case "watch": {
      const [rpc, evaluator, fromText, statePath = ".arl-verifier-state.json"] = args;
      if (
        rpc === undefined ||
        evaluator === undefined ||
        !isAddress(evaluator) ||
        fromText === undefined ||
        !/^-?\d+$/.test(fromText)
      ) {
        fail("usage: watch <rpc> <evaluator> <fromBlock> [state.json]");
      }
      // What this validator accepts (see AcceptPolicy). Amounts are in the token's smallest unit.
      //   ARL_MIN_BUDGET        smallest job budget (default: at least the bond; required when
      //                         stakes are in another token than the escrow's)
      //   ARL_MAX_BOND          largest bond locked for one job (default 100 whole stake
      //                         tokens: 100 ARL, or 100 USDC where bonds are in USDC)
      //   ARL_MAX_DEADLINE_DAYS longest time until the job's deadline (default 30)
      //   ARL_MIN_VOTE_MINUTES  shortest vote window (default 60)
      //   ARL_CLIENTS           comma-separated client addresses; when set, only their jobs
      // The largest run it re-executes, so the largest spec it locks a bond for:
      //   ARL_MAX_RUN_SECONDS (default 600), ARL_MAX_RUN_MEMORY_MB (default 2048),
      //   ARL_MAX_RUN_CPUS (default 2)
      let acceptPolicy: AcceptPolicy;
      let runPolicy: RunPolicy;
      try {
        const env = process.env;
        runPolicy = runPolicyFromEnv(env);
        const clients = (env.ARL_CLIENTS ?? "")
          .split(",")
          .map((c) => c.trim())
          .filter((c) => c !== "");
        const bad = clients.find((c) => !isAddress(c));
        if (bad !== undefined) throw new Error(`ARL_CLIENTS: ${bad} is not an address`);
        acceptPolicy = {
          minBudget: env.ARL_MIN_BUDGET
            ? BigInt(env.ARL_MIN_BUDGET)
            : DEFAULT_ACCEPT_POLICY.minBudget,
          maxBond: env.ARL_MAX_BOND ? BigInt(env.ARL_MAX_BOND) : DEFAULT_ACCEPT_POLICY.maxBond,
          maxSecondsToDeadline: env.ARL_MAX_DEADLINE_DAYS
            ? BigInt(env.ARL_MAX_DEADLINE_DAYS) * 86_400n
            : DEFAULT_ACCEPT_POLICY.maxSecondsToDeadline,
          minVoteWindow: env.ARL_MIN_VOTE_MINUTES
            ? BigInt(env.ARL_MIN_VOTE_MINUTES) * 60n
            : DEFAULT_ACCEPT_POLICY.minVoteWindow,
          minTimeToVote: DEFAULT_ACCEPT_POLICY.minTimeToVote,
          clients: clients.length > 0 ? (clients as `0x${string}`[]) : null,
        };
      } catch (error) {
        fail(`accept policy: ${(error as Error).message}`);
      }
      let key: `0x${string}`;
      try {
        key = validatorKey(process.env.ARL_VALIDATOR_KEY);
      } catch (error) {
        fail((error as Error).message);
      }
      const account = privateKeyToAccount(key);
      const client = createPublicClient({ transport: rpcTransport(rpc) });
      const chain = chainFor(await client.getChainId());
      const wallet = createWalletClient({
        account,
        chain,
        transport: rpcTransport(rpc),
        dataSuffix: builderSuffix(chain.id),
      });
      // Without ARL_MAX_BOND the limit is 100 whole stake tokens, read from the evaluator's own
      // stake token: a limit written in ARL's 18 decimals is no limit where bonds are in USDC.
      if (!process.env.ARL_MAX_BOND) {
        try {
          acceptPolicy = {
            ...acceptPolicy,
            maxBond: defaultMaxBond(await stakeTokenDecimals(client, evaluator)),
          };
        } catch (error) {
          fail(`accept policy: cannot read the stake token (${(error as Error).message})`);
        }
      }
      // A negative fromBlock counts back from the head ("-86400": the last two days on Base).
      const head = await client.getBlockNumber({ cacheTime: 0 });
      const from = fromText.startsWith("-") ? head + BigInt(fromText) : BigInt(fromText);
      let state: WatchState = { fromBlock: from < 0n ? 0n : from, jobs: [] };
      // A missing file is a first start; anything else that fails to load stops the validator
      // loudly instead of silently starting over and forgetting its jobs (security report
      // 2026-11-20).
      let savedText: string | null = null;
      try {
        savedText = await readFile(statePath, "utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      if (savedText !== null) {
        try {
          state = parseWatchState(savedText);
        } catch (e) {
          fail(
            `the watch state ${statePath} is unreadable (${(e as Error).message}); ` +
              "restore it or move it aside before starting again",
          );
        }
      }
      const deps = {
        client,
        wallet,
        evaluator,
        exec: opts,
        specFetcher: networkFetcher,
        // ARL_LOG_WINDOW: blocks per eth_getLogs call, up to the RPC's limit.
        logWindow: BigInt(process.env.ARL_LOG_WINDOW ?? "5000"),
        acceptPolicy,
        runPolicy,
        research: researchJudgeFromEnv(process.env),
        log: (e: Record<string, unknown>) => {
          print({ at: new Date().toISOString(), ...e });
        },
      };
      // ARL_CERTIFICATE: the work certificate (ARLWorkCertificate) this validator mints for the
      // completed jobs of its escrow; at start and every hour for the ones still missing, and as
      // each of its jobs settles. Unset: no certificates.
      const certAddress = process.env.ARL_CERTIFICATE;
      let certificate: CertificateTarget | null = null;
      if (certAddress !== undefined && certAddress !== "") {
        if (!isAddress(certAddress)) fail(`ARL_CERTIFICATE: ${certAddress} is not an address`);
        certificate = await certificateTarget(client, certAddress, evaluator);
        if (certificate === null) {
          print({ event: "certificate-off", reason: `${certAddress} does not list ${evaluator}` });
        }
      }
      const watchDeps = certificate ? { ...deps, certificate } : deps;
      for (let pass = 0; ; pass++) {
        if (certificate && pass % 240 === 0) {
          await mintMissingCertificates(wallet, client, certificate, deps.log).catch(
            (e: unknown) => {
              print({ event: "error", error: e instanceof Error ? e.message : String(e) });
            },
          );
        }
        try {
          state = await step(watchDeps, state);
          await saveWatchState(statePath, state);
        } catch (e) {
          print({ event: "error", error: e instanceof Error ? e.message : String(e) });
        }
        // ARL_WATCH_ONCE=1: one pass and exit, for a scheduled job (.github/workflows/validators.yml).
        if (process.env.ARL_WATCH_ONCE === "1") return;
        await new Promise((r) => setTimeout(r, 15_000));
      }
    }
    case "start":
    case "status":
    case "operator":
    case "withdraw": {
      let key: `0x${string}`;
      try {
        key = validatorKey(process.env.ARL_VALIDATOR_KEY);
      } catch (error) {
        fail((error as Error).message);
      }
      const say = (line: string) => {
        process.stdout.write(`${new Date().toISOString()} ${line}\n`);
      };
      if (command === "status") {
        const config = startConfig(process.env);
        const status = await readStatus(config, key);
        const next = nextStep(status, config.autoStake);
        process.stdout.write(`${statusLine(status)}\n`);
        process.stdout.write(
          next.kind === "wait"
            ? `To do: ${next.message}\n`
            : next.kind === "stake"
              ? "Ready: the ARL in the account is staked when the validator runs.\n"
              : "Ready: nothing is missing.\n",
        );
        return;
      }
      if (command === "operator") {
        const [operator, network, url] = args;
        if (operator === undefined || network === undefined) {
          fail(
            'usage: operator "<who runs this validator>" "<provider and region, or ISP>" [https link]',
          );
        }
        const { status, body } = await sayOperator(startConfig(process.env), key, {
          operator,
          network,
          ...(url !== undefined ? { url } : {}),
        });
        process.stdout.write(`${JSON.stringify(body)}\n`);
        if (status !== 200) process.exitCode = 1;
        return;
      }
      if (command === "withdraw") {
        const [to] = args;
        if (to === undefined || !isAddress(to))
          fail("usage: withdraw <address to send the ARL to>");
        const config = startConfig(process.env);
        const { decimals, symbol, locked } = await readStatus(config, key);
        const { sent, transaction } = await withdrawAll(config, key, to);
        const amount = (v: bigint) => `${formatUnits(v, decimals)} ${symbol}`;
        process.stdout.write(
          transaction === null
            ? "Nothing to send: the account holds no free stake and no tokens.\n"
            : `Sent ${amount(sent)} to ${to} in transaction ${transaction}\n`,
        );
        if (locked > 0n)
          process.stdout.write(
            `${amount(locked)} is still locked in jobs; withdraw again when they are finalized.\n`,
          );
        return;
      }
      process.exitCode = await runValidator(process.env, key, say);
      return;
    }
    case "bundle": {
      const [rpc, evaluator, jobIdText, fromText] = args;
      if (
        rpc === undefined ||
        evaluator === undefined ||
        !isAddress(evaluator) ||
        jobIdText === undefined ||
        !/^\d+$/.test(jobIdText) ||
        fromText === undefined ||
        !/^\d+$/.test(fromText)
      ) {
        fail("usage: bundle <rpc> <evaluator> <jobId> <fromBlock>");
      }
      const client = createPublicClient({ transport: rpcTransport(rpc) });
      const window = BigInt(process.env.ARL_LOG_WINDOW ?? "5000");
      print(await buildBundle(client, evaluator, BigInt(jobIdText), BigInt(fromText), window));
      return;
    }
    case "verify-bundle": {
      const [rpc, path, fromText] = args;
      if (
        rpc === undefined ||
        path === undefined ||
        fromText === undefined ||
        !/^\d+$/.test(fromText)
      )
        fail("usage: verify-bundle <rpc> <evidence.json> <fromBlock>");
      const bundle = JSON.parse(await readFile(path, "utf8")) as EvidenceBundle;
      const client = createPublicClient({ transport: rpcTransport(rpc) });
      const window = BigInt(process.env.ARL_LOG_WINDOW ?? "5000");
      const problems = await verifyBundle(client, bundle, BigInt(fromText), window);
      // Which ARL deployment the bundle names: "unknown" off Base Mainnet means the caller has to
      // know the evaluator by other means before relying on the result.
      const deployment = deploymentOf(bundle.chainId, bundle.jobs, bundle.evaluator);
      print({ valid: problems.length === 0, deployment, problems });
      if (problems.length > 0) process.exit(1);
      return;
    }
    case "provide": {
      const [rpc, evaluator, fromText, statePath = ".arl-provider-state.json"] = args;
      if (
        rpc === undefined ||
        evaluator === undefined ||
        !isAddress(evaluator) ||
        fromText === undefined ||
        !/^-?\d+$/.test(fromText)
      ) {
        fail("usage: provide <rpc> <evaluator> <fromBlock> [state.json]");
      }
      // What this provider takes (see ProvidePolicy). Amounts are in the token's smallest unit.
      //   ARL_MIN_BUDGET             smallest job budget: the provider's price (required)
      //   ARL_MAX_SECONDS            longest run a spec may ask for (default 600)
      //   ARL_MAX_MEMORY_MB          most memory a spec may ask for (default 1024)
      //   ARL_MIN_HOURS_TO_DEADLINE  shortest time left until the job's deadline (default 6)
      //   ARL_IMAGES                 comma-separated container digests; when set, only these run
      //   ARL_CLIENTS                comma-separated client addresses; when set, only their jobs
      //   ARL_VALIDATORS             comma-separated validators; when set, the whole committee must be among them
      let policy: ProvidePolicy;
      try {
        const env = process.env;
        const list = (name: string) => {
          const items = (env[name] ?? "")
            .split(",")
            .map((c) => c.trim())
            .filter((c) => c !== "");
          return items.length > 0 ? items : null;
        };
        const addresses = (name: string) => {
          const items = list(name);
          const bad = items?.find((c) => !isAddress(c));
          if (bad !== undefined) throw new Error(`${name}: ${bad} is not an address`);
          return items as `0x${string}`[] | null;
        };
        if (!env.ARL_MIN_BUDGET || !/^\d+$/.test(env.ARL_MIN_BUDGET) || env.ARL_MIN_BUDGET === "0")
          throw new Error("ARL_MIN_BUDGET must be set to the provider's price in base units");
        policy = {
          minBudget: BigInt(env.ARL_MIN_BUDGET),
          maxSeconds: env.ARL_MAX_SECONDS
            ? Number(env.ARL_MAX_SECONDS)
            : DEFAULT_PROVIDE_POLICY.maxSeconds,
          maxMemoryMb: env.ARL_MAX_MEMORY_MB
            ? Number(env.ARL_MAX_MEMORY_MB)
            : DEFAULT_PROVIDE_POLICY.maxMemoryMb,
          minSecondsToDeadline: env.ARL_MIN_HOURS_TO_DEADLINE
            ? BigInt(env.ARL_MIN_HOURS_TO_DEADLINE) * 3_600n
            : DEFAULT_PROVIDE_POLICY.minSecondsToDeadline,
          images: list("ARL_IMAGES"),
          clients: addresses("ARL_CLIENTS"),
          validators: addresses("ARL_VALIDATORS"),
        };
        if (!Number.isSafeInteger(policy.maxSeconds) || policy.maxSeconds <= 0)
          throw new Error("ARL_MAX_SECONDS must be a positive integer");
        if (!Number.isSafeInteger(policy.maxMemoryMb) || policy.maxMemoryMb <= 0)
          throw new Error("ARL_MAX_MEMORY_MB must be a positive integer");
      } catch (error) {
        fail(`provider policy: ${(error as Error).message}`);
      }
      let key: `0x${string}`;
      try {
        // The same format as the validator key; only the variable's name differs.
        key = validatorKey(process.env.ARL_PROVIDER_KEY);
      } catch (error) {
        fail((error as Error).message.replace("ARL_VALIDATOR_KEY", "ARL_PROVIDER_KEY"));
      }
      const account = privateKeyToAccount(key);
      const client = createPublicClient({ transport: rpcTransport(rpc) });
      const chain = chainFor(await client.getChainId());
      const wallet = createWalletClient({
        account,
        chain,
        transport: rpcTransport(rpc),
        dataSuffix: builderSuffix(chain.id),
      });
      const head = await client.getBlockNumber({ cacheTime: 0 });
      const from = fromText.startsWith("-") ? head + BigInt(fromText) : BigInt(fromText);
      let state: ProvideState = { fromBlock: from < 0n ? 0n : from, jobs: [] };
      // A missing file is a first start; a file that does not load stops the provider loudly
      // instead of starting over and running paid work twice.
      let savedText: string | null = null;
      try {
        savedText = await readFile(statePath, "utf8");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      }
      if (savedText !== null) {
        try {
          state = parseProvideState(savedText);
        } catch (e) {
          fail(
            `the provider state ${statePath} is unreadable (${(e as Error).message}); ` +
              "restore it or move it aside before starting again",
          );
        }
      }
      const deps = {
        client,
        wallet,
        evaluator,
        exec: opts,
        specFetcher: networkFetcher,
        logWindow: BigInt(process.env.ARL_LOG_WINDOW ?? "5000"),
        policy,
        ...researchDeskFromEnv(process.env, await client.getChainId()),
        log: (e: Record<string, unknown>) => {
          print({ at: new Date().toISOString(), ...e });
        },
      };
      for (;;) {
        try {
          state = await provideStep(deps, state);
          // Written beside the file and renamed over it, so a crash never leaves half a state.
          await writeFile(`${statePath}.tmp`, serializeProvideState(state));
          await rename(`${statePath}.tmp`, statePath);
        } catch (e) {
          print({ event: "error", error: e instanceof Error ? e.message : String(e) });
        }
        // ARL_WATCH_ONCE=1: one pass and exit, for a scheduled job.
        if (process.env.ARL_WATCH_ONCE === "1") return;
        await new Promise((r) => setTimeout(r, 15_000));
      }
    }
    default:
      fail(
        "commands: start, status, withdraw, operator, make-spec, hash, run, check, vote, watch, serve-queue, observe, provide, bundle, verify-bundle",
      );
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  fail(error instanceof Error ? error.message : String(error));
});

/** The research-sources model, from ARL_RESEARCH_MODEL_URL / _MODEL / _MODEL_SHA256, if set. */
function researchJudgeFromEnv(env: NodeJS.ProcessEnv) {
  const baseUrl = env.ARL_RESEARCH_MODEL_URL?.trim();
  const model = env.ARL_RESEARCH_MODEL?.trim();
  const weightsSha256 = env.ARL_RESEARCH_MODEL_SHA256?.trim().toLowerCase();
  if (!baseUrl && !model && !weightsSha256) return {};
  if (!baseUrl || !model || !weightsSha256) {
    fail(
      "set all of ARL_RESEARCH_MODEL_URL, ARL_RESEARCH_MODEL and ARL_RESEARCH_MODEL_SHA256, or none",
    );
  }
  const apiKey = env.ARL_RESEARCH_MODEL_API_KEY?.trim();
  return {
    judge: openAiCompatibleJudge({
      baseUrl,
      model,
      weightsSha256,
      ...(apiKey ? { apiKey } : {}),
    }),
  };
}

/**
 * The provider's research desk, when the model (ARL_RESEARCH_MODEL_*) and a place to publish are
 * set: ARL_RESEARCH_PUBLISH_DIR (a git checkout of the served branch) and ARL_RESEARCH_JOBS_URI
 * (the https URL of its jobs/ folder, ending in a slash). Without them research jobs are skipped.
 */
function researchDeskFromEnv(env: NodeJS.ProcessEnv, chainId: number) {
  const { judge } = researchJudgeFromEnv(env);
  const dir = env.ARL_RESEARCH_PUBLISH_DIR?.trim();
  const jobsUri = env.ARL_RESEARCH_JOBS_URI?.trim();
  if (!judge || !dir || !jobsUri) return {};
  const publisher = gitPublisher({ dir, jobsUri, chainId });
  return {
    research: {
      finder: wikipediaFinder,
      fetcher: networkSourceFetcher,
      judge,
      model: {
        name: env.ARL_RESEARCH_MODEL?.trim() ?? "",
        runtime: env.ARL_RESEARCH_MODEL_RUNTIME?.trim() ?? "ollama",
      },
      baseUri: publisher.baseUri,
      publish: publisher.publish,
    },
  };
}
