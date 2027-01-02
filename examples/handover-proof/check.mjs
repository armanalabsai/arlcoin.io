// Check a chain of custody: who handed what to whom, in which state.
// Node only, no packages.
//
// The same idea as ../order-proof, without the shop. A thing (air cargo, a rented machine, an
// insured item) passes through several hands. At each step the party that holds it signs what it
// sees with its own key: the reference, the number of pieces, the weight, the serial number, a
// meter reading, the condition. ARL validators read the chain and answer what a dispute turns on:
//   - did every step come from the party registered for it, in the right order,
//   - between which two parties did the pieces, the weight, the serial or the condition change,
//   - is a loss, shortage or damage claim supported or contradicted by what was signed.
//
// A profile names the steps of one kind of handover and the role that signs each. Three are built
// in (air_cargo, rental, insured_item); a records file may carry its own.
//
//   node check.mjs <registry.json> <records.json> <result.json>
//
// Exit 0 when no record has a finding, 1 when one has, 2 on malformed input.

import console from "node:console";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { canonicalJson, recoverPersonalSign } from "../partners/fizzl-guard/check.mjs";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const NAME = /^[a-z][a-z0-9_]{0,39}$/;

/** Steps in order as [step, role that signs it]; who may claim; weight tolerance in 1/1000. */
export const PROFILES = {
  air_cargo: {
    steps: [
      ["tendered", "shipper"],
      ["accepted", "handler_origin"],
      ["uplifted", "carrier"],
      ["arrived", "handler_destination"],
      ["received", "consignee"],
    ],
    claimants: ["shipper", "consignee"],
    weight_permille: 10,
  },
  rental: {
    steps: [
      ["handed_out", "owner"],
      ["taken", "renter"],
      ["returned", "renter"],
      ["taken_back", "owner"],
    ],
    claimants: ["owner", "renter"],
    weight_permille: 30,
  },
  insured_item: {
    steps: [
      ["declared", "policyholder"],
      ["inspected", "assessor"],
    ],
    claimants: ["policyholder"],
    weight_permille: 30,
  },
};

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const lower = (s) => String(s).toLowerCase();
const isCount = (n) => Number.isInteger(n) && n > 0;
const isText = (s) => typeof s === "string" && s !== "";

/** Two weights agree when they differ by at most 20 g or the profile's share of the first. */
export const sameWeight = (a, b, permille) =>
  Math.abs(a - b) <= Math.max(20, Math.round((a * permille) / 1000));

/** The exact message a party signs for one event. */
export const eventMessage = (e) =>
  canonicalJson({
    data: e.data,
    party_id: e.party_id,
    record_id: e.record_id,
    step: e.step,
    ts: e.ts,
  });

function validateProfile(name, p) {
  const bad = () => new Error(`bad profile ${name}`);
  if (!NAME.test(name) || !isObject(p) || !Array.isArray(p.steps) || p.steps.length < 2)
    throw bad();
  const steps = new Set();
  for (const s of p.steps) {
    if (!Array.isArray(s) || s.length !== 2 || !s.every((x) => NAME.test(x))) throw bad();
    if (s[0] === "claim" || steps.has(s[0])) throw bad();
    steps.add(s[0]);
  }
  const roles = new Set(p.steps.map((s) => s[1]));
  if (!Array.isArray(p.claimants) || !p.claimants.every((r) => roles.has(r))) throw bad();
  if (!Number.isInteger(p.weight_permille) || p.weight_permille < 0 || p.weight_permille > 200) {
    throw bad();
  }
}

function validateRegistry(reg) {
  if (!isObject(reg) || reg.version !== "arl-handover-registry/1") {
    throw new Error("unknown registry");
  }
  if (!Array.isArray(reg.parties) || reg.parties.length === 0) {
    throw new Error("registry lists no parties");
  }
  const ids = new Set();
  for (const p of reg.parties) {
    if (!isObject(p) || !isText(p.party_id) || ids.has(p.party_id)) {
      throw new Error("party ids must be unique strings");
    }
    if (!ADDRESS.test(p.signer)) throw new Error(`bad signer for ${p.party_id}`);
    if (!NAME.test(p.role)) throw new Error(`bad role for ${p.party_id}`);
    ids.add(p.party_id);
  }
}

