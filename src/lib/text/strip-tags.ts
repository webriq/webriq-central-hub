// Task 636 — one linear "remove the tags" scanner, shared by the Desk triage text (src/lib/desk/triage.ts), the support-form email reader
// (src/lib/email/support-form.ts) and the KB keyword matcher (src/lib/desk/suggest-reply-context.ts). No imports: client- and server-safe.

/**
 * Replaces each "<" up to the next ">" with `replacement`, in one pass. The same as
 *   s.replace(/<[^>]+>/g, replacement)   (default), or
 *   s.replace(/<[^>]*>/g, replacement)   (`emptyIsTag`: "<>" counts as a tag).
 * A "<" with no ">" after it stays. The regexes re-scanned to the end of the text from every "<" that had no ">" (80,000 "<" took seconds); a
 * ">" that is missing once is missing for every later "<", so this stops at the first miss.
 * @param replacement what a tag becomes: a space (triage, keywords) or nothing (support form)
 * @param emptyIsTag whether "<>" is a tag (keywords: yes; triage and support form: no, it stays)
 */
export function stripTags(s: string, replacement = " ", emptyIsTag = false): string {
  let out = "";
  let copied = 0;
  for (let i = s.indexOf("<"); i !== -1; ) {
    const j = s.indexOf(">", i + 1);
    if (j === -1) break;
    if (j === i + 1 && !emptyIsTag) { i = s.indexOf("<", i + 1); continue; }
    out += s.slice(copied, i) + replacement;
    copied = j + 1;
    i = s.indexOf("<", copied);
  }
  return copied === 0 ? s : out + s.slice(copied);
}
