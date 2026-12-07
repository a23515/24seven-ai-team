#!/usr/bin/env bash
# Bake the local Ollama model into the Docker image at build time.
# Usage: bake-model.sh <model>  (e.g. bake-model.sh qwen3:8b)
# Starts a throwaway Ollama server, pulls with retries, stops it.
# Exits non-zero if the pull ultimately fails, so a bad build fails
# loudly instead of shipping an image with no model.
set -euo pipefail

MODEL="${1:?usage: bake-model.sh <ollama-model>}"
ATTEMPTS=3

echo "[bake-model] pulling $MODEL into the image..."
ollama serve > /tmp/ollama-build.log 2>&1 &
SERVE_PID=$!
trap 'kill $SERVE_PID 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
curl -fsS http://127.0.0.1:11434/api/tags >/dev/null 2>&1 \
  || { echo "[bake-model] Ollama did not start during build:"; cat /tmp/ollama-build.log; exit 1; }

n=1
until ollama pull "$MODEL"; do
  if [ "$n" -ge "$ATTEMPTS" ]; then
    echo "[bake-model] FAILED to pull $MODEL after $ATTEMPTS attempts."
    exit 1
  fi
  echo "[bake-model] pull attempt $n failed, retrying in 10s..."
  n=$((n + 1))
  sleep 10
done

echo "[bake-model] model baked: $MODEL"
ollama list
kill $SERVE_PID 2>/dev/null || true
trap - EXIT
