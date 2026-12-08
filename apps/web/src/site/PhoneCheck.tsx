"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { findCalculations, plainNumber } from "@/content/calcExtract.ts";
import { findCode, findFigures, guessLanguage } from "@/content/codeExtract.ts";
import { fileText } from "@/content/fileText.ts";
import { hidePrivate } from "@/content/privacy.ts";

type Mode = "calc" | "source" | "code";
type Status = "sending" | "pending" | "approved" | "rejected" | "undecided" | "error";

/** One thing to check: a calculation, a figure, or the program; and what the validators said. */
interface Row {
  key: number;
  /** The words the row was read from, or the figure's label. */
  source: string;
  expr: string;
  equals: string;
  requestId?: string;
  status?: Status;
  error?: string;
}

const EXPR_OK = /^[0-9.+\-*/() ]+$/;
const POLL_MS = 5000;
const POLL_LIMIT = 60;
/** Bytes of document or code one request may carry (packages/verifier source.ts, code.ts). */
const MAX_BYTES = 16_000;

const T = {
  en: {
    tabs: { calc: "Calculation", source: "Document", code: "Code" },
    intro: {
      calc: "Is the math right? Totals, percentages, payments, conversions.",
      source: "Did the AI quote your document right? Amounts, rates, dates, totals.",
      code: "Does the code the AI wrote really run, and print what it says?",
    },
    paste: "The AI's answer",
    placeholder: {
      calc: "Paste or share an answer from ChatGPT, Claude or Gemini. Example: 12% of 340 is 40.80",
      source: "Paste the AI's answer that quotes figures from your document.",
      code: "Paste the AI's answer with the code (and the output it says it prints).",
    },
    doc: "Your document's text",
    docPlaceholder: "Paste the text of the invoice, contract, statement or report, or load a file.",
    loadFile: "Load a file: PDF, Excel, CSV or text",
    reading: "Reading the file on this device…",
    noText: "No text found in this file. A scanned PDF is an image: copy the text instead.",
    unreadable: "This file could not be read. Try PDF, Excel (.xlsx), CSV or text.",
    publicNote:
      "The document text and the code are shown on the public proof page. Remove names and anything private first.",
    hide: "Hide e-mails, phone, account, card and long ID numbers before sending",
    hidden: (n: number) => `${String(n)} private detail(s) will be hidden on the proof page.`,
    find: { calc: "Find the calculations", source: "Find the figures", code: "Find the code" },
    none: {
      calc: "No calculation found. Add one by hand below.",
      source: "No figure found. Add one by hand below.",
      code: "No code block found. Paste the code below.",
    },
    calc: "Calculation",
    result: "AI's result",
    label: "What it is",
    figure: "Figure",
    language: "Language",
    code: "Code",
    output: "Expected output: what the code should print (each line is checked)",
    outputHint:
      'Leave it empty and only "does it run without an error" is checked, not whether the result is right.',
    runsOnly:
      "Not checked: the code ran without an error, but there was no result to compare. Write the expected output.",
    right: "Right: the code printed every stated line",
    wrongAt: (n: number, v: string) =>
      `Wrong: line ${String(n)} should be ${v}, the code printed something else`,
    wrongRun: "Wrong: the code failed, did not finish or printed something else",
    progress: (d: number, n: number) => `Checking: ${String(d)} of ${String(n)} lines done`,
    lineLabel: (n: number) => `Line ${String(n)}`,
    add: { calc: "Add a calculation", source: "Add a figure", code: "" },
    remove: "Remove",
    check: "Check",
    checking: "Checking",
    approved: { calc: "Holds", source: "In the document", code: "Runs as stated" },
    rejected: { calc: "Wrong", source: "Not in the document", code: "Does not run as stated" },
    undecided: "No decision",
    error: "Not sent",
    proof: "Proof",
    share: "Share the result",
    shared: "Checked with ARL: staked validators re-did the work and signed the result.",
    scope:
      "Checks what can be recomputed or re-run: calculations, figures against your document, and code (Python or Node, standard library, no internet). Opinions are not checked.",
    bad: {
      calc: "Use digits and + - * / ** ( ) only, and a plain number as the result.",
      source: "Write the figure as a plain number.",
      code: "Add the code.",
    },
    tooBig: "Too long for one check: shorten it.",
    noDoc: "Add your document's text first.",
    done: "ARL: your check is ready",
  },
  tr: {
    tabs: { calc: "Hesap", source: "Belge", code: "Kod" },
    intro: {
      calc: "Hesap doğru mu? Toplam, yüzde, taksit, birim çevirme.",
      source: "Yapay zekâ belgendeki rakamları doğru mu aktardı? Tutar, oran, tarih, toplam.",
      code: "Yapay zekânın yazdığı kod gerçekten çalışıyor mu, söylediğini mi yazdırıyor?",
    },
    paste: "Yapay zekânın cevabı",
    placeholder: {
      calc: "ChatGPT, Claude ya da Gemini cevabını yapıştır veya paylaş. Örnek: 340'ın %12'si 40,80",
      source: "Belgenden rakam aktaran yapay zekâ cevabını yapıştır.",
      code: "Kodu (ve yazdıracağını söylediği çıktıyı) içeren cevabı yapıştır.",
    },
    doc: "Belgenin metni",
    docPlaceholder: "Fatura, sözleşme, ekstre ya da raporun metnini yapıştır veya dosya yükle.",
    loadFile: "Dosya yükle: PDF, Excel, CSV veya metin",
    reading: "Dosya bu cihazda okunuyor…",
    noText: "Bu dosyada metin bulunamadı. Taranmış PDF bir resimdir, metni kopyalayıp yapıştır.",
    unreadable: "Dosya okunamadı. PDF, Excel (.xlsx), CSV veya metin dene.",
    publicNote:
      "Belge metni ve kod herkese açık kanıt sayfasında görünür. Önce isimleri ve özel bilgileri sil.",
    hide: "Göndermeden önce e-posta, telefon, hesap, kart ve uzun kimlik numaralarını gizle",
    hidden: (n: number) => `${String(n)} özel bilgi kanıt sayfasında gizlenecek.`,
    find: { calc: "Hesapları bul", source: "Rakamları bul", code: "Kodu bul" },
    none: {
      calc: "Hesap bulunamadı. Aşağıdan elle ekleyebilirsin.",
      source: "Rakam bulunamadı. Aşağıdan elle ekleyebilirsin.",
      code: "Kod bloğu bulunamadı. Kodu aşağıya yapıştır.",
    },
    calc: "Hesap",
    result: "Yapay zekânın sonucu",
    label: "Ne olduğu",
    figure: "Rakam",
    language: "Dil",
    code: "Kod",
    output: "Beklenen çıktı: kod ne yazdırmalı (her satır ayrı kontrol edilir)",
    outputHint:
      'Boş bırakırsan yalnızca "hatasız çalışıyor mu" kontrol edilir, sonucun doğru olup olmadığı kontrol edilmez.',
    runsOnly:
      "Kontrol edilemedi: kod hatasız çalıştı ama karşılaştırılacak sonuç yoktu. Beklenen çıktıyı yaz.",
    right: "Doğru: kod söylenen her satırı yazdırdı",
    wrongAt: (n: number, v: string) =>
      `Yanlış: ${String(n)}. satırda ${v} bekleniyordu, kod başka bir şey yazdırdı`,
    wrongRun: "Yanlış: kod hata verdi, bitmedi ya da başka bir şey yazdırdı",
    progress: (d: number, n: number) =>
      `Kontrol ediliyor: ${String(n)} satırdan ${String(d)} tanesi bitti`,
    lineLabel: (n: number) => `${String(n)}. satır`,
    add: { calc: "Hesap ekle", source: "Rakam ekle", code: "" },
    remove: "Kaldır",
    check: "Kontrol et",
    checking: "Kontrol ediliyor",
    approved: { calc: "Tuttu", source: "Belgede var", code: "Söylendiği gibi çalışıyor" },
    rejected: { calc: "Tutmadı", source: "Belgede yok", code: "Söylendiği gibi çalışmıyor" },
    undecided: "Karar çıkmadı",
    error: "Gönderilemedi",
    proof: "Kanıt",
    share: "Sonucu paylaş",
    shared:
      "ARL ile kontrol edildi: stake yatırmış doğrulayıcılar işi yeniden yaptı ve sonucu imzaladı.",
    scope:
      "Yeniden hesaplanabilen ya da çalıştırılabilen şeyleri kontrol eder: hesaplar, belgeye göre rakamlar ve kod (Python veya Node, standart kütüphane, internetsiz). Görüşler kontrol edilmez.",
    bad: {
      calc: "Yalnız rakam ve + - * / ** ( ) kullan, sonucu düz sayı olarak yaz.",
      source: "Rakamı düz sayı olarak yaz.",
      code: "Kodu ekle.",
    },
    tooBig: "Tek kontrol için çok uzun: kısalt.",
    noDoc: "Önce belgenin metnini ekle.",
    done: "ARL: kontrolün hazır",
  },
} as const;

