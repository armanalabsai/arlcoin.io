import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { privateKeyToAccount } from "viem/accounts";

import { BASE_MAINNET_TASK_DEPLOYMENTS } from "../../protocol/src/index.ts";
import {
  MAX_CLOCK_SKEW_SECONDS,
  ONLINE_WINDOW_SECONDS,
  PRESENCE_TYPES,
  handlePresence,
  memoryPresenceStore,
  presenceDomain,
} from "../src/presence.ts";
import { MIN_POSTING_STAKE } from "../src/queue.ts";
import { presenceNote } from "../../verifier/src/start.ts";

const EVAL = BASE_MAINNET_TASK_DEPLOYMENTS.ARL.evaluator;
const validator = privateKeyToAccount(
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
);
const NOW = 1_800_000_000;
const URL_ = "https://arlcoin.io/api/v1/validators/online";

async function note(at = NOW, evaluator: `0x${string}` = EVAL) {
  const signature = await validator.signTypedData({
    domain: presenceDomain(),
    types: PRESENCE_TYPES,
    primaryType: "Online",
    message: { evaluator, at: BigInt(at) },
  });
  return { evaluator, at, signature };
}
const post = (body: unknown) => new Request(URL_, { method: "POST", body: JSON.stringify(body) });
const staked = () => Promise.resolve(MIN_POSTING_STAKE);

interface Listing {
  validators: { validator: string; token: string; lastSeen: number }[];
}

describe("validator presence", () => {
  it("stores a staked validator's note and lists it while it is fresh", async () => {
    const store = memoryPresenceStore();
    const res = await handlePresence(post(await note()), store, { now: NOW, readStake: staked });
    assert.equal(res.status, 200);
    const fresh = (await (
      await handlePresence(new Request(URL_), store, { now: NOW + 60 })
    ).json()) as Listing;
    assert.deepEqual(fresh.validators, [
      { validator: validator.address, evaluator: EVAL, token: "ARL", lastSeen: NOW },
    ]);
    const later = (await (
      await handlePresence(new Request(URL_), store, { now: NOW + ONLINE_WINDOW_SECONDS + 1 })
    ).json()) as Listing;
    assert.deepEqual(later.validators, []);
  });

  it("accepts the note that arl-verifier start sends", async () => {
    const store = memoryPresenceStore();
    const sent = await presenceNote(
      "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
      EVAL,
      NOW,
    );
    const res = await handlePresence(post(sent), store, { now: NOW, readStake: staked });
    assert.equal(res.status, 200);
    assert.equal((await store.listSince(0))[0]?.validator, validator.address);
  });

  it("refuses a signer without stake", async () => {
    const store = memoryPresenceStore();
    const res = await handlePresence(post(await note()), store, {
      now: NOW,
      readStake: () => Promise.resolve(MIN_POSTING_STAKE - 1n),
    });
    assert.equal(res.status, 403);
    assert.deepEqual(await store.listSince(0), []);
  });

  it("refuses an old note, an unknown evaluator and a broken signature", async () => {
    const store = memoryPresenceStore();
    const o = { now: NOW, readStake: staked };
    const old = await handlePresence(post(await note(NOW - MAX_CLOCK_SKEW_SECONDS - 1)), store, o);
    assert.equal(old.status, 400);
    const other = await handlePresence(
      post(await note(NOW, "0x2222222222222222222222222222222222222222")),
      store,
      o,
    );
    assert.equal(other.status, 400);
    const good = await note();
    const bad = await handlePresence(post({ ...good, signature: "0x1234" }), store, o);
    assert.equal(bad.status, 400);
    assert.deepEqual(await store.listSince(0), []);
  });

  it("records the signer, not a claimed address: a note replayed for another time is another signer", async () => {
    const store = memoryPresenceStore();
    const good = await note();
    await handlePresence(post({ ...good, at: NOW + 1 }), store, { now: NOW, readStake: staked });
    const rows = await store.listSince(0);
    assert.equal(rows.length, 1);
    assert.notEqual(rows[0]?.validator, validator.address);
  });
});
