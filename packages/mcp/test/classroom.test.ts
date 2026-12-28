import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import {
  academicDomain,
  checkOpener,
  classCode,
  handleClassroom,
  memoryClassroomStore,
  sameText,
  type ClassroomOptions,
} from "../src/classroom.ts";
import { memoryStore } from "../src/queue.ts";

const T0 = 1_800_000_000;

function setup() {
  const store = memoryClassroomStore();
  const queue = memoryStore();
  const sent: { email: string; link: string }[] = [];
  let n = 0;
  const base: ClassroomOptions = {
    origin: "https://arlcoin.io",
    queue,
    now: T0,
    random: (bytes) => (n++).toString(16).padStart(bytes * 2, "a"),
    sendLogin: (email, link) => {
      sent.push({ email, link });
      return Promise.resolve();
    },
  };
  const call = async (
    method: string,
    path: string,
    body?: unknown,
    opts: Partial<ClassroomOptions> = {},
    auth?: string,
  ) => {
    const res = await handleClassroom(
      new Request(`https://arlcoin.io/api/v1/edu/${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(auth ? { authorization: `Bearer ${auth}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      store,
      { ...base, ...opts },
    );
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return { store, queue, sent, call };
}

async function signedIn(s: ReturnType<typeof setup>) {
  await s.call("POST", "login", { email: "Ayse@ceng.metu.edu.tr" });
  const login = new URL(s.sent[0]?.link ?? "").searchParams.get("login");
  const r = await s.call("POST", "session", { login });
  return r.body.session as string;
}

describe("classroom: who counts as a university", () => {
  it("accepts .edu, .edu.xx, .ac.xx and listed universities, refuses the rest", () => {
    assert.equal(academicDomain("a@mit.edu"), "mit.edu");
    assert.equal(academicDomain("a@ceng.metu.edu.tr"), "ceng.metu.edu.tr");
    assert.equal(academicDomain("a@imperial.ac.uk"), "imperial.ac.uk");
    assert.equal(academicDomain("a@inf.ethz.ch"), "inf.ethz.ch");
    assert.equal(academicDomain("a@gmail.com"), undefined);
    assert.equal(academicDomain("a@edu.evil.com"), undefined);
    assert.equal(academicDomain("a@ethz.ch.evil.com"), undefined);
    assert.equal(academicDomain("not an email"), undefined);
  });
  it("compares the admin token in constant shape", () => {
    assert.equal(sameText("abc", "abc"), true);
    assert.equal(sameText("abc", "abd"), false);
    assert.equal(sameText("abc", "abcd"), false);
  });
});

describe("classroom: teacher sign-in", () => {
  it("sends a one-time link to a university address and turns it into a session once", async () => {
    const s = setup();
    const r = await s.call("POST", "login", { email: "ayse@ceng.metu.edu.tr" });
    assert.equal(r.status, 202);
    assert.equal(s.sent.length, 1);
    const login = new URL(s.sent[0]?.link ?? "").searchParams.get("login");
    const ok = await s.call("POST", "session", { login });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.email, "ayse@ceng.metu.edu.tr");
    const again = await s.call("POST", "session", { login });
    assert.equal(again.status, 401);
  });
  it("refuses a personal address and an expired link", async () => {
    const s = setup();
    assert.equal((await s.call("POST", "login", { email: "x@gmail.com" })).status, 422);
    await s.call("POST", "login", { email: "a@mit.edu" });
    const login = new URL(s.sent[0]?.link ?? "").searchParams.get("login");
    const late = await s.call("POST", "session", { login }, { now: T0 + 3600 });
    assert.equal(late.status, 401);
  });
  it("without an email service, points to team@ and lets only the admin token issue a link", async () => {
    const s = setup();
    const r = await s.call("POST", "login", { email: "a@mit.edu" }, { sendLogin: undefined });
    assert.equal(r.status, 202);
    assert.equal(r.body.sent, false);
    const admin = "z".repeat(40);
    const denied = await s.call(
      "POST",
      "admin/login-link",
      { email: "a@mit.edu" },
      { adminToken: admin },
      "wrong",
    );
    assert.equal(denied.status, 404);
    const ok = await s.call(
      "POST",
      "admin/login-link",
      { email: "a@mit.edu" },
      { adminToken: admin },
      admin,
    );
    assert.equal(ok.status, 200);
    assert.match(
      String(ok.body.link),
      /^https:\/\/arlcoin\.io\/education\/teacher\/\?login=[0-9a-f]{64}$/,
    );
  });
});

describe("classroom: courses, codes and joining", () => {
  it("only lets someone with the current code join an open course", async () => {
    const s = setup();
    const session = await signedIn(s);
    const c = await s.call("POST", "courses", { title: "CENG 301 Fall" }, {}, session);
    assert.equal(c.status, 201);
    const id = c.body.id as string;
    // Closed: no code, no joining.
    assert.equal((await s.call("GET", `courses/${id}/code`, undefined, {}, session)).status, 409);
    await s.call("POST", `courses/${id}/open`, { minutes: 60 }, {}, session);
    const code = await s.call("GET", `courses/${id}/code`, undefined, {}, session);
    assert.equal(code.status, 200);
    const k = code.body.code as string;
    assert.match(k, /^[A-Z2-9]{6}$/);
    // Someone else's session cannot read the course.
    assert.equal((await s.call("GET", `courses/${id}`, undefined, {}, "f".repeat(64))).status, 401);
    // The right code joins; a stale one (two windows later) does not.
    const join = await s.call("POST", "join", { course: id, code: k, nickname: "ogrenci-12" });
    assert.equal(join.status, 201);
    const stale = await s.call(
      "POST",
      "join",
      { course: id, code: k, nickname: "dis" },
      { now: T0 + 90 },
    );
    assert.equal(stale.status, 403);
    // Same nickname twice is refused.
    assert.equal(
      (await s.call("POST", "join", { course: id, code: k, nickname: "ogrenci-12" })).status,
      409,
    );
    // After the course closes, the code does not work.
    const after = await s.call(
      "POST",
      "join",
      { course: id, code: await classCode("x", id, 0), nickname: "late" },
      { now: T0 + 3601 },
    );
    assert.equal(after.status, 409);
  });

  /** A course with one student in it, and an opener that puts the check on the queue. */
  async function course(s: ReturnType<typeof setup>) {
    const session = await signedIn(s);
    const id = (await s.call("POST", "courses", { title: "BBM 101" }, {}, session)).body
      .id as string;
    await s.call("POST", `courses/${id}/open`, { minutes: 30 }, {}, session);
    const k = (await s.call("GET", `courses/${id}/code`, undefined, {}, session)).body
      .code as string;
    const member = (await s.call("POST", "join", { course: id, code: k, nickname: "ali" })).body
      .member as string;
    const opened: unknown[] = [];
    const open: NonNullable<ClassroomOptions["open"]> = async (check) => {
      opened.push(check);
      const requestId = `0x${String(opened.length).repeat(64)}` as const;
      await s.queue.insertRequest({
        requestId,
        spec: { inputs: [{ kind: "git", url: check.repository, commit: check.commit }] },
        deliverable: `0x${"2".repeat(64)}`,
        token: "ARL",
        createdAt: T0,
        expiresAt: T0 + 86400,
      });
      return requestId;
    };
    const submissions = async () => {
      const view = await s.call("GET", `courses/${id}`, undefined, {}, session);
      const members = view.body.members as {
        nickname: string;
        submissions: { requestId: string; repository: string; result: string }[];
      }[];
      return members.flatMap((m) => m.submissions.map((x) => ({ ...x, nickname: m.nickname })));
    };
    return { id, session, member, open, opened, submissions };
  }

  const WORK = {
    repository: "https://github.com/ali/odev",
    commit: "a".repeat(40),
    runtime: "node",
  };

  it("opens a student's check itself and shows it to the teacher with its votes", async () => {
    const s = setup();
    const c = await course(s);
    const sub = await s.call("POST", "submit", { member: c.member, ...WORK }, { open: c.open });
    assert.equal(sub.status, 200);
    assert.deepEqual(c.opened, [WORK]);
    const [first] = await c.submissions();
    assert.ok(first);
    assert.equal(first.nickname, "ali");
    assert.equal(first.requestId, `0x${"1".repeat(64)}`);
    assert.equal(first.repository, "https://github.com/ali/odev");
    assert.equal(first.result, "checking");
    // A wrong member token cannot hand in, and no check is opened for it.
    assert.equal(
      (await s.call("POST", "submit", { member: "0".repeat(64), ...WORK }, { open: c.open }))
        .status,
      401,
    );
    assert.equal(c.opened.length, 1);
  });

  // Security report 2026-12-28: approvals were read first, so two approvals showed "passed"
  // beside any number of rejections, where the verdict itself is undecided.
  it("shows a split vote as undecided, not as passed", async () => {
    const s = setup();
    const c = await course(s);
    await s.call("POST", "submit", { member: c.member, ...WORK }, { open: c.open });
    const requestId = `0x${"1".repeat(64)}` as const;
    let n = 0;
    const vote = async (approve: boolean) => {
      n += 1;
      await s.queue.putSignature(requestId, {
        signer: `0x${String(n).padStart(40, "0")}`,
        verdict: { verdict: { approve } },
        postedAt: T0,
      });
    };
    const result = async () => (await c.submissions())[0]?.result;
    await vote(true);
    await vote(false);
    assert.equal(await result(), "checking");
    await vote(true);
    assert.equal(await result(), "passed");
    await vote(false);
    assert.equal(await result(), "undecided");
    await vote(false);
    assert.equal(await result(), "undecided");
  });

  it("shows two rejections without two approvals as failed", async () => {
    const s = setup();
    const c = await course(s);
    await s.call("POST", "submit", { member: c.member, ...WORK }, { open: c.open });
    const requestId = `0x${"1".repeat(64)}` as const;
    for (const [i, approve] of [false, true, false].entries()) {
      await s.queue.putSignature(requestId, {
        signer: `0x${String(i + 1).padStart(40, "0")}`,
        verdict: { verdict: { approve } },
        postedAt: T0,
      });
    }
    assert.equal((await c.submissions())[0]?.result, "failed");
  });

  // Security report 2026-12-27: a hand-in named a request by its id, and ids are public on the
  // queue, so a member could hand in a check somebody else had opened.
  it("does not take a check by its id: the ids on the queue are public", async () => {
    const s = setup();
    const c = await course(s);
    const requestId = `0x${"7".repeat(64)}` as const;
    await s.queue.insertRequest({
      requestId,
      spec: {
        inputs: [{ kind: "git", url: "https://github.com/veli/odev", commit: "b".repeat(40) }],
      },
      deliverable: `0x${"2".repeat(64)}`,
      token: "ARL",
      createdAt: T0 - 60,
      expiresAt: T0 + 86400,
    });
    const taken = await s.call("POST", "submit", { member: c.member, requestId }, { open: c.open });
    assert.equal(taken.status, 400);
    const both = await s.call(
      "POST",
      "submit",
      { member: c.member, requestId, ...WORK },
      { open: c.open },
    );
    assert.equal(both.status, 400);
    assert.deepEqual(c.opened, []);
    assert.deepEqual(await c.submissions(), []);
  });

  it("passes on why a check could not be opened and records nothing", async () => {
    const s = setup();
    const c = await course(s);
    const refuse = () => {
      const e = new Error("repository must be a public https URL");
      e.name = "ToolInputError";
      return Promise.reject(e);
    };
    const r = await s.call("POST", "submit", { member: c.member, ...WORK }, { open: refuse });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, "repository must be a public https URL");
    const down = await s.call(
      "POST",
      "submit",
      { member: c.member, ...WORK },
      { open: () => Promise.reject(new Error("rpc down at 10.0.0.1")) },
    );
    assert.equal(down.status, 502);
    assert.equal(down.body.error, "the check could not be opened, try again");
    assert.deepEqual(await c.submissions(), []);
    // Without an opener the classroom cannot take a hand-in at all.
    assert.equal((await s.call("POST", "submit", { member: c.member, ...WORK })).status, 503);
  });

  it("stops at the limit before it opens another check", async () => {
    const s = setup();
    const c = await course(s);
    const memberId = (await s.store.listMembers(c.id))[0]?.id ?? "";
    for (let i = 0; i < 50; i++) {
      await s.store.putSubmission({
        requestId: `0x${i.toString(16).padStart(64, "c")}`,
        memberId,
        courseId: c.id,
        repository: "",
        commit: "",
        submittedAt: T0,
      });
    }
    const r = await s.call("POST", "submit", { member: c.member, ...WORK }, { open: c.open });
    assert.equal(r.status, 429);
    assert.deepEqual(c.opened, []);
  });
});

describe("the classroom's opener", () => {
  it("opens the check with the request-verification tool and returns its id", async () => {
    const seen: unknown[] = [];
    const open = checkOpener([
      {
        name: "arl_request_verification",
        run: (args) => {
          seen.push(args);
          return Promise.resolve({ requestId: `0x${"9".repeat(64)}`, status: "open" });
        },
      },
    ]);
    assert.equal(await open(WORK_ARGS), `0x${"9".repeat(64)}`);
    assert.deepEqual(seen, [WORK_ARGS]);
  });

  it("fails when the tool is missing or answers without an id", async () => {
    await assert.rejects(checkOpener([])(WORK_ARGS), /could not be opened/);
    const fee = checkOpener([
      { name: "arl_request_verification", run: () => Promise.resolve({ fee: { usdc: "1" } }) },
    ]);
    await assert.rejects(fee(WORK_ARGS), /could not be opened/);
  });
});

const WORK_ARGS = {
  repository: "https://github.com/ali/odev",
  commit: "a".repeat(40),
  runtime: "node",
};