const TONE: Record<Status, string> = {
  sending: "text-fg-muted",
  pending: "text-fg-muted",
  approved: "text-[#7ee0a6]",
  rejected: "text-[#ff8a8a]",
  undecided: "text-fg-muted",
  error: "text-[#ff8a8a]",
};

const field =
  "h-11 w-full rounded-[12px] border border-line bg-transparent px-3 font-mono text-[16px] text-fg";
const area =
  "rounded-[12px] border border-line bg-transparent p-3 text-[16px] leading-[1.5] text-fg";
const button =
  "glass-pill inline-flex h-12 items-center justify-center rounded-full px-6 text-[16px] font-semibold text-fg disabled:opacity-60";
const tiny = "font-mono text-[11px] tracking-[0.08em] text-fg-muted uppercase";

const bytes = (s: string) => new TextEncoder().encode(s).length;

interface Wanted {
  /** The output line to compare, counted from 1; none compares the whole output. */
  line?: number;
  value: string;
}
/** Line checks one code check opens at most; a longer output is compared as a whole. */
const MAX_LINE_CHECKS = 16;

/** The expected output as one check per non-empty line, so a wrong line can be named. */
export function expectedLines(output: string): Wanted[] {
  const lines = output
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd());
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const wanted = lines.flatMap((v, i) =>
    v.trim() === "" ? [] : [{ line: i + 1, value: v.trim() }],
  );
  if (wanted.length === 0) return [{ value: "" }];
  if (wanted.length > MAX_LINE_CHECKS || lines.length > 200) return [{ value: lines.join("\n") }];
  return wanted;
}

