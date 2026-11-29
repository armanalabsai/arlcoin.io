// Publishes the Agent API history snapshot (packages/mcp/seed.ts output) to the D1 database
// `arl-index` (table `snapshots`, db/index/0002_snapshots.sql), where functions/api/v1 reads it.
// Public on-chain data only. Usage: node scripts/publish-snapshot-d1.mjs <log-seed.json>
// Needs a logged-in wrangler (npx wrangler login) on the operator's machine.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

const file = process.argv[2];
if (!file) {
  process.stderr.write("usage: node scripts/publish-snapshot-d1.mjs <log-seed.json>\n");
  process.exit(2);
}
const body = readFileSync(file, "utf8");
// The snapshot must be the object freshestSnapshot reads: key -> JSON text with a `to` block.
const parsed = JSON.parse(body);
for (const v of Object.values(parsed)) BigInt(JSON.parse(v).to);
const minified = JSON.stringify(parsed).replace(/'/g, "''");
const sql = `INSERT INTO snapshots (name, body, updated_at) VALUES ('log-seed', '${minified}', ${String(Math.floor(Date.now() / 1000))}) ON CONFLICT (name) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at;`;
// The statement goes through a file: Windows shells split a long --command into arguments.
const dir = mkdtempSync(join(tmpdir(), "arl-snapshot-"));
const sqlFile = join(dir, "snapshot.sql");
writeFileSync(sqlFile, sql);
try {
  execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    [
      "--yes",
      "wrangler@4.40.0",
      "d1",
      "execute",
      "arl-index",
      "--remote",
      "--yes",
      "--file",
      sqlFile,
    ],
    { stdio: ["ignore", "ignore", "pipe"], shell: process.platform === "win32" },
  );
} catch (error) {
  // wrangler 4.40 on Windows may exit non-zero after a successful upload ("FileHandle object was
  // closed"); the caller checks the stored row instead of trusting the exit code.
  const text = String(error?.stderr ?? "");
  if (!text.includes("FileHandle")) throw error;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.stdout.write(`published ${String(body.length)} bytes\n`);
