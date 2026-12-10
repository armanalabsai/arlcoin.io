import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { OPEN_ROLES, TEAM } from "../../src/content/team.ts";

const PUBLIC = join(import.meta.dirname, "..", "..", "public");

describe("team page", () => {
  it("lists each member once, with a photo on disk, a role and a biography", () => {
    const names = TEAM.map((m) => m.name);
    assert.equal(new Set(names).size, names.length);
    for (const m of TEAM) {
      assert.ok(m.role.trim() && m.bio.trim(), `${m.name}: role and bio are required`);
      assert.match(m.photo, /^\/team\/[\w.-]+\.(jpg|jpeg|png|webp)$/);
      assert.ok(existsSync(join(PUBLIC, m.photo)), `${m.photo} is missing`);
      if (m.cv?.startsWith("/")) assert.ok(existsSync(join(PUBLIC, m.cv)), `${m.cv} is missing`);
      for (const l of m.links) assert.match(l.href, /^https:\/\//);
    }
  });

  it("names every open role once", () => {
    const titles = OPEN_ROLES.map((r) => r.title);
    assert.equal(new Set(titles).size, titles.length);
    assert.ok(titles.length > 0);
  });
});
