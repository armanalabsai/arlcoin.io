import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import {
  DELIVERABLE_HEADER,
  JOB_HEADER,
  JOB_SIGNATURE_HEADER,
  expressPayOnProof,
  payOnProof,
  redeemMessage,
  verifyJobClient,
  type PayOnProofConfig,
  type PayOnProofDeps,
  type VerifiedClients,
  VerifiedJobError,
} from "../src/index.ts";

const PROVIDER = "0x00000000000000000000000000000000000000aa";
const CLIENT = "0x00000000000000000000000000000000000000bb";
const DELIVERABLE = `0x${"ab".repeat(32)}` as const;
const JOBS = "0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f";
const HEADER = `8453:${JOBS}:7`;
const CLIENT_SIG = `0x${"cd".repeat(65)}` as const;

const clients = { publicClient: {}, walletClient: {} } as unknown as VerifiedClients;

function setup(over: Partial<PayOnProofDeps> = {}, extra: Partial<PayOnProofConfig> = {}) {
  const calls: string[] = [];
  let submitted: { jobId: bigint; deliverable: string } | null = null;
  const deps: PayOnProofDeps = {
    checkFundedJob: () => {
      calls.push("check");
      return Promise.resolve({ jobId: 7n, client: CLIENT });
    },
    verifyJobClient: (_p, client, message, signature) =>
      Promise.resolve(
        client === CLIENT &&
          message === `arl-escrow redeem 8453:${JOBS.toLowerCase()}:7` &&
          signature === CLIENT_SIG,
      ),
    approveCommittee: () => {
      calls.push("approve");
      return Promise.resolve("0x01" as const);
    },
    waitForAcceptance: () => {
      calls.push("wait");
      return Promise.resolve(2);
    },
    submitDeliverable: (_c, _o, jobId, deliverable) => {
      calls.push("submit");
      submitted = { jobId, deliverable };
      return Promise.resolve("0x02" as const);
    },
    ...over,
  };
  const pending: Promise<unknown>[] = [];
  let runs = 0;
  const handle = payOnProof(
    {
      clients,
      offer: {
        chainId: 8453,
        provider: PROVIDER,
        specUri: "https://example.com/spec.json",
        specHash: `0x${"11".repeat(32)}`,
        budget: 5n * 10n ** 18n,
        committee: [
          "0x0000000000000000000000000000000000000001",
          "0x0000000000000000000000000000000000000002",
          "0x0000000000000000000000000000000000000003",
        ],
        threshold: 2,
      },
      deps,
      waitUntil: (p) => pending.push(p),
      ...extra,
    },
    (_req, job) => {
      runs += 1;
      return Promise.resolve({
        body: JSON.stringify({ ok: true, job: job.jobId.toString() }),
        deliverable: DELIVERABLE,
      });
    },
  );
  return {
    handle,
    calls,
    pending,
    runs: () => runs,
    submitted: () => submitted,
  };
}

const req = (header?: string, signature: string | null = CLIENT_SIG) =>
  new Request("https://service.example/run", {
    method: "POST",
    headers: header
      ? { [JOB_HEADER]: header, ...(signature ? { [JOB_SIGNATURE_HEADER]: signature } : {}) }
      : {},
    body: "{}",
  });

