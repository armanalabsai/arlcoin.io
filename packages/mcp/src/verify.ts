// Check a claim with one call: "the tests of this repository pass at this commit". Made for work
// an AI assistant says it finished. `arl_request_verification` builds the pinned spec
// (packages/verifier/src/claim.ts), knows the result a passing run must produce and opens a
// request on the verification queue (queue.ts); staked validators re-run the tests in an isolated
// container and sign what they got. `arl_get_verification` reads the signatures back and decides
// with the stake each signer holds at the block read. Nothing is signed or paid by these tools;
// when the queue charges a fee, the terms are returned for the user's own wallet to pay.

import type { Address, Hex } from "viem";

import {
  BASE_MAINNET_TASK_DEPLOYMENTS,
  decideVerdict,
  type TaskDeployment,
  type Token,
} from "../../protocol/src/index.ts";
import {
  CLAIM_RUNTIMES,
  passDeliverable,
  testsPassSpec,
  type ClaimRuntime,
} from "../../verifier/src/claim.ts";
import { SpecError, parseSpec, specHash, type ReexecSpec } from "../../verifier/src/spec.ts";
import type { Tool } from "./server.ts";

/** Where the request queue answers, and the page that shows one request to a person. */
export const QUEUE_API = "https://arlcoin.io/api/v1";
export const PROOF_PAGE = "https://arlcoin.io/verify/";

/** Smallest free stake for a signature to count: 100 ARL, the queue's documented default. */
export const VERIFY_MIN_STAKE = 100n * 10n ** 18n;

/** Sends one request to the queue and returns its answer. */
export type QueueCall = (request: Request) => Promise<Response>;

export interface VerifyChain {
  getChainId(): Promise<number>;
  getBlock(args?: { blockNumber: bigint }): Promise<{ number: bigint; timestamp: bigint }>;
  readContract(args: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
    blockNumber?: bigint;
  }): Promise<unknown>;
}

export interface VerifyOptions {
  chain: VerifyChain;
  deployments?: Record<Token, TaskDeployment>;
  /** How the queue is reached; over https at QUEUE_API by default. */
  queue?: QueueCall;
  /** A fresh request id (32 random bytes by default). */
  newRequestId?: () => Hex;
}

/** Reported to the caller as its own mistake (the HTTP API answers 400 for this name). */
class VerifyInputError extends Error {
  override name = "ToolInputError";
}

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;

