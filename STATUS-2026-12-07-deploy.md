# AI Agent Team — Deploy status

Date: 2026-12-07 (EET). Ahmad said "finish the whole project".

## The one big finding: HF Spaces Docker is NOT free any more

The deployment decision was "Hugging Face Spaces free CPU tier, Docker
SDK". Verified against Hugging Face's own docs on 2026-12-07
(huggingface.co/docs/hub — Spaces Overview, read live):

> "Static Spaces are free for everyone. Gradio and Docker Spaces run on
> compute and require a paid plan to create: PRO for personal accounts."

CPU Basic hardware itself (2 vCPU, 16 GB RAM, 50 GB non-persistent
disk) costs $0/hour, but **creating a Docker Space needs PRO at
$9/month**. A free account can only create static Spaces and up to 2
Gradio Spaces on ZeroGPU — and ZeroGPU does not run Docker containers.
So the "free HF Docker host" no longer exists.

**Consequence:** the deployment package was still built in full (the
same image runs on HF if PRO is ever paid), and **Oracle Cloud Always
Free is now the $0 path**: Ampere A1 VM, 4 OCPU / 24 GB RAM / 200 GB
disk / 10 TB egress, free forever inside Always Free limits. It needs
Ahmad's Oracle account — a real card for identity verification only
(temporary $1–2 hold, released; prepaid/virtual cards rejected).

## What was built (all in `team/`, the repo root)

- `Dockerfile` — Node 20-slim + Ollama + team server in one image.
  Bakes `qwen3:8b` at build time (build arg `OLLAMA_MODEL`,
  `BAKE_MODEL=false` skips it). Binds `0.0.0.0:7860`, non-root user
  `app` (UID 1000), `HEALTHCHECK` on `/health`.
- `entrypoint.sh` — starts Ollama, waits for it, pulls the model only
  if missing, then runs the API server in the foreground.
- `scripts/bake-model.sh` — build-time model pull with retries; a
  failed pull fails the build loudly instead of shipping no model.
- `.dockerignore` — keeps `.env`, `node_modules`, runtime state
  (`data/tasks.json`, `data/approvals.json`) and logs out of the image.
- `docker-compose.yml` — Oracle VM path (`docker compose up -d --build`,
  host port 4100, `.env` file, restart unless-stopped).
- `scripts/deploy-space.sh` — pushes the repo to an existing HF Space
  (`HF_TOKEN=... ./scripts/deploy-space.sh <user>/<space>`). Token is
  used only as the git password for that push, never printed or stored.
- `scripts/install-oracle.sh` — one-shot installer to run ON the Oracle
  VM over SSH: installs Docker, clones the repo, writes `.env` (key
  never printed), builds, starts, verifies `/health`.
- `deploy/DEPLOY-HF.md` — HF path, with the PRO requirement stated
  up front and the known limits (sleep, non-persistent disk, 2 vCPU
  model speed).
- `deploy/DEPLOY-ORACLE.md` — Oracle path, step by step: account,
  VM (`VM.Standard.A1.Flex`, Ubuntu 24.04, 4 OCPU/24 GB), security
  list port 4100, install script, verification, known limits (idle
  reclamation, ARM, first-build time).
- `deploy/AHMAD-STEPS.md` — Ahmad's checklist in plain Egyptian
  Arabic: pick Oracle (free) or HF PRO, create the GitHub repo,
  create the Oracle account + VM, then tell Muse to finish.
- `LICENSE` — MIT, Ahmad Hashem (a23515).
- `README.md` — HF Space frontmatter added (`sdk: docker`,
  `app_port: 7860`, `startup_duration_timeout: 1h`) plus a Deployment
  section. The frontmatter is harmless on GitHub.

## Code changes (needed for containers)

- `src/server.js` — listens on `HOST` env (default `127.0.0.1`
  locally; containers set `0.0.0.0`) and gained a `GET /` route that
  returns service status. The old code bound `127.0.0.1` only, which
  a platform proxy cannot reach. No other server logic changed.
