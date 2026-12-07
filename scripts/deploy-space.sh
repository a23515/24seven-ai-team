#!/usr/bin/env bash
# Push this repo to a Hugging Face Space (Docker SDK) so HF rebuilds it.
# The Space MUST already exist (created on huggingface.co with SDK Docker)
# and the account MUST be PRO, or HF refuses to create a Docker Space.
# Usage:
#   HF_TOKEN=<your HF write token> ./scripts/deploy-space.sh <hf-user>/<space-name>
# Example:
#   HF_TOKEN=hf_xxx ./scripts/deploy-space.sh a23515/ai-team-24seven
# The token is passed to git through a one-shot credential helper that
# reads it from the environment. It never appears in a command line
# (visible in `ps`), never in the remote URL, and never in .git/config.
set -euo pipefail

SPACE="${1:?usage: HF_TOKEN=... ./scripts/deploy-space.sh <hf-user>/<space-name>}"
: "${HF_TOKEN:?set HF_TOKEN to a Hugging Face token with write access}"

if ! git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "Run this from inside the ai-team repo."
  exit 1
fi

BRANCH="$(git branch --show-current)"
[ -n "$BRANCH" ] || { echo "Detached HEAD: check out a branch first."; exit 1; }

echo "Deploying branch '$BRANCH' to HF Space '$SPACE'..."
echo "This triggers an HF rebuild (several minutes for the first build)."

# Distinctive remote name so an existing remote is not clobbered.
git remote remove hf-space 2>/dev/null || true
git remote add hf-space "https://huggingface.co/spaces/${SPACE}.git"
git -c credential.helper='!f() { echo username=x; echo password="$HF_TOKEN"; }; f' \
  push hf-space "${BRANCH}:main"

echo "Pushed. Watch the build on https://huggingface.co/spaces/${SPACE}"
echo "When it is Running, check https://<space-subdomain>.hf.space/health"