/** Why what a party signed at a step is malformed, or null. */
function stateProblem(d) {
  if (!isObject(d)) return "data is not an object";
  if (!isText(d.ref)) return "a step needs ref";
  if (!isCount(d.pieces)) return "a step needs pieces";
  if (!["ok", "damaged"].includes(d.condition)) return "condition is ok or damaged";
  if (d.weight_g !== undefined && !isCount(d.weight_g)) return "bad weight_g";
  if (d.serial !== undefined && !isText(d.serial)) return "bad serial";
  if (d.meter !== undefined && !(Number.isInteger(d.meter) && d.meter >= 0)) return "bad meter";
  if (d.photo_sha256 !== undefined && !SHA256.test(d.photo_sha256)) return "bad photo_sha256";
  return null;
}

const claimProblem = (d) =>
  isObject(d) && ["loss", "shortage", "damage"].includes(d.kind)
    ? null
    : "a claim is loss, shortage or damage";

/** Checks one record. Events that fail their own check are listed and then ignored. */
export function checkRecord(parties, profiles, record) {
  const profile = profiles[record.profile];
  const order = profile.steps.map((s) => s[0]);
  const roleOf = Object.fromEntries(profile.steps);
  const findings = [];
  const rejected = [];
  const find = (code, reason, extra = {}) => findings.push({ code, reason, ...extra });
  const seen = new Map();
  let lastTs = -Infinity;
  let next = 0;

  for (const [i, e] of record.events.entries()) {
    const drop = (reason) => rejected.push({ index: i, step: e?.step ?? null, reason });
    if (!isObject(e)) drop("not an object");
    else if (e.record_id !== record.record_id) drop("event belongs to another record");
    else if (e.step !== "claim" && !Object.hasOwn(roleOf, e.step)) drop("unknown step");
    else if (!Number.isInteger(e.ts)) drop("bad ts");
    else {
      const p = parties.get(e.party_id);
      const isClaim = e.step === "claim";
      const problem = isClaim ? claimProblem(e.data) : stateProblem(e.data);
      const signer = p ? recoverPersonalSign(eventMessage(e), e.signature) : null;
      const allowed =
        p && (isClaim ? profile.claimants.includes(p.role) : p.role === roleOf[e.step]);
      if (!p) drop("party not in the registry");
      else if (!allowed) drop(`a ${p.role} cannot write ${e.step}`);
      else if (problem) drop(problem);
      else if (!signer || lower(signer) !== lower(p.signer)) {
        drop("signature is not from the registered party key");
      } else if (e.ts < lastTs) drop("event is older than the one before it");
      else if (seen.has(e.step)) drop("a second event of this step");
      else if (!isClaim && order.indexOf(e.step) !== next) drop("step out of order");
      else {
        seen.set(e.step, e);
        lastTs = e.ts;
        if (!isClaim) next += 1;
      }
    }
  }
  if (rejected.length > 0) {
    find("bad_event", `${rejected.length} event(s) did not pass their own check`);
  }

  // The chain: each signed step against the one before it.
  const chain = order.slice(0, next).map((s) => seen.get(s));
  const complete = next === order.length;
  const changes = [];
  // weight_g, serial and meter are optional: each is compared with the last step that signed it, so
  // a step that leaves one out hides no change around it (security report 2027-01-02).
  const last = new Map();
  const remember = (e) => {
    for (const key of ["weight_g", "serial", "meter"]) {
      if (e.data[key] !== undefined) last.set(key, { value: e.data[key], role: roleOf[e.step] });
    }
  };
  if (chain.length > 0) remember(chain[0]);
  for (let i = 1; i < chain.length; i += 1) {
    const [a, b] = [chain[i - 1].data, chain[i].data];
    const between = [roleOf[chain[i - 1].step], roleOf[chain[i].step]];
    const change = (code, reason, from = between[0]) => {
      changes.push(code);
      find(code, reason, { step: chain[i].step, between: [from, between[1]] });
    };
    const [weight, serial, meter] = ["weight_g", "serial", "meter"].map((k) => last.get(k));
    if (b.ref !== a.ref) change("ref_changed", "another reference was signed at this step");
    if (b.pieces !== a.pieces) change("pieces_changed", `${a.pieces} piece(s) became ${b.pieces}`);
    if (
      weight &&
      b.weight_g !== undefined &&
      !sameWeight(weight.value, b.weight_g, profile.weight_permille)
    ) {
      change("weight_changed", `${weight.value} g became ${b.weight_g} g`, weight.role);
    }
    if (serial && b.serial !== undefined && serial.value !== b.serial) {
      change("serial_changed", "a different item was signed at this step", serial.role);
    }
    if (meter && b.meter !== undefined && b.meter < meter.value) {
      change("meter_went_back", "the meter reads less than it did before", meter.role);
    }
    if (a.condition === "ok" && b.condition === "damaged") {
      change("damage_noted", "signed as damaged for the first time at this step");
    }
    remember(chain[i]);
  }
  if (chain.length === 0) find("no_first_step", `no ${order[0]} signed`);

  // A claim against the chain.
  let claim = "none";
  const made = seen.get("claim")?.data;
  if (made) {
    const has = (...codes) => changes.some((c) => codes.includes(c));
    const supported =
      made.kind === "loss"
        ? !complete
        : made.kind === "shortage"
          ? has("pieces_changed", "weight_changed") || !complete
          : has("damage_noted") && !has("serial_changed", "ref_changed");
    claim = supported ? "supported" : "contradicted";
    find(
      supported ? "claim_supported" : "claim_contradicted",
      supported
        ? `${made.kind} claim, and the signed chain agrees`
        : `${made.kind} claim, but the signed chain does not support it`,
    );
  }

  return {
    record_id: record.record_id,
    profile: record.profile,
    events_sha256: sha256(canonicalJson(record.events)),
    last_step: next > 0 ? order[next - 1] : null,
    complete,
    claim,
    findings,
    rejected_events: rejected,
    ok: findings.length === 0,
  };
}

