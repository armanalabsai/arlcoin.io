// Turn events a company already produces in a logistics standard into handover-proof event drafts
// that the right party then signs (../check.mjs reads the signed result). Node only, no packages.
//
// Three inputs:
//   - GS1 EPCIS 2.0 JSON / JSON-LD: an EPCISDocument with epcisBody.eventList (or a bare list of
//     events). Fields read: type, eventTime, bizStep, disposition, readPoint.id, bizLocation.id,
//     epcList, quantityList[].quantity, bizTransactionList[].bizTransaction and sensor reports
//     whose type names a mass or weight.
//   - IATA ONE Record: a list of LogisticsEvent objects. Fields read (with or without the
//     `cargo:` prefix): eventCode (a code or { code }), eventDate, plus the pieces, weight and
//     condition the mapping names. ONE Record servers differ in how they attach piece count and
//     weight to an event, so those paths are part of the mapping, checked per pilot.
//
//   - IATA Cargo-IMP FSU text messages (./cargo-imp.mjs): RCS, MAN, DEP, ARR, RCF, DLV and DIS
//     status lines, read with the year the mapping names ("year": 2026).
//   - CHAMP Cargospot Track & Trace (GET /airwaybill, the JSON the API returns for one air
//     waybill): each item of `events` gives actionStatus.code, onload/offload airport, pieces,
//     weight and time. Times without a zone are read as UTC; set "utc_offset_minutes" in the
//     mapping if a carrier's profile returns local times.
//
// A mapping says which standard event becomes which step, signed by which registered party:
//
//   {
//     "standard": "epcis" | "one-record" | "cargo-imp" | "cargospot",
//     "record_id": "C-5001",          // or taken from the AWB in the events
//     "ref": "AWB-020-12345675",      // optional: otherwise the first bizTransaction / ref path
//     "steps": [ { "match": { "bizStep": "shipping" }, "step": "tendered", "party_id": "shipper-1" } ],
//     "paths": { "pieces": "...", "weight_kg": "...", "condition": "..." }   // one-record only
//   }
//
// A match lists fields that must all be equal (bizStep, readPoint, bizLocation, disposition for
// EPCIS; eventCode, location for ONE Record). Events no step matches are reported, not dropped
// silently.
//
//   node adapt.mjs <mapping.json> <events.json> <drafts.json>
//
// Each draft is { step, record_id, party_id, ts, data, message }: `message` is the exact text the
// party signs with EIP-191 personal_sign; its signature goes in `signature` and `message` goes.
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { eventMessage } from "../check.mjs";
import { parseFsu } from "./cargo-imp.mjs";

const strip = (k) => (k.startsWith("cargo:") ? k.slice(6) : k);
/** The object with `cargo:` prefixes removed from its own keys (one level). */
const plain = (o) =>
  o && typeof o === "object" && !Array.isArray(o)
    ? Object.fromEntries(Object.entries(o).map(([k, v]) => [strip(k), v]))
    : o;
/** Reads a dotted path such as "eventFor.pieceCount" through objects, ignoring cargo: prefixes. */
export function pick(obj, path) {
  if (!path) return undefined;
  let cur = obj;
  for (const part of path.split(".")) {
    cur = plain(cur);
    if (cur === null || typeof cur !== "object") return undefined;
    cur = cur[part];
  }
  return cur;
}
const codeOf = (v) => (v && typeof v === "object" ? (plain(v).code ?? plain(v)["@id"]) : v);
const seconds = (iso) => {
  const ms = Date.parse(String(iso));
  if (Number.isNaN(ms)) throw new Error(`bad time ${String(iso)}`);
  return Math.floor(ms / 1000);
};
const short = (v) => (typeof v === "string" ? v.replace(/^urn:epcglobal:cbv:bizstep:/, "") : v);

/** Grams from a value and a unit code (UN/ECE: KGM, GRM, LBR) or a word. */
export function grams(value, unit = "KGM") {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const u = String(unit).toUpperCase();
  const factor = u === "GRM" || u === "G" ? 1 : u === "LBR" || u === "LB" ? 453.59237 : 1000;
  return Math.round(n * factor);
}

function epcisFields(e) {
  const quantities = (e.quantityList ?? []).map((q) => Number(q.quantity)).filter(Number.isFinite);
  const pieces = (e.epcList?.length ?? 0) + quantities.reduce((a, b) => a + b, 0) || undefined;
  let weight;
  for (const el of e.sensorElementList ?? []) {
    for (const r of el.sensorReport ?? []) {
      if (/mass|weight/i.test(String(r.type ?? "")) && weight === undefined) {
        weight = grams(r.value, r.uom);
      }
    }
  }
  return {
    match: {
      bizStep: short(e.bizStep),
      disposition: short(e.disposition)?.replace(/^urn:epcglobal:cbv:disp:/, ""),
      readPoint: e.readPoint?.id,
      bizLocation: e.bizLocation?.id,
    },
    ts: seconds(e.eventTime),
    pieces,
    weight_g: weight,
    damaged: /damaged/.test(String(e.disposition ?? "")),
    ref: e.bizTransactionList?.[0]?.bizTransaction,
  };
}

