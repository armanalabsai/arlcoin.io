// ARL for universities: class codes (arlcoin.io/education). A teacher signs in with an official
// university address, opens a course and shows its code in class as a QR. The code changes every
// 30 seconds and works only while the teacher keeps the course open, so only people in the room
// can join. A student joins with a nickname the teacher chose (no email, no name, no wallet),
// hands in a public repository and commit through the free verification queue, and the teacher
// sees the results of their own course only. The public one-click check stays open to everyone;
// this only decides who appears in a teacher's list.
//
// Rows live in the D1 database `arl-verification` (db/verification/0008_classroom.sql). Tokens
// are random and stored only as SHA-256 hashes.

import { toJson } from "./server.ts";
import { voteOf, type QueueStore } from "./queue.ts";

export const CLASSROOM_PATH = /^\/api\/v1\/edu\/(.+)$/;

/** How long a class code stays valid: the current 30-second window and the one before it. */
export const CODE_WINDOW_SECONDS = 30;
/** How long a sign-in link works. */
export const LOGIN_TTL_SECONDS = 30 * 60;
/** How long a teacher stays signed in. */
export const SESSION_TTL_SECONDS = 30 * 24 * 3600;
/** Longest a course stays open for joining at once. */
export const MAX_OPEN_MINUTES = 240;
/** Members a course holds. */
export const MAX_MEMBERS = 400;
/** Submissions one student can hand in to one course. */
export const MAX_SUBMISSIONS_PER_MEMBER = 50;

const NICKNAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u;
const TITLE = /^[\p{L}\p{N}][\p{L}\p{N} .,:()/&+#'-]{1,79}$/u;
const ID = /^[0-9a-f]{16}$/;
const TOKEN = /^[0-9a-f]{64}$/;
const REQUEST_ID = /^0x[0-9a-fA-F]{64}$/;
const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@([A-Za-z0-9-]{1,63}\.)+[A-Za-z]{2,24}$/;

/**
 * Universities whose staff addresses do not end in .edu, .edu.xx or .ac.xx. A university that is
 * missing writes to team@arlcoin.io and is added here.
 */
export const ACADEMIC_DOMAINS: readonly string[] = [
  "ethz.ch",
  "epfl.ch",
  "uzh.ch",
  "unibe.ch",
  "unige.ch",
  "tum.de",
  "lmu.de",
  "tu-berlin.de",
  "fu-berlin.de",
  "hu-berlin.de",
  "rwth-aachen.de",
  "kit.edu",
  "kuleuven.be",
  "ugent.be",
  "kth.se",
  "chalmers.se",
  "lu.se",
  "tudelft.nl",
  "uva.nl",
  "vu.nl",
  "tue.nl",
  "utwente.nl",
  "polimi.it",
  "unimi.it",
  "unibo.it",
  "uniroma1.it",
  "univie.ac.at",
  "upm.es",
  "upc.edu",
  "uc3m.es",
  "ulisboa.pt",
  "helsinki.fi",
  "aalto.fi",
  "dtu.dk",
  "ku.dk",
  "ntnu.no",
  "uio.no",
  "cvut.cz",
  "pw.edu.pl",
  "uw.edu.pl",
  "sorbonne-universite.fr",
  "polytechnique.edu",
  "ens.fr",
  "tcd.ie",
  "ucd.ie",
];

/** The university domain of an official staff address, or undefined when it is not one. */
export function academicDomain(email: string): string | undefined {
  const e = email.trim().toLowerCase();
  if (!EMAIL.test(e)) return undefined;
  const domain = e.slice(e.indexOf("@") + 1);
  const labels = domain.split(".");
  const n = labels.length;
  const last = labels[n - 1] ?? "";
  const second = labels[n - 2] ?? "";
  if (last === "edu" && n >= 2) return domain;
  if ((second === "edu" || second === "ac") && n >= 3 && last.length === 2) return domain;
  if (ACADEMIC_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) return domain;
  return undefined;
}

export interface Course {
  id: string;
  teacherEmail: string;
  title: string;
  secret: string;
  openUntil: number;
  createdAt: number;
}

export interface Member {
  id: string;
  courseId: string;
  nickname: string;
  joinedAt: number;
}

export interface Submission {
  requestId: string;
  memberId: string;
  courseId: string;
  repository: string;
  commit: string;
  submittedAt: number;
}

/** Where the classroom keeps its rows: D1 in production, memory in tests. */
export interface ClassroomStore {
  putLogin(hash: string, email: string, expiresAt: number): Promise<void>;
  /** Consumes a sign-in link: the email, once, while it is valid. */
  takeLogin(hash: string, now: number): Promise<string | undefined>;
  putSession(hash: string, email: string, expiresAt: number): Promise<void>;
  sessionEmail(hash: string, now: number): Promise<string | undefined>;
  putCourse(c: Course): Promise<void>;
  getCourse(id: string): Promise<Course | undefined>;
  listCourses(email: string): Promise<Course[]>;
  setOpenUntil(id: string, openUntil: number): Promise<void>;
  countMembers(courseId: string): Promise<number>;
  /** false when the nickname is already taken in this course. */
  putMember(m: Member, tokenHash: string): Promise<boolean>;
  memberByToken(hash: string): Promise<Member | undefined>;
  listMembers(courseId: string): Promise<Member[]>;
  /** false when this request was already handed in. */
  putSubmission(s: Submission): Promise<boolean>;
  countSubmissions(memberId: string): Promise<number>;
  listSubmissions(courseId: string, memberId?: string): Promise<Submission[]>;
}

/** The work a student hands in: the tests of a repository at a commit. */
export interface StudentCheck {
  repository: string;
  commit: string;
  runtime: string;
}

export interface ClassroomOptions {
  now?: number;
  /** The site the links point to, e.g. https://arlcoin.io. */
  origin: string;
  /** Sends a sign-in link; when missing, links are given out by the team (see adminToken). */
  sendLogin?: ((email: string, link: string) => Promise<void>) | undefined;
  /** Bearer token that lets the team issue a sign-in link for a checked address. */
  adminToken?: string;
  /** The verification queue, to read each submission's request and votes. */
  queue: QueueStore;
  /**
   * Opens a student's check and returns its request id. A hand-in never names a request: ids are
   * public on the queue, so the classroom opens the check itself and records it in the same call.
   */
  open?: ((check: StudentCheck) => Promise<string>) | undefined;
  /** Random bytes as lowercase hex (crypto.getRandomValues by default). */
  random?: (bytes: number) => string;
}

class EduError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};
const reply = (status: number, body: unknown) =>
  new Response(`${toJson(body)}\n`, { status, headers: HEADERS });

