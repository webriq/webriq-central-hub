# 571: Jev decision model via OpenRouter: client, `scoring` layer, dry-run trial

**Created:** 2026-12-07
**Priority:** MEDIUM
**Type:** feature + migration
**Recommended Tier:** balanced
**Status:** Planned (planning only; no code until the user approves implementation)

Plan: `_docs/plan/task-automation-and-jev-ai-2026-12-04.md` §6 (J1–J7). This task **replaces the jev-ai.pro route** in that plan with OpenRouter (the user decided this on 2026-12-07).

---

## Overview

Jev (TypeSafe's decision model) answers typed questions about a piece of text: yes/no, a choice or a score. Each answer comes with probabilities. Jev does not write prose. This task:

1. adds a small server-only client for Jev on OpenRouter;
2. adds a `scoring` LLM layer;
3. runs a **2-week dry run** that scores items with Jev only (no Haiku comparison: Brandon, 2026-12-07).

### What Jev does in this task

Haiku was only a yardstick for the trial. Removing it does not change Jev's job. Every morning, Jev answers these questions and the Hub **stores** the answers. Nobody sees them in the app, nothing changes and no one is notified:

| Item | Question (key, type) | Example answer (illustrative) |
|---|---|---|
| Open task due within 7 days | Blocked or waiting on someone? (`blocked`, noul) | `0.87` |
| | How likely to miss its due date? (`miss_risk`, score 0 "on track" → 2 "will miss") | `score 1.7`, "will miss" 0.72 |
| | What should its status be now? (`suggested_status`, choice) | "For review", confidence 0.81 |
| New inbox ticket (last 24 h) | How severe? (`severity`, choice) | HIGH, confidence 0.90 |
| | Does someone need to look at it now? (`needs_human_now`, noul) | `0.95` |

**What the numbers mean:** each is how sure Jev is, from 0 (not at all) to 1 (certain).
- **noul (yes/no):** the probability the answer is *yes*. `0.87` = 87% likely blocked.
- **choice:** the chosen option, its `confidence`, and a probability for every option (e.g. For review 0.81, In progress 0.15, Done 0.04).
- **score:** where on the scale it lands (`score`), plus a probability for each step.

**Why they matter:** later suggestions (J8) show only when Jev is sure enough, e.g. at least 0.8. One goal of the trial is to **pick that cut-off** (D6), so J7 reports how many answers clear each candidate cut-off.

**Accuracy without Haiku:** answers are checked against what the PMs actually did (the next status, whether the task was late, the severity the PM set). That needs 511 `status_events`, or a PM spot-checking a sample by hand (D5).

**After the trial (J8, a separate task, only if the trial passes):** a "Suggested: For review (81%)" chip with Accept / Dismiss, a "Looks stuck" list in the PM digest, a suggested severity on new tickets, and an early "likely late" hint on the Escalations page. A person always decides, and nothing feeds Team Performance scores.

The dry run changes nothing, sends no notifications and feeds no score. It only stores answers so the team can judge accuracy (against what the PMs did), latency and cost before deciding (plan §6.3 Phase 2).

**Route facts (checked 2026-12-07 on `https://openrouter.ai/api/v1/models?output_modalities=all` and `/openapi.json`):**
- Models:
  - `typesafe/jev-1.14` (latest, 2026-10-14) and `typesafe/jev-1.13`;
  - the alias `~typesafe/jev-latest`.
  - Price: $0.042 per 1M input tokens, output free. Context: 262k.
- `typesafe/jev-router` is a **different** product: a chat router that picks other models, at a variable price. **Not used here.**
- Endpoint: `POST https://openrouter.ai/api/alpha/decisions` with `Authorization: Bearer $OPENROUTER_API_KEY`. It is **alpha: "the shape may change"**.
- Request:
  ```json
  { "model": "typesafe/jev-1.14",
    "questions": {
      "is_bug":  { "type": "noul",   "instructions": "…", "criteria": { "true": "…", "false": "…" } },
      "team":    { "type": "choice", "instructions": "…", "criteria": { "account": "…", "payments": "…" } },
      "urgency": { "type": "score",  "instructions": "…", "criteria": ["low…", "mid…", "high…"] } },
    "state": { "ticket": "…" },
    "provider": { "zdr": true } }
  ```
- Response:
  ```json
  { "answers": {
      "is_bug":  { "type": "noul", "noul": 0.96 },
      "team":    { "type": "choice", "choice": "payments", "confidence": 0.75, "probabilities": { "…": 0.84 } },
      "urgency": { "type": "score", "score": 1.99, "confidence": 0.99, "legend": { "0": "…" }, "probabilities": { "…": 0.99 } },
      "x":       { "type": "refusal" } },
    "id": "gen-dec-…", "model": "typesafe/jev-1.13-20260917", "provider": "TypeSafe",
    "usage": { "cost": 1.9992e-05, "input_tokens": 476, "output_tokens": 70 } }
  ```
- `provider.zdr: true` restricts routing to Zero Data Retention endpoints, and the request errors if none is available. Jev 1.14's endpoint metadata does not show its ZDR status, so the first call (A2) checks it.

## Requirements

- [ ] **J1 client** `src/lib/ai/jev.ts` (server-only):
  - `askJev({ state, questions, referenceId?, referenceType? })` → `{ answers, model, costUsd, inputTokens, latencyMs } | null`.
  - Uses plain `fetch`, with no new package (`@openrouter/sdk` is not needed).
  - Sends `provider: { zdr: true }` on every request.
  - 15 s timeout (`AbortSignal.timeout`). Retries once on 429 (honouring `Retry-After`, capped at 10 s) and on 502/503/504.
  - Returns `null` on any failure, so callers carry on.
  - The model comes from `getModelConfig("scoring").model_id`, never hard-coded.
  - Logs every call, success or error, with `logLLMInvocation({ layer: "scoring", … })`.
- [ ] **J2 migration** (next free number at implementation time):
  - widen `llm_config.provider` check to add `'openrouter'`;
  - add `'scoring'` to both `orchestration_layer` checks (copy the full list from 195 + any layer added since);
  - seed `scoring` = (`openrouter`, `typesafe/jev-1.14`);
  - create table `ai_scoring_results`;
  - create view `ai_scoring_trial_summary`;
  - schedule pg_cron via the Vault pattern (migration 171).
  - Written, not applied.
- [ ] **J3 cost:** `logLLMInvocation` takes an optional `costUsd`; when it is given, it is used instead of `computeLLMCost()`. Jev passes OpenRouter's `usage.cost`, so no `LLM_PRICING` entry is needed. `OrchestrationLayer` gets `"scoring"`.
- [ ] **J4 question sets** `src/lib/ai/jev-questions.ts`: fixed, versioned (`QUESTION_SET_VERSION = 1`).
  - **Task:**
    - `blocked` (noul: blocked or waiting on someone);
    - `miss_risk` (score: 3 steps from "on track" to "will miss the due date");
    - `suggested_status` (choice over the Hub's task statuses read from the existing status constant).
  - **Inbox ticket:**
    - `severity` (choice CRITICAL/HIGH/NORMAL/LOW);
    - `needs_human_now` (noul).
- [ ] **J5 text builder** `buildScoringState(item)` (in `jev-questions.ts`):
  - Task: title, status, due date, last 5 comments + time-log notes (plain text, 2,000 chars max).
  - Ticket: subject + first message (2,000 chars max).
  - Strips email addresses, phone numbers and URLs with query strings.
  - Never sends names of customers' contacts (it uses the text only, not contact fields).
- [ ] **J6 trial cron** `POST /api/cron/jev-trial`:
  - Auth: `x-cron-secret` or a staff session, the same as the reminders route.
  - Population:
    - open, non-checklist tasks (`excludingChecklist()`) due within 7 days;
    - inbox tickets created in the last 24 h.
  - Excludes test data via `loadTestScope()` + `notInList()` (D1: real data).
  - Capped at 200 items per run (`shortcut: fixed cap, raise once cost per run is known`).
  - Paginated per CLAUDE.md.
  - For each item: Jev only. Inserts one `ai_scoring_results` row: `entity_type`, `entity_id`, `question_set_version`, `model`, `answers jsonb`, `latency_ms`, `cost_usd`, `error`, `run_date`, unique `(entity_type, entity_id, model, run_date)`. On conflict it does nothing, so a re-run is safe.
  - **Writes nothing else.** No status, risk level, notification or email.
- [ ] **J7 report:** SQL view `ai_scoring_trial_summary`, grouped by `run_date` and question. It shows:
  - answer distribution per question (e.g. % `blocked` > 0.5, severity counts);
  - for each question, the share of answers at or above each candidate cut-off: 0.6, 0.7, 0.8 and 0.9. For noul, the probability is measured from the nearer end, `max(p, 1 − p)`. For choice and score, `confidence` is used;
  - average latency;
  - total cost;
  - cost per 100 items;
  - error/refusal count.
  - RLS: admins only (`get_my_role()`).
  - There is no UI page; admins read it in Supabase. The "vs what the PM actually did" column waits for 511 `status_events` (see Coordination).
- [ ] `env.example`: replace the `JEV_API_KEY` block with `OPENROUTER_API_KEY=` (+ a one-line comment).
- [ ] Plan §6.4: mark OpenRouter as the chosen route and link this task. No new `_docs/context/` file until the trial decides to keep Jev.

## Out of Scope / Must-Not-Change

- **No Team Performance score reads any Jev answer** (518/519/523/525 loaders unchanged). Answers are suggestions at most, and only after the trial (J8, a later task).
- No suggestion UI (J8), no auto-status, no notifications.
- `src/lib/ai/providers.ts` / `getModel()` stay unchanged. Jev is not a chat model, so `getModel("scoring")` is never called. `askJev` reads `getModelConfig` only.
- `jev-router` and the jev-ai.pro API are not used.
- Existing layers' `llm_config` rows are not touched.

## Proposed File Changes

| File | Action | Purpose |
|------|--------|---------|
| `src/lib/ai/jev.ts` | Create | J1 client |
| `src/lib/ai/jev-questions.ts` | Create | J4 question sets + J5 `buildScoringState` |
| `_docs/task/571-jev.check.ts` | Create | assert-based check: response parsing (noul/choice/score/refusal), PII stripping, 2,000-char cap |
| `src/app/api/cron/jev-trial/route.ts` | Create | J6 |
| `src/lib/ai/logger.ts` | Modify | optional `costUsd` |
| `src/types/hub.ts` | Modify | two layers in `OrchestrationLayer` |
| `src/lib/ai/model-config.ts` | Modify | widen the provider cast to include `"openrouter"` (type only) |

No Haiku code path: no `generateObject` call, no second layer.
| `supabase/migrations/NNN_jev_scoring_layer.sql` | Create | J2 + J7 view + pg_cron |
| `env.example` | Modify | `OPENROUTER_API_KEY` replaces `JEV_API_KEY` |
| `_docs/plan/task-automation-and-jev-ai-2026-12-04.md` | Modify | §6.4: OpenRouter chosen, link to 571 |

## Code Context

### `src/lib/ai/logger.ts`: cost is computed, not passed
```ts
export async function logLLMInvocation(params: LogParams): Promise<void> {
  const costUsd = computeLLMCost(params.modelUsed, params.inputTokens, params.outputTokens);
```
Change to `params.costUsd ?? computeLLMCost(...)`. `computeLLMCost` returns 0 for unknown models, so without this Jev would log $0.

### `supabase/migrations/004_schema_corrections.sql:82`: provider check
```sql
add column if not exists provider text not null default 'anthropic' check (provider in ('anthropic', 'openai'));
```
The constraint name is auto-generated (likely `llm_config_provider_check`). Look it up with `select conname from pg_constraint where conrelid='llm_config'::regclass and contype='c'` before writing the drop.

### `supabase/migrations/195_translate_llm_layer.sql`: layer-widening pattern
Drop and re-add `llm_config_orchestration_layer_check` and `llm_invocation_logs_orchestration_layer_check` with the full list, then `insert … on conflict (orchestration_layer) do update`. `orchestration_layer` is `unique`, so one row per layer: that's why the Haiku baseline gets its own `scoring_baseline` layer.

### `src/app/api/programme/reminders/route.ts`: cron auth + pagination
`x-cron-secret` = `CRONJOB_SECRET_KEY`, else a session. `fetchAllPaginated` loops `.range()` 1000 at a time. Copy it; don't import from a route file.

## Implementation Steps

1. Migration J2 (+ view, table, pg_cron). Look up the provider constraint name first.
2. `hub.ts` layers, `logger.ts` `costUsd`, `model-config.ts` provider cast.
3. `jev.ts` client, then `jev-questions.ts`, then `_docs/task/571-jev.check.ts` (`npx tsx`).
4. Cron route.
5. `env.example`, plan §6.4.
6. One manual call with the real key on a **test** item (A2) before anything else runs.

## Acceptance Criteria

| # | Check | Expected | When |
|---|---|---|---|
| A1 | `npx tsc --noEmit` | 0 errors | pre-merge |
| A2 | `curl -s https://openrouter.ai/api/alpha/decisions -H "Authorization: Bearer $OPENROUTER_API_KEY" -H 'content-type: application/json' -d '{"model":"typesafe/jev-1.14","provider":{"zdr":true},"questions":{"t":{"type":"noul","instructions":"Is this text about a bug?"}},"state":{"text":"The checkout page is blank."}}'` | 200 with `answers.t.type = "noul"`. **If it errors because no ZDR endpoint exists → stop, go to D1** | pre-merge (manual, needs the key) |
| A3 | `npx tsx _docs/task/571-jev.check.ts` | all asserts pass (parsing of all 4 answer types, refusal → null field, email/phone stripped, 2,000-char cap) | pre-merge |
| A4 | `POST /api/cron/jev-trial` without secret/session | 401 | pre-merge (local) |
| A5 | `POST /api/cron/jev-trial` with secret, on real items (D1) | 200 `{ scored, errors }`; `ai_scoring_results` has 1 row per item; re-run the same day adds 0 rows | post-apply |
| A6 | `select orchestration_layer, model_used, cost_usd from llm_invocation_logs where orchestration_layer = 'scoring' order by created_at desc limit 10` | Jev rows have `cost_usd > 0` (from `usage.cost`) | post-apply |
| A7 | **No regression:** `select count(*) from tasks where updated_at > <run start>` limited to the scored items, and `notifications` rows created during the run | 0 changes caused by the run (compare `updated_at` before/after on the scored IDs) | post-apply |
| A8 | **No regression:** existing layers. Use Translate-to-English on a task (`translate` layer), and check that an `llm_invocation_logs` row is written with a Haiku cost | works as before; cost non-zero | post-apply |
| A9 | `select * from ai_scoring_trial_summary` as a PM session | 0 rows / denied; as admin, rows | post-apply |

## Verification

```bash
npx tsc --noEmit
npx tsx _docs/task/571-jev.check.ts
pnpm build   # uses --webpack
```

## Coordination

- **511 `status_events`** (Planned): J7's "what the PM actually did" comparison needs it. This task ships without that column, and a follow-up adds it to the view once 511 is applied. No file overlap.
- **524 escalation cron** (Planned): separate cron, separate tables. The trial must not read or write `risk_level`. No file overlap.
- **504** touched `env.example` (shipped); no open conflict.
- **Migration numbering:** 511/512/513/523/524/525/529/532/533 also add migrations. Take the next free number when implementing, not now.
- `src/types/hub.ts` `OrchestrationLayer`: no other Planned doc edits it.

## Open Decisions

- **D1: RESOLVED (Brandon, 2026-12-07). Trial data = real task titles + comments and ticket subjects/first messages**, stripped of contact details (J5), with `zdr: true` enforced (A2 gates it). Test data stays excluded via `loadTestScope()`.
- **D2: RESOLVED (Brandon, 2026-12-07). No Haiku comparison.** The trial runs Jev only. Consequence: until 511 `status_events` lands, the trial measures cost, latency, refusals and answer spread only. Accuracy is judged against what the PMs actually did (D5) once 511 is applied.
- **D3: NON-BLOCKING. Schedule.** Default: daily at 07:00 Manila (23:00 UTC), 200 items cap, for 14 days. The pg_cron job is then unscheduled by an operator.
- **D4: NON-BLOCKING. Model pin.** Default: `typesafe/jev-1.14` pinned (alpha API; `~jev-latest` could change mid-trial). It can be changed in `llm_config` without a deploy.
- **D5: NON-BLOCKING. Who judges "was Jev right?"** This is needed only for the J7 PM-outcome column (after 511). Default: the project PM, via a later task.
- **D6: NON-BLOCKING. Confidence cut-off for showing a suggestion (J8).** Default: 0.8, revisited with J7's cut-off counts and the PM checks at the end of the trial. It doesn't affect this task's code, because the trial stores every answer whatever its confidence.

## Operator Steps

1. Create an OpenRouter key (a spending limit on the key is recommended, e.g. $5). Put `OPENROUTER_API_KEY` in `.env.local` and **Vercel env** (Production + Preview). Redeploy.
2. Run A2 by hand. Continue only if it returns 200 with `zdr: true`.
3. Apply the migration (needs Allen's OK, per plan §7). Confirm the pg_cron job exists: `select jobname, schedule from cron.job where jobname = 'jev-trial'`.
4. After 14 days: `select cron.unschedule('jev-trial')`, read `ai_scoring_trial_summary`, decide (plan §6.3 Phase 2).
5. Remove the old jev-ai.pro `JEV_API_KEY` from `.env` / Vercel if present.

The deployable is the Hub (Vercel) only. No other app imports `src/lib/ai/*`.

## Compatibility Touchpoints

- `env.example`: new var, old one removed.
- `_docs/mcp-tools.md`: unaffected (no MCP tool).
- The alpha API may change shape. `askJev` returns `null` on unknown response shapes, and the check (A3) pins the parsed shape.