- `src/dataDir.js` (new) + `src/queue.js`, `src/approvals.js`,
  `src/agents/ops.js` — **DATA_DIR fix (found during deploy
  verification).** `queue.js` and `approvals.js` hardcoded the state
  path as `../../data` relative to `src/`, which only works in the
  local workspace layout (goal `data/`). Inside the container
  (`/app/src`) that resolves to `/data` at the filesystem root, which
  the non-root app user cannot write — the queue, the gate and the
  ops agent's campaign snapshot would all break. Now `DATA_DIR` wins
  when set (Dockerfile: `/app/data`; `.env.example`: `./data`), with
  the old workspace path as fallback. The paths are resolved **lazily
  per call**, because `server.js` loads `.env` only after imports are
  evaluated — a module-level constant would silently ignore a
  `DATA_DIR` set in `.env` (caught by independent review).
  `ops.js` reads the snapshot from `DATA_DIR` first and falls back to
  the shipped `team/data/campaign-dec-2026.json`, because its old
  path was relative to `src/agents/` (= `team/data/`), not the goal
  `data/` — the goal dir has no snapshot. Verified: a server booted
  with `DATA_DIR` wrote `tasks.json`/`approvals.json` into that
  directory, and `loadCampaignData()` returns the 74-booking snapshot
  with no `DATA_DIR` set.
- `src/queue.js`, `src/approvals.js` — **atomic writes.** State
  writes now go to a temp file and rename into place. Reason: during
  deploy verification a `SIGTERM` mid-write left `tasks.json` as a
  0-byte file (invalid JSON; the server treats it as empty, so the
  7 stage-1 test tasks were lost — test artifacts only, no real user
  data ever existed). Container sleep/restarts kill the process the
  same way, so this had to be fixed before deploying. The goal-level
  state files were reset to a clean `[]` baseline afterwards.
  Known limit: read-modify-write means two concurrent writers can
  still silently drop one update (last rename wins). The temp file
  itself is unique per write, so renames never collide — but the
  list each writer read can go stale. Acceptable for single-user
  stage 1; not a concurrency guarantee.

## Independent review (2026-12-07, after the build)

A fresh-eyes verifier re-checked the package against live sources and
the code. It **confirmed**: the HF PRO finding (fresh fetch of HF's
Spaces Overview), the Oracle Always Free numbers, the Dockerfile,
the atomic writes, and repo readiness (no secrets anywhere). It caught
four things the builder missed, all fixed the same day:

1. `.env` values of `DATA_DIR` were silently ignored (import-order
   bug) — fixed by lazy per-call resolution (see above).
2. `ops.js` snapshot fallback pointed at goal `data/`, which has no
   snapshot — fixed with a `team/data/` fallback (see above).
3. The HF token was embedded in the git remote URL in
   `deploy-space.sh` — now a one-shot credential helper reads it
   from the environment; the remote URL carries no secret.
4. The Oracle doc's install invocation put the Gemini key on the
   command line (shell history) — now a hidden `read -s` prompt; the
   installer also writes `.env` with `grep -v` + `printf` instead of
   `sed` interpolation.
5. Smaller fixes from the same review: entrypoint uses `ollama show`
   to test model presence (no grep/tag guessing), stops Ollama on
   exit via trap, and execs an absolute path; Dockerfile
   `ENTRYPOINT` is absolute and the healthcheck start-period is 600s
   (covers a cold model pull); `.gitignore` / `.dockerignore` now
   exclude `data/*.tmp`; the Oracle doc notes the public-IPv4
   checkbox; `deploy-space.sh` uses the distinctive remote name
   `hf-space`.

