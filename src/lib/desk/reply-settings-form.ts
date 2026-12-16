// Task 631 — pure form logic for Settings › AI reply (run by _docs/task/631-ai-reply-settings.check.ts): what is "unsaved", how the days field is normalised, what a
// successful save leaves behind, and whether a click on a link should ask before leaving. No draft is stored anywhere: "dirty" is worked out from the typed value and
// the last saved value.
import { PAST_DAYS_MAX, PAST_DAYS_MIN } from "./reply-settings";

/** House rules are unsaved when the trimmed text differs from the last saved (trimmed) text. */
export const rulesDirty = (text: string, saved: string): boolean => text.trim() !== saved.trim();

export type DaysState = { kind: "same" } | { kind: "changed"; n: number } | { kind: "invalid" };
/** Days compared as NUMBERS: "090" and " 90 " equal a saved 90 ("same", nothing to save). Empty, fractions and values outside 7-365 are "invalid". */
export function daysState(text: string, saved: number): DaysState {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return { kind: "invalid" };
  const n = Number(t);
  if (n === saved) return { kind: "same" };
  return n >= PAST_DAYS_MIN && n <= PAST_DAYS_MAX ? { kind: "changed", n } : { kind: "invalid" };
}
/** Unsaved = anything typed that is not the saved number (an invalid entry counts: it is text the admin typed and has not fixed). */
export const daysDirty = (text: string, saved: number): boolean => daysState(text, saved).kind !== "same";

/** After a successful save of the rules: the saved value becomes what was SENT. Text typed while the request ran stays in the box and stays unsaved. */
export function afterRulesSave(current: string, sent: string): { saved: string; dirty: boolean } {
  return { saved: sent, dirty: rulesDirty(current, sent) };
}
/** After a successful save of the days: the field shows the sent number only if the admin has not typed something else meanwhile. */
export function afterDaysSave(current: string, sentText: string, sentN: number): string {
  return current === sentText ? String(sentN) : current;
}

export type LinkClick = {
  defaultPrevented: boolean; button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean;
  /** The nearest <a> from the click target, or null. */
  anchor: { href: string; target: string; download: boolean } | null;
  currentUrl: string;
};
/** True when a click would leave this page in the same tab for a different address: a plain left click on an a[href] that is not a new-tab / download / modified
 *  click and whose pathname + search differ (a #hash on this page does not count). Browser Back and Forward are not covered (the beforeunload warning is the
 *  fallback for real unloads only). */
export function leavesPage(c: LinkClick): boolean {
  if (c.defaultPrevented || c.button !== 0 || c.metaKey || c.ctrlKey || c.shiftKey || c.altKey || !c.anchor) return false;
  if (c.anchor.download || (c.anchor.target && c.anchor.target !== "_self")) return false;
  try {
    const to = new URL(c.anchor.href, c.currentUrl), from = new URL(c.currentUrl);
    if (to.protocol !== "http:" && to.protocol !== "https:") return false; // mailto:, tel:, javascript:
    return to.origin !== from.origin || to.pathname !== from.pathname || to.search !== from.search;
  } catch { return false; }
}
