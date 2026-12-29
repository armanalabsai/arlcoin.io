import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import { checkSignature, parseSignedVerdict } from "@arl/protocol";

import { nodeTestSpec } from "../src/make.ts";
import { queueStep } from "../src/queueWorker.ts";
import { specHash } from "../src/spec.ts";

const EVAL = "0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0";
const H = (n: number): `0x${string}` => `0x${n.toString(16).padStart(64, "0")}`;
const account = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const spec = nodeTestSpec({
  repository: "https://github.com/armanalabsai/arlcoin.io",
  commit: "0".repeat(40),
});

function fakeQueue(requests: unknown[]) {
  const posted: { url: string; body: unknown }[] = [];
  const f = ((url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posted.push({ url, body: JSON.parse(init.body as string) as unknown });
      return Promise.resolve(new Response("{}", { status: 200 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ requests }), { status: 200 }));
  }) as typeof fetch;
  return { f, posted };
}

/** A queue whose answers are scripted: `list(n)` answers the nth read, `post(n)` the nth post. */
function scriptedQueue(
  requests: unknown[],
  script: { list?: (n: number) => Response; post?: (n: number) => Response },
) {
  let lists = 0;
  let posts = 0;
  // A script that throws stands for a call that gets no answer: the promise rejects.
  const f = ((_url: string, init?: RequestInit) =>
    new Promise<Response>((resolve) => {
      if (init?.method === "POST") {
        posts += 1;
        resolve(script.post?.(posts) ?? new Response("{}", { status: 200 }));
        return;
      }
      lists += 1;
      resolve(script.list?.(lists) ?? new Response(JSON.stringify({ requests }), { status: 200 }));
    })) as typeof fetch;
  return { f, posts: () => posts };
}

const three = [1, 2, 5].map((n) => ({
  requestId: H(n),
  spec,
  deliverable: H(3),
  evaluator: EVAL,
  chainId: 8453,
}));

