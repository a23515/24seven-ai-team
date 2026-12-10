#!/usr/bin/env bash
# Container entrypoint: start Ollama, make sure the local models are
# present, then run the team API server in the foreground.
# Every local model the team uses (see MODELS.md) is checked here, so
# a container restart never silently loses one. The models are normally
# baked into the image at build time; these pulls are only a safety net
# (e.g. BAKE_MODEL=false, or a fresh volume).
set -euo pipefail

# Space-separated list; OLLAMA_MODELS env wins when set.
# NOTE (2026-12-10): qwen3:8b is NOT in this list — it is baked in the
# image and still on disk, but it timed out live (5.9 GB resident, no
# swap on the 8 GB box, with other models resident). The stronger local
# model in use is qwen2.5:3b instead.
MODELS="${OLLAMA_MODELS:-qwen2.5:1.5b qwen2.5-coder:1.5b qwen2.5:3b}"

echo "[entrypoint] starting Ollama..."
ollama serve > /tmp/ollama.log 2>&1 &
OLLAMA_PID=$!
# If we exit before the exec below, stop the Ollama we started.
# (After the exec, the container runtime owns both processes.)
trap 'kill $OLLAMA_PID 2>/dev/null || true' EXIT

echo "[entrypoint] waiting for Ollama on 127.0.0.1:11434..."
for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1 \
  || { echo "[entrypoint] Ollama did not start. Log:"; cat /tmp/ollama.log; exit 1; }

# `ollama show` exits 0 only when the model is present locally —
# no grep, no tag guessing (a tag-less name never matches `ollama list`).
for MODEL in $MODELS; do
  if ollama show "$MODEL" >/dev/null 2>&1; then
    echo "[entrypoint] local model present: $MODEL"
  else
    echo "[entrypoint] local model missing, pulling $MODEL (one-time download)..."
    ollama pull "$MODEL"
  fi
done

echo "[entrypoint] starting team API server on ${HOST:-0.0.0.0}:${PORT:-7860}..."
exec node /app/src/server.js
