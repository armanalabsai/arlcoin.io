// Builds the npm package `arl-agentkit` into dist/package: the actions and the MCP tools and
// protocol code they reuse (packages/mcp, packages/protocol), compiled side by side, with a
// package.json and README. Publish from that folder:
//
//   node build.ts && cd dist/package && npm publish --access public

import { execFileSync } from "node:child_process";
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "dist", "package");
rmSync(join(here, "dist"), { recursive: true, force: true });
execFileSync("npx", ["tsc", "-p", "tsconfig.build.json"], {
  cwd: here,
  stdio: "inherit",
  shell: process.platform === "win32",
});

const source = JSON.parse(readFileSync(join(here, "package.json"), "utf8")) as {
  version: string;
  dependencies: Record<string, string>;
};
const pkg = {
  name: "arl-agentkit",
  version: source.version,
  description:
    "ARL Protocol actions for Coinbase AgentKit: check an agent's verified record and score, check a validator verdict, read verified jobs and open a verified job on Base from the agent's own wallet",
  keywords: ["arl", "agentkit", "coinbase", "base", "escrow", "ai-agents", "erc-8004", "erc-8183"],
  license: "Apache-2.0",
  homepage: "https://arlcoin.io/build",
  author: "Alazdg <team@arlcoin.io>",
  repository: {
    type: "git",
    url: "git+https://github.com/armanalabsai/arlcoin.io.git",
    directory: "packages/agentkit",
  },
  type: "module",
  main: "./agentkit/src/index.js",
  types: "./agentkit/src/index.d.ts",
  exports: { ".": { types: "./agentkit/src/index.d.ts", default: "./agentkit/src/index.js" } },
  engines: { node: ">=20" },
  dependencies: source.dependencies,
};
writeFileSync(join(out, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
copyFileSync(join(here, "README.md"), join(out, "README.md"));
process.stdout.write(`built ${pkg.name}@${pkg.version} in dist/package\n`);
