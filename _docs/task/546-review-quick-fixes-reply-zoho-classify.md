# 546: Codebase review quick fixes: /api/reply fails closed, Zoho push try/catch, classify cost logging

**Created:** 2026-12-04
**Priority:** HIGH (S3 is a security fix)
**Type:** Bug fix (security + convention)
**Status:** Approved. Implemented by developer-1, QA PASS 2026-12-04, committed to `allen-branch`, waiting for the next PR. **Merged to `main` in PR #3 (bbba2f3), 2026-12-04.**
**Source:** `_docs/plan/codebase-review-2026-12.md` §6 "Now": S3, C3, C1.
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev1-review-quick-fixes`, from `allen-branch`. `.env.local` symlinked, never copied.

---

## Fixes
1. **S3: `/api/reply` fails open.** `src/app/api/reply/route.ts:12-19` only checks `x-reply-secret` when `REPLY_SECRET` is set. Change it to fail closed: if `REPLY_SECRET` is unset, return 503 (with a server log line) and never run `generateReplyDraft`. Use a timing-safe comparison (`crypto.timingSafeEqual` on equal-length buffers), the same pattern as the other secret-checked routes. Find who calls `/api/reply` (grep) and confirm they send the header. Report it if any caller doesn't.
2. **C3: Zoho push in plan approve has no try/catch.** `src/app/api/plan/route.ts:133-170`: `syncTaskToZoho` can throw on network or token errors after the plan is already `APPROVED`, so approving returns 500. Wrap the push in try/catch, log the error, leave `zoho_task_id` null and return the normal success response (CLAUDE.md: Zoho push is non-blocking). No change to the approve logic itself.
3. **C1: classify route skips cost logging.** `src/app/api/classification/classify/route.ts:45-51` calls `generateObject` without `logLLMInvocation()`. Log success and error the same way `src/lib/ai/classify.ts` does (layer `classification`, model id, tokens, duration, `customerId` and the reference if available). If it's a small change, also fetch the model via `getModel("classification")` instead of the hand-built config (C2 for this file only). Otherwise leave it.

## Pass criteria
- `/api/reply`: a request without the secret gets 401; with `REPLY_SECRET` unset it gets 503 and no LLM call; with the right header it behaves as before. Check locally with curl, using a fake secret in the shell env only. Never write `.env*`.
- Plan approve with a forced Zoho throw (e.g. a temporary bad `ZOHO_API_BASE_URL` in the local shell only) returns success, the plan is APPROVED, `zoho_task_id` stays null and an error is logged. Check against a local/test record only, or read the code if there's no safe record, and report which.
- Classify: one `llm_invocation_logs` row per call. Prefer reasoning from the code plus a dry check. **No production writes** without the manager relaying Allen's OK. An LLM call writes a log row and costs money, so ask first.
- `npx tsc --noEmit` and `pnpm build` pass.

## Process
1. Create the worktree. Report the plan (file:line, the callers of `/api/reply`, how you'll verify each fix). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3200-3249 if needed, PID to the manager.
4. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.
