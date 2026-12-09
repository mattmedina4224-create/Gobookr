# Tovara AI Guide

Walkthroughs, setup checklists and a help assistant for newly registered customers, professionals and business owners.

## What runs where
| Part | How it works | AI? |
|---|---|---|
| Account type | From the account: verified business owner → business; role `pro` → professional; else customer. Asked only when a customer account has a claim in review. | No |
| Walkthrough | `lib/ai-guide/tours.js`: steps highlight real elements on real pages; steps already done elsewhere are recognized and skipped. Start / skip / pause / resume / replay; progress stored per account in Postgres (follows the account across devices). | No |
| Checklist | `lib/ai-guide/account.js`: computed from real fields (pro setup fields, My Business `completion()`, favorites/follows). Dismissed items stay hidden. | No |
| Help answers | `lib/ai-guide/faq.js` first (most questions), then a 7-day cached answer, then Claude only if switched on and within limits, else a plain fallback. | Only when FAQ can't answer |

The assistant only explains and links. It never purchases, publishes, changes settings or performs any action. The model gets the account type, the approved FAQ text, labels of unfinished setup steps and the (fenced, untrusted) question — no names, emails, listing text, bios or reviews. It returns plain text and link **keys** from a fixed allowlist; the server maps keys to same-site paths and the browser renders text with `textContent` only.

## Switches (all off by default)
- Admin › AI tools › AI Guide: **AI Guide** (walkthroughs, checklists, FAQ) and **AI answers**.
- `AI_GUIDE_ENABLED=1` turns the guide on (previews); `AI_GUIDE_ENABLED=0` is a kill switch.
- `AI_GUIDE_AI_ENABLED=1` turns AI answers on in previews. `AI_PROVIDER=demo` gives labelled sample answers outside production.
- Production AI answers additionally require `AI_GUIDE_AI_PRODUCTION_APPROVED=1`. Without it, AI stays off in production even if the admin switch is on.

## Limits and cost controls
`AI_GUIDE_ASKS_PER_HOUR` (30, all questions), `AI_GUIDE_AI_MONTHLY` (15 per account), `AI_GUIDE_AI_PER_HOUR` (5), `AI_GUIDE_COOLDOWN_SECONDS` (5), `AI_GUIDE_DAILY_BUDGET_CENTS` (100 = $1/day for the guide) plus the site-wide `AI_DAILY_BUDGET_CENTS`, `AI_GUIDE_MAX_OUTPUT_TOKENS` (400, hard cap 800), 12 s timeout. Every AI request is logged in `ai_usage` (feature `ai_guide`) with tokens and cost; the admin page shows usage, cost, completion, drop-off, outcomes and common questions.

## Database
`db/migrations/20261210_ai_guide.sql` — additive and idempotent: `ai_guide_progress`, `ai_guide_events`, `ai_guide_questions` (no account link; redacted), `ai_guide_content`, `ai_guide_settings`, `ai_guide_answer_cache`; widens the `ai_usage` feature check to include `ai_guide` (keeps all existing names). RLS on; no anon/authenticated grants.
