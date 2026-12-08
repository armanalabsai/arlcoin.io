"""Renders one picture deterministically on CPU.

The same image (model and code), prompt, seed, steps, guidance and size give the same PNG bytes,
so validators can re-render a picture and confirm where it came from. One thread and
deterministic kernels remove the run-to-run differences of parallel float sums; the generic
ATen kernels, MKL's compatible code path and no oneDNN remove the differences between CPU models
(AVX2 or AVX-512 kernels round differently).
"""

import argparse
import hashlib
import os

# Read when torch and MKL load, so set before the import.
os.environ["ATEN_CPU_CAPABILITY"] = "default"
os.environ["MKL_CBWR"] = "COMPATIBLE"
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"

import torch  # noqa: E402
from diffusers import StableDiffusionPipeline  # noqa: E402

p = argparse.ArgumentParser()
p.add_argument("--prompt", required=True)
p.add_argument("--seed", type=int, required=True)
p.add_argument("--steps", type=int, default=25)
p.add_argument("--guidance", type=float, default=7.5)
p.add_argument("--size", type=int, default=512)
p.add_argument("--model", default="/model")
p.add_argument("--out", default="/out/image.png")
a = p.parse_args()

torch.set_num_threads(1)
torch.use_deterministic_algorithms(True)
torch.backends.mkldnn.enabled = False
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
os.makedirs(os.path.dirname(a.out), exist_ok=True)
image.save(a.out, format="PNG", optimize=False)
with open(a.out, "rb") as f:
    print(hashlib.sha256(f.read()).hexdigest())
