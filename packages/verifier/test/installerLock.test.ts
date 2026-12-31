import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

// Report 2026-12-31: both installers pinned viem and the ML-DSA library, but took whatever
// versions of their dependencies npm offered that day, on the machine that holds the key.
const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
interface Manifest {
  dependencies: Record<string, string>;
}
interface Lock {
  packages: Record<string, { version?: string; resolved?: string; integrity?: string }>;
}

describe("the validator installers' dependencies", () => {
  it("are locked, at the versions the verifier and the protocol package name", () => {
    const { dependencies } = JSON.parse(read("packages/verifier/install/package.json")) as Manifest;
    const verifier = JSON.parse(read("packages/verifier/package.json")) as Manifest;
    const protocol = JSON.parse(read("packages/protocol/package.json")) as Manifest;
    assert.deepEqual(dependencies, {
      "@noble/post-quantum": protocol.dependencies["@noble/post-quantum"],
      viem: verifier.dependencies.viem,
    });
    const { packages } = JSON.parse(read("packages/verifier/install/package-lock.json")) as Lock;
    for (const [name, version] of Object.entries(dependencies)) {
      assert.equal(packages[`node_modules/${name}`]?.version, version);
    }
    for (const [path, p] of Object.entries(packages)) {
      if (path === "") continue;
      assert.match(p.resolved ?? "", /^https:\/\/registry\.npmjs\.org\//, path);
      assert.match(p.integrity ?? "", /^sha512-/, path);
    }
  });

  it("are installed from the lock, without install scripts", () => {
    for (const file of ["validator.sh", "validator.ps1"]) {
      const text = read(`apps/web/public/${file}`);
      assert.match(text, /npm ci --omit=dev --ignore-scripts/, file);
      assert.doesNotMatch(text, /npm install/, file);
    }
  });
});
