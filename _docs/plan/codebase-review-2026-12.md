# Codebase Review & Improvements — 2026-12-02

**Scope:** read-only review of the repo against CLAUDE.md conventions, with measured baselines. No application code was changed.
**Method:** three parallel read-only scans (auth/RLS, integrations/LLM, code health), each reporting `path:line`. The lead re-read the cited lines for the items marked **Verified** below and cross-checked each against the existing docs (`_docs/plan/rbac-access-audit.md`, `_docs/context/uploads.md`, `_docs/task/176-*.md`, `_docs/task/177-*.md`). Items marked **Verified-by-scan** were reported by a scan agent and not re-read. Items marked **Suspected** are pattern matches that still need a read. Items marked **Unverified** were not checked.
**Map:** `_docs/context/codebase-map.md`.

## 1. Baseline

| Check | Result |
|---|---|
| `pnpm install --frozen-lockfile` | Succeeded. The checkout had no `node_modules`. `pnpm approve` reports packages awaiting build approval, which was not run. |
| `tsc --noEmit` | 0 errors |
| `eslint . --ext .ts,.tsx` | 0 errors, 4 warnings in 3 files: `onboarding-workspace/_checklist-tab.tsx` (2 unused vars), `_onboarding-wizard.tsx` (`react-hooks/exhaustive-deps`), `onboarding-workspace/_files-tab.tsx` (1 unused var) |
| Tests | None configured (CLAUDE.md). `pnpm check:logic` runs `src/lib/programme/__checks__/run.ts` |

## 2. Security

Several items are **intentional design**, not oversights. They are listed so the decision is explicit.

| # | Finding | Evidence | Status | Suggested action |
|---|---|---|---|---|
| S1 | **Onboarding PATCH writes with no session.** It uses the service-role client, can set `onboarding_complete`, and notifies project members. Ownership is only the URL's `customerId`. | **Verified:** `src/app/api/customers/[customerId]/products/[productName]/onboarding/route.ts:12` (PATCH), writes `:41` and `:78`; no `getClaims`/`getUser` in the file. **Design:** `_docs/plan/rbac-access-audit.md:156-164` documents the login-free onboarding form and its unauthenticated update. CLAUDE.md lists this as a documented exception. | **Known, accepted design.** Not covered by task 177, which targets a different route (`products/[productName]/route.ts`). The open question is whether a bare `customerId` is a sufficient capability. | Decide whether to require a per-customer signed token in the onboarding link, and whether to add rate limiting. |
| S2 | **Upload route has no auth.** Public, login-free upload into the `onboarding-assets` bucket, with an existence-only customer check. The route allows files up to 200 MB. | **Verified:** `src/app/api/upload/route.ts:44` (POST), `MAX_FILE_SIZE` = 200 MB at `:42`, existence check `:70-77`, admin write `:107-112`, `publicUrl` `:122-126`. Called from `src/components/onboarding/file-upload.tsx` via `src/hooks/use-file-upload.ts`. **Conflict:** `_docs/context/uploads.md` says Vercel returns 413 for Route Handler bodies over about 4.5 MB, before the handler runs. | **Design conflict plus abuse surface.** Files above about 4.5 MB probably fail in production, so the 200 MB limit is not reachable there. | Move large uploads to the browser-direct signed-URL pattern (`uploads.md`). Add a per-customer quota and rate limit. Keep a MIME allowlist. |
| S3 | **`/api/reply` fails open** when `REPLY_SECRET` is unset. The check only runs `if (secret)`. | **Verified:** `src/app/api/reply/route.ts:12-19`. `REPLY_SECRET` **is** documented in `env.example:223`, and `_docs/plan/required-tokens-classify-execute-reply.md:53` lists it as required. Whether production sets it was not checked. | Real risk if the variable is missing in any environment. | Fail closed: return 401 when the secret is unset. Confirm production has `REPLY_SECRET` set. |
| S4 | **`kb_entries`, `kb_corrections`, `task_logs`: no RLS found** in the migrations that create them. | **Verified (grep):** `supabase/migrations/027_kb_schema.sql:9, :54, :70` create the tables. Case-insensitive grep of `supabase/migrations` and `supabase/manual` for `row level security`, `rowsecurity`, `enable`, `policy`, `grant` near these three names returned no matches. **Unverified:** the live database, and grants applied outside migrations. | Potentially readable or writable through PostgREST, depending on grants. | Check the live DB: `pg_tables.rowsecurity` and `information_schema.role_table_grants` for these tables. Add RLS and policies if missing. |
| S5 | **KB storage policies use inline role logic** (`exists(select … from public.hub_users …)`), which CLAUDE.md forbids. | **Verified:** `supabase/migrations/016_kb_storage.sql:18, :32, :46`. `hub_users` is created in `007_hub_users.sql`. A grep of later migrations found no drop or replacement of these policies. **Unverified:** whether `hub_users` still exists in the live DB. | Convention violation. Behavior depends on `hub_users` being current. | Replace with `get_my_role()` in a new migration. Confirm `hub_users` is still populated first. |
| S6 | **Deactivated users keep access until the JWT expires.** `proxy.ts` checks `getClaims()` only. | **Verified:** `src/proxy.ts:47-56`. The comment says so. | Offboarding is not immediate. | Check `banned_until` or profile status in the `(hub)` layout or in `proxy`, or shorten JWT expiry. |
| S7 | **Admin client used for regular profile reads**, bypassing `profiles_read_own` RLS. CLAUDE.md allows the admin client only for writes and documented exceptions. | **Verified (sample):** `(hub)/projects/_shared/_get-project-detail-data.ts:98`, `(hub)/projects/_v2-listing/_load-list-data.ts:232`, `(hub)/projects/[classification]/[projectId]/_load-detail-data.ts:83,101,124,146`, `(hub)/projects-old/page.tsx:172`. **Verified-by-scan:** about 15 sites in total, including the comment-acknowledged ones in `_load-list-data.ts`. | Widest-reaching pattern in the codebase. Each site is a read the admin client was not needed for. | Add a `SECURITY DEFINER` helper that returns display names only, or a narrow read policy. Then switch these reads to the session client. |
| S8 | **Unroutable legacy trees still use the admin client:** `src/app/_hub_(OLD)/` and `src/app/_auth_(OLD)/`. | **Verified:** underscore-prefixed folders are not routable. Their files still import `adminClient`. | Dead code with privileged access. | Delete after confirming no imports. See C15 for the routable `projects-old` tree. |

