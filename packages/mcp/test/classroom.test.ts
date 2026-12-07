import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import {
  academicDomain,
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

  it("records a student's check and shows it to the teacher with its votes", async () => {
    const s = setup();
    const session = await signedIn(s);
    const id = (await s.call("POST", "courses", { title: "BBM 101" }, {}, session)).body
      .id as string;
    await s.call("POST", `courses/${id}/open`, { minutes: 30 }, {}, session);
    const k = (await s.call("GET", `courses/${id}/code`, undefined, {}, session)).body
      .code as string;
    const member = (await s.call("POST", "join", { course: id, code: k, nickname: "ali" })).body
      .member as string;
    const requestId = `0x${"1".repeat(64)}` as const;
    await s.queue.insertRequest({
      requestId,
      spec: {
        inputs: [{ kind: "git", url: "https://github.com/ali/odev", commit: "a".repeat(40) }],
      },
      deliverable: `0x${"2".repeat(64)}`,
      token: "ARL",
      createdAt: T0 - 60,
      expiresAt: T0 + 86400,
    });
    const sub = await s.call("POST", "submit", { member, requestId });
    assert.equal(sub.status, 200);
    assert.equal((await s.call("POST", "submit", { member, requestId })).status, 409);
    const view = await s.call("GET", `courses/${id}`, undefined, {}, session);
    const members = view.body.members as {
      nickname: string;
      submissions: { repository: string; result: string }[];
    }[];
    const first = members[0];
    assert.ok(first);
    assert.equal(first.nickname, "ali");
    const sub0 = first.submissions[0];
    assert.ok(sub0);
    assert.equal(sub0.repository, "https://github.com/ali/odev");
    assert.equal(sub0.result, "checking");
    // A wrong member token cannot hand in.
    assert.equal(
      (await s.call("POST", "submit", { member: "0".repeat(64), requestId })).status,
      401,
    );
  });
});
