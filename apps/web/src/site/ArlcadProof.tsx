"use client";

import { useState, type FormEvent } from "react";

import { DRAWINGS_API, DRAWING_LABEL_MAX, drawingDigest, recordedOn } from "@/content/arlcad.ts";

interface DrawingRecord {
  digest: string;
  recordedAt: number;
  label: string;
}

type State =
  | { kind: "idle" }
  | { kind: "working"; note: string }
  | { kind: "found"; file: string; record: DrawingRecord; fresh: boolean }
  | { kind: "missing"; file: string; digest: string }
  | { kind: "error"; message: string };

const body = "text-[15px] leading-[1.6] text-fg-muted";
const UNAVAILABLE = "The record service did not answer. Try again in a minute.";

async function read(digest: string): Promise<DrawingRecord | null> {
  const res = await fetch(`${DRAWINGS_API}/${digest}`, { headers: { accept: "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(UNAVAILABLE);
  return (await res.json()) as DrawingRecord;
}

/**
 * Checks and records a drawing. The file is read in the browser and only its digest is sent, so
 * the drawing itself never leaves the device.
 */
export function ArlcadProof() {
  const [state, setState] = useState<State>({ kind: "idle" });

  async function check(file: File | undefined) {
    if (!file) return;
    setState({ kind: "working", note: "Reading the file on this device…" });
    try {
      const digest = await drawingDigest(await file.arrayBuffer());
      const record = await read(digest);
      setState(
        record
          ? { kind: "found", file: file.name, record, fresh: false }
          : { kind: "missing", file: file.name, digest },
      );
    } catch (e) {
      setState({ kind: "error", message: e instanceof Error ? e.message : UNAVAILABLE });
    }
  }

  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.kind !== "missing") return;
    const { file, digest } = state;
    const label = String(new FormData(event.currentTarget).get("label") ?? "");
    setState({ kind: "working", note: "Recording…" });
    try {
      const res = await fetch(DRAWINGS_API, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ digest, label }),
      });
      if (res.status === 429)
        throw new Error("Today's number of new records from here is reached.");
      if (!res.ok) throw new Error(UNAVAILABLE);
      const stored = (await res.json()) as DrawingRecord & { recorded: boolean };
      setState({ kind: "found", file, record: stored, fresh: stored.recorded });
    } catch (e) {
      setState({ kind: "error", message: e instanceof Error ? e.message : UNAVAILABLE });
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <label className="glass flex flex-col gap-3 rounded-[22px] p-6 text-[15px] font-semibold">
        Choose the drawing file
        <input
          type="file"
          data-testid="drawing-file"
          onChange={(e) => void check(e.currentTarget.files?.[0])}
          className="text-[14px] font-normal text-fg-muted"
        />
        <span className={`${body} font-normal`}>
          Any file type. The file is read here in your browser; only its digest is sent.
        </span>
      </label>

      {state.kind === "working" && (
        <p role="status" className={body}>
          {state.note}
        </p>
      )}

      {state.kind === "error" && (
        <p role="alert" className={body}>
          {state.message}
        </p>
      )}

      {state.kind === "found" && (
        <section
          data-testid="drawing-found"
          aria-live="polite"
          className="glass-tint flex flex-col gap-2 rounded-[22px] p-6"
        >
          <h2 className="text-[19px] font-bold">
            {state.fresh ? "Recorded." : "This file has a record."}
          </h2>
          <p className="text-[15px] leading-[1.6]">
            {state.file} was recorded on {recordedOn(state.record.recordedAt)}
            {state.record.label ? `, with the name “${state.record.label}”` : ""}. The file you
            chose is byte for byte the one that was recorded.
          </p>
          <p className="font-mono text-[13px] [overflow-wrap:anywhere]">{state.record.digest}</p>
        </section>
      )}

      {state.kind === "missing" && (
        <section
          data-testid="drawing-missing"
          aria-live="polite"
          className="glass flex flex-col gap-4 rounded-[22px] p-6"
        >
          <h2 className="text-[19px] font-bold">No record for this file.</h2>
          <p className={body}>
            {state.file} has not been recorded, or it was changed after it was recorded. To record
            it now, write the name the record should carry.
          </p>
          <form onSubmit={(e) => void record(e)} className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-[220px] flex-1 flex-col gap-2 text-[14px] text-fg-muted">
              Name on the record (your name, office or project)
              <input
                name="label"
                maxLength={DRAWING_LABEL_MAX}
                data-testid="drawing-label"
                className="h-11 rounded-[12px] border border-line bg-transparent px-3 text-[16px] text-fg"
              />
            </label>
            <button
              type="submit"
              className="glass-pill inline-flex h-11 items-center rounded-full px-6 text-[15px] font-semibold text-fg"
            >
              Record this drawing
            </button>
          </form>
          <p className="font-mono text-[13px] [overflow-wrap:anywhere]">{state.digest}</p>
        </section>
      )}
    </div>
  );
}
