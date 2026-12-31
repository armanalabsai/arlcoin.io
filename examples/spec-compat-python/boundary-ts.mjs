/** Read-only: execute the repository's actual TS reference on exact JSON inputs. */
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import process from "node:process";
import { canonicalHash } from "../../packages/protocol/src/canonical.ts";
import { parseTask, taskHash, committedSpecHash } from "../../packages/protocol/src/task.ts";
import { parseProof, proofHash, submittedDeliverable } from "../../packages/protocol/src/proof.ts";

const document = JSON.parse(
  readFileSync(new URL("./boundary-vectors.json", import.meta.url), "utf8"),
);
function attempt(fn) {
  try {
    return { status: "ok", ...fn() };
  } catch (error) {
    return { status: "rejected", error: error.name, message: error.message };
  }
}
const observations = {};
for (const c of document.cases) {
  const input = JSON.parse(c.input_json);
  const raw_hash = attempt(() => ({ hash: canonicalHash(input) }));
  const validation = attempt(() => {
    if (c.format === "task") {
      const task = parseTask(input);
      return { hash: taskHash(task), committed: committedSpecHash(task) };
    }
    if (c.format === "proof") {
      const proof = parseProof(input);
      return { hash: proofHash(proof), committed: submittedDeliverable(proof) };
    }
    throw new Error("unknown format");
  });
  observations[c.id] = { raw_hash, validation };
}
process.stdout.write(JSON.stringify(observations));