describe("queue worker", () => {
  it("does not run a request whose spec asks for more than the validator gives", async () => {
    // Security report 2026-12-29: opening a request is free, and its spec names its own limits.
    const heavy = { ...spec, limits: { seconds: 3_600, memory_mb: 65_536, cpus: 64 } };
    const { f, posted } = fakeQueue([
      { requestId: H(7), spec: heavy, deliverable: H(3), evaluator: EVAL, chainId: 8453 },
      { requestId: H(8), spec, deliverable: H(3), evaluator: EVAL, chainId: 8453 },
    ]);
    const ran: string[] = [];
    const out = await queueStep({
      api: "https://arlcoin.io/api/v1",
      account,
      evaluators: [EVAL],
      done: new Set(),
      decide: (s) => {
        ran.push(specHash(s));
        return Promise.resolve({ approve: true, reason: "ok", evidence: H(9), result: null });
      },
      fetch: f,
      now: () => 1_800_000_000n,
    });
    assert.deepEqual(ran, [specHash(spec)]);
    assert.deepEqual(out.handled, [H(7), H(8)]);
    assert.equal(posted.length, 1);
    assert.ok(
      out.log.some((l) => l.startsWith(H(7)) && /refused: spec asks for a longer run/.test(l)),
    );
  });

  it("keeps a request whose re-run failed while the queue could not be reached", async () => {
    // A connection that drops mid-pass fails every re-run on its first lookup. The validator
    // used to give up for good on every open request.
    const { f } = scriptedQueue(three, {
      list: (n) => {
        if (n > 1) throw new TypeError("fetch failed");
        return new Response(JSON.stringify({ requests: three }), { status: 200 });
      },
    });
    let runs = 0;
    const out = await queueStep({
      api: "https://arlcoin.io/api/v1",
      account,
      evaluators: [EVAL],
      done: new Set(),
      fetch: f,
      decide: () => {
        runs += 1;
        return Promise.reject(new Error("github.com is not a public address"));
      },
    });
    assert.deepEqual(out.handled, []);
    assert.equal(runs, 1);
    assert.match(out.log[0] ?? "", /kept: github.com is not a public address/);
  });

  it("ends the pass when the queue cannot store a verdict", async () => {
    // Every further verdict would cost a full re-run and meet the same answer.
    const { f, posts } = scriptedQueue(three, {
      post: () => new Response('{"error":"the verdict could not be stored"}', { status: 503 }),
    });
    let runs = 0;
    const out = await queueStep({
      api: "https://arlcoin.io/api/v1",
      account,
      evaluators: [EVAL],
      done: new Set(),
      fetch: f,
      decide: () => {
        runs += 1;
        return Promise.resolve({ approve: true, evidence: H(4), reason: "reproduced" });
      },
    });
    assert.deepEqual(out.handled, []);
    assert.equal(runs, 1);
    assert.equal(posts(), 1);
    assert.match(out.log[0] ?? "", /not posted: 503/);
  });

  it("keeps what it handled when a post gets no answer", async () => {
    const { f } = scriptedQueue(three, {
      post: (n) => {
        if (n > 1) throw new TypeError("fetch failed");
        return new Response("{}", { status: 200 });
      },
    });
    let runs = 0;
    const out = await queueStep({
      api: "https://arlcoin.io/api/v1",
      account,
      evaluators: [EVAL],
      done: new Set(),
      fetch: f,
      decide: () => {
        runs += 1;
        return Promise.resolve({ approve: true, evidence: H(4), reason: "reproduced" });
      },
    });
    assert.deepEqual(out.handled, [H(1)]);
    assert.equal(runs, 2);
    assert.match(out.log[1] ?? "", /not posted: no answer/);
  });

  it("gives up on a request whose verdict the queue will never take, and goes on", async () => {
    // A request that already holds its 64 signatures answers 409 to every new signer until it
    // expires (security report 2026-12-22): re-running it on every pass would cost a full run
    // each time for a verdict that is never stored.
    const { f, posts } = scriptedQueue(three, {
      post: (n) =>
        n === 1
          ? new Response('{"error":"the request already holds 64 signatures"}', { status: 409 })
          : new Response("{}", { status: 200 }),
    });
    let runs = 0;
    const pass = (done: ReadonlySet<string>) =>
      queueStep({
        api: "https://arlcoin.io/api/v1",
        account,
        evaluators: [EVAL],
        done,
        fetch: f,
        decide: () => {
          runs += 1;
          return Promise.resolve({ approve: true, evidence: H(4), reason: "reproduced" });
        },
      });
    const first = await pass(new Set());
    assert.deepEqual(first.handled, [H(1), H(2), H(5)]);
    assert.match(first.log[0] ?? "", /refused by the queue for good: 409/);
    const second = await pass(new Set(first.handled));
    assert.deepEqual(second.handled, []);
    assert.equal(runs, 3);
    assert.equal(posts(), 3);
  });

  for (const status of [403, 429]) {
    it(`keeps a request whose verdict was refused with ${String(status)}, which can heal`, async () => {
      const { f } = scriptedQueue(three, {
        post: (n) =>
          n === 1
            ? new Response('{"error":"not now"}', { status })
            : new Response("{}", { status: 200 }),
      });
      let runs = 0;
      const out = await queueStep({
        api: "https://arlcoin.io/api/v1",
        account,
        evaluators: [EVAL],
        done: new Set(),
        fetch: f,
        decide: () => {
          runs += 1;
          return Promise.resolve({ approve: true, evidence: H(4), reason: "reproduced" });
        },
      });
      assert.deepEqual(out.handled, [H(2), H(5)]);
      assert.equal(runs, 3);
      assert.match(out.log[0] ?? "", new RegExp(`not posted: ${String(status)}`));
    });
  }

  // Security report 2026-12-27: a verdict refused with 403 or 429 was kept for the next pass, and
  // the next pass ran the whole spec again, every pass, for as long as the refusal lasted.
  for (const status of [403, 429]) {
    it(`posts a verdict refused with ${String(status)} again without running the spec again`, async () => {
      const [first] = three;
      const posted: { issuedAt: string; approve: boolean; evidence: string }[] = [];
      let posts = 0;
      const f = ((_url: string, init?: RequestInit) => {
        if (init?.method !== "POST")
          return Promise.resolve(new Response(JSON.stringify({ requests: [first] })));
        posts += 1;
        const body = JSON.parse(init.body as string) as { verdict: (typeof posted)[number] };
        posted.push(body.verdict);
        return Promise.resolve(
          posts < 3 ? new Response('{"error":"not now"}', { status }) : new Response("{}"),
        );
      }) as typeof fetch;
      let runs = 0;
      let clock = 1_800_000_000n;
      const decided: NonNullable<Parameters<typeof queueStep>[0]["decided"]> = new Map();
      const pass = () =>
        queueStep({
          api: "https://arlcoin.io/api/v1",
          account,
          evaluators: [EVAL],
          done: new Set(),
          decided,
          fetch: f,
          now: () => clock++,
          decide: () => {
            runs += 1;
            return Promise.resolve({ approve: true, evidence: H(4), reason: "reproduced" });
          },
        });
      assert.deepEqual((await pass()).handled, []);
      assert.deepEqual((await pass()).handled, []);
      assert.equal(decided.size, 1);
      const last = await pass();
      assert.deepEqual(last.handled, [H(1)]);
      assert.equal(runs, 1);
      assert.equal(posts, 3);
      assert.equal(decided.size, 0);
      // Each post is signed anew, with the decision of the one run.
      assert.equal(new Set(posted.map((v) => v.issuedAt)).size, 3);
      assert.deepEqual(new Set(posted.map((v) => v.evidence)), new Set([H(4)]));
    });
  }

  it("forgets a kept decision when its request is no longer listed", async () => {
    const decided = new Map([[H(9), { approve: true, evidence: H(4), reason: "reproduced" }]]);
    const { f } = fakeQueue(three);
    await queueStep({
      api: "https://arlcoin.io/api/v1",
      account,
      evaluators: [EVAL],
      done: new Set(),
      decided,
      fetch: f,
      decide: () => Promise.resolve({ approve: true, evidence: H(4), reason: "reproduced" }),
    });
    assert.equal(decided.size, 0);
  });

  it("goes on with the next request when the queue says one request has closed", async () => {
    const { f } = scriptedQueue(three, {
      post: (n) =>
        n === 1
          ? new Response('{"error":"the request has closed"}', { status: 410 })
          : new Response("{}", { status: 200 }),
    });
    let runs = 0;
    const out = await queueStep({
      api: "https://arlcoin.io/api/v1",
      account,
      evaluators: [EVAL],
      done: new Set(),
      fetch: f,
      decide: () => {
        runs += 1;
        return Promise.resolve({ approve: true, evidence: H(4), reason: "reproduced" });
      },
    });
    assert.deepEqual(out.handled, [H(1), H(2), H(5)]);
    assert.equal(runs, 3);
    assert.match(out.log[0] ?? "", /refused by the queue for good: 410/);
  });

  it("gives up on a request whose re-run throws, once, and goes on with the next", async () => {
    const { f, posted } = fakeQueue([
      { requestId: H(1), spec, deliverable: H(3), evaluator: EVAL, chainId: 8453 },
      { requestId: H(2), spec, deliverable: H(3), evaluator: EVAL, chainId: 8453 },
    ]);
    let calls = 0;
    const out = await queueStep({
      api: "https://arlcoin.io/api/v1",
      account,
      evaluators: [EVAL],
      done: new Set(),
      fetch: f,
      now: () => 1_800_000_000n,
      decide: () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(new Error("example.com is not a public address"))
          : Promise.resolve({ approve: true, evidence: H(4), reason: "reproduced" });
      },
    });
    assert.deepEqual(out.handled, [H(1), H(2)]);
    assert.match(out.log[0] ?? "", /refused: example.com is not a public address/);
    assert.equal(posted.length, 1);
  });

  it("re-runs a new request, signs a valid verdict and posts it", async () => {
    const { f, posted } = fakeQueue([
      { requestId: H(1), spec, deliverable: H(3), evaluator: EVAL, chainId: 8453 },
    ]);
    const seen: string[] = [];
    const out = await queueStep({
      api: "https://arlcoin.io/api/v1",
      account,
      evaluators: [EVAL],
      done: new Set(),
      fetch: f,
      now: () => 1_800_000_000n,
      decide: (_spec, hash) => {
        seen.push(hash);
        return Promise.resolve({ approve: true, evidence: H(4), reason: "reproduced" });
      },
    });
    assert.deepEqual(out.handled, [H(1)]);
    assert.deepEqual(seen, [specHash(spec)]);
    assert.equal(posted.length, 1);
    const [first] = posted;
    assert.ok(first);
    assert.equal(first.url, `https://arlcoin.io/api/v1/requests/${H(1)}/signatures`);
    const s = parseSignedVerdict(first.body);
    assert.equal(s.verdict.specHash, specHash(spec));
    assert.equal(s.verdict.approve, true);
    assert.equal(await checkSignature(s), true);
  });

  it("skips handled requests and other evaluators, and refuses a malformed spec once", async () => {
    const { f, posted } = fakeQueue([
      { requestId: H(1), spec, deliverable: H(3), evaluator: EVAL, chainId: 8453 },
      {
        requestId: H(2),
        spec,
        deliverable: H(3),
        evaluator: "0x0000000000000000000000000000000000000001",
        chainId: 8453,
      },
      {
        requestId: H(5),
        spec: { version: "nope" },
        deliverable: H(3),
        evaluator: EVAL,
        chainId: 8453,
      },
    ]);
    const out = await queueStep({
      api: "https://arlcoin.io/api/v1",
      account,
      evaluators: [EVAL],
      done: new Set([H(1)]),
      fetch: f,
      decide: () => Promise.reject(new Error("must not run")),
    });
    assert.deepEqual(out.handled, [H(5)]);
    assert.equal(posted.length, 0);
    assert.match(out.log[0] ?? "", /refused/);
  });
  it("observe mode re-runs every request but signs and posts nothing", async () => {
    const other = "0x00000000000000000000000000000000000000aa";
    const { f, posted } = fakeQueue([
      { requestId: H(1), spec, deliverable: H(3), evaluator: EVAL, chainId: 8453 },
      { requestId: H(2), spec, deliverable: H(3), evaluator: other, chainId: 8453 },
    ]);
    let runs = 0;
    const out = await queueStep({
      api: "https://arlcoin.io/api/v1",
      evaluators: null,
      observe: true,
      done: new Set(),
      fetch: f,
      decide: () => {
        runs += 1;
        return Promise.resolve({ approve: false, evidence: H(4), reason: "tests failed" });
      },
    });
    assert.equal(runs, 2);
    assert.equal(posted.length, 0);
    assert.deepEqual(out.handled, [H(1), H(2)]);
    assert.match(out.log[0] ?? "", /observed, would reject: tests failed/);
  });

  it("refuses to post without a key outside observe mode", async () => {
    const { f } = fakeQueue([]);
    await assert.rejects(
      queueStep({
        api: "https://arlcoin.io/api/v1",
        evaluators: [EVAL],
        done: new Set(),
        fetch: f,
        decide: () => Promise.resolve({ approve: true, evidence: H(4), reason: "ok" }),
      }),
      /validator key is needed/,
    );
  });

  // Every way a request is turned down: the signing function is never reached. The account below
  // counts each call to it, and the first case shows the count moves when a verdict is signed.
  describe("never signs what it did not verify", () => {
    function counting() {
      let signs = 0;
      const spy = {
        ...account,
        signTypedData: ((...args: Parameters<typeof account.signTypedData>) => {
          signs += 1;
          return account.signTypedData(...args);
        }) as typeof account.signTypedData,
      };
      return { spy, signs: () => signs };
    }
    const good = { requestId: H(1), spec, deliverable: H(3), evaluator: EVAL, chainId: 8453 };
    const approve = () => Promise.resolve({ approve: true, evidence: H(4), reason: "reproduced" });
    const step = (
      requests: unknown[],
      over: Partial<Parameters<typeof queueStep>[0]>,
      spy: ReturnType<typeof counting>["spy"],
    ) => {
      const { f, posted } = fakeQueue(requests);
      return queueStep({
        api: "https://arlcoin.io/api/v1",
        account: spy,
        evaluators: [EVAL],
        done: new Set(),
        fetch: f,
        now: () => 1_800_000_000n,
        decide: approve,
        ...over,
      }).then((out) => ({ out, posted }));
    };

    it("signs once for a request it re-ran", async () => {
      const c = counting();
      const { posted } = await step([good], {}, c.spy);
      assert.equal(c.signs(), 1);
      assert.equal(posted.length, 1);
    });

    const refusals: [string, unknown, Partial<Parameters<typeof queueStep>[0]>][] = [
      ["a spec that is not an object", { ...good, spec: "npm test" }, {}],
      ["a spec of another version", { ...good, spec: { ...spec, version: "arl-reexec/2" } }, {}],
      ["a spec with a field it does not know", { ...good, spec: { ...spec, shell: "sh -c" } }, {}],
      [
        "a spec without a pinned image",
        { ...good, spec: { ...spec, container_digest: "node" } },
        {},
      ],
      [
        "a re-run that throws",
        good,
        { decide: () => Promise.reject(new Error("the container exited with 137")) },
      ],
      [
        "a model answer that did not finish",
        good,
        { decide: () => Promise.reject(new Error("the model did not finish its answer")) },
      ],
      ["a request on another chain", { ...good, chainId: 1 }, {}],
      [
        "a request for an evaluator it does not stake on",
        { ...good, evaluator: "0x00000000000000000000000000000000000000ee" },
        {},
      ],
      ["a request it already handled", good, { done: new Set([H(1)]) }],
      ["a request seen in observe mode", good, { observe: true }],
    ];
    for (const [name, request, over] of refusals) {
      it(`does not sign ${name}`, async () => {
        const c = counting();
        const { posted } = await step([request], over, c.spy);
        assert.equal(c.signs(), 0);
        assert.equal(posted.length, 0);
      });
    }
  });
});
