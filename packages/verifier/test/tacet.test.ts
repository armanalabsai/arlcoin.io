import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { SpecError, specHash } from "../src/spec.ts";
import {
  TACET_IMAGE,
  TACET_SHA256,
  TACET_TEMPLATE,
  TACET_TEMPLATES,
  TACET_TEXT,
  tacetCheckId,
  tacetCheckText,
  tacetDeliverable,
  tacetSpec,
  type TacetInput,
} from "../src/tacet.ts";

// The Mistral-7B artifact of the pilot (Job 9), as it was run on 22 December 2026.
const FIXTURES =
  "https://github.com/armanalabsai/arlcoin.io/releases/download/crovia-pilot-fixtures-2026-12-10";
const MISTRAL: TacetInput = {
  artifactId: "1960bdd4a101b93a3a19aab28ee183aaa3f249433498c9054e756f7615d7b681",
  trustRootSha256: "21750b4414a564a384f9bb32f7c66c2b6a1063f4966203be92fdc1ca84100ae5",
  targetId: "mistralai/Mistral-7B-v0.1",
  fromEpoch: 0,
  toEpoch: 1962,
  proofUrl: `${FIXTURES}/proof.json`,
  trustRootUrl: `${FIXTURES}/trust_root.json`,
};

describe("a TACET check's identity", () => {
  it("is the SHA-256 of six fields in canonical JSON (test vector: the pilot's job, template 1)", () => {
    const text =
      '{"artifact_id":"1960bdd4a101b93a3a19aab28ee183aaa3f249433498c9054e756f7615d7b681",' +
      '"from_epoch":0,"target_id":"mistralai/Mistral-7B-v0.1","template":"arl-crovia-tacet/1",' +
      '"to_epoch":1962,' +
      '"trust_root_sha256":"21750b4414a564a384f9bb32f7c66c2b6a1063f4966203be92fdc1ca84100ae5"}';
    assert.equal(tacetCheckText(MISTRAL, "arl-crovia-tacet/1"), text);
    assert.equal(
      tacetCheckId(MISTRAL, "arl-crovia-tacet/1"),
      "711320d6218110ca6794ebf3cebccf359b3c13ee00a463c7e5f44dcd40cf4c98",
    );
    assert.equal(
      tacetCheckId(MISTRAL, "arl-crovia-tacet/1"),
      createHash("sha256").update(text).digest("hex"),
    );
  });

  it("does not depend on where the files are hosted", () => {
    const moved = {
      ...MISTRAL,
      proofUrl: "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/proof.json",
      trustRootUrl: "https://croviatrust.com/registry/data/tacet/trust_root.json",
    };
    assert.equal(tacetCheckId(moved), tacetCheckId(MISTRAL));
  });

  it("changes with the artifact, the trust root, the model and either epoch", () => {
    const other = "a".repeat(64);
    const ids = new Set([
      tacetCheckId(MISTRAL),
      tacetCheckId({ ...MISTRAL, artifactId: other }),
      tacetCheckId({ ...MISTRAL, trustRootSha256: other }),
      tacetCheckId({ ...MISTRAL, targetId: "mistralai/Mistral-7B-v0.2" }),
      tacetCheckId({ ...MISTRAL, fromEpoch: 1 }),
      tacetCheckId({ ...MISTRAL, toEpoch: 1963 }),
    ]);
    assert.equal(ids.size, 6);
  });

  it("refuses a field that could be written two ways", () => {
    const bad: Partial<TacetInput>[] = [
      { artifactId: MISTRAL.artifactId.toUpperCase() },
      { artifactId: `0x${MISTRAL.artifactId}` },
      { trustRootSha256: MISTRAL.trustRootSha256.slice(1) },
      { targetId: "" },
      { targetId: " mistralai/Mistral-7B-v0.1" },
      { targetId: "mistralai/Mistral-7B-v0.1\n" },
      { targetId: "m".repeat(201) },
      { fromEpoch: -1 },
      { fromEpoch: 0.5 },
      { toEpoch: Number.MAX_SAFE_INTEGER + 1 },
      { fromEpoch: 1963 },
    ];
    for (const change of bad) {
      assert.throws(
        () => tacetCheckId({ ...MISTRAL, ...change }),
        SpecError,
        JSON.stringify(change),
      );
    }
  });
});

