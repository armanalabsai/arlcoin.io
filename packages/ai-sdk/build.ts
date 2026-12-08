// Builds the npm package `arl-ai-sdk` into dist/package: the tools and the agentkit actions, MCP
// tools and protocol code they reuse (packages/agentkit, packages/mcp, packages/protocol),
// compiled side by side, with a package.json and README. Publish from that folder:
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
  peerDependencies: Record<string, string>;
};
const pkg = {
  name: "arl-ai-sdk",
  version: source.version,
  description:
    "ARL Protocol tools for the AI SDK: check an AI agent's verified record and score on Base, the staked validators, a job on the ARL escrow and a validator verdict before an agent hires or pays another",
  keywords: [
    "arl",
    "ai-sdk",
    "vercel-ai",
    "ai-tools",
    "base",
    "ai-agents",
    "erc-8004",
    "verification",
  ],
  license: "Apache-2.0",
  homepage: "https://arlcoin.io/docs/ai-sdk",
  author: "Alazdg <team@arlcoin.io>",
  repository: {
    type: "git",
    url: "git+https://github.com/armanalabsai/arlcoin.io.git",
    directory: "packages/ai-sdk",
  },
  type: "module",
  main: "./ai-sdk/src/index.js",
  types: "./ai-sdk/src/index.d.ts",
  exports: { ".": { types: "./ai-sdk/src/index.d.ts", default: "./ai-sdk/src/index.js" } },
  engines: { node: ">=20" },
  dependencies: source.dependencies,
  peerDependencies: source.peerDependencies,
};
writeFileSync(join(out, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
copyFileSync(join(here, "README.md"), join(out, "README.md"));
process.stdout.write(`built ${pkg.name}@${pkg.version} in dist/package\n`);
