# AI art provenance

Prove where an AI picture came from. The creator publishes the model, the prompt and the seed;
ARL validators render the picture again in an isolated container and sign whether the bytes
match. A match shows that this exact model, with these settings, produced this exact picture.
Anyone can repeat the check later.

It runs on the existing re-execution tier ([`arl-reexec/1`](../../docs/reexecution-spec.md)):
nothing new on-chain, the same queue and the same validators.

## Why it is reproducible

Image models are usually run on GPUs, where parallel float sums change from run to run. This
renderer runs on CPU with one thread and PyTorch's deterministic kernels. On one machine the same
inputs give the same PNG bytes: tested on 2026-12-08, byte-identical in repeated runs with no
network, with 1, 2 and 4 CPUs and in the validators' sandbox.

Different CPU models can still round the last bits of a few pixels differently (the first
re-render on a GitHub runner did not match byte for byte). So the check compares pixels, not
bytes: the claimed picture matches when its PSNR against the re-render is at least 35 dB.
Rounding stays far above that line; another seed, prompt or model, or a visible edit, falls far
below it. The job's result holds only stable fields (the claimed picture's SHA-256, its size and
whether it matched), so every validator computes the same result hash. The
[image workflow](../../.github/workflows/artproof-image.yml) checks the reference picture on a
GitHub runner (it must match, and seed 43 must not) before it publishes the image.

## What is pinned

| Part     | How                                                                                     |
| -------- | --------------------------------------------------------------------------------------- |
| Model    | [BK-SDM-Small](https://huggingface.co/nota-ai/bk-sdm-small) at a fixed revision, inside the image; the build checks each weight file's SHA-256 ([`weights.sha256`](weights.sha256)) |
| Code     | [`generate.py`](generate.py) and every library by hash ([`requirements.lock`](requirements.lock)), inside the image |
| Image    | `ghcr.io/armanalabsai/arl-artproof@sha256:…`: the digest names model and code together  |
| Settings | prompt, seed, steps, guidance and size are the job's command line                       |
| Claim    | the picture to check, a `file` input pinned by SHA-256                                  |
| Output   | `/out/verdict.json` (claimed SHA-256, size, match); exit code 0 only on a match         |

BK-SDM-Small is a compressed Stable Diffusion model under the CreativeML Open RAIL-M license,
which allows commercial use and carries its use restrictions with it. A 512 x 512 picture with
25 steps takes about 5 minutes on one CPU core.

## Reference picture

[`reference.png`](reference.png):

```
prompt   a lighthouse on a cliff at sunrise, oil painting
seed     42 (25 steps, guidance 7.5, 512 x 512)
sha256   3b696ad56188c76d7c3b6a9ae4a6d2f95d447f3f722d1f6e4088343085f21d2a
```

## Check a picture

1. Put the picture somewhere public (https or ipfs) and write a spec: the image digest, the
   picture as a `file` input with its SHA-256 (`path: "claimed.png"`), the command
   `python /app/generate.py --prompt "…" --seed N --claimed /work/claimed.png`,
   `outputs: ["verdict.json"]` and `expected_exit_code: 0`.
2. Run it once: `arl-verifier run spec.json` prints the result hash (the deliverable).
3. Send the spec and the deliverable to the verification queue (`arlcoin.io/verify`, the MCP
   server or the HTTP API). Validators re-render and sign approve or reject.

To use another model, build an image the same way (renderer plus weights, no network at run
time) and name it by digest in the spec.

## Limits

- Only pictures made with a published model and this kind of deterministic CPU renderer can be
  proven. A picture made on a GPU or by a closed service cannot be re-rendered byte for byte.
- The proof shows the picture came from the model and settings; it says nothing about who typed
  the prompt first. Registering the spec on-chain early gives the time.