describe("a TACET check's spec", () => {
  it("is the spec that was run on 22 December 2026", () => {
    const spec = tacetSpec(MISTRAL, "arl-crovia-tacet/1");
    assert.deepEqual(spec, {
      version: "arl-reexec/1",
      container_digest:
        "ghcr.io/armanalabsai/arl-crovia-tacet@sha256:b48441e2ed29545dc2b23f69c62de1d205f1705aa2a478efb3139d6b6422f8ec",
      inputs: [
        {
          kind: "file",
          path: "proof.json",
          url: `${FIXTURES}/proof.json`,
          sha256: "1960bdd4a101b93a3a19aab28ee183aaa3f249433498c9054e756f7615d7b681",
        },
        {
          kind: "file",
          path: "trust_root.json",
          url: `${FIXTURES}/trust_root.json`,
          sha256: "21750b4414a564a384f9bb32f7c66c2b6a1063f4966203be92fdc1ca84100ae5",
        },
      ],
      command: [
        "sh",
        "-c",
        "python /app/check.py proof.json trust_root.json /tmp/result.json && echo tacet-pass > /out/result.txt",
      ],
      workdir: ".",
      env: {
        PROOF_SHA256: "1960bdd4a101b93a3a19aab28ee183aaa3f249433498c9054e756f7615d7b681",
        ROOT_SHA256: "21750b4414a564a384f9bb32f7c66c2b6a1063f4966203be92fdc1ca84100ae5",
        TARGET_ID: "mistralai/Mistral-7B-v0.1",
        FROM_EPOCH: "0",
        TO_EPOCH: "1962",
        MIN_STRENGTH: "2",
        TZ: "UTC",
      },
      outputs: ["result.txt"],
      limits: { seconds: 300, memory_mb: 1024, cpus: 1 },
      expected_exit_code: 0,
      verifier_digest: "sha256:02119efebb69c51cd27855462ab8618d4d6f8cc0ebbc2e6943b41f9ca99efc02",
    });
    assert.equal(
      specHash(spec),
      "0x4264c8d4ed8f60bd28ed060c2566a78326a1ff6d9098bd0fa8fc8e045b70eac9",
    );
  });

  it("names the result of a passing run before anyone runs it", () => {
    assert.equal(createHash("sha256").update(TACET_TEXT).digest("hex"), TACET_SHA256);
    assert.equal(
      tacetDeliverable(tacetSpec(MISTRAL, "arl-crovia-tacet/1")),
      "0xd361a45cc5c5931e19384f867217df13034972d7220e4ec5deae2f76c02ef1f7",
    );
  });

  it("gives another result for another epoch range", () => {
    assert.notEqual(
      tacetDeliverable(tacetSpec({ ...MISTRAL, toEpoch: 1963 })),
      tacetDeliverable(tacetSpec(MISTRAL)),
    );
  });

  it("takes files only from a permanent https or ipfs address", () => {
    for (const proofUrl of ["http://example.com/proof.json", "file:///proof.json", "proof.json"]) {
      assert.throws(() => tacetSpec({ ...MISTRAL, proofUrl }), SpecError, proofUrl);
    }
    assert.throws(() => tacetSpec({ ...MISTRAL, trustRootUrl: "ftp://example.com/r" }), SpecError);
  });
});

