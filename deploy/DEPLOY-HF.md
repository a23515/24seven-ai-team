# Deploy to Hugging Face Spaces (Docker SDK)

> **Read this first — the free path changed.** Hugging Face's own docs
> (verified 2026-12-07) say: *"Static Spaces are free for everyone.
> Gradio and Docker Spaces run on compute and require a paid plan to
> create: PRO for personal accounts."* The CPU Basic hardware itself
> (2 vCPU, 16 GB RAM, 50 GB non-persistent disk) costs $0/hour, but
> **creating a Docker Space needs PRO — $9/month**. A free account can
> only create static Spaces and up to 2 Gradio Spaces on ZeroGPU, and
> ZeroGPU does not run Docker containers. So this path costs $9/month.
> **If the goal is $0, use the Oracle path instead:
> [DEPLOY-ORACLE.md](DEPLOY-ORACLE.md).** This file stays because the
> same image works here if PRO is ever paid.

## What this repo already does for Spaces

- `README.md` carries the required frontmatter (`sdk: docker`,
  `app_port: 7860`, `startup_duration_timeout: 1h`).
- `Dockerfile` is at the repo root, listens on `0.0.0.0:7860`, bakes
  the local model in, and serves `GET /health`.
- `GEMINI_API_KEY` is never in the repo. It is set as a Space secret
  (see below) and reaches the container as an environment variable.

## Steps (Ahmad)

1. Create a free Hugging Face account at huggingface.co (email +
   password, verify the email). No card is needed for the account.
2. Upgrade the account to PRO ($9/month) — this is the step that
   unlocks Docker Spaces. Skip this only if you choose Oracle instead.
3. Create a new Space: huggingface.co/new-space, name `ai-team-24seven`,
   SDK **Docker**, visibility **Private** (the API has no auth of its
   own; keep it private). Leave hardware on CPU Basic (free).
4. In the Space, go to **Settings → Variables and secrets** and add a
   **secret** named `GEMINI_API_KEY` with the free Gemini key from
   Google AI Studio. Never put the key in a file or in chat.
5. Push this repo to the Space (from your computer, or ask Muse):
   `HF_TOKEN=<HF write token> ./scripts/deploy-space.sh <your-hf-user>/ai-team-24seven`
   Get the token at huggingface.co/settings/tokens (write access).
   Every push rebuilds and restarts the Space automatically.
6. Wait for the build (first build takes several minutes — the image
   carries a ~5 GB model). The Space page shows the build log.
7. Verify: open `https://<your-space>.hf.space/health` — it must
   return `{"ok": true, ...}` with `local_model.reachable: true` and
   `strong_model.configured: true`.

## Known limits on Spaces

- **Sleep:** on free hardware the Space sleeps after a period without
  use; the next request takes about a minute to wake it. This is
  acceptable for async agent work, not for instant replies.
- **Disk is not persistent:** `data/tasks.json` and `data/approvals.json`
  reset when the container restarts. Task history and pending approvals
  do not survive a rebuild or a long sleep. Persistent storage is a
  later upgrade, not a stage-1 requirement.
- **Outbound network:** only ports 80, 443 and 8080. The Gemini API
  uses 443, so it works.
- **One container:** no docker-compose on Spaces. Ollama and the Node
  server run in the same image by design.
- **Local model speed:** Qwen3 8B on 2 vCPU answers at a few tokens
  per second. Routine agent replies take tens of seconds. If that is
  too slow, rebuild with `--build-arg OLLAMA_MODEL=qwen2.5:3b`.