function oneRecordFields(raw, paths = {}) {
  const e = plain(raw);
  const weight = pick(raw, paths.weight_kg);
  const weightValue =
    weight && typeof weight === "object" ? pick(weight, "numericalValue") : weight;
  const condition = pick(raw, paths.condition);
  return {
    match: {
      eventCode: codeOf(e.eventCode),
      location: codeOf(pick(raw, "eventLocation.locationCode") ?? pick(raw, "eventLocation")),
    },
    ts: seconds(e.eventDate ?? e.creationDate),
    pieces: Number(pick(raw, paths.pieces)) || undefined,
    weight_g: weightValue === undefined ? undefined : grams(weightValue, "KGM"),
    damaged: condition !== undefined && /damag/i.test(String(condition)),
    ref: pick(raw, paths.ref),
  };
}

function fsuFields(e) {
  return {
    match: { code: e.code, airport: e.airport, flight: e.flight },
    ts: e.ts,
    pieces: e.pieces,
    weight_g: e.weight_g,
    damaged: e.damaged,
    ref: `AWB-${e.awb}`,
  };
}

/** Seconds from a Cargospot time: ISO, with no zone read as UTC plus the mapping's offset. */
function cargospotSeconds(iso, offsetMinutes = 0) {
  const s = String(iso);
  const zoned = /(Z|[+-]\d\d:?\d\d)$/.test(s);
  return seconds(zoned ? s : `${s}Z`) - (zoned ? 0 : offsetMinutes * 60);
}

/** The fields of one Cargospot Track & Trace event, with the air waybill it belongs to. */
function cargospotFields(e, awb, offsetMinutes) {
  const code = e.actionStatus?.code;
  // Arrival-side milestones happen at the offload airport, the others at the onload airport.
  const arrivalSide = /^(ARR|RCF|NFD|AWD|DLV|DDL|TGC)$/.test(String(code ?? ""));
  const airport =
    (arrivalSide ? e.offload?.code : e.onload?.code) ?? e.onload?.code ?? e.offload?.code;
  return {
    match: { code, airport, flight: e.transportMeans?.reference },
    ts: cargospotSeconds(e.time, offsetMinutes),
    pieces: Number(e.pieces) || undefined,
    weight_g: e.weight ? grams(e.weight.amount, e.weight.unit === "LB" ? "LBR" : "KGM") : undefined,
    damaged:
      /^DIS$/.test(String(code ?? "")) &&
      /damag|dmg/i.test(String(e.actionStatus?.description ?? "")),
    ref: awb ? `AWB-${awb}` : undefined,
  };
}

/** The events of a Cargo-IMP input: one FSU message, or a list of them, read in the given year. */
function fsuEvents(input, year) {
  const texts = Array.isArray(input) ? input : [input];
  return texts.flatMap((t) => parseFsu(t, year).events);
}

const matches = (want, have) =>
  Object.entries(want).every(([k, v]) => have[k] !== undefined && String(have[k]) === String(v));

/** Drafts for one record from a mapping and the standard events. */
export function adapt(mapping, input) {
  if (!mapping || !Array.isArray(mapping.steps)) throw new Error("mapping needs steps");
  const awb =
    mapping.standard === "cargospot" && input?.airlinePrefix && input?.serialNumber
      ? `${String(input.airlinePrefix)}-${String(input.serialNumber)}`
      : undefined;
  const events =
    mapping.standard === "epcis"
      ? (input?.epcisBody?.eventList ?? input?.eventList ?? input)
      : mapping.standard === "cargo-imp"
        ? fsuEvents(input, mapping.year)
        : mapping.standard === "cargospot"
          ? input?.events
          : (input?.["@graph"] ?? input);
  if (!Array.isArray(events)) throw new Error("no list of events");
  const read = (e) =>
    mapping.standard === "epcis"
      ? epcisFields(e)
      : mapping.standard === "cargo-imp"
        ? fsuFields(e)
        : mapping.standard === "cargospot"
          ? cargospotFields(e, awb, mapping.utc_offset_minutes ?? 0)
          : oneRecordFields(e, mapping.paths);
  const drafts = [];
  const unmatched = [];
  events.forEach((raw, index) => {
    const f = read(raw);
    const rule = mapping.steps.find((s) => matches(s.match ?? {}, f.match));
    if (!rule) {
      unmatched.push({ index, ...f.match });
      return;
    }
    const ref = mapping.ref ?? f.ref;
    if (!ref || !f.pieces) {
      unmatched.push({ index, ...f.match, reason: !ref ? "no reference" : "no piece count" });
      return;
    }
    const data = { ref: String(ref), pieces: f.pieces, condition: f.damaged ? "damaged" : "ok" };
    if (f.weight_g) data.weight_g = f.weight_g;
    const draft = {
      step: rule.step,
      record_id: mapping.record_id ?? String(ref),
      party_id: rule.party_id,
      ts: f.ts,
      data,
    };
    drafts.push({ ...draft, message: eventMessage(draft) });
  });
  drafts.sort((a, b) => a.ts - b.ts);
  return { version: "arl-handover-drafts/1", drafts, unmatched };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mappingPath, eventsPath, outPath] = process.argv.slice(2);
  if (!mappingPath || !eventsPath || !outPath) {
    process.stderr.write("usage: node adapt.mjs <mapping.json> <events.json> <drafts.json>\n");
    process.exit(2);
  }
  const load = (p) => JSON.parse(readFileSync(p, "utf8"));
  const out = adapt(load(mappingPath), load(eventsPath));
  writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`);
  process.stdout.write(
    `${String(out.drafts.length)} drafts, ${String(out.unmatched.length)} events not mapped\n`,
  );
}
