// Check a batch of signed IoT device readings before paying for the data. Node only, no packages.
//
// A data buyer (or an agent) pays a device network for sensor readings. Before the payment is
// released, ARL validators check the batch:
//   - every reading is signed (EIP-191 personal_sign) by the key registered for its device,
//   - the reading is inside the paid time window and inside the device's physical range,
//   - sequence numbers only go up per device (no replayed or duplicated readings),
//   - every device delivered at least the agreed number of readings with no gap over the limit.
//
//   node check.mjs <order.json> <batch.json> <result.json>
//
// Exit 0 when the batch meets the order, 1 when it does not, 2 on malformed input.

import console from "node:console";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { canonicalJson, recoverPersonalSign } from "../partners/fizzl-guard/check.mjs";

const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The exact message a device signs for one reading. */
export const readingMessage = ({ device_id, metric, value, ts, seq }) =>
  canonicalJson({ device_id, metric, seq, ts, value });

function validateOrder(order) {
  if (!isObject(order) || order.version !== "arl-iot-order/1") throw new Error("unknown order");
  const { window: w, devices, min_readings, max_gap_seconds } = order;
  if (!isObject(w) || !Number.isInteger(w.from) || !Number.isInteger(w.to) || w.from >= w.to)
    throw new Error("order window must be integer seconds, from < to");
  if (!Array.isArray(devices) || devices.length === 0) throw new Error("order lists no devices");
  if (!Number.isInteger(min_readings) || min_readings < 1) throw new Error("bad min_readings");
  if (!Number.isInteger(max_gap_seconds) || max_gap_seconds < 1)
    throw new Error("bad max_gap_seconds");
  const ids = new Set();
  for (const d of devices) {
    if (!isObject(d) || typeof d.device_id !== "string" || ids.has(d.device_id))
      throw new Error("device ids must be unique strings");
    if (!/^0x[0-9a-fA-F]{40}$/.test(d.address)) throw new Error(`bad address for ${d.device_id}`);
    if (typeof d.metric !== "string" || !(d.min < d.max))
      throw new Error(`bad range for ${d.device_id}`);
    ids.add(d.device_id);
  }
}

export function checkBatch(order, batch) {
  validateOrder(order);
  if (!isObject(batch) || !Array.isArray(batch.readings)) throw new Error("batch has no readings");
  const devices = new Map(order.devices.map((d) => [d.device_id, d]));
  const state = new Map(order.devices.map((d) => [d.device_id, { accepted: [], lastSeq: -1 }]));
  const rejected = [];

  batch.readings.forEach((r, i) => {
    const reject = (reason) => rejected.push({ index: i, device_id: r?.device_id ?? null, reason });
    if (!isObject(r)) return reject("not an object");
    const device = devices.get(r.device_id);
    if (!device) return reject("device not in the order");
    if (r.metric !== device.metric) return reject("wrong metric");
    if (typeof r.value !== "number" || !Number.isFinite(r.value))
      return reject("value not a number");
    if (!Number.isInteger(r.ts) || !Number.isInteger(r.seq) || r.seq < 0)
      return reject("ts and seq must be integers");
    const signer = recoverPersonalSign(readingMessage(r), r.signature);
    if (!signer || signer.toLowerCase() !== device.address.toLowerCase())
      return reject("signature is not from the registered device key");
    if (r.ts < order.window.from || r.ts > order.window.to)
      return reject("outside the paid window");
    if (r.value < device.min || r.value > device.max) return reject("outside the device range");
    const s = state.get(r.device_id);
    if (r.seq <= s.lastSeq) return reject("sequence number did not increase (replay or duplicate)");
    s.lastSeq = r.seq;
    s.accepted.push(r.ts);
  });

  const perDevice = order.devices.map(({ device_id }) => {
    const times = state
      .get(device_id)
      .accepted.slice()
      .sort((a, b) => a - b);
    const edges = [order.window.from, ...times, order.window.to];
    let maxGap = 0;
    for (let k = 1; k < edges.length; k++) maxGap = Math.max(maxGap, edges[k] - edges[k - 1]);
    const problems = [];
    if (times.length < order.min_readings) problems.push("too few valid readings");
    if (maxGap > order.max_gap_seconds) problems.push("gap over the limit");
    return {
      device_id,
      valid_readings: times.length,
      max_gap_seconds: maxGap,
      ok: problems.length === 0,
      problems,
    };
  });

  return {
    version: "arl-iot-readings/1",
    order_sha256: sha256(canonicalJson(order)),
    batch_sha256: sha256(canonicalJson(batch)),
    readings: batch.readings.length,
    rejected,
    devices: perDevice,
    delivered: perDevice.every((d) => d.ok),
  };
}

function main(argv) {
  if (argv.length !== 3) {
    console.error("usage: node check.mjs <order.json> <batch.json> <result.json>");
    return 2;
  }
  let result;
  try {
    const order = JSON.parse(readFileSync(argv[0], "utf8"));
    const batch = JSON.parse(readFileSync(argv[1], "utf8"));
    result = checkBatch(order, batch);
  } catch (e) {
    console.error(`bad input: ${e.message}`);
    return 2;
  }
  writeFileSync(argv[2], `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ delivered: result.delivered, rejected: result.rejected.length }));
  return result.delivered ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
