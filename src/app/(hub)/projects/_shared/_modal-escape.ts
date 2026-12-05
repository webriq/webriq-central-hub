// Task 563 — Escape handling for the shared New Task / New Subtask modal.
// The portal pickers (SearchableSelect, AssigneeMultiSelect, DateTimeFieldPicker) close themselves on
// a document-level Escape listener that runs AFTER the dialog's React handler, so the dialog must
// not also close. Their panels are portals (outside the dialog's DOM), but each trigger sits inside
// the dialog and carries `aria-haspopup` + `aria-expanded="true"` while its panel is open, so the
// guard asks "does THIS dialog own an open popup?" — an unrelated popover elsewhere on the page
// can't swallow the Escape. The Tiptap mention list calls preventDefault on Escape (ProseMirror
// handled-key), which `defaultPrevented` covers.

export function shouldCloseOnEscape(o: {
  key: string;
  defaultPrevented: boolean;
  busy: boolean; // uploading attachments or saving
  popupOpen: boolean;
}): boolean {
  return o.key === "Escape" && !o.defaultPrevented && !o.busy && !o.popupOpen;
}

export const dialogHasOpenPopup = (dialog: Element) => dialog.querySelector('[aria-haspopup][aria-expanded="true"]') !== null;

// Pickers call this as they close: if focus is inside the (about to unmount) panel or has nowhere
// to be (body), hand it back to the trigger so the next Escape still reaches the dialog. Focus the
// user has already moved to another field (outside-click, Tab) is left alone.
export function restoreFocusToTrigger(panel: Element | null, trigger: HTMLElement | null) {
  const a = document.activeElement;
  if (!trigger || (a && a !== document.body && !panel?.contains(a))) return;
  trigger.focus();
}
