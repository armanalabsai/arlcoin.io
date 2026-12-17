import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { MAX_RESULTS, recordEntries, search, startEntries } from "../../src/content/search.ts";
import { SEARCH_INDEX } from "../../src/content/searchIndex.ts";

const first = (q: string) => search(SEARCH_INDEX, q)[0];

describe("site search", () => {
  it("shows the actions before anything is typed", () => {
    const start = search(SEARCH_INDEX, "  ");
    assert.deepEqual(start, startEntries(SEARCH_INDEX));
    assert.ok(start.length >= 5);
    assert.ok(start.every((e) => e.group === "Actions"));
  });

  it("finds pages by title and by what people call them", () => {
    assert.equal(first("verify")?.href, "/verify");
    assert.equal(first("validator")?.href, "/validator");
    assert.equal(first("refund")?.href, "/order-proof");
    assert.ok(search(SEARCH_INDEX, "mcp").some((e) => e.href === "/connect"));
    assert.equal(first("team")?.href, "/team");
    assert.ok(search(SEARCH_INDEX, "n8n").some((e) => e.href === "/ecosystem/n8n"));
  });

  it("matches every word, ignoring case and accents", () => {
    assert.equal(first("RUN VALIDATOR")?.href, "/validator");
    assert.equal(search(SEARCH_INDEX, "validator zzzz").length, 0);
  });

  it("opens records straight from their number", () => {
    assert.equal(first("1221687")?.href, "/agent?id=1221687");
    assert.equal(first("agent 42")?.href, "/agent?id=42");
    assert.equal(first("ARL 5")?.href, "/explorer?q=ARL-5");
    assert.equal(first("usdc job 3")?.href, "/explorer?q=USDC-3");
    const check = `0x${"ab".repeat(32)}`;
    assert.equal(first(check)?.href, `/verify?id=${check}`);
    const wallet = `0x${"12".repeat(20)}`;
    assert.equal(first(wallet)?.href, `/explorer?q=${wallet}`);
    assert.deepEqual(recordEntries("hello"), []);
  });

  it("keeps the list short and without repeats", () => {
    const all = search(SEARCH_INDEX, "a");
    assert.ok(all.length <= MAX_RESULTS);
    assert.equal(new Set(all.map((e) => `${e.group}${e.href}`)).size, all.length);
  });

  it("links only to paths of the site", () => {
    for (const e of SEARCH_INDEX) {
      assert.match(e.href, /^\/(?!\/)/u, e.href);
    }
  });
});