The reviewer could not execute the checks (its runtime flagged the
docs' shell commands), so the local boot/test results below are the
builder's own, re-run after every fix.

## Verification done locally (2026-12-07)

- `node --check` on `src/server.js`, `src/dataDir.js`,
  `src/queue.js`, `src/approvals.js`, `src/agents/ops.js`: all pass.
- `bash -n` on `entrypoint.sh`, `scripts/bake-model.sh`,
  `scripts/deploy-space.sh`, `scripts/install-oracle.sh`: all pass.
- README frontmatter parses as valid YAML with `sdk: docker` and
  `app_port: 7860`.
- Dockerfile static check: every `COPY` source exists in the repo;
  `package-lock.json` exists for `npm ci`; a scan found no key-like
  strings (`AIza`, `sk-ant-`, `hf_`, `ghp_`) anywhere in the repo,
  and every `GEMINI_API_KEY=` occurrence is a `<key>` placeholder or
  a `$GEMINI_API_KEY` variable expansion, never a value.
- Server boot (after the HOST + DATA_DIR fixes): `GET /` returns
  service status, `GET /health` returns ok with
  `local_model.reachable: false` (no Ollama here) and
  `strong_model.configured: false` (no key in env), `GET /api/agents`
  lists the 7 agents, and a `POST /api/tasks` with `change_budget`
  parks in `awaiting_approval`. A boot with `DATA_DIR` set wrote
  `tasks.json`/`approvals.json` into that directory, proving the fix.
- **`.env`-file `DATA_DIR` proof (re-run after the lazy-resolution
  fix):** a `.env` containing only `DATA_DIR=/tmp/team-test-data3`
  (no secret) was placed in the repo, the server was booted with no
  exported env vars, a task was created, and `tasks.json` +
  `approvals.json` appeared in `/tmp/team-test-data3/` — the `.env`
  value is now honored. The test `.env` was deleted immediately
  after; no `.env` remains in the repo.
- **Ops snapshot fallback proof:** with no `DATA_DIR` and no `.env`,
  `loadCampaignData()` returns the real snapshot (Cairo 67
  conversations @ EGP 11.98). The first version of this fix had a
  path bug of its own (one `..` short, resolving to `src/data/`);
  it was caught by this same re-run, corrected, and re-verified.
- `npm test` after all code changes: **3 passed, 0 failed,
  3 skipped** (same as the post-Gemini baseline — no regression).
- Stray `*.tmp` files seen after test runs are explained: `POST
  /api/tasks` returns 202 and `runTask` continues in the
  background, so a test's `process.exit()` can cut off a pending
  write — the atomic write still protects `tasks.json` itself, and
  the orphaned tmp is git-ignored. Temp names are now unique per
  write, so concurrent writers cannot collide on one tmp file.

**NOT verified here, and why:**
  - `docker build` — no Docker binary on this machine. Installing it
    was not attempted: the Ollama registry already stalls from here
    (stage-1 evidence), and this machine has ~300 MB free RAM, so a
    5 GB model pull and a local model run cannot succeed here. The
    first real image build happens on HF or on the Oracle VM.
  - Full e2e with a live local model — no Ollama binary here and not
    enough free RAM to load even the 1.5B test model. Re-run on the
    target host where Ollama lives.
  - HF Space creation — needs Ahmad's HF account (+ PRO). Oracle
    account creation — needs Ahmad's card. Neither was attempted.

## What remains — Ahmad's steps

1. **Choose the host:** Oracle Always Free ($0) or HF PRO ($9/mo).
   Oracle is recommended for the $0 goal.
2. **GitHub:** create public repo `a23515/24seven-ai-team` (empty, no
   README/.gitignore) and tell Muse — the push is then one command.
3. **Oracle (if chosen):** create the account (card for verification
   only), launch the A1 VM (Ubuntu 24.04, 4 OCPU/24 GB), save the SSH
   key, open port 4100, share the public IP.
4. **HF (if chosen instead):** create the account, pay PRO, create a
   private Docker Space `ai-team-24seven`, add `GEMINI_API_KEY` as a
   Space secret.
5. **Muse then:** push the code, run the installer/deploy, verify
   `/health` live, and run the first real end-to-end team task
   (leader → media-buyer → ops) with the real Gemini key.

## Elnour bot

Untouched and live. Nothing in the bot repo or its Render service was
modified in this stage.
