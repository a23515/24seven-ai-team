#!/usr/bin/env bash
# Oracle Always Free VM — one-shot installer. RUN THIS ON THE VM,
# over SSH, after creating the instance (see deploy/DEPLOY-ORACLE.md).
# It installs Docker, clones the repo, builds the image and starts the
# team API. Idempotent: safe to re-run after a reboot or a pull.
#
# Usage on the VM:
#   REPO_URL=https://github.com/a23515/24seven-ai-team.git \
#   GEMINI_API_KEY=<your key> \
#   bash install-oracle.sh
# The key is written only into ~/ai-team/.env (never printed, never
# committed) and passed to the container as an environment variable.
set -euo pipefail

REPO_URL="${REPO_URL:?set REPO_URL to the GitHub repo URL}"
: "${GEMINI_API_KEY:?set GEMINI_API_KEY to the free Gemini key}"
APP_DIR="${APP_DIR:-$HOME/ai-team}"

echo "[1/5] Installing Docker (if missing)..."
if ! command -v docker >/dev/null 2>&1; then
  sudo apt-get update -qq
  sudo apt-get install -y -qq docker.io docker-compose-plugin
  sudo usermod -aG docker "$USER"
  echo "Docker installed. Log out and back in once for group rights,"
  echo "then re-run this script (it will skip this step)."
  exit 0
fi

echo "[2/5] Getting the code..."
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only
else
  git clone "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"

echo "[3/5] Writing .env (key never printed)..."
# .env is git-ignored. Existing non-secret lines are kept.
touch .env
# Remove any old key line without sed interpolation (a key could
# contain characters sed would interpret), then append the new one.
grep -v '^GEMINI_API_KEY=' .env > .env.tmp && mv .env.tmp .env
printf 'GEMINI_API_KEY=%s\n' "$GEMINI_API_KEY" >> .env
grep -q '^OLLAMA_MODEL_LOCAL=' .env || printf 'OLLAMA_MODEL_LOCAL=qwen3:8b\n' >> .env

echo "[4/5] Building the image (first build downloads ~5 GB model)..."
docker compose up -d --build

echo "[5/5] Waiting for the API..."
for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:4100/health >/dev/null 2>&1; then
    break
  fi
  sleep 5
done
curl -fsS http://127.0.0.1:4100/health || { echo "API did not come up."; docker compose logs --tail 50; exit 1; }

echo "Done. API is live on this VM at http://127.0.0.1:4100"
echo "Open port 4100 in the OCI security list to reach it from outside."