const stakeAbi = [
  {
    type: "function",
    name: "stakeOf",
    stateMutability: "view",
    inputs: [{ type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "lockedOf",
    stateMutability: "view",
    inputs: [{ type: "address" }],
    outputs: [{ type: "uint256" }],
  },
] as const;

function randomId(): Hex {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `0x${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** The queue's own error text, when it sent one. */
const detail = (v: unknown, fallback: string) => (typeof v === "string" ? v : fallback);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function runtimeOf(v: unknown): ClaimRuntime {
  if (v === undefined) return "node";
  if (!(CLAIM_RUNTIMES as readonly unknown[]).includes(v)) {
    throw new VerifyInputError(`runtime must be one of ${CLAIM_RUNTIMES.join(", ")}`);
  }
  return v as ClaimRuntime;
}

/** The spec and expected result of a tests-pass claim, from the tool's arguments. */
export function claimFromArgs(args: Record<string, unknown>): {
  spec: ReexecSpec;
  specHash: Hex;
  deliverable: Hex;
  claim: TestsPassClaim;
} {
  const repository = args.repository;
  if (typeof repository !== "string" || !repository.startsWith("https://")) {
    throw new VerifyInputError("repository must be an https:// URL that git can clone");
  }
  const commit = args.commit;
  if (typeof commit !== "string" || !COMMIT.test(commit)) {
    throw new VerifyInputError(
      "commit must be the full commit id (40 lowercase hex characters), not a branch or a short id",
    );
  }
  const directory = args.directory;
  if (directory !== undefined && typeof directory !== "string") {
    throw new VerifyInputError("directory must be a path inside the repository");
  }
  const runtime = runtimeOf(args.runtime);
  let spec: ReexecSpec;
  try {
    spec = testsPassSpec({
      repository,
      commit,
      runtime,
      ...(directory !== undefined ? { directory } : {}),
    });
  } catch (e) {
    if (e instanceof SpecError) throw new VerifyInputError(e.message);
    throw e;
  }
  return {
    spec,
    specHash: specHash(spec),
    deliverable: passDeliverable(spec),
    claim: { kind: "tests-pass", repository, commit, directory: directoryOf(spec), runtime },
  };
}

export interface TestsPassClaim {
  kind: "tests-pass";
  repository: string;
  commit: string;
  /** Directory inside the repository the tests ran in; "" for its root. */
  directory: string;
  runtime: ClaimRuntime;
}

function directoryOf(spec: ReexecSpec): string {
  return spec.workdir === "repo" ? "" : spec.workdir.replace(/^repo\//, "");
}

/**
 * Reads a queued request back as a tests-pass claim: only when its spec is exactly what
 * `testsPassSpec` builds for its own repository, commit, directory and runtime, and its
 * deliverable is that spec's passing result. Anything else is a custom request.
 */
export function claimOf(spec: ReexecSpec, deliverable: string): TestsPassClaim | undefined {
  const input = spec.inputs[0];
  if (spec.inputs.length !== 1 || input?.kind !== "git") return undefined;
  const hash = specHash(spec);
  for (const runtime of CLAIM_RUNTIMES) {
    const directory = directoryOf(spec);
    let built: ReexecSpec;
    try {
      built = testsPassSpec({
        repository: input.url,
        commit: input.commit,
        runtime,
        directory,
        seconds: spec.limits.seconds,
        memoryMb: spec.limits.memory_mb,
      });
    } catch {
      continue;
    }
    if (specHash(built) !== hash) continue;
    if (passDeliverable(built).toLowerCase() !== deliverable.toLowerCase()) return undefined;
    return { kind: "tests-pass", repository: input.url, commit: input.commit, directory, runtime };
  }
  return undefined;
}

const MEANING = {
  approved:
    "Staked validators each re-ran the tests at this exact commit in an isolated container without network, and every test passed.",
  rejected:
    "Staked validators re-ran the tests at this exact commit in an isolated container without network and did not get a passing run: the claim does not hold as stated.",
  pending:
    "Waiting for validators to re-run the tests. Ask again shortly; a request stays open for 7 days.",
  undecided: "The request closed before enough staked validators agreed.",
} as const;

export function verificationTools(opts: VerifyOptions): Tool[] {
  const deployments = opts.deployments ?? BASE_MAINNET_TASK_DEPLOYMENTS;
  const queue: QueueCall = opts.queue ?? ((request) => fetch(request));
  const newRequestId = opts.newRequestId ?? randomId;

  async function answer(res: Response): Promise<Record<string, unknown>> {
    try {
      const v: unknown = await res.json();
      return isRecord(v) ? v : {};
    } catch {
      return {};
    }
  }

  return [
    {
      name: "arl_request_verification",
      description:
        'Have a claim checked instead of believed: "the tests of this repository pass at this commit". Use it for code an AI assistant (or anyone) says is finished. Opens a request on ARL\'s verification queue; staked validators re-run the tests in an isolated container without network and sign the result. Needs a public https repository and the full commit id; tests must run from the checkout alone (runtime "node": node --test, "python": python -m unittest discover). Returns a requestId and a proof page; read the outcome with arl_get_verification. Checks only what can be re-run, never opinions. If the queue charges a fee, the terms are returned instead: the user pays them from their own wallet and the call is repeated with paymentTx.',
      inputSchema: {
        type: "object",
        properties: {
          repository: { type: "string", description: "https URL of the public git repository" },
          commit: { type: "string", description: "Full commit id (40 hex characters)" },
          runtime: { type: "string", enum: [...CLAIM_RUNTIMES], default: "node" },
          directory: {
            type: "string",
            description: "Directory inside the repository to run the tests in (default: its root)",
          },
          agentId: {
            type: "string",
            description: "ERC-8004 id of the agent that did the work, to add it to its record",
          },
          assistant: {
            type: "string",
            description:
              'What wrote the work, in the requester\'s own words: "chatgpt", "claude", "cursor", "copilot", "gemini", "human" or another short label. Optional; stored as stated, not checked',
          },
          token: { type: "string", enum: ["ARL", "USDC"], default: "ARL" },
          paymentTx: {
            type: "string",
            description: "Hash of the fee payment on Base, when the queue asked for one",
          },
        },
        required: ["repository", "commit"],
        additionalProperties: false,
      },
      async run(args) {
        const built = claimFromArgs(args);
        const token = args.token === undefined ? "ARL" : args.token;
        if (token !== "ARL" && token !== "USDC") {
          throw new VerifyInputError('token must be "ARL" or "USDC"');
        }
        const requestId = newRequestId();
        const body = {
          requestId,
          spec: built.spec,
          deliverable: built.deliverable,
          token,
          ...(args.agentId !== undefined ? { agentId: args.agentId } : {}),
          ...(args.assistant !== undefined ? { assistant: args.assistant } : {}),
          ...(args.paymentTx !== undefined ? { paymentTx: args.paymentTx } : {}),
        };
        const res = await queue(
          new Request(`${QUEUE_API}/requests`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        );
        const out = await answer(res);
        if (res.status === 402) {
          return {
            status: "payment_required",
            claim: built.claim,
            fee: out.fee,
            next: "Nothing was opened. Transfer one of the listed amounts to the recipient on Base from the user's own wallet, then call this tool again with the same arguments and paymentTx set to the transaction hash.",
          };
        }
        if (res.status === 400 || res.status === 409) {
          throw new VerifyInputError(detail(out.error, "the queue refused the request"));
        }
        if (res.status !== 201) {
          throw new Error(
            `the queue answered ${String(res.status)}: ${detail(out.error, "no detail")}`,
          );
        }
        return {
          status: "open",
          requestId,
          claim: built.claim,
          specHash: built.specHash,
          deliverable: built.deliverable,
          evaluator: deployments[token].evaluator,
          expiresAt: out.expiresAt,
          proof: `${PROOF_PAGE}?id=${requestId}`,
          next: "Validators pick the request up within about a minute. Call arl_get_verification with this requestId, or open the proof page.",
        };
      },
    },
    {
      name: "arl_get_verification",
      description:
        "Read the outcome of a verification request: approved, rejected, pending or undecided, with the validators that signed. A signature counts only from a signer with enough free stake on the ARL verified evaluator at the block read (default: 2 signers, 100 ARL each). For a tests-pass claim it also returns the repository, commit and what the outcome means.",
      inputSchema: {
        type: "object",
        properties: {
          requestId: { type: "string", description: "0x + 64 hex, from arl_request_verification" },
          threshold: { type: "integer", minimum: 1, maximum: 32, default: 2 },
        },
        required: ["requestId"],
        additionalProperties: false,
      },
      async run(args) {
        const id = args.requestId;
        if (typeof id !== "string" || !BYTES32.test(id)) {
          throw new VerifyInputError("requestId must be 0x + 64 hex");
        }
        const threshold = args.threshold === undefined ? 2 : Number(args.threshold);
        if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > 32) {
          throw new VerifyInputError("threshold must be 1 to 32");
        }
        const requestId = id.toLowerCase() as Hex;
        const res = await queue(new Request(`${QUEUE_API}/requests/${requestId}`));
        if (res.status === 404) throw new VerifyInputError("no such request");
        const r = await answer(res);
        if (res.status !== 200) {
          throw new Error(
            `the queue answered ${String(res.status)}: ${detail(r.error, "no detail")}`,
          );
        }
        const deliverable = r.deliverable;
        if (typeof deliverable !== "string" || !BYTES32.test(deliverable)) {
          throw new Error("the queue returned a request without a deliverable");
        }
        const token: Token = r.token === "USDC" ? "USDC" : "ARL";
        const evaluator = deployments[token].evaluator;
        const open = r.open === true;
        const proof = `${PROOF_PAGE}?id=${requestId}`;
        let spec: ReexecSpec;
        try {
          spec = parseSpec(r.spec);
        } catch {
          return {
            requestId,
            status: open ? "pending" : "undecided",
            claim: { kind: "custom" },
            meaning: "The request's spec is not a valid arl-reexec/1 spec; validators refuse it.",
            approvals: [],
            rejections: [],
            threshold,
            proof,
          };
        }
        const hash = specHash(spec);
        const [chainId, head] = await Promise.all([opts.chain.getChainId(), opts.chain.getBlock()]);
        if (chainId !== deployments[token].chainId) {
          throw new Error(`the RPC is on chain ${String(chainId)}`);
        }
        const free = async (ev: Address, validator: Address) => {
          const read = (functionName: string) =>
            opts.chain.readContract({
              address: ev,
              abi: stakeAbi,
              functionName,
              args: [validator],
              blockNumber: head.number,
            }) as Promise<bigint>;
          const [staked, locked] = await Promise.all([read("stakeOf"), read("lockedOf")]);
          return staked - locked;
        };
        const decision = await decideVerdict(
          Array.isArray(r.signatures) ? r.signatures : [],
          {
            chainId,
            evaluator,
            requestId,
            specHash: hash,
            deliverable: deliverable as Hex,
            threshold,
            minStake: VERIFY_MIN_STAKE,
          },
          free,
        );
        const status =
          decision.outcome === "undecided" ? (open ? "pending" : "undecided") : decision.outcome;
        const claim = claimOf(spec, deliverable);
        return {
          requestId,
          status,
          claim: claim ?? { kind: "custom" },
          meaning: claim
            ? MEANING[status]
            : "A custom request: the outcome says whether the validators' re-run produced the stated deliverable.",
          approvals: decision.approvals,
          rejections: decision.rejections,
          ignored: decision.ignored.length,
          threshold,
          minStake: VERIFY_MIN_STAKE.toString(),
          specHash: hash,
          deliverable,
          evaluator,
          chainId,
          block: head.number.toString(),
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
          ...(typeof r.agentId === "string" ? { agentId: r.agentId } : {}),
          ...(typeof r.assistant === "string" ? { assistant: r.assistant } : {}),
          proof,
        };
      },
    },
  ];
}
