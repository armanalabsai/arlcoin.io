// The validators' days worked, read from a real SQLite database built from db/verification the way
// the hosted database is: the rule lives in SQL, so it is tested as SQL.
import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import type { D1Like } from "../src/queue.ts";
import { d1RewardSources } from "../src/validatorRewards.ts";

const MIGRATIONS = fileURLToPath(new URL("../../../db/verification", import.meta.url));
const H = (n: number): string => `0x${n.toString(16).padStart(64, "0")}`;
const signer = (n: number): string => `0x${n.toString(16).padStart(40, "0")}`;
const [A, B, C] = [signer(0xa), signer(0xb), signer(0xc)] as [string, string, string];
const DAY = 86_400;
const FROM = Date.UTC(2026, 11, 1) / 1000;
const TO = Date.UTC(2027, 0, 1) / 1000;

function database(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(MIGRATIONS)
    .filter((f) => f.endsWith(".sql"))
    .sort())
    db.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
  return db;
}

function d1(db: DatabaseSync): D1Like {
  type Value = null | number | bigint | string;
  return {
    prepare: (sql) => ({
      bind: (...values) => {
        const statement = db.prepare(sql);
        const bound = values as Value[];
        return {
          first: () => Promise.resolve(statement.get(...bound) ?? null),
          all: () => Promise.resolve({ results: statement.all(...bound) }),
          run: () =>
            Promise.resolve({ meta: { changes: Number(statement.run(...bound).changes) } }),
        };
      },
    }),
  };
}

/** Stores request `n` and the votes on it, as [signer, approve, posted at]. */
function request(db: DatabaseSync, n: number, votes: [string, boolean, number][]) {
  db.prepare(
    "INSERT INTO requests (request_id, spec, deliverable, token, created_at, expires_at) VALUES (?, '{}', ?, 'ARL', ?, ?)",
  ).run(H(n), H(3), FROM, TO);
  for (const [who, approve, at] of votes)
    db.prepare(
      "INSERT INTO signatures (request_id, signer, verdict, posted_at) VALUES (?, ?, ?, ?)",
    ).run(H(n), who, JSON.stringify({ verdict: { approve }, signer: who }), at);
}

const days = async (db: DatabaseSync) =>
  Object.fromEntries(
    (await d1RewardSources(d1(db)).signatures(FROM, TO)).map((s) => [s.signer, [s.count, s.days]]),
  );

describe("validators' share: days worked, from the database", () => {
  it("counts a day once, however many verdicts were signed on it", async () => {
    const db = database();
    for (let n = 1; n <= 50; n++) request(db, n, [[A, true, FROM + 600 + n]]);
    request(db, 60, [[B, true, FROM + 100]]);
    request(db, 61, [[B, false, FROM + 3 * DAY]]);
    request(db, 62, [[B, true, FROM + 9 * DAY + 5]]);
    assert.deepEqual(await days(db), { [A]: [50, 1], [B]: [3, 3] });
  });

  it("counts only a verdict that matches what the request's signers decided", async () => {
    const db = database();
    // Two approve, one rejects: the day counts for the two.
    request(db, 1, [
      [A, true, FROM + 10],
      [B, true, FROM + 20],
      [C, false, FROM + 30],
    ]);
    // One each way: nothing was decided, the day counts for neither.
    request(db, 2, [
      [A, true, FROM + 2 * DAY],
      [C, false, FROM + 2 * DAY + 1],
    ]);
    // A rejection that the others share counts like an approval does.
    request(db, 3, [
      [B, false, FROM + 4 * DAY],
      [C, false, FROM + 4 * DAY + 9],
    ]);
    assert.deepEqual(await days(db), { [A]: [2, 1], [B]: [2, 2], [C]: [3, 1] });
  });

  it("leaves out verdicts posted outside the month", async () => {
    const db = database();
    request(db, 1, [
      [A, true, FROM - 1],
      [B, true, TO],
      [C, true, TO - 1],
    ]);
    assert.deepEqual(await days(db), { [C]: [1, 1] });
  });
});