## 3. Correctness and convention drift

| # | Finding | Evidence | Fix |
|---|---|---|---|
| C1 | **Classify route makes an LLM call without logging.** CLAUDE.md: never skip `logLLMInvocation()`. | **Verified:** `src/app/api/classification/classify/route.ts:45-51` (`getModelConfig` at `:45`, `generateObject` at `:51`). The file contains no `logLLMInvocation`. | Log after the generate call, matching `src/lib/ai/classify.ts`. |
| C2 | **Four AI modules fetch the model outside `getModel(layer)`.** The model still comes from `llm_config`, so this is style drift, not a hard-coded ID. The 2026-06 review flagged the same double-fetch. | **Verified-by-scan:** `src/lib/ai/classify.ts:66-67,133-134`, `assess.ts:41-42`, `plan.ts:70-71`, `digest.ts:231-232`. | Route all four through `getModel(layer)` and fetch config once. |
| C3 | **Zoho push in plan approve has no try/catch.** CLAUDE.md: a Zoho failure never fails plan approval. The `APPROVED` write happens before the push. | **Verified:** `src/app/api/plan/route.ts:133-170`. The file has no `try` block. Its only `catch` is `req.json().catch(...)` at `:50` and `:78`. `syncTaskToZoho` (`src/lib/zoho/index.ts:291-350`) returns `""` on config and HTTP errors but can throw on a network or token error. A throw here means the approve request returns 500 after the status has changed. | Wrap the push in try/catch and log. Leave `zoho_task_id` null on failure. |
| C4 | **Build script lacks `--webpack`.** CLAUDE.md says it is required and must never be removed. | **Verified:** `package.json` `"build": "pnpm type-check && next build"`. `next.config.ts:17-19` sets `turbopack: {}` with a comment about the PWA plugin. | Decide which is intended. If `--webpack` is required, add it and confirm the PWA plugin still builds. If not, update CLAUDE.md. |
| C5 | **`V2_ROUTES` and CLAUDE.md's v2 section are stale.** There is no `src/app/v2/` directory. The `/api/v2/*` API namespace is live. | **Verified:** `src/config/constants.ts:21` `V2_ROUTES` values are unprefixed paths (`/dashboard`, `/projects/v2`, …), so the constant is misnamed, not broken. `/v2/dashboard` literals appear only in `src/app/_auth_(OLD)/actions.ts:25,56`, `_auth_(OLD)/callback/page.tsx:47,51` (unroutable), and a comment at `src/app/api/onboarding/projects/route.ts:108`. `src/app/api/v2/` exists (`me`, `milestones`, `projects`, …) and hub pages call it (e.g. `desk/tickets/_new-ticket-modal.tsx:43`). | Decide the naming. If `/api/v2` is the permanent namespace, update CLAUDE.md to say so and drop the stale `src/app/v2` description. Rename `V2_ROUTES` to match what it holds. |
| C6 | **`_docs/mcp-tools.md` does not exist.** CLAUDE.md requires updating it for new `registerTool`. | **Verified:** the file is `_docs/central-hub-mcp-tools.md`. | Fix the path in CLAUDE.md, or rename the doc. |
| C7 | **CLAUDE.md says only `button.tsx` exists in `src/components/ui`.** There are four. | **Verified:** `button.tsx`, `confirm-dialog.tsx`, `sonner.tsx`, `tooltip.tsx`. | Update CLAUDE.md. |
| C8 | **Pricing table lists `claude-opus-4-7`.** CLAUDE.md says never use Opus. | **Verified:** `src/config/constants.ts:7`. No call site found by scan. | Low risk. Keep or remove the price row, depending on whether the reference table should cover Opus. |
| C9 | **Pagination:** several `.select()` calls have no `.range()` loop. | **Suspected:** `src/app/api/admin/zoho-import/{customers,tasks,tasklists,issue-timelogs,timelogs,issues,projects,desk-contacts}/route.ts`, `src/lib/mcp/tools/list-open-tasks.ts:17`, `update-task-status.ts:27`, `update-task.ts:42`. Most zoho-import targets are small tables (`projects`, `customers`). The MCP task lookups are the likeliest real risk if they are not single-row. | Check row counts and whether these lookups are single-row. Add `.range()` loops where a table can exceed 1,000 rows. |
| C10 | **Inline `style={{` in non-legacy code.** CLAUDE.md allows it only for CSS variables, canvas and third-party overrides. | **Verified (count):** 101 files under `src/` outside the legacy trees. 272 occurrences across all of `src/`, legacy included. | Convert to Tailwind classes, or allow-list the CSS-variable uses. |
| C11 | **Runtime-built Tailwind class names:** none found. | **Verified (narrow grep):** a regex for `className=` with `bg-`, `text-` or `border-` followed by `${` returned 0. A broader search was not run. | None now. Re-check with a wider pattern. |
| C12 | **`window.location` usage:** 36 occurrences in `src/`. CLAUDE.md allows it only in callbacks and effects. | **Verified (count):** 36. Not individually checked. | Spot-check for reads during render. |
| C13 | **Files over 600 lines:** 18 outside `database.ts` and the legacy trees (23 including them). Largest in scope: `src/app/(hub)/projects/[classification]/[projectId]/_onboarding-wizard.tsx` (6,188), `src/app/(hub)/customers/[customerId]/client.tsx` (2,614), `src/app/(hub)/admin/migrate/_zoho-projects-tab.tsx` (2,625), `src/components/hub/pm-tabs/tasks-tab.tsx` (1,100). | **Verified (count).** | Split by responsibility. Keep page-scoped UI in its page, per CLAUDE.md. |

