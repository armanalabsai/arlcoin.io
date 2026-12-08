# ARL NFT collection audit: the standard library only, no network at run time.
FROM python:3.11-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34
COPY audit.py /app/audit.py
USER 65534:65534
CMD ["python", "/app/audit.py"]