describe("pay-on-proof", () => {
  it("answers 402 with the arl-escrow offer when no job is named", async () => {
    const s = setup();
    const res = await s.handle(req());
    assert.equal(res.status, 402);
    const body = (await res.json()) as { accepts: { scheme: string; payTo: string }[] };
    const [first] = body.accepts;
    assert.ok(first);
    assert.equal(first.scheme, "arl-escrow");
    assert.equal(first.payTo.toLowerCase(), PROVIDER);
    assert.equal(s.runs(), 0);
  });

  it("refuses a job that does not match the offer, with the reason, before any work", async () => {
    const s = setup({
      checkFundedJob: () => Promise.reject(new VerifiedJobError("job 7: not funded")),
    });
    const res = await s.handle(req(HEADER));
    assert.equal(res.status, 402);
    assert.match(((await res.json()) as { error: string }).error, /not funded/);
    assert.equal(s.runs(), 0);
  });

  it("keeps RPC and library errors on the server", async () => {
    const s = setup({
      checkFundedJob: () =>
        Promise.reject(new Error("HTTP request failed: https://rpc.internal/key")),
    });
    const res = await s.handle(req(HEADER));
    assert.equal(res.status, 402);
    const { error } = (await res.json()) as { error: string };
    assert.equal(error, "could not check the job");
    assert.doesNotMatch(error, /rpc\.internal/);
  });

  it("runs the work once for a funded job and submits its deliverable after acceptance", async () => {
    const s = setup();
    const res = await s.handle(req(HEADER));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get(JOB_HEADER), HEADER);
    assert.equal(res.headers.get(DELIVERABLE_HEADER), DELIVERABLE);
    assert.deepEqual(await res.json(), { ok: true, job: "7" });
    await Promise.all(s.pending);
    assert.deepEqual(s.calls, ["check", "approve", "wait", "submit"]);
    assert.deepEqual(s.submitted(), { jobId: 7n, deliverable: DELIVERABLE });
  });

  it("serves a job only once", async () => {
    const s = setup();
    assert.equal((await s.handle(req(HEADER))).status, 200);
    const again = await s.handle(req(HEADER));
    assert.equal(again.status, 409);
    assert.equal(s.runs(), 1);
  });

  it("serves only the job's client: the public job id alone is not enough (report 2026-12-13)", async () => {
    const s = setup();
    const none = await s.handle(req(HEADER, null));
    assert.equal(none.status, 402);
    assert.match(((await none.json()) as { error: string }).error, /signature/);
    const other = await s.handle(req(HEADER, `0x${"ee".repeat(65)}`));
    assert.equal(other.status, 402);
    assert.equal(s.runs(), 0);
    // The payer can still redeem after the refused attempts.
    assert.equal((await s.handle(req(HEADER))).status, 200);
    assert.equal(s.runs(), 1);
  });

  it("runs the work once when two requests for one job arrive together (report 2026-12-13)", async () => {
    const s = setup();
    const [a, b] = await Promise.all([s.handle(req(HEADER)), s.handle(req(HEADER))]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(s.runs(), 1);
  });

  it("releases the job when the committee approval fails, so the client can retry", async () => {
    let fail = true;
    const s = setup({
      approveCommittee: () =>
        fail ? Promise.reject(new Error("rpc down")) : Promise.resolve("0x01" as const),
    });
    assert.equal((await s.handle(req(HEADER))).status, 503);
    fail = false;
    assert.equal((await s.handle(req(HEADER))).status, 200);
    assert.equal(s.runs(), 1);
  });

  it("reports a failed background submission without failing the response", async () => {
    const errors: bigint[] = [];
    const s = setup(
      {
        waitForAcceptance: () => Promise.reject(new Error("1 of 2 members accepted")),
      },
      { onError: (_e, jobId) => errors.push(jobId) },
    );
    assert.equal((await s.handle(req(HEADER))).status, 200);
    await Promise.all(s.pending);
    assert.deepEqual(errors, [7n]);
  });

  it("works as an Express handler", async () => {
    const config: PayOnProofConfig = {
      clients,
      offer: {
        chainId: 8453,
        provider: PROVIDER,
        specUri: "https://example.com/spec.json",
        specHash: `0x${"11".repeat(32)}`,
        budget: 1n,
        committee: [
          "0x0000000000000000000000000000000000000001",
          "0x0000000000000000000000000000000000000002",
          "0x0000000000000000000000000000000000000003",
        ],
        threshold: 2,
      },
    };
    const mw = expressPayOnProof(config, () =>
      Promise.resolve({ body: "x", deliverable: DELIVERABLE }),
    );
    const out: { status?: number; headers: Record<string, string>; body?: Buffer } = {
      headers: {},
    };
    const res = {
      status(code: number) {
        out.status = code;
        return res;
      },
      setHeader(name: string, value: string) {
        out.headers[name] = value;
      },
      send(body: unknown) {
        out.body = body as Buffer;
      },
    };
    await mw(
      {
        method: "POST",
        originalUrl: "/run",
        protocol: "https",
        headers: { "content-type": "application/json" },
        body: { prompt: "hi" },
        get: () => "service.example",
      },
      res,
      (e) => {
        throw e;
      },
    );
    assert.equal(out.status, 402);
    assert.equal(out.headers["content-type"], "application/json");
    assert.match(out.body?.toString() ?? "", /arl-escrow/);
  });

  it("checks a real EOA signature of the redeem message without the network", async () => {
    const account = privateKeyToAccount(`0x${"42".repeat(32)}`);
    const message = redeemMessage(8453, JOBS, 7n);
    const signature = await account.signMessage({ message });
    const offline = {
      verifyMessage: () => Promise.reject(new Error("no network")),
    } as unknown as VerifiedClients["publicClient"];
    assert.equal(await verifyJobClient(offline, account.address, message, signature), true);
    assert.equal(await verifyJobClient(offline, CLIENT, message, signature), false);
    const otherJob = redeemMessage(8453, JOBS, 8n);
    assert.equal(await verifyJobClient(offline, account.address, otherJob, signature), false);
  });
});
