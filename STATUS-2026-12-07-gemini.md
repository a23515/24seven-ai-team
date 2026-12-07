# AI Agent Team — Gemini rewire status

Date: 2026-12-07 (EET). Supersedes the Anthropic decision in
`STATUS-2026-12-07-stage1.md` (that file is left as a dated record).

## Decision (Ahmad, 2026-12-07)

Strong agents (leader, media-buyer, elnour-home) run on the **free
Gemini tier (Google AI Studio)** instead of the paid Anthropic API.
No Anthropic key is needed anywhere in this project any more, and
no money is spent on the strong model.

## What changed

- `team/src/models/strong.js` — **rewritten.** Now calls the Gemini
  API through its OpenAI-compatible endpoint
  `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions`
  (same `fetch` + chat-messages shape as before, so no new dependency).
  Env vars: `GEMINI_API_KEY` (required, never logged), `GEMINI_MODEL`
  (default `gemini-3.5-flash-lite`). Same exported functions
  (`chatStrong`, `strongConfigured`, `strongModelName`), so the leader,
  media-buyer and generic agent runner needed no changes.
  The file still deliberately NEVER reads `MUSE_API_KEY` — that is the
  Elnour bot's own API secret, not a model key.
- `team/.env.example` — `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL`
  replaced by `GEMINI_API_KEY` / `GEMINI_MODEL=gemini-3.5-flash-lite`,
  with a note that the key is free from Google AI Studio.
- `team/README.md` — model table and quickstart now say "Gemini free
  tier" instead of "Muse API".
- `team/test/e2e.js` — skip message for the media-buyer test now
  says "no Gemini API key in this environment".
- `team/src/agents/base.js` — one comment updated ("strong Gemini API").
- **Untouched:** approval gate, task queue, all 7 agents'
  `instructions.md` / `memory.md` / `permissions.json`, local Ollama
  routine agents, server, data files. No Anthropic reference remains
  in code/config/docs except the history notes in `strong.js`,
  `.env.example` and this file explaining the replacement.

## Test evidence

Run: `OLLAMA_MODEL_LOCAL=qwen2.5:1.5b node test/e2e.js`, 2026-12-07 ~14:05 EET.
**Result: 3 passed, 0 failed, 3 skipped.**

- **PASS 0** — routing + request parsing + gate rules.
- **SKIP 1** — ops agent (local model): Ollama not reachable on this
  machine at test time (no `ollama` binary on PATH; `~/.ollama/models`
  still has the stage-1 model blobs). The local-model code is
  unchanged by this rewire, so no regression is expected — re-run on
  the target server where Ollama will live.
- **SKIP 2** — media-buyer analysis (strong model): no Gemini API key
  in this environment. The skip now correctly targets Gemini.
- **PASS 3** — approval gate parks budget change (no execution).
- **SKIP 4** — multi-step task (ops + media-buyer): needs both models.
- **PASS 5** — HTTP smoke test (health, create, fetch, approvals).

### Dummy-key wiring check (no real key, no money)

`GEMINI_API_KEY=dummy-key-for-wiring-check` → `chatStrong` reached
`generativelanguage.googleapis.com` and Google answered
**HTTP 400: "Please pass a valid API key"** — the endpoint URL,
Bearer auth header and request shape are correct; only the key is
fake. `strongConfigured()` is false with no key, true with a key.
Bonus vs stage 1: unlike `api.anthropic.com` (unreachable from this
machine), the Gemini endpoint **is reachable from here**.

## What remains (blocked / next)

1. **Real Gemini key** — Ahmad gets a free key from Google AI Studio
   (aistudio.google.com, no credit card) and provides it through the
   secure flow, never in chat. Until then, strong agents fail with a
   clear "not configured" error instead of silently.
2. **Live test with the real key** — re-run `npm test`: scenarios 2
   (media-buyer) and 4 (multi-step) should then PASS with real
   Gemini answers (expect Cairo 11.98 / 74 bookings in the results).
   Also re-run scenario 1 where Ollama is available.
3. **Free-server deploy** — still pending: Oracle Always Free or
   Hugging Face Spaces (Ahmad's 4 GB PC cannot run the models).
   Verify `generativelanguage.googleapis.com` is reachable from the
   chosen server, then deploy leader + API + Ollama there.
4. **GitHub repo** `a23515/24seven-ai-team` — still not created
   (needs Ahmad's GitHub sign-in).
5. **Elnour bot: untouched and live** (no bot file was modified).

## Free-tier caveats (for the record)

- Gemini free-tier quotas are per-model daily caps and Google has cut
  them without notice before (Dec 2025); if the free tier ever blocks,
  set `GEMINI_MODEL` to another Flash-class model or revisit.
- On the free tier Google's terms say prompts may be used to improve
  its models — acceptable for the team's business data as decided;
  revisit if sensitive data ever flows through it.

## Correction 2026-12-07 14:10 EET — default model changed
`gemini-2.5-flash` is retired for NEW API keys: Google returns 404
"no longer available to new users" and recommends `gemini-3.5-flash-lite`.
Ahmad's key was created 2026-12-07, so the default is now
`gemini-3.5-flash-lite` (verified live via the custom.gemini connector:
real media-buyer answer in Arabic, 378 tokens). The
OpenAI-compatible endpoint also needs an Authorization Bearer header,
not X-Goog-Api-Key — the team server already sends Bearer, so its
request shape is correct; only the model name changed.