export function checkRecords(registry, file) {
  validateRegistry(registry);
  if (!isObject(file) || file.version !== "arl-handover-proof/1" || !Array.isArray(file.records)) {
    throw new Error("unknown records file");
  }
  const own = file.profiles ?? {};
  if (!isObject(own)) throw new Error("profiles must be an object");
  for (const [name, p] of Object.entries(own)) {
    if (Object.hasOwn(PROFILES, name)) throw new Error(`profile ${name} is built in`);
    validateProfile(name, p);
  }
  const profiles = { ...PROFILES, ...own };
  const parties = new Map(registry.parties.map((p) => [p.party_id, p]));
  const ids = new Set();
  const results = file.records.map((r) => {
    if (!isObject(r) || !isText(r.record_id) || ids.has(r.record_id)) {
      throw new Error("record ids must be unique strings");
    }
    if (!Object.hasOwn(profiles, r.profile)) throw new Error(`unknown profile for ${r.record_id}`);
    if (!Array.isArray(r.events) || r.events.length === 0) {
      throw new Error(`no events for ${r.record_id}`);
    }
    ids.add(r.record_id);
    return checkRecord(parties, profiles, r);
  });
  return {
    version: "arl-handover-proof-result/1",
    registry_sha256: sha256(canonicalJson(registry)),
    records_sha256: sha256(canonicalJson(file)),
    records: results,
    all_ok: results.length > 0 && results.every((r) => r.ok),
  };
}

function main(argv) {
  if (argv.length !== 3) {
    console.error("usage: node check.mjs <registry.json> <records.json> <result.json>");
    return 2;
  }
  let result;
  try {
    const [reg, rec] = argv.slice(0, 2).map((p) => JSON.parse(readFileSync(p, "utf8")));
    result = checkRecords(reg, rec);
  } catch (e) {
    console.error(`bad input: ${e.message}`);
    return 2;
  }
  writeFileSync(argv[2], `${JSON.stringify(result, null, 2)}\n`);
  console.log(
    JSON.stringify({
      all_ok: result.all_ok,
      records: result.records.map((r) => ({
        record_id: r.record_id,
        profile: r.profile,
        last_step: r.last_step,
        claim: r.claim,
        findings: r.findings.map((f) => f.code),
      })),
    }),
  );
  return result.all_ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
