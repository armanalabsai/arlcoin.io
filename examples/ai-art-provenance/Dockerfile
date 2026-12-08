# Reference image for AI art provenance on ARL (examples/ai-art-provenance/README.md).
# It holds the renderer and the model weights, so its digest pins both: a spec that names this
# image by digest names the exact model that made the picture. Validators run it with no network.
FROM python:3.11-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34
RUN pip install --no-cache-dir torch==2.5.1 --index-url https://download.pytorch.org/whl/cpu \
 && pip install --no-cache-dir diffusers==0.31.0 transformers==4.46.3 safetensors==0.4.5 \
      accelerate==1.1.1 pillow==11.0.0 huggingface_hub==0.26.2
# BK-SDM-Small (CreativeML Open RAIL-M), fixed revision; the build fails if a weight file differs.
COPY weights.sha256 /model/weights.sha256
RUN python -c "from huggingface_hub import snapshot_download as s; s('nota-ai/bk-sdm-small', revision='572238db7ed3a10858900803f3fc8cca53e893e0', local_dir='/model', allow_patterns=['*.json','*.txt','*.safetensors','LICENSE*','README.md'], ignore_patterns=['*fp16*','*.ipynb_checkpoints*'])" \
 && rm -rf /model/.cache && cd /model && sha256sum -c weights.sha256
COPY generate.py /app/generate.py
ENV HF_HUB_OFFLINE=1
ENTRYPOINT ["python", "/app/generate.py"]
