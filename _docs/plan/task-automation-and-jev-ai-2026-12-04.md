# Plan: automating task status and "almost overdue" escalation, and where Jev AI fits

**Date:** 2026-12-04
**Status:** PLAN, for the measurements meeting on 2026-12-05. Nothing is assigned.
**Update 2026-12-07:** Jev route = OpenRouter (§6.4); the integration and trial are planned as task 569.
**Asked by:** Allen: "check jev ai... we can automate the task like status, almost overdue and etc", with https://jev-ai.pro/.
**Related:** `_docs/plan/measurements-audit-2026-12-04.md`, `_docs/plan/measurements-vs-team-performance-2026-12-04.md`, Brandon's `_docs/plan/team-performance/` (on main; task 524 is the escalation ladder).

---

## 1. Recommendation (short)
1. **Build the status and deadline automation as plain rules, with no AI.** "2 days left → High risk, 1 day left → Critical" is date maths on data the Hub already has. A scheduled job does it with no per-call cost, no wrong guesses and a clear audit trail. Brandon's task 524 already specifies it.
   - **Notifications go out in two ways only: an in-app notification and an email.** There are no CliQ messages (Allen, 2026-12-04).
   - **Recipients are assignable.** Each rule (At risk, Critical, Overdue, Stale) has a recipient list that admins set in Settings:
     - roles, e.g. the assigned PM(s), the assigned developer(s), all PMs;
     - and/or named people.
   - Each recipient can get in-app, email or both.
   - The default is the assigned PM(s) and the assigned developer(s), in-app plus email (decision 4).
2. **Use AI only where the input is free text.** That means stale-task signals from comments, suggested statuses, and ticket and email triage. Start with the model the Hub already uses (Claude Haiku via `getModel()` + `logLLMInvocation()`).
3. **Don't adopt Jev AI (jev-ai.pro) now.** It's a third-party reseller with a weak privacy policy (section 4). Revisit Jev, through TypeSafe directly rather than this reseller, only if high-volume yes/no classification becomes too slow or costly on Haiku.

## 2. What to automate, and how

### 2a. Rule-based (no AI): the core
| Automation | Rule (from Allen's notes and Brandon's 524) | Hub pieces that already exist |
|---|---|---|
| **At risk** | Due in ≤ 2 business days and not done → `risk_level = HIGH` | Task due dates; the `programme/reminders` cron pattern (`src/app/api/programme/reminders/route.ts`) |
| **Critical** | Due in ≤ 1 business day → `risk_level = CRITICAL`; notify the rule's assigned recipients (in-app + email) | `createNotification()` / `notifyProjectMembers()` (`src/lib/notifications`), `src/lib/email/mailer.ts` |
| **Overdue** | Past due and not done → daily notification/email summary to the rule's recipients | `src/lib/ai/digest.ts` (existing digest), mailer |
| **Stale** | No status change, comment or time log for 2 business days on an in-progress task → flag and notify the rule's recipients (default: assignee, then the PM) | Time logs; status history is **missing** (needs 511 `status_events`) |
| **Auto status (safe cases only)** | First time log on a "To do" task → suggest or set "In progress". All checklist items done → suggest "For review" | Time logs, checklist rows (`tasks.kind='checklist'`) |

