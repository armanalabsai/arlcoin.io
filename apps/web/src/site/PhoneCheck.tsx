"use client";

import { useEffect, useRef, useState } from "react";

import { findCalculations, plainNumber, type FoundCalc } from "@/content/calcExtract.ts";

/** One calculation on the page: what was found or typed, and what the validators said. */
interface Row extends FoundCalc {
  key: number;
  requestId?: string;
  status?: "sending" | "pending" | "approved" | "rejected" | "undecided" | "error";
  error?: string;
}

const EXPR_OK = /^[0-9.+\-*/() ]+$/;
const POLL_MS = 5000;
const POLL_LIMIT = 60;

const T = {
  en: {
    paste: "The AI's answer",
    placeholder:
      "Paste or share an answer from ChatGPT, Claude or Gemini. Example: 12% of 340 is 40.80",
    find: "Find the calculations",
    none: "No calculation found. Add one by hand below.",
    calc: "Calculation",
    result: "AI's result",
    add: "Add a calculation",
    remove: "Remove",
    check: "Check them",
    checking: "Checking",
    approved: "Holds",
    rejected: "Wrong",
    undecided: "No decision",
    error: "Not sent",
    proof: "Proof",
    share: "Share the result",
    shared: "Checked with ARL: staked validators recomputed every calculation.",
    scope:
      "This version checks calculations: totals, percentages, payments, conversions. Opinions and facts are not checked here.",
    bad: "Use digits and + - * / ** ( ) only, and a plain number as the result.",
    done: "ARL: your check is ready",
  },
  tr: {
    paste: "Yapay zekânın cevabı",
    placeholder:
      "ChatGPT, Claude ya da Gemini cevabını yapıştır veya paylaş. Örnek: 340'ın %12'si 40,80",
    find: "Hesapları bul",
    none: "Hesap bulunamadı. Aşağıdan elle ekleyebilirsin.",
    calc: "Hesap",
    result: "Yapay zekânın sonucu",
    add: "Hesap ekle",
    remove: "Kaldır",
    check: "Kontrol et",
    checking: "Kontrol ediliyor",
    approved: "Tuttu",
    rejected: "Tutmadı",
    undecided: "Karar çıkmadı",
    error: "Gönderilemedi",
    proof: "Kanıt",
    share: "Sonucu paylaş",
    shared: "ARL ile kontrol edildi: stake yatırmış doğrulayıcılar her hesabı yeniden yaptı.",
    scope:
      "Bu sürüm hesapları kontrol eder: toplam, yüzde, taksit, birim çevirme. Görüş ve bilgi doğruluğu burada kontrol edilmez.",
    bad: "Yalnız rakam ve + - * / ** ( ) kullan, sonucu düz sayı olarak yaz.",
    done: "ARL: kontrolün hazır",
  },
} as const;

const TONE = {
  sending: "text-fg-muted",
  pending: "text-fg-muted",
  approved: "text-[#7ee0a6]",
  rejected: "text-[#ff8a8a]",
  undecided: "text-fg-muted",
  error: "text-[#ff8a8a]",
} as const;

const field =
  "h-11 w-full rounded-[12px] border border-line bg-transparent px-3 font-mono text-[16px] text-fg";
const button =
  "glass-pill inline-flex h-12 items-center justify-center rounded-full px-6 text-[16px] font-semibold text-fg disabled:opacity-60";

