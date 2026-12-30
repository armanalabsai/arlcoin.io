import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import {
  DAILY_RECORDS_PER_SOURCE,
  MAX_LABEL,
  handleDrawings,
  memoryDrawingStore,
} from "../src/drawings.ts";

const NOW = 1_800_000_000;
const BASE = "https://arlcoin.io/api/v1/drawings";
const D1 = `0x${"ab".repeat(32)}`;
const D2 = `0x${"cd".repeat(32)}`;

const post = (body: unknown, source = "s1", now = NOW, store = memoryDrawingStore()) =>
  handleDrawings(
    new Request(BASE, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    store,
    { now, source },
  );
const get = (digest: string, store = memoryDrawingStore()) =>
  handleDrawings(new Request(`${BASE}/${digest}`), store, { now: NOW, source: "s1" });

describe("drawing proofs", () => {
  it("records a digest with the time it was first seen and the name the sender wrote", async () => {
    const store = memoryDrawingStore();
    const res = await post(
      { digest: D1, label: "  Parcel 12 survey, A. Surveyor " },
      "s1",
      NOW,
      store,
    );
    assert.equal(res.status, 201);
    assert.deepEqual(await res.json(), {
      recorded: true,
      digest: D1,
      recordedAt: NOW,
      label: "Parcel 12 survey, A. Surveyor",
    });
    const read = await get(D1, store);
    assert.equal(read.status, 200);
    assert.deepEqual(await read.json(), {
      digest: D1,
      recordedAt: NOW,
      label: "Parcel 12 survey, A. Surveyor",
    });
  });

  it("keeps the first time and name when the same digest comes again", async () => {
    const store = memoryDrawingStore();
    await post({ digest: D1, label: "first" }, "s1", NOW, store);
    const again = await post(
      { digest: D1.toUpperCase().replace("0X", "0x"), label: "second" },
      "s2",
      NOW + 500,
      store,
    );
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), {
      recorded: false,
      digest: D1,
      recordedAt: NOW,
      label: "first",
    });
  });

  it("answers 404 for a digest nobody recorded", async () => {
    const res = await get(D2);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { digest: D2, recorded: false });
  });

  it("refuses what is not a SHA-256 digest, a long name, a large or broken body", async () => {
    assert.equal((await post({ digest: "0x1234" })).status, 400);
    assert.equal((await post({ digest: D1.slice(2) })).status, 400);
    assert.equal((await post({ digest: D1, label: "x".repeat(MAX_LABEL + 1) })).status, 400);
    assert.equal((await post({ digest: D1, label: 7 })).status, 400);
    assert.equal((await post("{")).status, 400);
    assert.equal((await post({ digest: D1, label: "x".repeat(5000) })).status, 413);
    assert.equal((await get("0xzz")).status, 400);
  });

  it("drops control characters from the name and stores no name as an empty one", async () => {
    const store = memoryDrawingStore();
    const res = await post({ digest: D1, label: "A\u0000B\nC" }, "s1", NOW, store);
    assert.equal(((await res.json()) as { label: string }).label, "AB C");
    const bare = await post({ digest: D2 }, "s1", NOW, store);
    assert.equal(((await bare.json()) as { label: string }).label, "");
  });

  it("stops one source after its daily number of records, and lets it go on a day later", async () => {
    const store = memoryDrawingStore();
    const digest = (i: number) => `0x${i.toString(16).padStart(64, "0")}`;
    for (let i = 0; i < DAILY_RECORDS_PER_SOURCE; i++) {
      assert.equal((await post({ digest: digest(i) }, "s1", NOW, store)).status, 201);
    }
    assert.equal((await post({ digest: digest(9999) }, "s1", NOW + 10, store)).status, 429);
    assert.equal((await post({ digest: digest(9999) }, "s2", NOW + 10, store)).status, 201);
    assert.equal((await post({ digest: digest(0) }, "s1", NOW + 10, store)).status, 200);
    assert.equal((await post({ digest: digest(9998) }, "s1", NOW + 86_401, store)).status, 201);
  });

  it("answers a browser's preflight so another site can record and read", async () => {
    const res = await handleDrawings(
      new Request(BASE, {
        method: "OPTIONS",
        headers: {
          origin: "https://arlcad.pages.dev",
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type",
        },
      }),
      memoryDrawingStore(),
      { now: NOW, source: "s1" },
    );
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.match(res.headers.get("access-control-allow-methods") ?? "", /POST/);
    assert.match(res.headers.get("access-control-allow-headers") ?? "", /content-type/i);
    assert.equal(await res.text(), "");
  });

  it("takes only GET and POST", async () => {
    const res = await handleDrawings(
      new Request(BASE, { method: "DELETE" }),
      memoryDrawingStore(),
      {
        now: NOW,
        source: "s1",
      },
    );
    assert.equal(res.status, 405);
  });
});
