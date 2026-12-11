# AI Team — 24Seven Limousine & Elnour Home
# Single container: Node 20 API server + Ollama (local open models).
# Runs on Hugging Face Spaces (Docker SDK, needs PRO to create the Space)
# and identically on an Oracle Always Free VM (the free path).
#
# Build:  docker build -t ai-team .
#         docker build --build-arg OLLAMA_MODEL=qwen2.5:3b -t ai-team-small .
# Run:    docker run -p 7860:7860 -e GEMINI_API_KEY=<key> ai-team
#
# The local model is BAKED into the image at build time (see
# scripts/bake-model.sh) so a Space that wakes from sleep does NOT have
# to re-download ~5 GB. If the bake is skipped (BAKE_MODEL=false) or the
# model is missing at runtime, entrypoint.sh pulls it on startup.

FROM node:20-slim

# Build-time choice of the local workhorse model.
# qwen2.5:3b (1.9 GB) is the default workhorse; qwen3:8b (5.2 GB) was
# the earlier recommendation but timed out live on the 8 GB VPS
# (5.9 GB resident, no swap) — it stays out of the bake list.
# Set at build time only.
ARG OLLAMA_MODEL=qwen2.5:3b
ARG BAKE_MODEL=true

# Runtime defaults. HF Spaces routes to port 7860; the server must bind
# 0.0.0.0 so the platform proxy can reach it. Secrets (GEMINI_API_KEY)
# are NEVER baked in — set them in the Space settings or the VM .env.
ENV PORT=7860 \
    HOST=0.0.0.0 \
    OLLAMA_HOST=http://127.0.0.1:11434 \
    OLLAMA_MODEL_LOCAL=${OLLAMA_MODEL} \
    OLLAMA_NUM_CTX=4096 \
    OLLAMA_KEEP_ALIVE=10m \
    DATA_DIR=/app/data \
    NODE_ENV=production

# curl: needed by the Ollama installer, the entrypoint wait loop and
# the container HEALTHCHECK. ca-certificates: TLS to the Gemini API.
# zstd: required by the Ollama install (model blob handling) — the
# build failed without it on the Contabo server (fixed on server,
# committed here 2026-12-10).
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates zstd \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL https://ollama.com/install.sh | sh \
    && ollama --version

# Run as a non-root user (UID 1000), as Hugging Face Spaces expects.
# Fallback: node:20-slim already has a UID-1000 user, so a plain
# `useradd -u 1000` fails on some bases — fall back to any free UID
# (fixed on the Contabo server, committed here 2026-12-10).
RUN useradd -m -u 1000 app 2>/dev/null || useradd -m app
WORKDIR /app
RUN chown app:app /app

# Install Node dependencies first (better layer caching).
COPY --chown=app:app package.json package-lock.json ./
USER app
RUN npm ci --omit=dev

# Application code. data/campaign-dec-2026.json is the real data file
# the ops agent reads; tasks.json / approvals.json are runtime state
# and are excluded by .dockerignore.
COPY --chown=app:app src ./src
COPY --chown=app:app agents ./agents
# Skills (team/skills/): reusable work-method files loaded into agent
# prompts by src/skills.js when a task references them.
COPY --chown=app:app skills ./skills
COPY --chown=app:app data/campaign-dec-2026.json ./data/campaign-dec-2026.json
COPY --chown=app:app .env.example ./

# Bake the local models into the image so cold starts are fast.
# The script starts a throwaway Ollama server, pulls the model with
# retries, then stops the server. Skipped when BAKE_MODEL=false.
# All three models the team uses (MODELS.md) are baked: the 1.5b
# default, the 1.5b coder, and the 3b reasoning model.
# (qwen3:8b is deliberately NOT baked: it timed out live on the 8 GB
# VPS — 5.9 GB resident with no swap.)
COPY --chown=app:app scripts/bake-model.sh ./scripts/bake-model.sh
COPY --chown=app:app entrypoint.sh ./entrypoint.sh
RUN chmod +x ./scripts/bake-model.sh ./entrypoint.sh \
    && if [ "$BAKE_MODEL" = "true" ]; then \
         for m in qwen2.5:1.5b qwen2.5-coder:1.5b qwen2.5:3b; do ./scripts/bake-model.sh "$m"; done; \
       fi

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=10s --start-period=600s --retries=3 \
    CMD curl -fsS http://127.0.0.1:7860/health || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