const codeBody = (w: Wanted | undefined) =>
  w?.line === undefined ? { output: w?.value ?? "" } : { output: w.value, line: w.line };

export function PhoneCheck() {
  const [lang, setLang] = useState<"en" | "tr">("en");
  const [mode, setMode] = useState<Mode>("calc");
  const [text, setText] = useState("");
  const [doc, setDoc] = useState("");
  const [fileNote, setFileNote] = useState("");
  const [hide, setHide] = useState(true);
  const masked = useMemo(() => hidePrivate(doc), [doc]);
  const sentDoc = hide ? masked.text : doc;
  const privateCount = masked.hidden;
  const [rows, setRows] = useState<Row[]>([]);
  const [language, setLanguage] = useState<"python" | "node">("python");
  const [code, setCode] = useState("");
  const [output, setOutput] = useState("");
  const [codeRows, setCodeRows] = useState<Row[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(false);
  const next = useRef(1);
  const t = T[lang];

  function read(m: Mode, from: string) {
    if (m === "calc") {
      setRows(findCalculations(from).map((f) => ({ ...f, key: next.current++ })));
    } else if (m === "source") {
      setRows(
        findFigures(from).map((f) => ({
          key: next.current++,
          source: f.label,
          expr: "",
          equals: f.equals,
        })),
      );
    } else {
      const found = findCode(from);
      if (found) {
        setLanguage(found.language);
        setCode(found.code);
        setOutput(found.output);
      }
      setCodeRows([]);
    }
    setSearched(true);
  }

  useEffect(() => {
    // Read after the first paint, so the static page and the browser render the same first.
    const id = setTimeout(() => {
      if (navigator.language.toLowerCase().startsWith("tr")) setLang("tr");
      // A share from another app arrives as ?text= (and sometimes ?title= or ?url=).
      const q = new URLSearchParams(location.search);
      const shared = [q.get("title"), q.get("text"), q.get("url")].filter(Boolean).join("\n");
      if (shared !== "") {
        const m: Mode = shared.includes("```") ? "code" : "calc";
        setMode(m);
        setText(shared);
        read(m, shared);
      }
    }, 0);
    return () => clearTimeout(id);
  }, []);

  function switchMode(m: Mode) {
    setMode(m);
    setRows([]);
    setCodeRows([]);
    setSearched(false);
  }

  const update = (key: number, patch: Partial<Row>) =>
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function poll(id: string): Promise<Status> {
    for (let i = 0; i < POLL_LIMIT; i++) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      try {
        const res = await fetch(`/api/v1/verifications/${id}`);
        const v = (await res.json()) as { status?: Status };
        if (v.status && v.status !== "pending") return v.status;
      } catch {
        // Try again on the next round.
      }
    }
    return "pending";
  }

  /** Opens one request and follows it, reporting each step through `report`. */
  async function run(path: string, body: unknown, report: (patch: Partial<Row>) => void) {
    report({ status: "sending", error: undefined });
    try {
      const res = await fetch(`/api/v1/verifications/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const out = (await res.json()) as { requestId?: string; error?: string };
      if (!res.ok || !out.requestId) {
        report({ status: "error", error: out.error ?? String(res.status) });
        return;
      }
      report({ status: "pending", requestId: out.requestId });
      report({ status: await poll(out.requestId) });
    } catch {
      report({ status: "error" });
    }
  }

  const docOk = doc.trim() !== "" && bytes(doc) <= MAX_BYTES;
  const rowOk = (r: Row) =>
    mode === "calc"
      ? EXPR_OK.test(r.expr.trim()) && plainNumber(r.equals) !== undefined
      : plainNumber(r.equals) !== undefined;
  const codeOk = code.trim() !== "" && bytes(code) <= MAX_BYTES && bytes(output) <= 4000;

  async function check() {
    setBusy(true);
    if ("Notification" in window && Notification.permission === "default") {
      void Notification.requestPermission();
    }
    if (mode === "code") {
      const wanted = expectedLines(output);
      const list: Row[] = wanted.map((w) => ({
        key: next.current++,
        source: "",
        expr: String(w.line ?? ""),
        equals: w.value,
      }));
      setCodeRows(list);
      await Promise.all(
        list.map((row, i) =>
          run("code", { language, code, ...codeBody(wanted[i]) }, (patch) =>
            setCodeRows((rs) => rs.map((x) => (x.key === row.key ? { ...x, ...patch } : x))),
          ),
        ),
      );
    } else {
      const ready = rows.filter(rowOk);
      await Promise.all(
        ready.map((r) =>
          mode === "calc"
            ? run(
                "calc",
                { checks: [{ expr: r.expr.trim(), equals: plainNumber(r.equals) }] },
                (patch) => update(r.key, patch),
              )
            : run(
                "source",
                { source: sentDoc, figures: [{ label: r.source, equals: plainNumber(r.equals) }] },
                (patch) => update(r.key, patch),
              ),
        ),
      );
    }
    setBusy(false);
    if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
      new Notification(t.done);
    }
  }

  const all = mode === "code" ? codeRows : rows;

  const codeVerdict = ((): { text: string; tone: Status } => {
    const open = codeRows.filter(
      (r) => !r.status || r.status === "sending" || r.status === "pending",
    );
    if (open.length > 0) {
      return { text: t.progress(codeRows.length - open.length, codeRows.length), tone: "pending" };
    }
    if (codeRows.some((r) => r.status === "error")) return { text: t.error, tone: "error" };
    if (codeRows.some((r) => r.status === "undecided"))
      return { text: t.undecided, tone: "undecided" };
    const lined = codeRows.filter((r) => r.expr !== "");
    const bad = codeRows.filter((r) => r.status === "rejected");
    if (bad.length === 0) {
      return codeRows.every((r) => r.equals === "")
        ? { text: t.runsOnly, tone: "undecided" }
        : { text: `✓ ${t.right}`, tone: "approved" };
    }
    const first = bad.find((r) => r.expr !== "");
    if (first && (bad.length < lined.length || lined.length === 1)) {
      return { text: `✗ ${t.wrongAt(Number(first.expr), first.equals)}`, tone: "rejected" };
    }
    return { text: `✗ ${t.wrongRun}`, tone: "rejected" };
  })();
  const finished = all.filter((r) => r.requestId && r.status && r.status !== "pending");

  async function share() {
    const lines = finished.map((r) => {
      const what =
        mode === "calc"
          ? `${r.expr} = ${r.equals}`
          : mode === "source"
            ? `${r.source} ${r.equals}`.trim()
            : t.tabs.code;
      return `${r.status === "approved" ? "✓" : "✗"} ${what} · https://arlcoin.io/verify/?id=${r.requestId ?? ""}`;
    });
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

  function loadFile(file: File | undefined) {
    if (!file) return;
    setFileNote(t.reading);
    fileText(file).then(
      (s) => {
        setDoc(s);
        setFileNote(s.trim() === "" ? t.noText : "");
      },
      () => setFileNote(t.unreadable),
    );
  }

  const statusText = (r: Row) =>
    r.status === "approved"
      ? `✓ ${mode === "code" && output.trim() === "" ? t.runsOnly : t.approved[mode]}`
      : r.status === "rejected"
        ? `✗ ${t.rejected[mode]}`
        : r.status === "undecided"
          ? t.undecided
          : r.status === "error"
            ? t.error
            : r.status
              ? `${t.checking}…`
              : "";

  const canCheck =
    !busy && (mode === "code" ? codeOk : rows.some(rowOk) && (mode === "calc" || docOk));

  return (
    <section className="flex flex-col gap-5" data-testid="phone-check" lang={lang}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-2" role="tablist">
          {(["calc", "source", "code"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={m === mode}
              onClick={() => switchMode(m)}
              className={`h-9 rounded-full px-4 text-[14px] ${m === mode ? "glass-pill font-semibold text-fg" : "text-fg-muted"}`}
            >
              {t.tabs[m]}
            </button>
          ))}
        </div>
        <div className="flex gap-2 text-[13px]">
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
      </div>

      <p className="text-[15px] text-fg-muted">{t.intro[mode]}</p>

      {mode === "source" && (
        <label className="glass flex flex-col gap-3 rounded-[22px] p-5">
          <span className="text-[15px] font-semibold">{t.doc}</span>
          <textarea
            value={doc}
            onChange={(e) => setDoc(e.target.value)}
            placeholder={t.docPlaceholder}
            rows={6}
            className={area}
            data-testid="doc-text"
          />
          <input
            type="file"
            accept=".pdf,.xlsx,.txt,.csv,.md,.tsv,.json,application/pdf,text/plain,text/csv"
            aria-label={t.loadFile}
            onChange={(e) => loadFile(e.target.files?.[0])}
            className="text-[14px] text-fg-muted"
          />
          {fileNote !== "" && <p className="text-[13px] text-fg-muted">{fileNote}</p>}
          {bytes(doc) > MAX_BYTES && <p className="text-[13px] text-[#ff8a8a]">{t.tooBig}</p>}
        </label>
      )}

      <label className="glass flex flex-col gap-3 rounded-[22px] p-5">
        <span className="text-[15px] font-semibold">{t.paste}</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t.placeholder[mode]}
          rows={6}
          className={area}
        />
        <button
          type="button"
          onClick={() => read(mode, text)}
          className={button}
          disabled={text.trim() === ""}
        >
          {t.find[mode]}
        </button>
      </label>

      {(mode === "source" || mode === "code") && (
        <p className="text-[13px] leading-[1.5] text-fg-muted">{t.publicNote}</p>
      )}
      {mode === "source" && (
        <label className="flex items-start gap-2 text-[14px] text-fg-muted">
          <input
            type="checkbox"
            checked={hide}
            onChange={(e) => setHide(e.target.checked)}
            className="mt-1"
          />
          <span>
            {t.hide}
            {hide && privateCount > 0 && <span className="block">{t.hidden(privateCount)}</span>}
          </span>
        </label>
      )}

      {searched && mode !== "code" && rows.length === 0 && (
        <p className="text-[15px] text-fg-muted">{t.none[mode]}</p>
      )}
      {searched && mode === "code" && code === "" && (
        <p className="text-[15px] text-fg-muted">{t.none.code}</p>
      )}

      {mode !== "code" &&
        rows.map((r) => (
          <div
            key={r.key}
            className="glass flex flex-col gap-3 rounded-[22px] p-5"
            data-testid="calc-row"
          >
            {mode === "calc" && r.source !== "" && (
              <p className="text-[14px] text-fg-muted">“{r.source}”</p>
            )}
            {mode === "calc" ? (
              <label className="flex flex-col gap-1">
                <span className={tiny}>{t.calc}</span>
                <input
                  value={r.expr}
                  inputMode="decimal"
                  onChange={(e) => update(r.key, { expr: e.target.value, status: undefined })}
                  className={field}
                />
              </label>
            ) : (
              <label className="flex flex-col gap-1">
                <span className={tiny}>{t.label}</span>
                <input
                  value={r.source}
                  onChange={(e) => update(r.key, { source: e.target.value, status: undefined })}
                  className={field}
                />
              </label>
            )}
            <label className="flex flex-col gap-1">
              <span className={tiny}>{mode === "calc" ? t.result : t.figure}</span>
              <input
                value={r.equals}
                inputMode="decimal"
                onChange={(e) => update(r.key, { equals: e.target.value, status: undefined })}
                className={field}
              />
            </label>
            {!rowOk(r) && <p className="text-[13px] text-[#ff8a8a]">{t.bad[mode]}</p>}
            <div className="flex items-center justify-between gap-3">
              <p
                className={`text-[15px] font-semibold ${r.status ? TONE[r.status] : ""}`}
                role="status"
              >
                {statusText(r)}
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

      {mode !== "code" && searched && (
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
            {t.add[mode]}
          </button>
        </div>
      )}

      {mode === "code" && searched && (
        <div className="glass flex flex-col gap-3 rounded-[22px] p-5" data-testid="code-row">
          <label className="flex flex-col gap-1">
            <span className={tiny}>{t.language}</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as "python" | "node")}
              className={field}
            >
              <option value="python">Python 3.12</option>
              <option value="node">Node.js (JavaScript)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={tiny}>{t.code}</span>
            <textarea
              value={code}
              onChange={(e) => {
                setCode(e.target.value);
                if (code === "") setLanguage(guessLanguage(e.target.value));
                setCodeRows([]);
              }}
              rows={8}
              spellCheck={false}
              className={`${area} font-mono text-[14px]`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={tiny}>{t.output}</span>
            <textarea
              value={output}
              onChange={(e) => {
                setOutput(e.target.value);
                setCodeRows([]);
              }}
              rows={3}
              spellCheck={false}
              className={`${area} font-mono text-[14px]`}
            />
            {output.trim() === "" && (
              <span className="text-[13px] text-fg-muted">{t.outputHint}</span>
            )}
          </label>
          {bytes(code) > MAX_BYTES && <p className="text-[13px] text-[#ff8a8a]">{t.tooBig}</p>}
          {codeRows.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className={`text-[16px] font-semibold ${TONE[codeVerdict.tone]}`} role="status">
                {codeVerdict.text}
              </p>
              {codeRows.map((r) =>
                r.expr === "" ? (
                  r.requestId && (
                    <a
                      key={r.key}
                      href={`/verify/?id=${r.requestId}`}
                      className="text-[14px] text-accent underline underline-offset-4"
                    >
                      {t.proof}
                    </a>
                  )
                ) : (
                  <div
                    key={r.key}
                    className="flex items-center justify-between gap-3 rounded-[10px] border border-line px-3 py-2 font-mono text-[14px]"
                  >
                    <span className={r.status ? TONE[r.status] : ""}>
                      {r.status === "approved" ? "✓" : r.status === "rejected" ? "✗" : "…"}{" "}
                      {t.lineLabel(Number(r.expr))}: {r.equals}
                    </span>
                    {r.requestId && (
                      <a
                        href={`/verify/?id=${r.requestId}`}
                        className="text-[13px] text-accent underline underline-offset-4"
                      >
                        {t.proof}
                      </a>
                    )}
                  </div>
                ),
              )}
            </div>
          )}
        </div>
      )}

      {mode === "source" && rows.length > 0 && !docOk && (
        <p className="text-[13px] text-[#ff8a8a]">{t.noDoc}</p>
      )}

      {(mode === "code" ? searched : rows.length > 0) && (
        <button type="button" onClick={() => void check()} className={button} disabled={!canCheck}>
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
