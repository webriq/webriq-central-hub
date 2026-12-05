# 517: Desk inbox phone polish (leftovers from 515/516)

**Created:** 2026-12-03
**Priority:** LOW (cosmetic and tap-size leftovers QA noted in 515/516; nothing broken)
**Type:** UI polish
**Status:** QA PASS 2026-12-03 (round 2). Committed to `allen-branch` in beb9a3e (2026-12-03), pushed; PR not opened yet.
**Worktree:** `/Volumes/SSD_256/projects/worktrees/hub-dev1-inbox-polish`, created from `allen-branch` (it has 515 and 516) before touching any file. `.env.local` is symlinked, never copied.

---

## Goal
Finish the Desk inbox phone pass: every truncated name has a tooltip, the reply box looks tidy at 360, and the remaining small controls meet the 44px tap rule below `md`.

## Items
1. **Contact name has no tooltip.** In the inbox list (`_inbox-table.tsx` ~:87, `{t.contactName}`) the contact is cut off with "…" (e.g. "bert.vandenboer@…") with no `title`, at 360-430 and in the xl grid. Subject and Received already have titles. Add `title` with the full contact name.
2. **Reply box Cc/Bcc spacing at 360.** 516 made Cc/Bcc drop below the To row with `max-md:ml-9` (`[inboxId]/_reply-composer.tsx` ~:172), which leaves ~40px of empty space between the recipient chip and Cc/Bcc. Tidy it (e.g. align Cc/Bcc to the row start or the right edge, reduce the gap). QA screenshot: `.playwright-mcp/qa516/composer-360.png`.
3. **Recipient-chip remove "×" is 15x15 at every width** (`RecipientRow` in `_reply-composer.tsx`, ~:66-70). Make it ≥44px tap area below `md` without making the chip look huge (e.g. a larger invisible hit area via padding / negative margin, or `max-md:size-11` with the icon unchanged). md+ unchanged.
4. **Status filter trigger 114x32 at 360** (`desk/inbox/_filter-multi-select.tsx:18`, the inbox's own FilterMultiSelect; check whether the projects listing uses a different component before changing anything shared). `max-md:min-h-11`. md+ unchanged.
5. Optional, report first: 515's nit that at 360 the staff message rows wrap the delete icon onto a third line (~97px tall). If a class-only tweak keeps it on the date line without overlap, propose it; otherwise leave it.

## Notes
- Tailwind only, no `style={{}}`. v2 uses `isDark` + `cn()`, no `dark:` variants. Layout classes and `title` attributes only; no behaviour, data or copy changes.

## Pass criteria
- Inbox list: the contact shows its full name on hover (`title`) at 360 and 1440.
- Reply box at 360/393/430 (opened with Reply, closed with Cancel; never focused or typed in): no awkward gap before Cc/Bcc; Cc/Bcc still 44px; the chip "×" hit area ≥44px; nothing overflows. md+ unchanged.
- Status filter trigger ≥44px tall at 360/393/430; unchanged at md+.
- Everything 515/516 passed still passes; no console or hydration errors. `npx tsc --noEmit` and `pnpm build` (`--webpack`) pass.

## Process
1. Create the worktree first. Report file:line and the plan for each item (and the decision on item 5). Wait for go-ahead.
2. Implement. Follow `CLAUDE.md`.
3. Verify: tsc, build, dev server on 3200-3249 with `next dev --webpack`, PID to the manager.
4. Read-only against production: don't focus or type in the composer, don't click the chip "×" (it changes recipients in the open composer only, but keep it look-only), don't open or change any row's Status select, don't send, link, retire or upload.
5. Report: worktree, branch, `git diff --stat`, what was checked. No commit, push or PR.

## Investigation and plan (2026-12-03, approved by manager)
1. `_inbox-table.tsx:86-88`: `title={t.contactName}` on the contact span (covers stacked and xl).
2. `_reply-composer.tsx:172`: `max-md:ml-8`, buttons `max-md:justify-start` (cut `gap-2` if still loose).
3. `_reply-composer.tsx:66-70` chip "×": invisible `after:` hit area, 44px tall but only ~27px wide (`-inset-y-3.5 -inset-x-1.5`), chip gap `max-md:gap-2`, so a tap never lands on a neighbouring chip. Accepted exception: width under 44px, to avoid removing the wrong recipient.
4. `desk/inbox/_filter-multi-select.tsx:120` trigger `max-md:min-h-11`; same class on the byte-identical `desk/tickets/_filter-multi-select.tsx` so the screens match. Projects listings use their own components (unchanged).
5. `_conversation-thread.tsx` toggle `basis-60` to `basis-40`, so the staff delete icon stays on the first line at 360. QA rechecks 515's header fit.

## QA round 1 (2026-12-03): FAIL, sent back
- PASS: contact `title` at 360 and 1440; Status filter trigger 44px below md on /desk/inbox and /desk/tickets, 32px at md+; 516 list stacking and controls unchanged; no console or hydration errors; md+ composer unchanged.
- Chip "×" hit box measured 27x43 (278..305 x 469..512 at 360). No horizontal reach, but vertically it would overlap a wrapped chip row by 3px above and 1px below, and already reaches 2px into the empty To input. Fix: `max-md:gap-y-3`.
- Cc/Bcc: the gap is vertical (~52px). The empty To input wraps under the chip and Cc/Bcc sit below it, so `ml-8`/`justify-start` changed nothing visible.
- Item 5 (`basis-40`) FAIL: staff rows went to 49px tall but the preview snippet shrank to 3px at 360, and the client row grew (360: 100 to 142px) with the name truncated. Manager decision: revert to `basis-60` and drop item 5.
- Not tasked, noted: other /desk/tickets filter triggers (Due date, Assignee, Project) are 32px at 360; the inbox Account cell has no title.

## Round 2 and result (2026-12-03): PASS
- Fix: toggle back to `basis-60` (item 5 dropped, `_conversation-thread.tsx` no longer changed); chip row `max-md:gap-x-2 max-md:gap-y-3`; Cc/Bcc back to `ml-9` + `justify-center`; To input `max-md:min-w-16`.
- QA PASS: 515 header rows identical to 515 r2 (client 100px at 360, name in full, snippets readable). Chip "×" hit box 27x43 clears the To input (2px) and a wrapped row above (1px) and below (3px); md+ unchanged. Contact title, Status filters (inbox and tickets) and the 516 list still pass; no console or hydration errors.
- Accepted as is (cosmetic): the Cc/Bcc vertical gap is 56px with a long recipient (516: ~52px), because the To input still wraps under a full-width chip. A real fix needs a composer restructure.
- Accepted exception: the chip "×" hit area is 27px wide (not 44) so a tap never removes a neighbouring recipient.

## Implementation Notes

> **Simplify Review:** PASS
> **Reviewed:** 2026-12-03

Classes and one `title` attribute in 4 files; no logic, data or copy changes. Deviation (minor): item 5 dropped after QA; item 2 only partly achievable with classes.
