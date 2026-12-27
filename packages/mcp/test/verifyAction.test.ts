// The ARL Verify GitHub Action (actions/verify/verify.sh), run against a stand-in for the API.
// Security report 2026-12-27: with fail-on-reject on, the step failed only on "rejected"; a final
// "undecided" result, and any answer the script did not know, let the step pass.
// Needs bash and jq, as a GitHub runner has; skipped where either is missing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../../actions/verify/verify.sh", import.meta.url));
const has = (bin: string) => spawnSync("bash", ["-c", `command -v ${bin}`]).status === 0;
const ready = has("bash") && has("jq");

/** Runs the step with the API answering `status` once the request is open. */
function step(status: string, fail = "true") {
  const dir = mkdtempSync(join(tmpdir(), "arl-action-"));
  try {
    // curl for this run: a POST opens the request, a GET reports the status.
    writeFileSync(
      join(dir, "curl"),
      [
        "#!/usr/bin/env bash",
        'for a in "$@"; do if [[ "$a" == POST ]]; then',
        `  echo '{"requestId":"0x${"ab".repeat(32)}"}'; exit 0`,
        "fi; done",
        `echo '{"status":"'"$FAKE_STATUS"'"}'`,
        "",
      ].join("\n"),
    );
    chmodSync(join(dir, "curl"), 0o755);
    const r = spawnSync("bash", [script.replaceAll("\\", "/")], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${dir}${delimiter}${process.env.PATH ?? ""}`,
        FAKE_STATUS: status,
        ARL_API: "https://api.invalid/api/v1",
        ARL_REPOSITORY: "https://github.com/example/repo",
        ARL_COMMIT: "c".repeat(40),
        ARL_RUNTIME: "node",
        ARL_TIMEOUT: "1",
        ARL_POLL: "0",
        ARL_FAIL: fail,
        GITHUB_OUTPUT: join(dir, "output"),
        GITHUB_STEP_SUMMARY: join(dir, "summary"),
      },
    });
    return {
      code: r.status,
      out: r.stdout + r.stderr,
      output: readFileSync(join(dir, "output"), "utf8"),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("ARL Verify action", { skip: !ready }, () => {
  it("passes on an approved result", () => {
    const r = step("approved");
    assert.equal(r.code, 0, r.out);
    assert.match(r.output, /^status=approved$/m);
  });

  it("fails on a rejected result", () => {
    assert.equal(step("rejected").code, 1);
  });

  it("fails on an undecided result: it is final and no validator majority passed the run", () => {
    const r = step("undecided");
    assert.equal(r.code, 1, r.out);
    assert.match(r.output, /^status=undecided$/m);
  });

  it("fails on an answer it does not know", () => {
    const r = step("something-new");
    assert.equal(r.code, 1, r.out);
    assert.match(r.output, /^status=undecided$/m);
  });

  it("reports and passes when fail-on-reject is off", () => {
    assert.equal(step("rejected", "false").code, 0);
    assert.equal(step("undecided", "false").code, 0);
  });
});
