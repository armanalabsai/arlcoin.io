"use client";

// ARL for universities: the teacher panel and the student page of a class code
// (packages/mcp/src/classroom.ts). Turkish for browsers set to Turkish, English otherwise.

import qrcode from "qrcode-generator";
import { useCallback, useEffect, useState } from "react";

const API = "/api/v1/edu";
const field =
  "h-11 rounded-[12px] border border-line bg-transparent px-3 font-mono text-[15px] text-fg";
const button =
  "glass-pill inline-flex h-11 items-center justify-center rounded-full px-6 text-[15px] font-semibold text-fg disabled:opacity-60";
const ext = { rel: "noopener noreferrer", target: "_blank" } as const;

const TEXT = {
  en: {
    email: "Your official university email",
    sendLink: "Send me a sign-in link",
    linkSent: "Check your university inbox: the sign-in link works for 30 minutes.",
    signedInAs: "Signed in as",
    signOut: "Sign out",
    newCourse: "New course, e.g. CENG 301 Fall 2026",
    create: "Create course",
    noCourses: "No course yet. Create one above.",
    open: "Open for joining",
    minutes: "minutes",
    close: "Close",
    showCode: "Show this in class. The code changes every 30 seconds.",
    closed: "Closed for joining.",
    members: "Students",
    none: "Nobody has joined yet.",
    passed: "tests pass",
    failed: "tests fail",
    checking: "checking",
    proof: "proof",
    nickname: "The nickname your teacher gave you",
    join: "Join the course",
    joined: "You are in",
    repo: "Public GitHub repository, e.g. https://github.com/you/assignment",
    commit: "Commit (40 characters)",
    runtime: "How the tests run",
    handIn: "Hand in",
    yours: "Your hand-ins",
    noCode: "Scan the code your teacher shows in class.",
    sending: "Working…",
  },
  tr: {
    email: "Resmi üniversite e-posta adresiniz",
    sendLink: "Bana giriş bağlantısı gönder",
    linkSent: "Üniversite e-postanıza bakın: giriş bağlantısı 30 dakika geçerli.",
    signedInAs: "Giriş yapan",
    signOut: "Çıkış",
    newCourse: "Yeni ders, örn. BİL 301 Güz 2026",
    create: "Dersi oluştur",
    noCourses: "Henüz ders yok. Yukarıdan oluşturun.",
    open: "Katılıma aç",
    minutes: "dakika",
    close: "Kapat",
    showCode: "Bunu derste yansıtın. Kod her 30 saniyede değişir.",
    closed: "Katılıma kapalı.",
    members: "Öğrenciler",
    none: "Henüz katılan yok.",
    passed: "testler geçti",
    failed: "testler geçmedi",
    checking: "kontrol ediliyor",
    proof: "kanıt",
    nickname: "Hocanızın verdiği takma ad",
    join: "Derse katıl",
    joined: "Derstesiniz",
    repo: "Açık GitHub deposu, örn. https://github.com/siz/odev",
    commit: "Commit (40 karakter)",
    runtime: "Testler nasıl çalışıyor",
    handIn: "Teslim et",
    yours: "Teslimleriniz",
    noCode: "Hocanızın derste gösterdiği kodu okutun.",
    sending: "İşleniyor…",
  },
} as const;

type Words = Record<keyof (typeof TEXT)["en"], string>;

function useWords(): Words {
  const [w, setW] = useState<Words>(TEXT.en);
  useEffect(() => {
    if (navigator.language.toLowerCase().startsWith("tr")) {
      void Promise.resolve().then(() => {
        setW(TEXT.tr);
      });
    }
  }, []);
  return w;
}

