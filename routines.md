# AI Team — Daily Routines (scheduled jobs)

Approved by Ahmad 2026-12-10. Four recurring routines, each run by a Muse
scheduled job (cron) that triggers the team's routine on the Contabo server
and presents a draft/report to Ahmad. Nothing here executes anything on its
own — publish / send / book / change_budget always stay gated by Ahmad.

## Trigger contract (same for all four routines)

1. The scheduled worker reads the routine's prepared template below.
2. The worker gathers fresh numbers itself (it holds the connectors; the
   server agents do not): Meta Ads read-only for campaign numbers,
   «ماركتنجى» Google Sheet for bookings/sales, the Elnour bot
   `needs-human` list for threads needing Ahmad, `GET /api/approvals`
   for pending approvals.
3. The worker triggers the team by posting one task to the live API:
   `POST http://77.216.221.8:4100/api/tasks`
   `{ "title": "<routine title> — <date>", "body": "<template + fresh numbers>", "action": "ask", "requestedBy": "muse-cron-<routine>" }`
   `action` is always `ask` — never `publish`, `send`, `book` or
   `change_budget`. The leader routes it to the owning agent and runs it
   asynchronously (202 + task id).
4. The worker polls `GET /api/tasks/:id` until `done` /
   `awaiting_approval` / `failed`, then composes the final draft for Ahmad
   from the team result + the fresh numbers, and delivers it in chat.
5. A dated run copy goes under the goal's `hidden_files/routine-runs/`
   (bookkeeping, not a user document).
6. If the team API is unreachable or the task fails, the worker still
   produces the draft from the fresh data it gathered directly and flags
   the API failure plainly. Never invent a number — write `TBD` instead.

Server: Contabo VPS, container `ai-team`, API on port 4100.
Verified 2026-12-10 ~02:10 EET: `/health` ok (local qwen2.5:1.5b reachable,
strong gemini-3.5-flash-lite configured), container up 31h, approvals queue
empty. Dry-run of this exact path: task `task_mxgstyan_ej6reu`
(morning-briefing shape, sample Dec 9 numbers) → routed to `media-buyer` →
`done` in ~5s with a 1,116-char draft in the right template shape, no gated
action, no approval created.

## Routines

| Routine | Cron job id | Schedule (Africa/Cairo) | Prepared source | Owning agent (leader routing) |
|---|---|---|---|---|
| Morning briefing | `ai-team-morning-briefing` | Daily 08:00 | `prepared/morning-briefing-2026-12-09.md` (5-section template) | media-buyer / ops-bookings via leader |
| Campaign check | `ai-team-campaign-check` | Daily 21:00 | Briefing template §2 (ads) + `data/campaign-dec-2026.json` (budget rules: hold 625/day, +25% steps only, cost/conversation < EGP 20, HI ACE pause NOT approved) + live Ads Manager read | media-buyer |
| Planning meeting | `ai-team-planning-meeting` | Sunday 10:00 | `prepared/weekly-plan-dec-9-15.md` + `prepared/content-calendar-dec-9-15.md` | leader (collects inputs from the six agents via task-queue steps, compiles next week's plan as a proposal) |
| Debt check | `ai-team-debt-check` | Day 1 of month, 09:00 | `prepared/debt-check-december-2026.md` (monthly check logic; Dec plan: pay 43,500; alert if real surplus < ~39,150) + «خطة سداد الديون — أحمد» sheet | debt-analyst / debt-monitor via leader |

## Standing rules (every run)

- Draft/report for Ahmad only. No publish, send, book, or budget change.
- Only Ahmad approves or rejects approvals (`POST /api/approvals/:id/...`
  refuses any `decidedBy` other than `ahmad`); the worker never decides one.
- Elnour prices/rules come only from verified facts (stainless 304
  EGP 8,950/m² — never 7,500; nightstand EGP 2,000; no mattresses sold;
  delivery cost at the end of price replies). Unknown price → flag, don't guess.
- December target: EGP 800,000 (25,806/day). Campaign budget 625/day, hold.
