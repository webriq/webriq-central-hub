# 509: Button to translate a task/ticket description into English

**Created:** 2026-12-02
**Priority:** HIGH (owner's open list, 2026-12-02)
**Type:** feature
**Status:** QA PASS 2026-12-02 (code and expected 503); live test PASS 2026-12-03 after Allen applied migration 195 on production. Committed to `allen-branch` in 7bf91f3 (2026-12-03), pushed; PR not opened yet.
**Worktree:** developer works only in their own worktree under `/Volumes/SSD_256/projects/worktrees/` on a branch `<dev>/<slug>`, created before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
A button on task and ticket descriptions that translates the text into English (for example from Dutch).

## Notes
Use the LLM layer: model via `getModel(layer)`, never a hard-coded ID, and `logLLMInvocation()` after every call. Sonnet or Haiku only, never Opus. Show the translation inline without overwriting the stored description, with a way back to the original. Loading, error and empty-description states are required. Route under `/api/v2/`. Session auth, no `adminClient` for reads. Place it with 510 (copy button).

## Pass criteria
- A Dutch description translates to English; the original is unchanged in the database.
- The invocation appears in `llm_invocation_logs`.
- Loading and failure states are visible; the button is a `<button>` with aria-label; works at all widths.

## Process
1. Investigate in the worktree, report findings and a plan to the manager. Wait for go-ahead.
2. Implement. Follow `CLAUDE.md` (Tailwind only, `isDark` + `cn()`, no `adminClient` for reads, migrations are "written, not applied" so code must degrade gracefully).
3. Verify: `npx tsc --noEmit`, `pnpm build` (keeps `--webpack`), browser check at 360/393/430/768/1440 widths. Write-path checks use test data only.
4. Report: worktree path, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Result (2026-12-02)
- Built by developer-1: `translate` layer (Haiku, migration 195 WRITTEN, NOT APPLIED), `POST /api/v2/translate-description {kind,id}`, `src/lib/ai/translate-description.ts`, `_shared/_translate-description.tsx`. Wrapped on both [classification] and both Legacy detail pages (Legacy was missed first, QA caught it).
- Until 195 is applied the button shows "Translation isn't set up yet." (503 before any model call or log write). QA clicked once on production: 503 as expected.
- Logging: 413 (over 20,000 chars) and not_configured return before the model call and are NOT logged. Truncated, altered-link, empty-output and failed/timeout paths log status:error.
- Not live-tested: an actual translation, "Show original", 413/truncation/timeout, 401. After Allen applies 195 and OKs a live test, run one translation on a test item.
- Known limits: Translate sends the saved description (an edit not yet blurred-saved is missed); Zoho-imported HTML is translated as stored.
- Pre-existing, NOT fixed here: at 360-430 (and 120px at 768) the Description card collapses to ~0px because of the page's `flex gap-6` layout with a fixed Details column. Toolbar buttons are 44px tall below md.

## Live test (2026-12-03, migration 195 applied on production by Allen)
- QA, 2 Translate clicks (task 8215982601-T0002, ticket 8215982601-TKT0005), no errors, no retries. PASS.
- Task: HTTP 200, English output, 14 `<li>` / 37 `<p>` unchanged, stored description still Dutch after reload. Show original and cached re-show (no second POST) work. Copy while translated gives 2,715 chars of plain English, 14 bullets, no blank lines between bullets.
- Ticket (Dutch forwarded email): HTTP 200, English, 10 links / 10 images / 7 `<li>` / 63 `<p>` unchanged, hrefs and image srcs identical, names/emails/phone unchanged.
- At 393 the translated toolbar is off-screen because of the pre-existing card collapse (see above). 1440 is clean.
- NOT verified: the two `llm_invocation_logs` rows (QA has no read-only DB access). Allen to check: layer `translate`, model claude-haiku-4-5, status success, reference_type task_translate / ticket_translate, tokens > 0.
- Not tested live: 413, truncation, timeout, 401, ticket Copy / Show original.

## Log rows verified (2026-12-03, Allen ran the SQL on production)
- 2 rows in `llm_invocation_logs`, layer `translate`, claude-haiku-4-5-20251001, status success, error_message null, customer_id WRQ-CUST-82159826:
  - task_translate: 1,271 in / 821 out tokens, $0.004301, 8.6s
  - ticket_translate: 3,378 in / 2,988 out tokens, $0.014654, 24.6s
- `llm_config`: translate, Haiku, 8000 max tokens, temperature 0.10, active.
- Watch: the ticket took 24.6s against the 45s timeout. A very long Dutch email thread (up to the 20,000-char cap) may time out; the user then sees "Translation failed. Please try again." and an error row is logged.
- 509 fully verified except 413, truncation, timeout and 401 live paths.
