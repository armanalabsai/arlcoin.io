"""Renders a picture on CPU and, with --claimed, checks that a claimed picture is that render.

The same image (model and code), prompt, seed, steps, guidance and size give the same picture.
On one machine the PNG bytes are identical from run to run (one thread, deterministic kernels).
Across CPU models the last bits of a few pixels can differ, because vector units round float
sums differently, so the check compares pixels: the claimed picture matches when its PSNR
against the re-render is at least --min-psnr dB. A rounding difference stays far above the
default 35 dB; another seed, prompt or model, or a visible edit, falls far below it.

With --claimed the job writes /out/verdict.json with only stable fields (the claimed picture's
SHA-256, its size and whether it matched), so every validator computes the same result hash, and
exits 0 on a match and 1 otherwise.
"""

import argparse
import hashlib
import json
import math
import os

import numpy as np
import torch
from diffusers import StableDiffusionPipeline
from PIL import Image

p = argparse.ArgumentParser()
p.add_argument("--prompt", required=True)
p.add_argument("--seed", type=int, required=True)
p.add_argument("--steps", type=int, default=25)
p.add_argument("--guidance", type=float, default=7.5)
p.add_argument("--size", type=int, default=512)
p.add_argument("--model", default="/model")
p.add_argument("--out", default="/out/image.png")
p.add_argument("--claimed", help="path of the picture to check (for example /work/claimed.png)")
p.add_argument("--min-psnr", type=float, default=35.0)
a = p.parse_args()

torch.set_num_threads(1)
torch.use_deterministic_algorithms(True)
pipe = StableDiffusionPipeline.from_pretrained(a.model, torch_dtype=torch.float32, local_files_only=True)
pipe.set_progress_bar_config(disable=True)
image = pipe(
    a.prompt,
    num_inference_steps=a.steps,
    guidance_scale=a.guidance,
    height=a.size,
    width=a.size,
    generator=torch.Generator("cpu").manual_seed(a.seed),
).images[0]

if a.claimed is None:
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    image.save(a.out, format="PNG", optimize=False)
    with open(a.out, "rb") as f:
        print(hashlib.sha256(f.read()).hexdigest())
    raise SystemExit(0)

with open(a.claimed, "rb") as f:
    claimed_sha = hashlib.sha256(f.read()).hexdigest()
claimed = Image.open(a.claimed).convert("RGB")
ours = np.asarray(image.convert("RGB"), dtype=np.float64)
match = claimed.size == image.size
psnr = 0.0
if match:
    mse = float(np.mean((np.asarray(claimed, dtype=np.float64) - ours) ** 2))
    psnr = math.inf if mse == 0 else 10 * math.log10(255.0**2 / mse)
    match = psnr >= a.min_psnr
os.makedirs("/out", exist_ok=True)
with open("/out/verdict.json", "w", encoding="utf-8") as f:
    json.dump({"claimed_sha256": claimed_sha, "size": list(claimed.size), "match": match}, f, sort_keys=True)
print(f"claimed {claimed_sha} psnr {psnr:.2f} dB match {match}")
raise SystemExit(0 if match else 1)
