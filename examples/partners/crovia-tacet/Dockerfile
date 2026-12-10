# The Crovia pilot check with its verifier inside, so a job pins one image digest.
# Base: python:3.12-slim, pinned by digest. Wheels: requirements.lock, pinned by hash.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016
COPY requirements.lock /app/requirements.lock
RUN pip install --disable-pip-version-check --no-cache-dir --no-input --require-hashes \
      --only-binary=:all: --target /app/deps -r /app/requirements.lock
COPY check.py /app/check.py
ENV PYTHONPATH=/app/deps PYTHONDONTWRITEBYTECODE=1
USER 65534:65534
WORKDIR /work