export function PhoneCheck() {
  const [lang, setLang] = useState<"en" | "tr">("en");
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const next = useRef(1);
  const t = T[lang];

  useEffect(() => {
    // Read after the first paint, so the static page and the browser render the same first.
    const id = setTimeout(() => {
      if (navigator.language.toLowerCase().startsWith("tr")) setLang("tr");
      // A share from another app arrives as ?text= (and sometimes ?title= or ?url=).
      const q = new URLSearchParams(location.search);
      const shared = [q.get("title"), q.get("text"), q.get("url")].filter(Boolean).join("\n");
      if (shared !== "") {
        setText(shared);
        setRows(findCalculations(shared).map((f) => ({ ...f, key: next.current++ })));
        setSearched(true);
      }
    }, 0);
    return () => clearTimeout(id);
  }, []);

  const update = (key: number, patch: Partial<Row>) =>
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  function find() {
    setRows(findCalculations(text).map((f) => ({ ...f, key: next.current++ })));
    setSearched(true);
  }

  async function poll(key: number, id: string) {
    for (let i = 0; i < POLL_LIMIT; i++) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      try {
        const res = await fetch(`/api/v1/verifications/${id}`);
        const v = (await res.json()) as { status?: Row["status"] };
        if (v.status && v.status !== "pending") {
          update(key, { status: v.status });
          return v.status;
        }
      } catch {
        // Try again on the next round.
      }
    }
    return "pending";
  }

  async function check() {
    const ready = rows.filter((r) => EXPR_OK.test(r.expr.trim()) && plainNumber(r.equals));
    if (ready.length === 0) return;
    setBusy(true);
    if ("Notification" in window && Notification.permission === "default") {
      void Notification.requestPermission();
    }
    const runs = ready.map(async (r) => {
      update(r.key, { status: "sending", error: undefined });
      try {
        const res = await fetch("/api/v1/verifications/calc", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            checks: [{ expr: r.expr.trim(), equals: plainNumber(r.equals) }],
          }),
        });
        const out = (await res.json()) as { requestId?: string; error?: string };
        if (!res.ok || !out.requestId) {
          update(r.key, { status: "error", error: out.error ?? String(res.status) });
          return;
        }
        update(r.key, { status: "pending", requestId: out.requestId });
        await poll(r.key, out.requestId);
      } catch {
        update(r.key, { status: "error" });
      }
    });
    await Promise.all(runs);
    setBusy(false);
    if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
      new Notification(t.done);
    }
  }

  const finished = rows.filter((r) => r.requestId && r.status && r.status !== "pending");

  async function share() {
    const lines = finished.map(
      (r) =>
        `${r.status === "approved" ? "✓" : "✗"} ${r.expr} = ${r.equals} · https://arlcoin.io/verify/?id=${r.requestId ?? ""}`,
    );
    const body = `${t.shared}\n${lines.join("\n")}`;
    if (navigator.share) {
      try {
        await navigator.share({ text: body });
        return;
      } catch {
        // Fall back to WhatsApp below.
      }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(body)}`, "_blank", "noopener");
  }

  return (
    <section className="flex flex-col gap-5" data-testid="phone-check">
      <div className="flex justify-end gap-2 text-[13px]">
        {(["tr", "en"] as const).map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => setLang(l)}
            className={l === lang ? "font-semibold text-fg" : "text-fg-muted"}
          >
            {l.toUpperCase()}
          </button>
        ))}
      </div>

      <label className="glass flex flex-col gap-3 rounded-[22px] p-5">
        <span className="text-[15px] font-semibold">{t.paste}</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t.placeholder}
          rows={6}
          className="rounded-[12px] border border-line bg-transparent p-3 text-[16px] leading-[1.5] text-fg"
        />
        <button type="button" onClick={find} className={button} disabled={text.trim() === ""}>
          {t.find}
        </button>
      </label>

      {searched && rows.length === 0 && <p className="text-[15px] text-fg-muted">{t.none}</p>}

      {rows.map((r) => (
        <div
          key={r.key}
          className="glass flex flex-col gap-3 rounded-[22px] p-5"
          data-testid="calc-row"
        >
          {r.source !== "" && <p className="text-[14px] text-fg-muted">“{r.source}”</p>}
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
              {t.calc}
            </span>
            <input
              value={r.expr}
              inputMode="decimal"
              onChange={(e) => update(r.key, { expr: e.target.value, status: undefined })}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase">
              {t.result}
            </span>
            <input
              value={r.equals}
              inputMode="decimal"
              onChange={(e) => update(r.key, { equals: e.target.value, status: undefined })}
              className={field}
            />
          </label>
          {(!EXPR_OK.test(r.expr.trim()) || !plainNumber(r.equals)) && (
            <p className="text-[13px] text-[#ff8a8a]">{t.bad}</p>
          )}
          <div className="flex items-center justify-between gap-3">
            <p
              className={`text-[15px] font-semibold ${r.status ? TONE[r.status] : ""}`}
              role="status"
            >
              {r.status === "approved"
                ? `✓ ${t.approved}`
                : r.status === "rejected"
                  ? `✗ ${t.rejected}`
                  : r.status === "undecided"
                    ? t.undecided
                    : r.status === "error"
                      ? t.error
                      : r.status
                        ? `${t.checking}…`
                        : ""}
            </p>
            <div className="flex gap-4 text-[14px]">
              {r.requestId && (
                <a
                  href={`/verify/?id=${r.requestId}`}
                  className="text-accent underline underline-offset-4"
                >
                  {t.proof}
                </a>
              )}
              {!r.status && (
                <button
                  type="button"
                  className="text-fg-muted"
                  onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}
                >
                  {t.remove}
                </button>
              )}
            </div>
          </div>
        </div>
      ))}

      {searched && (
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            className="text-[15px] text-accent underline underline-offset-4"
            onClick={() =>
              setRows((list) => [
                ...list,
                { key: next.current++, source: "", expr: "", equals: "" },
              ])
            }
          >
            {t.add}
          </button>
        </div>
      )}

      {rows.length > 0 && (
        <button type="button" onClick={() => void check()} className={button} disabled={busy}>
          {busy ? `${t.checking}…` : t.check}
        </button>
      )}

      {finished.length > 0 && !busy && (
        <button type="button" onClick={() => void share()} className={button}>
          {t.share}
        </button>
      )}

      <p className="text-[14px] leading-[1.6] text-fg-muted">{t.scope}</p>
    </section>
  );
}