// A new release of Crovia's verifier is a new template: another image, another check id, and the
// records made under the earlier template stay what they were.
describe("TACET templates", () => {
  const TEMPLATE_1_IMAGE =
    "ghcr.io/armanalabsai/arl-crovia-tacet@sha256:b48441e2ed29545dc2b23f69c62de1d205f1705aa2a478efb3139d6b6422f8ec";
  const TEMPLATE_2_IMAGE =
    "ghcr.io/armanalabsai/arl-crovia-tacet@sha256:4508eb933b2cd26e323989178fc441f8eff168d952fc8f58c64bd7ec393dd34c";

  it("pins one image for each template, and template 2 is the one used when none is named", () => {
    assert.deepEqual(TACET_TEMPLATES, {
      "arl-crovia-tacet/1": TEMPLATE_1_IMAGE,
      "arl-crovia-tacet/2": TEMPLATE_2_IMAGE,
    });
    assert.equal(TACET_TEMPLATE, "arl-crovia-tacet/2");
    assert.equal(TACET_IMAGE, TEMPLATE_2_IMAGE);
    assert.equal(tacetCheckText(MISTRAL), tacetCheckText(MISTRAL, "arl-crovia-tacet/2"));
    assert.equal(tacetCheckId(MISTRAL), tacetCheckId(MISTRAL, "arl-crovia-tacet/2"));
    assert.deepEqual(tacetSpec(MISTRAL), tacetSpec(MISTRAL, "arl-crovia-tacet/2"));
  });

  it("gives the same proof another check id under template 2 (test vector)", () => {
    const text =
      '{"artifact_id":"1960bdd4a101b93a3a19aab28ee183aaa3f249433498c9054e756f7615d7b681",' +
      '"from_epoch":0,"target_id":"mistralai/Mistral-7B-v0.1","template":"arl-crovia-tacet/2",' +
      '"to_epoch":1962,' +
      '"trust_root_sha256":"21750b4414a564a384f9bb32f7c66c2b6a1063f4966203be92fdc1ca84100ae5"}';
    assert.equal(tacetCheckText(MISTRAL, "arl-crovia-tacet/2"), text);
    assert.equal(
      tacetCheckId(MISTRAL, "arl-crovia-tacet/2"),
      "6b59a3fd835272d2bfb52beccf4e213df689c916bfd8ba49cb4580a459fe0b62",
    );
    assert.notEqual(
      tacetCheckId(MISTRAL, "arl-crovia-tacet/2"),
      tacetCheckId(MISTRAL, "arl-crovia-tacet/1"),
    );
  });

  it("builds template 2's spec from template 1's, with the other image only", () => {
    const one = tacetSpec(MISTRAL, "arl-crovia-tacet/1");
    const two = tacetSpec(MISTRAL, "arl-crovia-tacet/2");
    assert.deepEqual(two, { ...one, container_digest: TEMPLATE_2_IMAGE });
    assert.notEqual(specHash(two), specHash(one));
    assert.notEqual(tacetDeliverable(two), tacetDeliverable(one));
  });

  it("is the spec published for review, for the pilot's proof under template 2", () => {
    const published: unknown = JSON.parse(
      readFileSync(
        new URL(
          "../../../examples/partners/crovia-tacet/pilot/spec-template-2.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const spec = tacetSpec(MISTRAL, "arl-crovia-tacet/2");
    assert.deepEqual(published, spec);
    assert.equal(
      specHash(spec),
      "0x4a0497f7f8658caf9dfd770b56e3282d567c3f1e6531ab71a24e1338c2476b8b",
    );
    assert.equal(
      tacetDeliverable(spec),
      "0x1d700db8f4463a124e9b5f015af93bb92eb112789daec09bfded974d7eb5f3e1",
    );
  });

  it("refuses a template it does not know", () => {
    for (const name of ["arl-crovia-tacet/3", "arl-crovia-tacet", "", "toString", "__proto__"]) {
      assert.throws(() => tacetCheckId(MISTRAL, name as never), SpecError, name);
      assert.throws(() => tacetSpec(MISTRAL, name as never), SpecError, name);
    }
  });
});
