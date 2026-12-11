import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { describe, it } from "node:test";
import { curve, keccak256 } from "../partners/fizzl-guard/check.mjs";
import { checkBatch, readingMessage } from "./check.mjs";

const { N, G, mod, inv, mul } = curve;
const hex = (b) => Buffer.from(b).toString("hex");
const be32 = (n) => n.toString(16).padStart(64, "0");

/** A test device key: its address and an EIP-191 personal_sign with a fixed nonce (tests only). */
function device(seed) {
  const d = mod(BigInt(`0x${hex(keccak256(Buffer.from(seed)))}`), N);
  const pub = mul(G, d);
  const address = `0x${hex(keccak256(Buffer.from(be32(pub[0]) + be32(pub[1]), "hex"))).slice(24)}`;
  const sign = (message) => {
    const msg = Buffer.from(message, "utf8");
    const digest = keccak256(
      Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${msg.length}`), msg]),
    );
    const e = mod(BigInt(`0x${hex(digest)}`), N);
    const k = mod(BigInt(`0x${hex(keccak256(Buffer.concat([Buffer.from(seed), digest])))}`), N);
    const R = mul(G, k);
    const r = mod(R[0], N);
    let s = mod(inv(k, N) * (e + r * d), N);
    let v = Number(R[1] & 1n);
    if (s > N / 2n) {
      s = N - s;
      v ^= 1;
    }
    return `0x${be32(r)}${be32(s)}${(27 + v).toString(16)}`;
  };
  return { address, sign };
}

const meterA = device("meter A test key");
const meterB = device("meter B test key");
const stranger = device("not a registered device");

const ORDER = {
  version: "arl-iot-order/1",
  window: { from: 1_800_000_000, to: 1_800_003_600 },
  devices: [
    { device_id: "meter-a", address: meterA.address, metric: "temp_c", min: -40, max: 85 },
    { device_id: "meter-b", address: meterB.address, metric: "temp_c", min: -40, max: 85 },
  ],
  min_readings: 4,
  max_gap_seconds: 1200,
};

function reading(key, device_id, seq, ts, value) {
  const r = { device_id, metric: "temp_c", value, ts, seq };
  return { ...r, signature: key.sign(readingMessage(r)) };
}

function fullBatch() {
  const readings = [];
  for (let i = 0; i < 5; i++) {
    readings.push(reading(meterA, "meter-a", i, ORDER.window.from + 600 + i * 600, 21.5 + i / 10));
    readings.push(reading(meterB, "meter-b", i, ORDER.window.from + 600 + i * 600, 19 + i / 10));
  }
  return { readings };
}

describe("iot readings check", () => {
  it("accepts a complete, correctly signed batch", () => {
    const r = checkBatch(ORDER, fullBatch());
    assert.equal(r.delivered, true);
    assert.equal(r.rejected.length, 0);
    assert.deepEqual(
      r.devices.map((d) => d.valid_readings),
      [5, 5],
    );
  });

  it("rejects a reading signed by a key that is not the device's", () => {
    const batch = fullBatch();
    batch.readings[0] = reading(stranger, "meter-a", 0, ORDER.window.from + 600, 21.5);
    const r = checkBatch(ORDER, batch);
    assert.equal(r.rejected[0].reason, "signature is not from the registered device key");
  });

  it("rejects a value changed after signing", () => {
    const batch = fullBatch();
    batch.readings[2] = { ...batch.readings[2], value: 30 };
    const r = checkBatch(ORDER, batch);
    assert.equal(r.rejected.length, 1);
    assert.equal(r.rejected[0].reason, "signature is not from the registered device key");
  });

  it("rejects replayed readings and readings outside the window or range", () => {
    const batch = fullBatch();
    batch.readings.push(batch.readings[0]);
    batch.readings.push(reading(meterA, "meter-a", 9, ORDER.window.to + 1, 22));
    batch.readings.push(reading(meterB, "meter-b", 9, ORDER.window.from + 3500, 400));
    const reasons = checkBatch(ORDER, batch).rejected.map((x) => x.reason);
    assert.deepEqual(reasons, [
      "sequence number did not increase (replay or duplicate)",
      "outside the paid window",
      "outside the device range",
    ]);
  });

  it("fails the order when a device goes silent too long", () => {
    const batch = fullBatch();
    batch.readings = batch.readings.filter((r) => !(r.device_id === "meter-b" && r.seq >= 2));
    const r = checkBatch(ORDER, batch);
    assert.equal(r.delivered, false);
    assert.deepEqual(r.devices[1].problems, ["too few valid readings", "gap over the limit"]);
  });

  it("refuses a malformed order", () => {
    assert.throws(() => checkBatch({ ...ORDER, devices: [] }, fullBatch()), /no devices/);
    assert.throws(
      () => checkBatch({ ...ORDER, window: { from: 5, to: 5 } }, fullBatch()),
      /from < to/,
    );
  });
});
