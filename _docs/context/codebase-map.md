# Codebase Map

**Date:** 2026-12-02 · **Scope:** orientation map of `src/`, `supabase/`, `scripts/` and root config. Written from a read-only scan; claims marked *(unverified)* were not read line by line.
**Companion:** `_docs/plan/codebase-review-2026-12.md` (findings and improvements).

## Snapshot

| Item | Value | Source |
|---|---|---|
| App code | ~1,312 `.ts`/`.tsx` files under `src/` | file count |
| API route handlers | 289 `route.ts` under `src/app/api/` | file count |
| Migrations | 193 in `supabase/migrations/`, operator scripts in `supabase/manual/` | `ls` |
| Generated DB types | `src/types/database.ts` (5,098 lines) | file size |
| Files over 600 lines (excluding `database.ts`) | 23 | `wc -l` |
| Type-check | `tsc --noEmit` passes, 0 errors | run 2026-12-02 |
| Lint | `eslint . --ext .ts,.tsx`: 0 errors, 4 warnings in 3 files | run 2026-12-02 |
| Stack | Next.js 16.2 (App Router, `--webpack` per CLAUDE.md), React 19.2, Tailwind v4, Supabase (`@supabase/ssr`), Vercel AI SDK 6 (`ai`), `@modelcontextprotocol/sdk` | `package.json` |

Package manager: **pnpm** (`pnpm-lock.yaml`). A fresh checkout has no `node_modules`; run `pnpm install --frozen-lockfile` first.

## Route groups (`src/app/`)

| Group | Layout / gate | Purpose |
|---|---|---|
| `(hub)/` | Sidebar + `getClaims()` redirect in `(hub)/layout.tsx:12-19`, department path check `:66-68` | All internal PM / staff pages |
| `(auth)/` | Minimal, no session gate | Login, signup, Server Actions in `(auth)/actions.ts`, `sync-zoho-role.ts` |
| `(public)/` | Minimal, no session gate | Customer-facing: `onboard/[customerId]`, `tickets/[ticketId]` (password gate) |
| `oauth/`, `offline/`, `.well-known/`, `callback` | Root-level, outside `(hub)` | OAuth / PWA / discovery |
| `_hub_(OLD)/`, `_auth_(OLD)/` | Underscore folders, **not routable** | Legacy copies, still importing the admin client |
| `(hub)/projects-old/` | Routable legacy tree (~35 files) | Legacy project pages |

There is no `src/app/v2/` directory any more, so CLAUDE.md's v2 page-route description is stale. The `/api/v2/*` API namespace is live and used by hub pages. `V2_ROUTES` (`src/config/constants.ts:21`) holds unprefixed paths despite its name. See the review doc (C5).

**Request gate:** `src/proxy.ts` (Next 16 "proxy", not `middleware.ts`) runs `getClaims()` per request (`:56`). It skips `/api/`, `/auth/`, `/callback`, `/onboarding`, `/.well-known/` (`:65-66`), so **every API route must authenticate itself**.

## Domain areas (`src/lib/`)