const hex = (b: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return hex(a);
}

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** Compares two strings in time that does not depend on where they differ. */
export function sameText(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** The class code of a course for one 30-second window: 6 characters, no look-alikes. */
export async function classCode(secret: string, courseId: string, window: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${courseId}:${String(window)}`),
    ),
  );
  let out = "";
  for (let i = 0; i < 6; i++) out += ALPHABET.charAt((mac[i] ?? 0) % ALPHABET.length);
  return out;
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > 4096) throw new EduError(413, "the body is too large");
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new EduError(400, "the body is not JSON");
  }
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new EduError(400, "the body must be a JSON object");
  return v as Record<string, unknown>;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

async function teacher(request: Request, store: ClassroomStore, now: number): Promise<string> {
  const auth = request.headers.get("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!TOKEN.test(token)) throw new EduError(401, "sign in first");
  const email = await store.sessionEmail(await sha256Hex(token), now);
  if (email === undefined) throw new EduError(401, "the session has ended; sign in again");
  return email;
}

async function ownCourse(store: ClassroomStore, id: string, email: string): Promise<Course> {
  if (!ID.test(id)) throw new EduError(404, "no such course");
  const c = await store.getCourse(id);
  if (c?.teacherEmail !== email) throw new EduError(404, "no such course");
  return c;
}

/**
 * What a hand-in shows, by the rule the verdict itself follows (decideVerdict in the protocol
 * package): two validators on one side decide it, and when both sides have two it is undecided.
 */
function resultOf(approvals: number, rejections: number) {
  const approved = approvals >= 2;
  const rejected = rejections >= 2;
  if (approved && rejected) return "undecided";
  if (approved) return "passed";
  return rejected ? "failed" : "checking";
}

async function status(queue: QueueStore, s: Submission) {
  const sigs = await queue.listSignatures(s.requestId as `0x${string}`);
  const votes = sigs.map(voteOf);
  const approvals = votes.filter((v) => v.approve).length;
  const rejections = votes.length - approvals;
  return {
    requestId: s.requestId,
    repository: s.repository,
    commit: s.commit,
    submittedAt: s.submittedAt,
    approvals,
    rejections,
    result: resultOf(approvals, rejections),
    proof: `/verify/?id=${s.requestId}`,
  };
}

const courseView = (c: Course, now: number) => ({
  id: c.id,
  title: c.title,
  open: c.openUntil > now,
  openUntil: c.openUntil,
  createdAt: c.createdAt,
});

const OPENER = "arl_request_verification";
const NOT_OPENED = "the check could not be opened, try again";

/**
 * The opener for ClassroomOptions.open, from the tools the API serves: the request-verification
 * tool, given the student's repository, commit and runtime and nothing else.
 */
export function checkOpener(
  tools: readonly { name: string; run: (args: Record<string, unknown>) => Promise<unknown> }[],
): (check: StudentCheck) => Promise<string> {
  return async ({ repository, commit, runtime }) => {
    const tool = tools.find((t) => t.name === OPENER);
    if (!tool) throw new Error(NOT_OPENED);
    const out = (await tool.run({ repository, commit, runtime })) as { requestId?: unknown };
    if (typeof out.requestId !== "string" || !REQUEST_ID.test(out.requestId.toLowerCase()))
      throw new Error(NOT_OPENED);
    return out.requestId.toLowerCase();
  };
}

/** The /api/v1/edu/* routes. */
export async function handleClassroom(
  request: Request,
  store: ClassroomStore,
  o: ClassroomOptions,
): Promise<Response> {
  const now = o.now ?? Math.floor(Date.now() / 1000);
  const rand = o.random ?? randomHex;
  const m = CLASSROOM_PATH.exec(new URL(request.url).pathname);
  if (!m) return reply(404, { error: "not found" });
  const route = (m[1] ?? "").replace(/\/$/, "");
  const method = request.method;
  try {
    // A teacher asks for a sign-in link to an official university address.
    if (route === "login" && method === "POST") {
      const email = str((await readJson(request)).email).toLowerCase();
      const domain = academicDomain(email);
      if (domain === undefined) {
        throw new EduError(
          422,
          "use your official university address; if your university is missing, write to team@arlcoin.io",
        );
      }
      if (o.sendLogin === undefined) {
        return reply(202, {
          sent: false,
          next: "Write to team@arlcoin.io from this address and we send you the sign-in link.",
        });
      }
      const token = rand(32);
      await store.putLogin(await sha256Hex(token), email, now + LOGIN_TTL_SECONDS);
      await o.sendLogin(email, `${o.origin}/education/teacher/?login=${token}`);
      return reply(202, { sent: true });
    }
    // The team issues a sign-in link for an address it has checked (no email service yet).
    if (route === "admin/login-link" && method === "POST") {
      const auth = request.headers.get("authorization") ?? "";
      if (
        o.adminToken === undefined ||
        o.adminToken.length < 32 ||
        !sameText(auth, `Bearer ${o.adminToken}`)
      )
        throw new EduError(404, "not found");
      const email = str((await readJson(request)).email).toLowerCase();
      if (academicDomain(email) === undefined) throw new EduError(422, "not a university address");
      const token = rand(32);
      await store.putLogin(await sha256Hex(token), email, now + 7 * 24 * 3600);
      return reply(200, { email, link: `${o.origin}/education/teacher/?login=${token}` });
    }
    // The link is exchanged for a session once.
    if (route === "session" && method === "POST") {
      const token = str((await readJson(request)).login);
      if (!TOKEN.test(token)) throw new EduError(400, "this sign-in link is not valid");
      const email = await store.takeLogin(await sha256Hex(token), now);
      if (email === undefined)
        throw new EduError(401, "this sign-in link was used or has expired; ask for a new one");
      const session = rand(32);
      await store.putSession(await sha256Hex(session), email, now + SESSION_TTL_SECONDS);
      return reply(200, { session, email, expiresAt: now + SESSION_TTL_SECONDS });
    }
    if (route === "courses" && method === "GET") {
      const email = await teacher(request, store, now);
      const list = await store.listCourses(email);
      return reply(200, { email, courses: list.map((c) => courseView(c, now)) });
    }
    if (route === "courses" && method === "POST") {
      const email = await teacher(request, store, now);
      const title = str((await readJson(request)).title);
      if (!TITLE.test(title))
        throw new EduError(422, "give the course a title of 2 to 80 characters");
      if ((await store.listCourses(email)).length >= 50)
        throw new EduError(429, "a teacher can have 50 courses");
      const c: Course = {
        id: rand(8),
        teacherEmail: email,
        title,
        secret: rand(32),
        openUntil: 0,
        createdAt: now,
      };
      await store.putCourse(c);
      return reply(201, courseView(c, now));
    }
    const cm = /^courses\/([^/]+)(?:\/(open|code))?$/.exec(route);
    if (cm) {
      const email = await teacher(request, store, now);
      const c = await ownCourse(store, cm[1] ?? "", email);
      if (cm[2] === "open" && method === "POST") {
        const minutes = Number((await readJson(request)).minutes);
        if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_OPEN_MINUTES)
          throw new EduError(422, `minutes must be 0 to ${String(MAX_OPEN_MINUTES)}`);
        const openUntil = minutes === 0 ? 0 : now + minutes * 60;
        await store.setOpenUntil(c.id, openUntil);
        return reply(200, courseView({ ...c, openUntil }, now));
      }
      if (cm[2] === "code" && method === "GET") {
        if (c.openUntil <= now) throw new EduError(409, "the course is closed; open it first");
        const window = Math.floor(now / CODE_WINDOW_SECONDS);
        const code = await classCode(c.secret, c.id, window);
        return reply(200, {
          code,
          joinUrl: `${o.origin}/education/join/?c=${c.id}&k=${code}`,
          validFor: (window + 1) * CODE_WINDOW_SECONDS - now,
          openUntil: c.openUntil,
        });
      }
      if (cm[2] === undefined && method === "GET") {
        const members = await store.listMembers(c.id);
        const subs = await store.listSubmissions(c.id);
        const rows = await Promise.all(
          subs.map(async (s) => ({ ...(await status(o.queue, s)), memberId: s.memberId })),
        );
        return reply(200, {
          ...courseView(c, now),
          members: members.map((mem) => ({
            nickname: mem.nickname,
            joinedAt: mem.joinedAt,
            submissions: rows
              .filter((r) => r.memberId === mem.id)
              .map((r) => ({
                requestId: r.requestId,
                repository: r.repository,
                commit: r.commit,
                submittedAt: r.submittedAt,
                approvals: r.approvals,
                rejections: r.rejections,
                result: r.result,
                proof: r.proof,
              })),
          })),
        });
      }
      throw new EduError(405, "method not allowed");
    }
    // A student joins with the code shown in class.
    if (route === "join" && method === "POST") {
      const b = await readJson(request);
      const id = str(b.course);
      const code = str(b.code).toUpperCase();
      const nickname = str(b.nickname);
      const c = ID.test(id) ? await store.getCourse(id) : undefined;
      if (c === undefined) throw new EduError(404, "no such course");
      if (c.openUntil <= now) throw new EduError(409, "the course is not open for joining now");
      const w = Math.floor(now / CODE_WINDOW_SECONDS);
      const valid = [await classCode(c.secret, c.id, w), await classCode(c.secret, c.id, w - 1)];
      if (!valid.includes(code))
        throw new EduError(403, "this code has expired; scan the code on the screen again");
      if (!NICKNAME.test(nickname))
        throw new EduError(
          422,
          "use the nickname your teacher gave you (1 to 40 letters or digits)",
        );
      if ((await store.countMembers(c.id)) >= MAX_MEMBERS)
        throw new EduError(429, "the course is full");
      const token = rand(32);
      const mem: Member = { id: rand(8), courseId: c.id, nickname, joinedAt: now };
      if (!(await store.putMember(mem, await sha256Hex(token))))
        throw new EduError(409, "this nickname is already taken in the course");
      return reply(201, { member: token, course: c.title, nickname });
    }
    // A student hands in work: the classroom opens the check and records it in one call.
    if ((route === "submit" && method === "POST") || (route === "me" && method === "POST")) {
      const b = await readJson(request);
      const token = str(b.member);
      const mem = TOKEN.test(token) ? await store.memberByToken(await sha256Hex(token)) : undefined;
      if (mem === undefined) throw new EduError(401, "join the course first");
      const c = await store.getCourse(mem.courseId);
      if (c === undefined) throw new EduError(404, "no such course");
      if (route === "submit") {
        if (b.requestId !== undefined)
          throw new EduError(
            400,
            "send repository, commit and runtime: the classroom opens the check itself",
          );
        if (o.open === undefined) throw new EduError(503, "hand-in is not configured");
        if ((await store.countSubmissions(mem.id)) >= MAX_SUBMISSIONS_PER_MEMBER)
          throw new EduError(429, "too many submissions");
        const work: StudentCheck = {
          repository: str(b.repository),
          commit: str(b.commit),
          runtime: str(b.runtime),
        };
        let requestId: string;
        try {
          requestId = (await o.open(work)).toLowerCase();
        } catch (e) {
          // What the student can fix is passed on; anything else stays with us.
          if (e instanceof Error && e.name === "ToolInputError") throw new EduError(400, e.message);
          throw new EduError(502, NOT_OPENED);
        }
        if (!REQUEST_ID.test(requestId)) throw new EduError(502, NOT_OPENED);
        const r = await o.queue.getRequest(requestId as `0x${string}`);
        if (r === undefined) throw new EduError(502, NOT_OPENED);
        const spec = r.spec as { inputs?: { kind?: string; url?: string; commit?: string }[] };
        const git = spec.inputs?.find((i) => i.kind === "git");
        const s: Submission = {
          requestId,
          memberId: mem.id,
          courseId: c.id,
          repository: git?.url ?? work.repository,
          commit: git?.commit ?? work.commit,
          submittedAt: now,
        };
        if (!(await store.putSubmission(s)))
          throw new EduError(409, "this check was already handed in");
      }
      const mine = await store.listSubmissions(c.id, mem.id);
      return reply(200, {
        course: c.title,
        nickname: mem.nickname,
        submissions: await Promise.all(mine.map((s) => status(o.queue, s))),
      });
    }
    return reply(404, { error: "not found" });
  } catch (e) {
    if (e instanceof EduError) return reply(e.status, { error: e.message });
    throw e;
  }
}

/** A minimal D1 interface (the same shape as queue.ts). */
interface D1 {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first(): Promise<unknown>;
      all(): Promise<{ results: unknown[] }>;
      run(): Promise<{ meta: { changes: number } }>;
    };
  };
}

interface CourseRow {
  id: string;
  teacher_email: string;
  title: string;
  secret: string;
  open_until: number;
  created_at: number;
}
const courseFrom = (r: CourseRow): Course => ({
  id: r.id,
  teacherEmail: r.teacher_email,
  title: r.title,
  secret: r.secret,
  openUntil: r.open_until,
  createdAt: r.created_at,
});
interface MemberRow {
  id: string;
  course_id: string;
  nickname: string;
  joined_at: number;
}
const memberFrom = (r: MemberRow): Member => ({
  id: r.id,
  courseId: r.course_id,
  nickname: r.nickname,
  joinedAt: r.joined_at,
});
interface SubmissionRow {
  request_id: string;
  member_id: string;
  course_id: string;
  repository: string;
  commit_sha: string;
  submitted_at: number;
}
const submissionFrom = (r: SubmissionRow): Submission => ({
  requestId: r.request_id,
  memberId: r.member_id,
  courseId: r.course_id,
  repository: r.repository,
  commit: r.commit_sha,
  submittedAt: r.submitted_at,
});

/** The classroom on D1 (schema in db/verification/0008_classroom.sql). */
export function d1ClassroomStore(db: D1): ClassroomStore {
  return {
    async putLogin(hash, email, expiresAt) {
      await db
        .prepare("INSERT INTO edu_logins (token_hash, email, expires_at) VALUES (?, ?, ?)")
        .bind(hash, email, expiresAt)
        .run();
    },
    async takeLogin(hash, now) {
      const row = (await db
        .prepare("DELETE FROM edu_logins WHERE token_hash = ? AND expires_at > ? RETURNING email")
        .bind(hash, now)
        .first()) as { email: string } | null;
      return row?.email;
    },
    async putSession(hash, email, expiresAt) {
      await db
        .prepare("INSERT INTO edu_sessions (token_hash, email, expires_at) VALUES (?, ?, ?)")
        .bind(hash, email, expiresAt)
        .run();
    },
    async sessionEmail(hash, now) {
      const row = (await db
        .prepare("SELECT email FROM edu_sessions WHERE token_hash = ? AND expires_at > ?")
        .bind(hash, now)
        .first()) as { email: string } | null;
      return row?.email;
    },
    async putCourse(c) {
      await db
        .prepare(
          "INSERT INTO edu_courses (id, teacher_email, title, secret, open_until, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(c.id, c.teacherEmail, c.title, c.secret, c.openUntil, c.createdAt)
        .run();
    },
    async getCourse(id) {
      const row = (await db
        .prepare("SELECT * FROM edu_courses WHERE id = ?")
        .bind(id)
        .first()) as CourseRow | null;
      return row ? courseFrom(row) : undefined;
    },
    async listCourses(email) {
      const { results } = await db
        .prepare("SELECT * FROM edu_courses WHERE teacher_email = ? ORDER BY created_at DESC")
        .bind(email)
        .all();
      return (results as CourseRow[]).map(courseFrom);
    },
    async setOpenUntil(id, openUntil) {
      await db
        .prepare("UPDATE edu_courses SET open_until = ? WHERE id = ?")
        .bind(openUntil, id)
        .run();
    },
    async countMembers(courseId) {
      const row = (await db
        .prepare("SELECT COUNT(*) AS n FROM edu_members WHERE course_id = ?")
        .bind(courseId)
        .first()) as { n: number } | null;
      return row?.n ?? 0;
    },
    async putMember(mem, tokenHash) {
      const r = await db
        .prepare(
          "INSERT OR IGNORE INTO edu_members (id, course_id, nickname, token_hash, joined_at) VALUES (?, ?, ?, ?, ?)",
        )
        .bind(mem.id, mem.courseId, mem.nickname, tokenHash, mem.joinedAt)
        .run();
      return r.meta.changes > 0;
    },
    async memberByToken(hash) {
      const row = (await db
        .prepare("SELECT id, course_id, nickname, joined_at FROM edu_members WHERE token_hash = ?")
        .bind(hash)
        .first()) as MemberRow | null;
      return row ? memberFrom(row) : undefined;
    },
    async listMembers(courseId) {
      const { results } = await db
        .prepare(
          "SELECT id, course_id, nickname, joined_at FROM edu_members WHERE course_id = ? ORDER BY nickname",
        )
        .bind(courseId)
        .all();
      return (results as MemberRow[]).map(memberFrom);
    },
    async putSubmission(s) {
      const r = await db
        .prepare(
          "INSERT OR IGNORE INTO edu_submissions (request_id, member_id, course_id, repository, commit_sha, submitted_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(s.requestId, s.memberId, s.courseId, s.repository, s.commit, s.submittedAt)
        .run();
      return r.meta.changes > 0;
    },
    async countSubmissions(memberId) {
      const row = (await db
        .prepare("SELECT COUNT(*) AS n FROM edu_submissions WHERE member_id = ?")
        .bind(memberId)
        .first()) as { n: number } | null;
      return row?.n ?? 0;
    },
    async listSubmissions(courseId, memberId) {
      const { results } = await (
        memberId === undefined
          ? db
              .prepare(
                "SELECT * FROM edu_submissions WHERE course_id = ? ORDER BY submitted_at DESC LIMIT 2000",
              )
              .bind(courseId)
          : db
              .prepare(
                "SELECT * FROM edu_submissions WHERE course_id = ? AND member_id = ? ORDER BY submitted_at DESC",
              )
              .bind(courseId, memberId)
      ).all();
      return (results as SubmissionRow[]).map(submissionFrom);
    },
  };
}

const plainMember = (x: Member): Member => ({
  id: x.id,
  courseId: x.courseId,
  nickname: x.nickname,
  joinedAt: x.joinedAt,
});

/** The classroom in memory, for tests. */
export function memoryClassroomStore(): ClassroomStore {
  const logins = new Map<string, { email: string; expiresAt: number }>();
  const sessions = new Map<string, { email: string; expiresAt: number }>();
  const courses = new Map<string, Course>();
  const members = new Map<string, Member & { tokenHash: string }>();
  const subs = new Map<string, Submission>();
  return {
    putLogin(hash, email, expiresAt) {
      logins.set(hash, { email, expiresAt });
      return Promise.resolve();
    },
    takeLogin(hash, now) {
      const l = logins.get(hash);
      logins.delete(hash);
      return Promise.resolve(l && l.expiresAt > now ? l.email : undefined);
    },
    putSession(hash, email, expiresAt) {
      sessions.set(hash, { email, expiresAt });
      return Promise.resolve();
    },
    sessionEmail(hash, now) {
      const s = sessions.get(hash);
      return Promise.resolve(s && s.expiresAt > now ? s.email : undefined);
    },
    putCourse(c) {
      courses.set(c.id, { ...c });
      return Promise.resolve();
    },
    getCourse(id) {
      const c = courses.get(id);
      return Promise.resolve(c ? { ...c } : undefined);
    },
    listCourses(email) {
      return Promise.resolve([...courses.values()].filter((c) => c.teacherEmail === email));
    },
    setOpenUntil(id, openUntil) {
      const c = courses.get(id);
      if (c) c.openUntil = openUntil;
      return Promise.resolve();
    },
    countMembers(courseId) {
      return Promise.resolve([...members.values()].filter((x) => x.courseId === courseId).length);
    },
    putMember(mem, tokenHash) {
      const taken = [...members.values()].some(
        (x) => x.courseId === mem.courseId && x.nickname === mem.nickname,
      );
      if (taken) return Promise.resolve(false);
      members.set(mem.id, { ...mem, tokenHash });
      return Promise.resolve(true);
    },
    memberByToken(hash) {
      const x = [...members.values()].find((y) => y.tokenHash === hash);
      if (!x) return Promise.resolve(undefined);
      return Promise.resolve(plainMember(x));
    },
    listMembers(courseId) {
      return Promise.resolve(
        [...members.values()].filter((x) => x.courseId === courseId).map(plainMember),
      );
    },
    putSubmission(s) {
      if (subs.has(s.requestId)) return Promise.resolve(false);
      subs.set(s.requestId, s);
      return Promise.resolve(true);
    },
    countSubmissions(memberId) {
      return Promise.resolve([...subs.values()].filter((s) => s.memberId === memberId).length);
    },
    listSubmissions(courseId, memberId) {
      return Promise.resolve(
        [...subs.values()].filter(
          (s) => s.courseId === courseId && (memberId === undefined || s.memberId === memberId),
        ),
      );
    },
  };
}