## 4. Dead code and cleanup

- **C14:** `src/app/_hub_(OLD)/` and `src/app/_auth_(OLD)/` are unroutable and can be deleted once confirmed unimported (S8).
- **C15:** `src/app/(hub)/projects-old/` **cannot be deleted as a folder.** Live `(hub)` pages import its shared modules: `projects-old/_pm-shared` (from `desk/tickets/_new-ticket-modal.tsx`, `desk/inbox/[inboxId]/_thread-to-project-modal.tsx`, `projects/_legacy-listing/_project-list-view.tsx`, `projects/legacy/[projectId]/tickets/[ticketId]/*`) and `projects-old/_project-access` (from `projects/_legacy-listing/_load-list-data.ts` and `projects/legacy/[projectId]/tickets/[ticketId]/page.tsx`). Move those modules to a shared location first, then remove the rest of the tree.
- **C16:** `src/app/api/admin/zoho-import/*` looks like migration tooling. Consider moving it to `supabase/manual/` or a scripts folder once the migration is done. **Suspected**, needs a decision from the owner.
- **C17:** `.claude/memory/feedback_yarn.md` said "use yarn", contradicting CLAUDE.md and the lockfile (**pnpm**). **Corrected to pnpm 2026-12-02** after the owner confirmed. The filename still says "yarn"; rename it if you want.

