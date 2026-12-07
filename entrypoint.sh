#!/usr/bin/env bash
# Container entrypoint: start Ollama, make sure the local model is
# present, then run the team API server in the foreground.
# The model is normally baked into the image at build time; this pull
# is only a safety net (e.g. BAKE_MODEL=false, or a fresh volume).
set -euo pipefail

MODEL="${OLLAMA_MODEL_LOCAL:-qwen3:8b}"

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
if ollama show "$MODEL" >/dev/null 2>&1; then
  echo "[entrypoint] local model present: $MODEL"
else
  echo "[entrypoint] local model missing, pulling $MODEL (one-time, ~5 GB for qwen3:8b)..."
  ollama pull "$MODEL"
fi

echo "[entrypoint] starting team API server on ${HOST:-0.0.0.0}:${PORT:-7860}..."
exec node /app/src/server.js
