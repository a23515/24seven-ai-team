---
# HF Spaces config: Hugging Face reads this block when this repo is
# pushed to a Space (sdk: docker, port 7860). GitHub ignores it.
title: 24Seven AI Team
emoji: 🤖
colorFrom: blue
colorTo: green
sdk: docker
pinned: false
app_port: 7860
startup_duration_timeout: 1h
---

# AI Team — 24Seven Limousine & Elnour Home

A real company of AI agents, not labels on an assistant. Each agent is a
persistent worker with its own instructions file, its own memory file, and its
own tool permissions. Agents request work from each other through a shared
task queue; the leader agent routes tasks and enforces the approval gate.

## Architecture (HYBRID — Ahmad's decision, 2026-12-07)

| Agent | Model | Why |
|---|---|---|
| leader (المنسّق العام) | strong (Gemini free tier) | Routing, judgement and approval decisions need the strongest reasoning. |
| ops-bookings | local (Ollama) | Structured sheet reads, arithmetic and reporting — routine and well-defined. |
| customer-service | local (Ollama) | Reply drafting from templates and knowledge — routine. |
| media-buyer | strong (Gemini free tier) | Ads analysis and budget judgement — the hard reasoning. |
| content | local (Ollama) | Post/reel ideas and captions — routine creative drafting. |
| design | local (Ollama) | Design briefs and specs are structured; image work uses tools, not the model. |
| elnour-home | strong (Gemini free tier) | Customer replies, price reasoning, learning from Ahmad's replies — the live Messenger bot is its hands. |

- Orchestration: **LangGraph** (`StateGraph`: intake → route → agent → gate).
- Local models: **Ollama** (Qwen / Llama) — no per-token billing.
- Strong model: **Gemini API (Google AI Studio free tier)** — only leader, media-buyer and elnour-home. Free key, no credit card; model `gemini-3.5-flash-lite`. (Replaced the paid Anthropic/Muse API on 2026-12-07 by Ahmad's decision.)
- API: one Express server (`src/server.js`) exposing `/api/tasks`,
  `/api/approvals`, `/api/agents`.
- State: JSON files under `data/` (`tasks.json`, `approvals.json`).
  Redis is a later option, not a stage-1 requirement.

## Approval gate (non-negotiable)

NOTHING is published, sent or booked without Ahmad's explicit approval.
Any task whose action is `publish`, `send`, `book` or `change_budget`
(or any agent result that requests one) is parked in
`awaiting_approval` and appears in `GET /api/approvals` until Ahmad
approves or rejects it at `POST /api/approvals/:id/approve|reject`.

Standing rules baked into every agent: never invent a price; never guess
(flag it instead); Elnour designs use real photos with the logo; Ahmad
sees the actual design image before anything is published; limousine
budgets move only in +25% steps while cost/conversation stays under
EGP 20, and only with Ahmad's explicit word.

## Quickstart

```bash
cp .env.example .env        # fill in keys; never commit .env
npm install
ollama pull qwen3:8b       # workhorse local model (use qwen2.5:1.5b on small test machines)
ollama serve                # in another terminal, if no systemd service
npm start                   # API on http://127.0.0.1:4100
npm test                    # end-to-end test (needs Ollama + Gemini key)
```

## API

- `GET /health` — ok + which models are configured.
- `GET /api/agents` — the 7 agents, their model and permission limits.
- `POST /api/tasks` — `{ title, body, action?, requestedBy? }` → 202 + task.
  `action` is one of `ask` (default), `publish`, `send`, `book`,
  `change_budget`. Gated actions never execute — they wait for approval.
- `GET /api/tasks` / `GET /api/tasks/:id`
- `GET /api/approvals` — pending approvals.
- `POST /api/approvals/:id/approve` / `.../reject` — `{ decidedBy }`.

## Deployment

One Docker image holds the Node API server and Ollama together.
See `deploy/` for the full guides.

- **Hugging Face Spaces (Docker SDK)** — `deploy/DEPLOY-HF.md`.
  Hardware is free (CPU Basic: 2 vCPU, 16 GB), but **creating a
  Docker Space now requires PRO ($9/month)** — HF changed the rule.
  Set `GEMINI_API_KEY` as a Space secret, never in a file.
- **Oracle Always Free (the $0 path)** — `deploy/DEPLOY-ORACLE.md`.
  Ampere A1 VM: 4 OCPU, 24 GB RAM, 200 GB disk, free forever.
  Needs Ahmad's Oracle account (card for verification only) and the
  VM's SSH key. Same image, started with `docker compose`.
- **Local test:** `docker build -t ai-team .` then
  `docker run -p 7860:7860 -e GEMINI_API_KEY=<key> ai-team`.
  Build arg `OLLAMA_MODEL` picks the baked model (default
  `qwen3:8b`); `BAKE_MODEL=false` skips the bake and the entrypoint
  pulls the model on first start instead.
- The server binds `HOST` (default `127.0.0.1`, containers set
  `0.0.0.0`) on `PORT` (default `4100`, Spaces use `7860`).
- **State is not durable on Spaces:** `data/tasks.json` and
  `data/approvals.json` reset when the container restarts. On Oracle
  they survive reboots (VM disk). Persistent storage is a later step.

## Repo

Proposed GitHub repo (NOT created yet — needs Ahmad's GitHub sign-in):
`a23515/24seven-ai-team`. This scaffold lives in the goal workspace until
the repo exists. Do NOT push anything to the `elnour-home-chatbot` repo;
the live Elnour bot is untouched by this project.

## Stage 1 scope

Leader + ops-bookings + media-buyer working end-to-end locally.
The other four agents have instructions, memory and permissions, and run
through the generic runner — their live tool wiring (Facebook, inbox,
sheet writes) is stage 2. Hosting: see `deploy/` — Oracle Always Free
is the free path; HF Spaces needs PRO.
