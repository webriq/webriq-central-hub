// Task 633 — Suggest reply keeps a FORWARDED or QUOTED block apart from the author's own words. prepareTriageText (shared with live triage, unchanged) drops the
// "---- Forwarded message ----" line and its header lines but keeps the text, so a forwarded "we have approved your refund" would read as the client's own words. Here the
// message is split first: the author's own text stays as it is, the block goes in a <quoted> tag in the prompt.
//   client message: split at the first of a forward marker or a quoted header block (Outlook "From:/Sent:/To:/Subject:", Zoho "---- on … wrote ----").
//   staff message:  split at a forward marker only; a quoted header block is still cut from there on, as before (quoted client mail is not ours).
// Whatever prepareTriageText already drops (an "On … wrote:" line, "Original Message", "> " lines) stays dropped: when such a line comes before the split point nothing is split.
import { QUOTE_START, FORWARD_START, htmlToText, prepareTriageText } from "./triage";
import { MAX_DETECT_LINE, findQuotedStart } from "./suggest-reply-context";

export type SplitMessage = { own: string; forwarded: string };

const toLines = (body: string): string[] => (body.includes("<") ? htmlToText(body) : body).replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t ]+/g, " ").trim());
const prep = (lines: string[]) => prepareTriageText({ text: lines.join("\n") });

export function splitMessage(body: string, author: "client" | "staff"): SplitMessage {
  const lines = toLines(body);
  const short = (l: string) => l.length <= MAX_DETECT_LINE; // only the first 500 characters of a line are tested
  const forwardAt = lines.findIndex((l) => FORWARD_START.some((re) => re.test(short(l) ? l : l.slice(0, MAX_DETECT_LINE))));
  const dropAt = lines.findIndex((l) => QUOTE_START.some((re) => re.test(l))); // exactly what prepareTriageText will drop
  let splitAt = Infinity;
  if (author === "client") splitAt = [forwardAt, findQuotedStart(lines)].filter((i) => i >= 0).reduce((a, b) => Math.min(a, b), Infinity);
  else if (forwardAt >= 0) { // staff: a quoted header block ABOVE the forward still cuts everything from there, as before; the header lines of the forward itself are not that
    const above = findQuotedStart(lines.slice(0, forwardAt));
    if (above >= 0) return { own: prep(lines.slice(0, above)), forwarded: "" };
    splitAt = forwardAt;
  }
  if (!Number.isFinite(splitAt) || (dropAt >= 0 && dropAt <= splitAt)) return { own: prep(lines), forwarded: "" }; // nothing to split, or prepareTriageText already drops from an earlier line
  return { own: prep(lines.slice(0, splitAt)), forwarded: prep(lines.slice(splitAt)) };
}
