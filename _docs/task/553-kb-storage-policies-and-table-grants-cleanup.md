# 553: KB storage policies and KB/log table grants cleanup (S4/S5)

**Created:** 2026-12-04
**Priority:** LOW (hardening; nothing is exposed today)
**Type:** Security hardening (migration)
**Status:** Assigned to developer-1 (2026-12-04; Allen picked it). Plan first.
**Source:** codebase review S4/S5, plus Allen's read-only live check on 2026-12-04 (`_docs/plan/codebase-review-2026-12.md`, "Live check results: S4 and S5"; `_docs/plan/check-security-s4-s5-2026-12-04.sql`).

## Facts (production, 2026-12-04)
- `kb_entries`, `kb_corrections` and `task_logs` have RLS enabled with **0 policies**, while `anon` and `authenticated` still hold full default grants (SELECT/INSERT/UPDATE/DELETE). RLS blocks everything today. All code uses `adminClient`: `lib/ai/kb.ts`, `lib/pipeline/orchestrate.ts`, `api/orchestrate/resume`.
- The `kb` bucket's 4 `storage.objects` policies (migration 016: `kb_customer_upload_dev`, `kb_customer_upload_pm`, `kb_global_upload`, `kb_read_all`) use inline `exists (select … from hub_users …)` logic, which CLAUDE.md forbids.
  - `hub_users.role` is display-cased (`Super Admin`, `Developer`, `PM`, `Admin`), so the upload policies never match.
  - `kb_read_all` admits any `hub_users` row (staff only, 0 client rows).
  - The bucket is private and holds 0 objects. All KB storage access in code goes through `adminClient` (`api/kb/upload`, `api/kb/[customerId]`, `api/kb/lint`), which are now staff-gated by 548/550.

## Change (one migration, written, not applied; Allen applies)
1. `revoke all on kb_entries, kb_corrections, task_logs from anon, authenticated;` Keep `service_role`. Check whether any view or function the API roles use reads these tables; report before revoking if so.
2. Replace the 4 kb storage policies:
   - **Preferred:** drop them. Nothing uses session storage access to `kb`, so the default-deny storage RLS then applies.
   - **Alternative:** rewrite them with `get_my_role()` (lowercase roles) if a session-side use is planned.

   Recommend one in the plan.
3. Idempotent (`drop policy if exists`, a guarded revoke), wrapped in `begin; … commit;`.
4. Next free migration number: **199** (197/198 are taken by 408/552, written-not-applied). Confirm nothing else claims 199.

## Pass criteria
- On a local Postgres/Supabase-like setup: after the migration, `has_table_privilege('anon'|'authenticated', …)` is false for all 4 privileges on the 3 tables, and `service_role` is unchanged.
- No `storage.objects` policy references `hub_users`.
- `adminClient` paths still work. Prove it by code read plus a local check that `service_role` can still select, insert and upload.
- Applies twice cleanly. Include a read-only post-apply check SQL for Allen (same style as `check-security-s4-s5-2026-12-04.sql`).
- `npx tsc --noEmit` passes (no code changes are expected). No production writes.

## Implementation (developer-1, 2026-12-04)
- **`supabase/migrations/199_kb_storage_policies_and_table_grants_cleanup.sql`** (written, not applied), all in `begin; … commit;`:
  - drops the 4 `kb` storage policies (guarded by `to_regclass('storage.objects')`);
  - enables RLS on `kb_entries`, `kb_corrections` and `task_logs`, and revokes all from `anon`/`authenticated` (each guarded);
  - leaves `service_role` untouched.
- **`_docs/plan/check-migration-199.sql`:** a read-only post-apply check for Allen.
- **Local test** (Postgres 17 with stub roles and storage):
  - 199 applied twice, and twice on a bare DB: exit 0.
  - After applying: anon/authenticated have no privileges on the 3 tables; service_role can still select and insert, and can insert into `storage.objects`.
  - authenticated gets "permission denied", and an RLS denial on a kb storage insert. 0 policies reference `hub_users`.
  - tsc is clean. No code changes.
- **Production-apply risk (manager):** on hosted Supabase, `storage.objects` is owned by `supabase_storage_admin`, so `drop policy` may need that ownership. Because 199 is one transaction, a failure rolls back everything. If it fails, remove the 4 policies from the Storage → Policies UI and re-run 199. QA is checking this.
