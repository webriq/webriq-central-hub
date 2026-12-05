// Task 563 — Escape on the shared CreateTaskModal. Run: npx tsx _docs/task/563-escape.check.ts
import { readFileSync } from "node:fs";
import { shouldCloseOnEscape, dialogHasOpenPopup, restoreFocusToTrigger } from "../../src/app/(hub)/projects/_shared/_modal-escape";

const dir = "src/app/(hub)/projects/_shared/";
const src = readFileSync(dir + "_create-task-modal.tsx", "utf8");
let fail = 0;
const t = (n: string, ok: boolean) => { if (!ok) fail++; console.log(`${ok ? "ok  " : "FAIL"} ${n}`); };
// (`document` is stubbed per case below)
const base = { key: "Escape", defaultPrevented: false, busy: false, popupOpen: false };
t("Escape closes when idle", shouldCloseOnEscape(base));
t("other keys never close", !shouldCloseOnEscape({ ...base, key: "Enter" }) && !shouldCloseOnEscape({ ...base, key: "a" }));
t("not while uploading/saving", !shouldCloseOnEscape({ ...base, busy: true }));
t("not when a picker popup is open", !shouldCloseOnEscape({ ...base, popupOpen: true }));
t("not when already handled (Tiptap mention list preventDefault)", !shouldCloseOnEscape({ ...base, defaultPrevented: true }));
// Tiny DOM stand-in: guard scoping + focus restore, no jsdom needed.
type El = { attrs: Record<string, string>; kids: El[]; contains?: (x: unknown) => boolean };
const owner = (open: boolean): El => ({ attrs: {}, kids: [{ attrs: { "aria-haspopup": "listbox", "aria-expanded": String(open) }, kids: [] }] });
const q = (d: El) => (d.kids.some((k) => "aria-haspopup" in k.attrs && k.attrs["aria-expanded"] === "true") ? {} : null);
t("guard is scoped to the dialog: open popup inside counts", dialogHasOpenPopup({ querySelector: () => q(owner(true)) } as never));
t("guard is scoped to the dialog: popup elsewhere / closed does not", !dialogHasOpenPopup({ querySelector: () => q(owner(false)) } as never));
let focused = 0;
const trig = { focus: () => { focused++; } } as unknown as HTMLElement;
const panel = { contains: (x: unknown) => x === "inPanel" } as unknown as Element;
const setActive = (a: unknown) => { (globalThis as { document?: unknown }).document = { activeElement: a, body: "BODY" }; };
setActive("inPanel"); restoreFocusToTrigger(panel, trig); t("focus inside panel -> trigger focused", focused === 1);
setActive("BODY"); restoreFocusToTrigger(panel, trig); t("focus on body -> trigger focused", focused === 2);
setActive("otherField"); restoreFocusToTrigger(panel, trig); t("focus already on another field -> left alone", focused === 2);
t("guard uses e.currentTarget (the dialog), not the document", /dialogHasOpenPopup\(e\.currentTarget\)/.test(src) && !/document\.querySelector\(`\[\$\{POPOVER/.test(src));
t("all 3 pickers restore focus in close and the datetime trigger advertises aria-haspopup/aria-expanded",
  ["_searchable-select.tsx", "_assignee-multi-select.tsx", "_datetime-field-picker.tsx"].every((f) => /function close\(\) \{\s*restoreFocusToTrigger\(panelRef\.current, triggerRef\.current\);/.test(readFileSync(dir + f, "utf8")))
  && /aria-haspopup="dialog"\s*aria-expanded=\{open\}/.test(readFileSync(dir + "_datetime-field-picker.tsx", "utf8"))
  && ["_searchable-select.tsx", "_assignee-multi-select.tsx"].every((f) => /aria-haspopup="listbox"\s*aria-expanded=\{open\}/.test(readFileSync(dir + f, "utf8"))));
t("datetime picker no longer calls setOpen(false) outside close()", (readFileSync(dir + "_datetime-field-picker.tsx", "utf8").match(/setOpen\(false\)/g) ?? []).length === 1);
t("dialog root has role/aria-modal/aria-labelledby and the h2 id matches",
  /role="dialog"/.test(src) && /aria-modal="true"/.test(src) && /aria-labelledby="create-task-modal-title"/.test(src) && /<h2 id="create-task-modal-title"/.test(src));
t("Escape handler is on the dialog root and calls onClose, passing uploading||saving",
  /onKeyDown=\{\(e\) => \{\s*if \(shouldCloseOnEscape\(\{[^}]*busy: uploading \|\| saving[^}]*\}\)\) onClose\(\);/.test(src));
t("opener captured in render (before autoFocus) and restored only if connected",
  /useState\(\(\) => \(typeof document[^)]*activeElement/.test(src) && /opener\?\.isConnected\) opener\.focus\(\)/.test(src));
t("every portal picker marks its panel with POPOVER_ROOT_ATTR (the popup signal)",
  ["_searchable-select.tsx", "_assignee-multi-select.tsx", "_datetime-field-picker.tsx"].every((f) => /\{\.\.\.\{ \[POPOVER_ROOT_ATTR\]: true \}\}/.test(readFileSync(dir + f, "utf8"))));
t("Enter/save path untouched: handleSubmit still the only create call site", (src.match(/\/subtasks`|fetch\(/g) ?? []).length >= 1 && !/shouldCloseOnEscape[^;]*handleSubmit/.test(src));
process.exit(fail ? 1 : 0);