async function call<T>(path: string, init: RequestInit = {}, session?: string): Promise<T> {
  const r = await fetch(`${API}/${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(session ? { authorization: `Bearer ${session}` } : {}),
    },
  });
  const body = (await r.json()) as T & { error?: string };
  if (!r.ok) throw new Error(body.error ?? `HTTP ${String(r.status)}`);
  return body;
}

interface Hand {
  requestId: string;
  repository: string;
  commit: string;
  result: "passed" | "failed" | "checking";
  proof: string;
}

function Result({ s, w }: { s: Hand; w: Words }) {
  const color =
    s.result === "passed"
      ? "text-accent"
      : s.result === "failed"
        ? "text-red-400"
        : "text-fg-muted";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[13px]">
      <span className={color}>{w[s.result]}</span>
      <a className="underline underline-offset-4" href={s.repository} {...ext}>
        {s.repository.replace(/^https:\/\/github\.com\//, "")}
      </a>
      <span className="text-fg-muted">{s.commit.slice(0, 10)}</span>
      <a className="underline underline-offset-4" href={s.proof} {...ext}>
        {w.proof}
      </a>
    </li>
  );
}

function Qr({ text }: { text: string }) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a data URL made in the browser
    <img
      src={qr.createDataURL(8, 2)}
      alt="QR code to join the course"
      width={280}
      height={280}
      className="rounded-[16px] bg-white p-2 [image-rendering:pixelated]"
    />
  );
}

interface CourseRow {
  id: string;
  title: string;
  open: boolean;
  openUntil: number;
}

function CourseCard({
  c,
  session,
  w,
  reload,
}: {
  c: CourseRow;
  session: string;
  w: Words;
  reload: () => void;
}) {
  const [code, setCode] = useState<{ code: string; joinUrl: string; validFor: number } | null>(
    null,
  );
  const [members, setMembers] = useState<{ nickname: string; submissions: Hand[] }[]>([]);
  const [minutes, setMinutes] = useState(90);

  const refresh = useCallback(() => {
    void call<{ members: { nickname: string; submissions: Hand[] }[] }>(
      `courses/${c.id}`,
      {},
      session,
    )
      .then((v) => {
        setMembers(v.members);
      })
      .catch(() => undefined);
    if (c.open) {
      void call<{ code: string; joinUrl: string; validFor: number }>(
        `courses/${c.id}/code`,
        {},
        session,
      )
        .then(setCode)
        .catch(() => {
          setCode(null);
        });
    } else {
      setCode(null);
    }
  }, [c.id, c.open, session]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
    const t = setInterval(refresh, 5000);
    return () => {
      clearInterval(t);
    };
  }, [refresh]);

  const setOpen = (m: number) => {
    void call(
      `courses/${c.id}/open`,
      { method: "POST", body: JSON.stringify({ minutes: m }) },
      session,
    )
      .then(reload)
      .catch(() => undefined);
  };

  return (
    <section className="glass flex flex-col gap-4 rounded-[22px] p-5" data-testid="course">
      <h3 className="text-[18px] font-semibold text-fg">{c.title}</h3>
      {c.open && code ? (
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <Qr text={code.joinUrl} />
          <div className="flex flex-col gap-2">
            <p className="font-mono text-[40px] tracking-[0.2em] text-fg">{code.code}</p>
            <p className="text-[14px] text-fg-muted">{w.showCode}</p>
            <button
              type="button"
              className={button}
              onClick={() => {
                setOpen(0);
              }}
            >
              {w.close}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[14px] text-fg-muted">{w.closed}</span>
          <input
            type="number"
            min={5}
            max={240}
            value={minutes}
            onChange={(e) => {
              setMinutes(Number(e.target.value));
            }}
            className={`${field} w-24`}
            aria-label={w.minutes}
          />
          <span className="text-[14px] text-fg-muted">{w.minutes}</span>
          <button
            type="button"
            className={button}
            onClick={() => {
              setOpen(minutes);
            }}
          >
            {w.open}
          </button>
        </div>
      )}
      <div>
        <h4 className="mb-2 text-[15px] font-semibold text-fg">
          {w.members} ({members.length})
        </h4>
        {members.length === 0 ? (
          <p className="text-[14px] text-fg-muted">{w.none}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {members.map((m) => (
              <li key={m.nickname}>
                <p className="text-[15px] text-fg">{m.nickname}</p>
                <ul className="ml-3 flex flex-col gap-1">
                  {m.submissions.map((s) => (
                    <Result key={s.requestId} s={s} w={w} />
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function TeacherPanel() {
  const w = useWords();
  const [session, setSession] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback((s: string) => {
    void call<{ email: string; courses: CourseRow[] }>("courses", {}, s)
      .then((v) => {
        setEmail(v.email);
        setCourses(v.courses);
      })
      .catch((e: unknown) => {
        localStorage.removeItem("arl-edu-session");
        setSession(null);
        setNote(e instanceof Error ? e.message : "");
      });
  }, []);

  useEffect(() => {
    const login = new URLSearchParams(window.location.search).get("login");
    const saved = localStorage.getItem("arl-edu-session");
    void Promise.resolve().then(() => {
      if (login) {
        window.history.replaceState(null, "", window.location.pathname);
        call<{ session: string }>("session", { method: "POST", body: JSON.stringify({ login }) })
          .then((v) => {
            localStorage.setItem("arl-edu-session", v.session);
            setSession(v.session);
            load(v.session);
          })
          .catch((e: unknown) => {
            setNote(e instanceof Error ? e.message : "");
          });
      } else if (saved) {
        setSession(saved);
        load(saved);
      }
    });
  }, [load]);

  const askLink = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const address = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    setBusy(true);
    call<{ sent: boolean; next?: string }>("login", {
      method: "POST",
      body: JSON.stringify({ email: address }),
    })
      .then((v) => {
        setNote(v.sent ? w.linkSent : (v.next ?? ""));
      })
      .catch((e: unknown) => {
        setNote(e instanceof Error ? e.message : "");
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const create = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session) return;
    const form = event.currentTarget;
    const title = String(new FormData(form).get("title") ?? "").trim();
    call("courses", { method: "POST", body: JSON.stringify({ title }) }, session)
      .then(() => {
        form.reset();
        load(session);
      })
      .catch((e: unknown) => {
        setNote(e instanceof Error ? e.message : "");
      });
  };

  if (!session) {
    return (
      <form
        onSubmit={askLink}
        className="glass flex flex-col gap-4 rounded-[22px] p-5"
        data-testid="teacher-login"
      >
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted">
          {w.email}
          <input name="email" type="email" required className={field} autoComplete="email" />
        </label>
        <button type="submit" disabled={busy} className={`${button} self-start`}>
          {busy ? w.sending : w.sendLink}
        </button>
        {note && <p className="text-[14px] text-fg">{note}</p>}
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <p className="text-[14px] text-fg-muted">
        {w.signedInAs} <span className="font-mono text-fg">{email}</span> ·{" "}
        <button
          type="button"
          className="underline underline-offset-4"
          onClick={() => {
            localStorage.removeItem("arl-edu-session");
            setSession(null);
          }}
        >
          {w.signOut}
        </button>
      </p>
      <form onSubmit={create} className="flex flex-wrap gap-3">
        <input
          name="title"
          required
          minLength={2}
          maxLength={80}
          placeholder={w.newCourse}
          className={`${field} min-w-0 flex-1`}
        />
        <button type="submit" className={button}>
          {w.create}
        </button>
      </form>
      {note && <p className="text-[14px] text-fg">{note}</p>}
      {courses.length === 0 ? (
        <p className="text-[14px] text-fg-muted">{w.noCourses}</p>
      ) : (
        courses.map((c) => (
          <CourseCard
            key={c.id}
            c={c}
            session={session}
            w={w}
            reload={() => {
              load(session);
            }}
          />
        ))
      )}
    </div>
  );
}

export function StudentJoin() {
  const w = useWords();
  const [course, setCourse] = useState("");
  const [code, setCode] = useState("");
  const [member, setMember] = useState<string | null>(null);
  const [view, setView] = useState<{
    course: string;
    nickname: string;
    submissions: Hand[];
  } | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback((m: string) => {
    void call<{ course: string; nickname: string; submissions: Hand[] }>("me", {
      method: "POST",
      body: JSON.stringify({ member: m }),
    })
      .then(setView)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const c = q.get("c") ?? "";
    const k = q.get("k") ?? "";
    void Promise.resolve().then(() => {
      setCourse(c);
      setCode(k);
      const saved = c ? localStorage.getItem(`arl-edu-member-${c}`) : null;
      if (saved) {
        setMember(saved);
        refresh(saved);
      }
    });
  }, [refresh]);

  useEffect(() => {
    if (!member) return;
    const t = setInterval(() => {
      refresh(member);
    }, 8000);
    return () => {
      clearInterval(t);
    };
  }, [member, refresh]);

  const join = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nickname = String(new FormData(event.currentTarget).get("nickname") ?? "").trim();
    setBusy(true);
    call<{ member: string }>("join", {
      method: "POST",
      body: JSON.stringify({ course, code, nickname }),
    })
      .then((v) => {
        localStorage.setItem(`arl-edu-member-${course}`, v.member);
        setMember(v.member);
        refresh(v.member);
        setNote("");
      })
      .catch((e: unknown) => {
        setNote(e instanceof Error ? e.message : "");
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handIn = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!member) return;
    const data = new FormData(event.currentTarget);
    const text = (n: string) => String(data.get(n) ?? "").trim();
    setBusy(true);
    fetch("/api/v1/verifications", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        repository: text("repository"),
        commit: text("commit").toLowerCase(),
        runtime: text("runtime"),
      }),
    })
      .then(async (r) => {
        const b = (await r.json()) as { requestId?: string; status?: string; error?: string };
        if (!r.ok || !b.requestId)
          throw new Error((b.error ?? "failed").replace(/^ToolInputError: /, ""));
        return call("submit", {
          method: "POST",
          body: JSON.stringify({ member, requestId: b.requestId }),
        });
      })
      .then(() => {
        refresh(member);
        setNote("");
      })
      .catch((e: unknown) => {
        setNote(e instanceof Error ? e.message : "");
      })
      .finally(() => {
        setBusy(false);
      });
  };

  if (!member) {
    if (!course || !code) return <p className="text-[15px] text-fg-muted">{w.noCode}</p>;
    return (
      <form
        onSubmit={join}
        className="glass flex flex-col gap-4 rounded-[22px] p-5"
        data-testid="student-join"
      >
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted">
          {w.nickname}
          <input name="nickname" required maxLength={40} className={field} autoComplete="off" />
        </label>
        <button type="submit" disabled={busy} className={`${button} self-start`}>
          {busy ? w.sending : w.join}
        </button>
        {note && <p className="text-[14px] text-fg">{note}</p>}
      </form>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {view && (
        <p className="text-[15px] text-fg">
          {w.joined}: <strong>{view.course}</strong> ·{" "}
          <span className="font-mono">{view.nickname}</span>
        </p>
      )}
      <form
        onSubmit={handIn}
        className="glass grid gap-4 rounded-[22px] p-5"
        data-testid="student-handin"
      >
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted">
          {w.repo}
          <input name="repository" required className={field} inputMode="url" />
        </label>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted">
          {w.commit}
          <input name="commit" required pattern="[0-9a-fA-F]{40}" className={field} />
        </label>
        <label className="flex flex-col gap-2 text-[14px] text-fg-muted">
          {w.runtime}
          <select name="runtime" defaultValue="node" className={field}>
            <option value="node">Node.js (node --test)</option>
            <option value="npm">Node.js + npm test</option>
            <option value="python">Python (unittest)</option>
            <option value="pytest">Python + pytest</option>
          </select>
        </label>
        <button type="submit" disabled={busy} className={`${button} justify-self-start`}>
          {busy ? w.sending : w.handIn}
        </button>
        {note && <p className="text-[14px] text-fg">{note}</p>}
      </form>
      {view && view.submissions.length > 0 && (
        <div>
          <h3 className="mb-2 text-[15px] font-semibold text-fg">{w.yours}</h3>
          <ul className="flex flex-col gap-1">
            {view.submissions.map((s) => (
              <Result key={s.requestId} s={s} w={w} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
