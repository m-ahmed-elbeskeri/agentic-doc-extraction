# syntax=docker/dockerfile:1.7
#
# Multi-stage build:
#   web      - builds the React app
#   builder  - resolves the locked Python environment with uv
#   runtime  - slim, non-root image serving the web app + API (or running the CLI)
#
#   docker build -t agentic-extractor .
#   docker run --rm -p 127.0.0.1:8000:8000 -e AGX_INSECURE=1 agentic-extractor
#                    # web app on this machine only; publishing it further needs -e AGX_API_TOKEN=...
#   docker run --rm agentic-extractor extract data/DataExtraction.pdf -s rules

# ----------------------------------------------------------------------------- web
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build -- --outDir /web/dist

# ----------------------------------------------------------------------------- builder
FROM python:3.13-slim AS builder
COPY --from=ghcr.io/astral-sh/uv:0.11.8 /uv /uvx /bin/
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
ARG EXTRAS="--extra server --extra litellm --extra baml --extra tracing"
WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project $EXTRAS
COPY src ./src
COPY --from=web /web/dist ./src/agentic_extractor/server/static
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-editable $EXTRAS

# ----------------------------------------------------------------------------- runtime
FROM python:3.13-slim AS runtime
LABEL org.opencontainers.image.title="agentic-extractor" \
      org.opencontainers.image.description="Multi-agent OCR + VLM extraction of scanned forms into schema-valid JSON"
# OpenCV (used by RapidOCR) needs libGL and glib at runtime.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 curl \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --uid 1000 agx
WORKDIR /app
RUN mkdir -p /app/.cache /app/output /app/evals/reports && chown -R agx:agx /app
# --chown on COPY (not a later `chown -R`, which would duplicate every file into a new layer).
COPY --chown=agx:agx --from=builder /app/.venv /app/.venv
COPY --chown=agx:agx configs ./configs
COPY --chown=agx:agx evals/suite.yaml evals/smoke.yaml evals/heldout.yaml ./evals/
# The kept model answers behind the hand-off profiles (configs/handoff-*.yaml); the crops they
# were asked about are left out (.dockerignore), as in git.
COPY --chown=agx:agx evals/handoff ./evals/handoff
COPY --chown=agx:agx evals/golden ./evals/golden
COPY --chown=agx:agx evals/baselines ./evals/baselines
# The bundled PDFs' OCR results: every platform reads the same text from them.
COPY --chown=agx:agx evals/ocr ./evals/ocr
COPY --chown=agx:agx data ./data
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    AGX_PROJECT_ROOT=/app \
    AGX__OCR__CACHE_DIR=/app/.cache/ocr \
    AGX__VLM__CACHE_DIR=/app/.cache/vlm
USER agx
# Fail the build early if the OCR models or the app cannot be imported.
RUN python -c "import rapidocr_onnxruntime, agentic_extractor.server; print('ok')"
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD curl -fsS http://127.0.0.1:8000/api/health >/dev/null || exit 1
ENTRYPOINT ["agx"]
# Inside the container the server must listen on 0.0.0.0 for the published port to reach it,
# so it refuses to start without AGX_API_TOKEN, unless AGX_INSECURE=1 says the port is
# published on the host's loopback only (-p 127.0.0.1:8000:8000, as docker-compose.yml and
# `make docker-run` do).
CMD ["serve", "--host", "0.0.0.0", "--port", "8000"]
