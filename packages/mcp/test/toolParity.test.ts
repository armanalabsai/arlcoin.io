import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  compareToolLists,
  formatParityResult,
  parityPassed,
  parseAllowlist,
  type AllowlistEntry,
  type ParitySource,
} from "../src/toolParity.ts";

const HOSTED = ["arl_check_task", "arl_get_job", "arl_prepare_job"];
const LABELS = { source: "published (arl-protocol-mcp@0.2.5)", hosted: "https://arlcoin.io/mcp" };

function check(
  served: readonly string[],
  hosted: readonly string[] = HOSTED,
  allowlist: readonly AllowlistEntry[] = [],
  source: ParitySource = "published",
) {
  return compareToolLists({ source, served, hosted, allowlist });
}

function allow(tool: string, absentFrom: readonly ParitySource[] = ["published"]): AllowlistEntry {
  return { tool, absentFrom, reason: "in the source, not in the published package yet" };
}

describe("compareToolLists", () => {
  it("passes when both sides serve the same tools", () => {
    const result = check(HOSTED);
    assert.equal(parityPassed(result), true);
    assert.deepEqual(result.problems, []);
    assert.match(formatParityResult(result, LABELS), /OK: both sides serve the same tools\./);
  });

  it("fails when the source lacks a tool the hosted server serves, and names it", () => {
    const result = check(["arl_check_task", "arl_get_job"]);
    assert.equal(parityPassed(result), false);
    assert.deepEqual(result.problems, [{ kind: "missing", tool: "arl_prepare_job" }]);
    const report = formatParityResult(result, LABELS);
    assert.match(report, /FAIL: 1 difference/);
    assert.match(report, /served by the hosted server, missing from this source \(1\):/);
    assert.match(report, /^ {4}arl_prepare_job$/m);
    assert.match(report, /publish the package, or add an allowlist entry with a reason/);
  });

  it("passes when the missing tool is allowlisted for this source", () => {
    const result = check(["arl_check_task", "arl_get_job"], HOSTED, [allow("arl_prepare_job")]);
    assert.equal(parityPassed(result), true);
    assert.deepEqual(result.allowlisted, ["arl_prepare_job"]);
    assert.match(formatParityResult(result, LABELS), /1 tool\(s\) allowlisted for this source/);
  });

  it("fails on an allowlist entry that no longer applies, so the entry is removed", () => {
    const result = check(HOSTED, HOSTED, [allow("arl_prepare_job")]);
    assert.equal(parityPassed(result), false);
    assert.deepEqual(result.problems, [{ kind: "stale-allowlist", tool: "arl_prepare_job" }]);
    assert.match(
      formatParityResult(result, LABELS),
      /allowlisted but no longer missing, so the entry has to be removed \(1\):/,
    );
  });

  it("fails when the source serves a tool the hosted server does not, and names it", () => {
    const result = check([...HOSTED, "arl_check_new"]);
    assert.equal(parityPassed(result), false);
    assert.deepEqual(result.problems, [{ kind: "unexpected", tool: "arl_check_new" }]);
    assert.match(
      formatParityResult(result, LABELS),
      /served by this source, missing from the hosted server \(1\):/,
    );
  });

  it("ignores an entry that allows the tool to be missing from the other source", () => {
    const result = check(HOSTED, HOSTED, [allow("arl_prepare_job", ["local"])], "published");
    assert.equal(parityPassed(result), true);
    assert.deepEqual(result.allowlisted, []);
  });

  it("reports both counts, so a report says how far apart the two lists are", () => {
    const report = formatParityResult(check(HOSTED.slice(0, 2)), LABELS);
    assert.match(
      report,
      /published \(arl-protocol-mcp@0\.2\.5\) serves 2 tools, https:\/\/arlcoin\.io\/mcp serves 3\./,
    );
  });
});

describe("parseAllowlist", () => {
  it("reads an entry with a tool, a source and a reason", () => {
    const entries = parseAllowlist(
      JSON.stringify([
        { tool: "arl_check_payee", absentFrom: ["published"], reason: "pending publish" },
      ]),
    );
    assert.deepEqual(entries, [
      { tool: "arl_check_payee", absentFrom: ["published"], reason: "pending publish" },
    ]);
  });

  it("refuses an entry without a reason", () => {
    assert.throws(
      () =>
        parseAllowlist(JSON.stringify([{ tool: "arl_check_payee", absentFrom: ["published"] }])),
      /needs "reason"/,
    );
  });

  it("refuses a reason that is not one line", () => {
    assert.throws(
      () =>
        parseAllowlist(
          JSON.stringify([
            {
              tool: "arl_check_payee",
              absentFrom: ["published"],
              reason: "first line\nsecond line",
            },
          ]),
        ),
      /over one line/,
    );
  });

  it("refuses a source that is not one of the two", () => {
    assert.throws(
      () =>
        parseAllowlist(
          JSON.stringify([
            { tool: "arl_check_payee", absentFrom: ["hosted"], reason: "pending publish" },
          ]),
        ),
      /sources are local, published/,
    );
  });

  it("refuses the same tool twice", () => {
    const entry = { tool: "arl_check_payee", absentFrom: ["published"], reason: "pending publish" };
    assert.throws(() => parseAllowlist(JSON.stringify([entry, entry])), /listed twice/);
  });

  it("refuses a file that is not an array", () => {
    assert.throws(() => parseAllowlist(JSON.stringify({ tools: [] })), /must be a JSON array/);
  });
});

describe("the shipped allowlist", () => {
  const allowlist = parseAllowlist(
    readFileSync(new URL("../tool-parity-allowlist.json", import.meta.url), "utf8"),
    "tool-parity-allowlist.json",
  );

  it("parses, and every entry says why the tool is missing", () => {
    assert.ok(allowlist.length > 0);
    for (const entry of allowlist) assert.ok(entry.reason.length >= 10, entry.tool);
  });

  it("only excuses the published package, never the source in this repository", () => {
    for (const entry of allowlist) {
      assert.deepEqual(entry.absentFrom, ["published"], entry.tool);
    }
  });
});
