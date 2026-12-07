// Popular open-source projects whose test suites the ARL validators re-ran (/open-source).
// We submitted these checks ourselves through the public queue (POST /api/v1/verifications);
// the projects did not ask for them. Only approved checks are listed: each entry names the
// exact commit and the request id, so anyone can open the proof and the badge.

export interface OpenSourceCheck {
  /** GitHub owner/name. */
  readonly repo: string;
  /** The full commit hash the validators checked out. */
  readonly commit: string;
  /** The verification request id (bytes32 hex). */
  readonly requestId: string;
  /** The runtime the validators used. */
  readonly runtime: "node" | "npm" | "python" | "pytest";
}

export const OPEN_SOURCE_CHECKS: readonly OpenSourceCheck[] = [
  {
    repo: "yjs/yjs",
    commit: "15b0a622be2523d5060f78c57c4f7dba6a5e7132",
    requestId: "0xa950a70e6b08e5d31aee5706cd9effa13774304ca2de89631141a304214f127b",
    runtime: "npm",
  },
  {
    repo: "JedWatson/classnames",
    commit: "abd6314010de053a09df5acc53e474ff65cea470",
    requestId: "0x3ff504f6459a7cfcf362e5980204ffa0499cff435400d36e0b22fa00f1c3f52b",
    runtime: "npm",
  },
  {
    repo: "josdejong/jsoneditor",
    commit: "85dfeee8129f2a47ca67d8475327f9e3716797d5",
    requestId: "0x271069fb197fa34e09b5f3654f2241afc24b8580f38b84c55869e40531e71421",
    runtime: "npm",
  },
  {
    repo: "json5/json5",
    commit: "6d21f2f86f58379171dbbadc5b00d0ae17ab9919",
    requestId: "0x8210774f7df07b99bc612d5281ab4e0b1a6ceb751147cea27d8312a169c148d3",
    runtime: "npm",
  },
  {
    repo: "mediaelement/mediaelement",
    commit: "24be2ca27b1ee91be4bcc552bca7133887cd1dc6",
    requestId: "0x2033808e552c4c0641bf45ffb1dee1f9b951d7e340f2e46c78d891128398ee45",
    runtime: "npm",
  },
  {
    repo: "node-config/node-config",
    commit: "ebf81f22bb9b1eb42a4c6defddc70b1cbd29d835",
    requestId: "0xee2ed5a40aaf62ed8c382847755ffbbf8fc0c5d5fb9e132777c8138c3d9f1de7",
    runtime: "npm",
  },
  {
    repo: "json-schema-org/json-schema-spec",
    commit: "6c537d36f4781f48c27015e7f2bddaf7bcac0308",
    requestId: "0xe4344baf98f6d8ba71dc64903c4f6d9579c8c06d1450aeb232ccfeb7b3629a0a",
    runtime: "npm",
  },
];

/** The public proof page of a check. */
export const proofUrl = (requestId: string) =>
  `https://arlcoin.io/verify/?id=${requestId}` as const;

/** The live badge of a check. */
export const badgeUrl = (requestId: string) =>
  `https://arlcoin.io/api/v1/verifications/${requestId}/badge.svg` as const;

/** The checked commit on GitHub. */
export const commitUrl = (c: OpenSourceCheck) =>
  `https://github.com/${c.repo}/tree/${c.commit}` as const;
