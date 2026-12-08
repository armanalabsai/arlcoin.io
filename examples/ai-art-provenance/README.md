# AI art provenance

Prove where an AI picture came from. The creator publishes the model, the prompt and the seed;
ARL validators render the picture again in an isolated container and sign whether the bytes
match. A match shows that this exact model, with these settings, produced this exact picture.
Anyone can repeat the check later.

It runs on the existing re-execution tier ([`arl-reexec/1`](../../docs/reexecution-spec.md)):
nothing new on-chain, the same queue and the same validators.

## Why it is reproducible

Image models are usually run on GPUs, where parallel float sums change from run to run. This
renderer runs on CPU with one thread, PyTorch's deterministic kernels and the generic (not
AVX2 or AVX-512) code paths of PyTorch and MKL, so the same inputs give the same PNG bytes on
different CPU models. Tested on 2026-12-08: the reference picture below came out byte-identical in
repeated runs with no network and with different CPU limits. The
[image workflow](../../.github/workflows/artproof-image.yml) renders it again on a GitHub runner
(different hardware) and publishes the image only if the hash still matches.

## What is pinned

| Part     | How                                                                                     |
| -------- | --------------------------------------------------------------------------------------- |
| Model    | [BK-SDM-Small](https://huggingface.co/nota-ai/bk-sdm-small) at a fixed revision, inside the image; the build checks each weight file's SHA-256 ([`weights.sha256`](weights.sha256)) |
| Code     | [`generate.py`](generate.py) and pinned library versions, inside the image              |
| Image    | `ghcr.io/armanalabsai/arl-artproof@sha256:…`: the digest names model and code together  |
| Settings | prompt, seed, steps, guidance and size are the job's command line                       |
| Output   | `/out/image.png`; its SHA-256 is part of the result hash validators recompute          |

BK-SDM-Small is a compressed Stable Diffusion model under the CreativeML Open RAIL-M license,
which allows commercial use and carries its use restrictions with it. A 512 x 512 picture with
25 steps takes about 16 minutes on one CPU core.

## Reference picture

```
prompt   a lighthouse on a cliff at sunrise, oil painting
seed     42 (25 steps, guidance 7.5, 512 x 512)
sha256   71444f587fe56d726a5fa951eef301329e892564153b9b655873636872348355
```

## Check a picture

1. Write a spec: the image digest, the renderer's command line with your prompt and seed,
   `outputs: ["image.png"]`.
2. Run it once: `arl-verifier run spec.json` prints the result hash (the deliverable) and the
   PNG's SHA-256.
3. Send the spec and the deliverable to the verification queue (`arlcoin.io/verify`, the MCP
   server or the HTTP API). Validators re-render and sign approve or reject.

To use another model, build an image the same way (renderer plus weights, no network at run
time) and name it by digest in the spec.

## Limits

- Only pictures made with a published model and this kind of deterministic CPU renderer can be
  proven. A picture made on a GPU or by a closed service cannot be re-rendered byte for byte.
- The proof shows the picture came from the model and settings; it says nothing about who typed
  the prompt first. Registering the spec on-chain early gives the time.