Rules that apply to all of the above:
- Store `risk_level` **separately**. Never overwrite the task priority (Brandon's decision).
- **Business days** use Manila hours and HR holidays (Brandon's plan).
- **Day-one flood guard (F1):** 1,174 tasks already show as overdue. Only escalate tasks whose committed date is on or after the start date, or bulk-archive old Zoho tasks first.
- **Exclude** test data (`loadTestScope()`), checklist rows (`excludingChecklist()`), and archived or closed projects.
- **Notify once per level** (an idempotency key per task and level), the same way `notifyOnce` works in the reminders route. Paginate every query (more than 1000 rows).
- **Assignable recipients:** a small settings table, e.g. `escalation_rules`:
  - columns `rule` (at_risk / critical / overdue / stale), `recipient_roles` (assigned_pm, assigned_developer, all_pm, …), `recipient_user_ids`, `channels` (in_app, email) and `is_active`;
  - edited in Settings by admins;
  - read by the job each run;
  - the email uses the existing mailer, never CliQ.
- Cron auth: `x-cron-secret` or a session. pg_cron reads the URL and secret from Vault.

### 2b. AI-assisted (suggestions only, a person decides)
| Use | Input | Output | Model |
|---|---|---|---|
| "Looks stuck?" | The task's last comments and time-log notes | yes/no plus a probability → appears in the PM's digest | Haiku first |
| Suggested status | Recent comments ("done, please check") | suggested status → a one-click Accept for the PM | Haiku |
| Ticket and email triage | The inbound email or ticket text | category, priority and "needs a human now?" | Haiku (`classification_records` already exist) |

AI never changes a status or sends a customer message on its own. Every call is logged with `logLLMInvocation()` for per-customer cost.

## 3. Rollout
1. **Prerequisites** (Brandon's capture layer, due Dec 11): 511 `status_events`, 512 baseline due date and deadline changes, plus the F1 cutoff decision.
2. **Rules job** (524): risk levels plus in-app and email notifications to the assignable recipients, in a dry-run week first (log only, no notifications), then live.
3. **AI suggestions:** the "looks stuck" flag in the PM digest, then suggested statuses. Measure accept and reject rates before going further.
4. **Only if needed:** compare a fast classifier (Jev via TypeSafe, or others) against Haiku on cost and accuracy for triage volume.

## 4. Jev AI, what we checked (https://jev-ai.pro/, read 2026-12-04)
- **What it is:** a hosted playground and API for **Jev**, a "decision model" by **TypeSafe AI**. It answers yes/no, choice and score questions with probabilities, and doesn't write text. The site says plainly that it is **"a third-party platform for Jev models, not TypeSafe's official site."** It also resells other models.
- **API:** `POST https://jev-ai.pro/api/v1/systemone`, Bearer key. It works with TypeSafe's SDK (`@typesafe-ai/sdk`) but is not OpenAI-compatible. Limits: 1,000 requests/min, 64 questions per request, 64k context, 256 KB body.
- **Price:** input tokens only, output free. Packs run from $9 for 15M tokens ($0.60/1M) to $170 for 600M ($0.28/1M). It claims answers in about 0.5 s. There's no SLA and no independent benchmarks.
- **Integrations:** none. It has no Zoho, Slack, CliQ or webhooks, so the Hub would still do all the fetching and notifying.
- **Privacy concerns, which are the blockers:**
  - The data controller is named only as "Jev AI", with no company or address.
  - Prompts go to TypeSafe **and a fallback inference provider**.
  - There is no stated retention period for API inputs, no "not used for training" statement, and no DPA or subprocessor list.
  - The policy has copy-paste text from another product ("lyrics").
  - It runs analytics with session replay.
  - Sending customer and task data there is not acceptable without a formal review.
- **Compared with what we have:** the Hub already uses Claude Haiku for fast classification, with logging, `llm_config` model selection and an existing data agreement. Jev's only edge is speed and cost at very high volume, which we don't have for task status.
- **If we ever try Jev:** go through TypeSafe's official API (docs.typesafe.ai) or a known gateway (OpenRouter or Vercel AI Gateway), after a privacy review. Add it as a layer in `llm_config` behind `getModel()`, log it with `logLLMInvocation()`, and start with non-sensitive text only.

## 5a. Allen's answers (2026-12-04)
1. **Rules first: yes.** The rules check **tasks and emails** (inbox tickets), and the **severity** of each item sets how it escalates. Severity uses the existing SLA hours per priority (`support_sla_config`: critical 4h, high 8h, normal 24h, low 72h; F2), until Brandon's 513 `sla_policies` replaces it.
2. **Old-overdue cutoff: open.** Manager suggestion: escalate only items with a due date on or after the go-live date. Older overdue tasks are listed once in a "clean-up" report for the PMs to close or re-date. Nothing is auto-archived.
3. **Auto-status cases: open.** Manager suggestion: never change a status automatically at first. Show suggestions only ("first time log → In progress?", "all checklist done → For review?") and turn on auto-apply case by case once PMs accept most suggestions.
4. **Critical alerts go to the assigned PM(s) and the assigned developer(s)** by default, not all PMs. Update 2026-12-04: **in-app plus email only, no CliQ**. Recipients are **assignable per rule** in Settings (see 1 and 2a).
5. **Jev: Allen wants it ("Jev AI is recommended", 2026-12-04).**
   - **Key added 2026-12-04:** `JEV_API_KEY` is in the shared `.env`. Its prefix is `sk_jev-ai_`, so it is a **jev-ai.pro** key: the third-party reseller route.
   - **Key check:** `GET /api/v1/models` returns 200. `/credits` shows 20 free runs and 0 paid tokens. These are free calls and no task data was sent.
   - `env.example` has a `JEV_API_KEY=` placeholder (done). **Still needed:** add the key to Vercel's env for production.
   - ~~**Integration on hold** until Allen confirms jev-ai.pro as the route despite the privacy notes in section 4.~~ **Superseded 2026-12-07:** the route is OpenRouter (6.4), and the integration is task 569.

   Proposed scope:
   - **Role:** the classifier for the AI-assisted layer (2b): "looks stuck?", suggested status, and ticket/email severity triage. The rules in 2a stay rule-based; Jev scores, people and rules act.
   - **Access route (manager recommendation):** TypeSafe's official API, or OpenRouter / Vercel AI Gateway. **Not jev-ai.pro** (third-party reseller, unnamed controller, no retention or training statement).
   - **Integration:** a new `llm_config` layer (e.g. `classify`) behind `getModel()`, every call logged with `logLLMInvocation()`, the API key in Vault / `.env.local` only, and a new provider adapter (the Hub calls Anthropic today).
   - **Guardrails:** send the minimum text (task title + last comments; no customer emails' personal data until the privacy review passes); suggestions only; a Haiku fallback if Jev errors.
   - **Trial:** 2 weeks scoring the same items with Jev and Haiku side by side (dry run, no actions), comparing accuracy against the PMs' decisions, latency and cost, then decide.

## 5. Decisions for the meeting (original list)
1. Do we adopt rules-first (2a) as the status and overdue automation, built as Brandon's 524?
2. F1 cutoff: escalate only tasks with dates on or after which start date, or archive the old Zoho tasks first?
3. Which "auto status" cases may be set automatically, and which stay suggestions only?
4. Who gets Critical alerts: the assigned PM plus Jun, or all PMs (as in Brandon's 524)? Which CliQ channel?
5. Do we park Jev AI until there is a high-volume triage need, with TypeSafe direct and a privacy review as the condition?

---

## 6. Jev integration plan (added 2026-12-04, planning only — nothing assigned)

### 6.1 How it fits the Hub's AI code (checked)
- Today every AI call goes through the Vercel AI SDK: `getModel(layer)` (`src/lib/ai/model-config.ts`) reads `llm_config` and `getLanguageModel()` (`src/lib/ai/providers.ts`) returns an Anthropic or OpenAI chat model. Cost is logged by `logLLMInvocation()` (`src/lib/ai/logger.ts`) using `LLM_PRICING` / `computeLLMCost()` (`src/config/constants.ts`).
- **Jev is not a chat model.** Its API takes a text (`state`) plus up to 64 typed questions (yes/no, choice, score) and returns probabilities. It can't be plugged into `getLanguageModel()`; it needs **its own small client**.
- `llm_config.orchestration_layer` and `llm_invocation_logs.orchestration_layer` have CHECK constraints (widened before in migrations 032/090), so a new layer needs a migration.

### 6.2 Components to build
| # | Piece | What |
|---|---|---|
| J1 | `src/lib/ai/jev.ts` | Server-only client: `askJev({ state, questions })` → typed answers. Plain `fetch` (no new package) with a timeout, retry on 429 (`Retry-After`) and 502/504, base URL + key from env. Returns `null` on failure so callers fall back. |
| J2 | Migration (new number) | Add a `scoring` orchestration layer to both CHECK constraints; seed an `llm_config` row (`provider='jev'`, `model_id='jev-latest'`, inactive by default). Written, applied only with Allen's OK. |
| J3 | Logging | Every call → `logLLMInvocation({ layer: "scoring", modelUsed: "jev-latest", inputTokens, outputTokens: 0, … })`; add Jev to `LLM_PRICING` (input-only price of the chosen route). |
| J4 | Question sets | Fixed, versioned questions in code, e.g. task: "Is work blocked or waiting?" (yes/no), "Suggested status?" (choice of the Hub's statuses), "Risk of missing the due date?" (score 1–5); ticket/email: "Severity?" (choice CRITICAL/HIGH/NORMAL/LOW), "Needs a human now?" (yes/no). |
| J5 | Text builder | Builds `state` from minimum data: task title, status, due date, last 3–5 comments / time-log notes. Strips emails, phone numbers and names (Phase 1). Respects `loadTestScope()` / `excludingChecklist()`. |
| J6 | Trial runner (cron, dry run) | Daily: score in-progress tasks due within 7 days + new inbox tickets with **Jev and Haiku side by side**; store results in a `ai_scoring_results` table (item, model, answers, latency, cost). **No status changes, no notifications.** |
| J7 | Trial report | Simple admin page or SQL view: agreement Jev vs Haiku vs what the PM actually did, latency, cost per 100 items. |
| J8 | (After the trial) Suggestions UI | "Suggested: For review (82%)" chip on the task / ticket with Accept / Dismiss for the PM; feeds the PM digest. Only if the trial passes. |

### 6.3 Phases
1. **Phase 0 — setup (no code):** pick the route and key (6.4), confirm data terms.
2. **Phase 1 — client + dry-run trial (J1–J7), 2 weeks:** test data first (ABC Test Company), then real task titles/comments **only if the route passed the privacy check**. Customer emails stay out until then.
3. **Phase 2 — decide:** keep Jev, switch to Haiku, or use both (Jev for bulk yes/no, Haiku for harder cases).
4. **Phase 3 — suggestions UI (J8)** + "looks stuck" in the PM digest. Auto-apply only case by case later (decision 3).
The rule-based escalation (section 2a, Brandon's 524) is built separately and doesn't wait for Jev.

### 6.4 Route: **RESOLVED 2026-12-07 (Brandon): OpenRouter.** Built as task 569 (`_docs/task/569-jev-decisions-via-openrouter.md`).
| Route | Status | Notes |
|---|---|---|
| **OpenRouter (chosen)** | Verified 2026-12-07 | `typesafe/jev-1.14` (also `jev-1.13`, alias `~typesafe/jev-latest`) is on `POST https://openrouter.ai/api/alpha/decisions`: the same typed questions (`noul`/`choice`/`score`) and probabilities as the native API. $0.042/M input, output free, 262k context. The response carries `usage.cost`. `provider: { zdr: true }` limits routing to Zero Data Retention endpoints. **Alpha: the shape may change.** These models only show in `/api/v1/models?output_modalities=all`, not the default list. Key: `OPENROUTER_API_KEY`. |
| OpenRouter `typesafe/jev-router` | Not used | A different product: a chat router that picks other models, at a variable price. Not the decision model. |
| jev-ai.pro | **Retired** | Third-party reseller; unnamed controller, no retention/training statement. Its `JEV_API_KEY` (`sk_jev-ai_…`) is no longer used; remove it from `.env` / Vercel (569 operator step 5). |
| TypeSafe direct (docs.typesafe.ai) | Not checked | Not needed while OpenRouter works. |

Differences from 6.2 (decided in 569):
- **J2:** the provider is `'openrouter'`, and the provider check is widened.
- **No Haiku in the trial (Brandon, 2026-12-07):** J6 scores with Jev only, and J7 drops the Jev-vs-Haiku agreement column. Accuracy is judged against what the PMs did, once 511 `status_events` is applied. The "Haiku fallback if Jev errors" guardrail (5a) is dropped too: a failed Jev call is just logged and skipped.
- **J3:** cost comes from OpenRouter's `usage.cost` (a new optional `costUsd` on `logLLMInvocation`) instead of an `LLM_PRICING` entry.
- **Jev is called through its own client** (`askJev`), which reads `getModelConfig("scoring")`, not `getModel()`.
- **Phase 1 data (D1 in 569, Brandon 2026-12-07):** real task titles/comments **and** ticket subjects/first messages, with contact details stripped and `zdr: true` enforced. This replaces "test data first, customer emails stay out" in 6.3. **Allen's sign-off is still to confirm** (section 7).

### 6.5 What Jev does (added 2026-12-07, Jev only, no Haiku)
- **Trial (569):**
  - Every morning, Jev answers fixed questions about open tasks due within 7 days: blocked? (yes/no), miss risk (score) and suggested status (choice).
  - It answers questions about new inbox tickets too: severity (choice) and needs a human now? (yes/no).
  - The answers are stored only. Nobody sees them, nothing changes and no one is notified.
- **The numbers:** each answer comes with how sure Jev is, from 0 to 1.
  - yes/no: the probability of *yes* (0.87 = 87% likely);
  - choice: the chosen option + its confidence + a probability for every option;
  - score: the position on the scale + a probability per step.
- **Cut-off:** suggestions (J8) will show only above a confidence cut-off (default 0.8, 569 D6). The trial reports how many answers clear 0.6/0.7/0.8/0.9, so the cut-off can be picked from data.
- **Accuracy:** with no Haiku yardstick, Jev is checked against what the PMs actually did (needs 511 `status_events`) or a PM's hand check of a sample.
- **After the trial (J8, only if it passes):**
  - suggested-status chips with Accept/Dismiss;
  - "Looks stuck" in the PM digest;
  - suggested ticket severity;
  - an early "likely late" hint on Escalations.
  - A person always decides, and nothing feeds Team Performance scores.

## 7. What we need (checklist)

### From Allen / the business
- [x] **Route decision** (6.4): OpenRouter (Brandon, 2026-12-07). The jev-ai.pro key is retired.
- [ ] **OpenRouter key** with a spending limit (e.g. $5).
- [ ] **Budget:** small. At about 200 items/day of about 1k tokens, Jev costs about $0.01/day, so a 2-week trial is about $0.15 in total.
- [ ] **Data rule sign-off:** Brandon chose real tasks + tickets, with contact details stripped and ZDR enforced (569 D1). **Allen to confirm.**
- [ ] **Who judges the trial:** which PM(s) mark "was Jev right?" for the report.
- [ ] Decisions still open from 5a: old-overdue cutoff (2), auto-status cases (3). (CliQ is dropped: notifications are in-app plus email, with assignable recipients.)

### Technical
- [ ] `OPENROUTER_API_KEY` in `.env.local` **and in Vercel env** before anything runs in production. `env.example` swaps `JEV_API_KEY` for it (569).
- [ ] Migration for the `scoring` layer + `ai_scoring_results` table (needs Allen's OK to apply).
- [ ] Vault/pg_cron entry for the trial cron (same pattern as other crons, secret from Vault).
- [x] ~~Jev price in `LLM_PRICING`~~: replaced by OpenRouter's `usage.cost` (569).
- [ ] `_docs/context/` note for the new layer once built.

### Already in place
- `llm_config` / `getModel()` / `logLLMInvocation()` framework, Haiku for the comparison, cron auth pattern, in-app notifications (`createNotification()` / `notifyProjectMembers()`) and email (`src/lib/email/mailer.ts`), `loadTestScope()` / `excludingChecklist()`, ABC Test Company for test data.

### Rough effort (after decisions)
- J1–J5: ~1–2 dev days. J6–J7: ~1–2 days. Trial: 2 weeks running. J8: ~2–3 days after the trial.