| Area | Entry / key files | Notes |
|---|---|---|
| Admin (service-role) client | `src/lib/supabase/admin.ts` | ~232 files import it. Per CLAUDE.md, only writes and documented exceptions. |
| Test-data scoping | `src/lib/test-data.ts` (`loadTestScope`, `notInList`) | Required for dashboards and metrics |
| Tasks | `src/lib/tasks/exclude-checklist.ts` (`excludingChecklist`) | `kind='checklist'` rows are not tasks |
| Projects / programme | `src/lib/projects/`, `src/lib/programme/` (has `__checks__/run.ts`) | `pnpm check:logic` runs its pure-logic checks |
| Classification → assessment → plan → execution | `src/lib/ai/classify.ts`, `assess.ts`, `plan.ts`, `digest.ts`, `reply.ts`, `context-chain.ts` | PM-manual assessment (CLAUDE.md) |
| LLM plumbing | `src/lib/ai/model-config.ts` (`getModel`, `getModelConfig`), `providers.ts` (`getLanguageModel`), `logger.ts` (`logLLMInvocation`) | Models come from the `llm_config` table |
| Zoho | `src/lib/zoho/index.ts` (`syncTaskToZoho` at `:291`), Desk import under `src/app/api/admin/desk/*` | Zoho push is non-blocking by rule |
| Zoho Desk / StackShift support | `src/lib/desk/`, `src/lib/stackshift-support/` (`cron-auth.ts`, `inbound.ts`, `signed-get.ts`, `auth.ts`) | Direct support API, outbox, parity gate |
| StackShift orders | `src/lib/stackshift-orders/`, `api/stackshift-orders/*` | Order webhook, contact validation |
| Email | `src/lib/email/` (`resend.ts`, `mailer.ts`, `imap.ts`, `inbound.ts`, `sent-ingest.ts`) | IMAP poll cron at `api/cron/email-poll` |
| Uploads | `src/app/api/upload/route.ts`, `src/lib/uploads/` | Browser-direct signed-URL pattern for large files (CLAUDE.md) |
| Drive / wiki / sharing | `src/lib/drive/access.ts` (`getDriveViewer`), `src/lib/wiki/`, `src/components/share-picker/` | Single recipient picker |
| Timer | `src/lib/timer/` | Breaks, activity stream |
| MCP server | `src/app/api/mcp/route.ts`, tools in `src/lib/mcp/tools/`, auth in `src/lib/mcp/verify-token.ts`, `mint-session.ts`, `pkce.ts` | New `registerTool` must update `_docs/central-hub-mcp-tools.md` |
| Sanity / GitHub | `src/lib/sanity/index.ts`, `src/lib/github/index.ts` | GitHub execution / revert routes |
| Push / QStash | `src/lib/push/`, `src/lib/qstash/` | Programme start / phase routes use QStash |

## Cron and background entry points

Five cron routes live under `src/app/api/cron/`:

| Route | Auth |
|---|---|
| `desk-ticket-poll` | `authorizeCronOrStaff()` |
| `stackshift-alerts` | `authorizeCronOrStaff()` |
| `stackshift-outbox` | `authorizeCronOrStaff()` |
| `email-poll` | `x-cron-secret` = `CRONJOB_SECRET_KEY` |
| `validation-quota-check` | `x-cron-secret` |

Other cron-secret routes sit outside `cron/`: `kb/lint`, `programme/reminders`, `digest`, `admin/zoho-sync/tasklists`, `hr/holiday-reminders`, `onboarding/scheduled-autostart`. Per the scan, the five under `cron/` all check auth; the six outside it were checked by grep only *(unverified)*.

## Database

- **RLS helpers:** `get_my_role()` (defined in `026_rls_policies_v2.sql:9-14`), `get_my_customer_id()`. Most later policies use them (59 migrations mention `get_my_role`).
- **Schemas:** `public` plus `hr` (query with `.schema("hr")`).
- **Enums:** `profiles.role` `admin|hr|pm|developer|client` (+ `super_admin`, `marketing`); task priority `CRITICAL|HIGH|NORMAL|LOW`; `llm_eligible` `YES|NO|HUMAN_ONLY`.
- **Keys:** `customer_id` (`WRQ-CLIENT-XXXX`) is the cross-system key. `projects.external_project_id` replaces `zoho_project_id`.
- **Not in `migrations/` by design:** guarded operator scripts live in `supabase/manual/` (e.g. `187_rollback_tasks_tickets_rls_initplan.sql`, `488_revoke_pre_fix_mcp_tokens.sql`, `495_repair_order_converted_shared_product_rows.sql`, `stackshift-stepdown/`).
- **Numbering gap:** `162` is absent from `supabase/migrations/`.

## Conventions enforced by CLAUDE.md (quick reference)

- Use `pnpm`. Build script must keep `--webpack`. Never `middleware.ts`. Never `git` from the agent (user manages VCS).
- Paginate any `.select()` that can exceed 1,000 rows with a `.range()` loop.
- Log every LLM call with `logLLMInvocation()`; get models with `getModel(layer)`.
- Charts via `next/dynamic` with `ssr: false`. Tailwind classes only (no `style={{}}` except CSS vars / canvas / third-party).
- Uploads over ~4.5 MB go browser-direct (signed URL), never through a Route Handler.

## Related docs

- Feature rules: `_docs/context/` (projects, programme, stackshift-support, stackshift-orders, zoho-desk-import, email-ingest, uploads, sharing, wiki, timer).
- Specs and sprint plan: `_docs/plan/`. Task docs: `_docs/task/NNN-name.md`. Test reports: `_docs/testing/`.
- Earlier audit (2026-06-01): `_docs/status-and-code-review.md`. Several of its findings are now stale; see the review doc.