## 5. Process and tooling

- **No test runner.** The automated checks are `tsc`, lint and `check:logic`. A runner such as Vitest would cover `check:logic` and the pure-logic modules in `src/lib/` (`tasks/`, `projects/`, `programme/`, `list-filters`). Suggested, not started.
- **Fresh checkout:** `node_modules` is absent. Put `pnpm install --frozen-lockfile` in the setup notes. `README.md` is still the create-next-app template and mentions npm and yarn.
- **Stale audit.** `_docs/status-and-code-review.md` (2026-06-01) lists the `/api/classification` auth gap as P1. That gap is closed: the route returns 401 without a session (`src/app/api/classification/route.ts:27-31`). Its `(hub)/classification` dead route (P4) is also gone. Its `/api/reply` finding is still open (S3). Mark these closed in that doc rather than rewriting it.

## 6. Recommended order

1. **Now (small, contained):** S3 (fail closed on `/api/reply`), C3 (Zoho try/catch), C1 (classify logging).
2. **Verify in the live environment:** S4 (RLS and grants on the three tables), S5 (`hub_users` state), production `REPLY_SECRET`.
3. **Decide, then fix:** S1 and S2 are intentional login-free flows. Choose whether a signed per-customer token is the capability, and move large uploads to the browser-direct pattern (S2).
4. **Next sprint:** S6, S7 (session-client helper for profile names), C2, C9.
5. **Housekeeping:** C4–C8, C10, C12, C13, dead code (section 4), test runner (section 5).

## 7. Open questions for you

1. ~~Is `--webpack` still required for the build (C4)?~~ **Answered 2026-12-02: yes.** CLAUDE.md now documents the PWA reason. The build script still lacks the flag, so C4 remains open until `package.json` is fixed.
2. ~~Is `/api/v2` the permanent API namespace (C5)?~~ **Answered 2026-12-02: yes.** CLAUDE.md now says so. `V2_ROUTES` naming is still open.
3. For the login-free onboarding flow (S1, S2): is a signed per-customer token in the link acceptable, or is a bare `customerId` the intended capability?
4. Should `feedback_yarn.md` be removed or corrected to pnpm (C17)?

## Live check results: S4 and S5 (2026-12-04, read-only SQL run by Allen, `_docs/plan/check-security-s4-s5-2026-12-04.sql`)

- **S4: not exposed.**
  - `kb_entries`, `kb_corrections` and `task_logs` all have RLS **enabled with 0 policies**, so the anon and authenticated API roles see and change nothing. The default grants are present but are blocked by RLS.
  - Every code path uses `adminClient` (`lib/ai/kb.ts`, `lib/pipeline/orchestrate.ts`, `api/orchestrate/resume`), which bypasses RLS, so nothing is broken.
  - Optional hardening: `revoke all ... from anon, authenticated` on the three tables, as defence in depth if a permissive policy is ever added.
- **S5: not exposed; the policies are dead.**
  - `hub_users` still exists and is actively maintained: 32 staff rows, with 0 staff missing compared with `profiles` and 0 client rows. Its only policy is `users_read_own`.
  - Its roles are display-cased (`Super Admin`, `Developer`, `PM`, `Admin`), so the 3 upload policies (which check lowercase `developer`/`pm`/`admin`) never match.
  - `kb_read_all` admits any `hub_users` row, which is staff only.
  - The `kb` bucket is private and holds 0 objects, and all KB storage access in code goes through `adminClient` (`api/kb/upload`, `api/kb/[customerId]`, `api/kb/lint`).
  - Cleanup (low priority): rewrite the 4 `storage.objects` kb policies to `get_my_role()` (CLAUDE.md) or drop them.
- **The real KB gap is at the route layer, not RLS:** `api/kb/upload` lets any signed-in user (including `client`) upload into any customer's or the global KB folder via `adminClient`. This is already reported in task 548's sibling-route findings, as a suggested follow-up.
