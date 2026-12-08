// Task 585 — the Team Performance guide content: walkthroughs → steps → { text, image }. Pure data, no server imports (the check, the page, the
// image route and the upload script all read it). `image` is a storage key: the object `<key>.png` in the private `performance-guide` bucket
// (migration 231), or null for a step with no screenshot. Screenshots are never committed (they show real client data): they are uploaded by
// scripts/585-upload-guide-screenshots.ts. To change a step, edit its text or its image key here; to swap a screenshot, re-upload the file.

export type GuideStep = { text: string; image: string | null };
export type GuideWalkthrough = { id: string; title: string; summary?: string; steps: readonly GuideStep[] };

const TODO = "(Text to come.)";

export const GUIDE: readonly GuideWalkthrough[] = [
  { id: "open", title: "Open Team Performance", steps: [{ text: TODO, image: "open.sidebar" }] },
  { id: "overview", title: "Read the Overview", steps: [{ text: TODO, image: "overview.score" }, { text: TODO, image: "overview.attention" }] },
  { id: "measure", title: "Check one measure", steps: [{ text: TODO, image: "measure.detail" }] },
  { id: "deadline", title: "Decide a deadline change", steps: [{ text: TODO, image: "deadline.decide" }] },
  { id: "outcome", title: "Record a client outcome", steps: [{ text: TODO, image: "outcome.record" }] },
  { id: "escalation", title: "Handle an escalation", summary: "Bell, then the item, then the risk chip, then the fix.", steps: [{ text: TODO, image: "escalation.bell" }, { text: TODO, image: "escalation.chip" }] },
  { id: "escalations-page", title: "The Escalations page", steps: [{ text: TODO, image: "escalations-page.list" }] },
  { id: "spot-check", title: "Review a spot-check", steps: [{ text: TODO, image: "spot-check.review" }] },
  { id: "improvement", title: "Log and verify an improvement", steps: [{ text: TODO, image: "improvement.log" }, { text: TODO, image: "improvement.verify" }] },
  { id: "settings", title: "Admins: Settings → Escalation", steps: [{ text: TODO, image: "settings.escalation" }] },
  { id: "checklists", title: "Daily, weekly and monthly checklists", steps: [{ text: TODO, image: null }] },
];

/** An image key: lowercase words joined by "-", then "." and a step slug, e.g. "overview.score". */
export const IMAGE_KEY_RE = /^[a-z0-9]+(-[a-z0-9]+)*\.[a-z0-9]+(-[a-z0-9]+)*$/;
export const GUIDE_BUCKET = "performance-guide";
export const imagePath = (key: string) => `${key}.png`;

/** Every image key the guide uses, in order. The image route's whitelist and the upload script's file → key map. */
export function guideImageKeys(guide: readonly GuideWalkthrough[] = GUIDE): string[] {
  return guide.flatMap((w) => w.steps.flatMap((s) => (s.image ? [s.image] : [])));
}

/** Problems with the content (empty list = fine): duplicate ids or keys, malformed keys, empty text, a key that doesn't start with its walkthrough id. */
export function guideProblems(guide: readonly GuideWalkthrough[] = GUIDE): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const w of guide) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(w.id)) problems.push(`walkthrough id "${w.id}" is not lowercase words joined by "-"`);
    if (ids.has(w.id)) problems.push(`duplicate walkthrough id "${w.id}"`);
    ids.add(w.id);
    if (!w.title.trim()) problems.push(`walkthrough "${w.id}" has no title`);
    if (w.steps.length === 0) problems.push(`walkthrough "${w.id}" has no steps`);
    w.steps.forEach((s, i) => {
      if (!s.text.trim()) problems.push(`${w.id} step ${i + 1} has no text`);
      if (s.image === null) return;
      if (!IMAGE_KEY_RE.test(s.image)) problems.push(`${w.id} step ${i + 1}: image key "${s.image}" is malformed`);
      else if (!s.image.startsWith(`${w.id}.`)) problems.push(`${w.id} step ${i + 1}: image key "${s.image}" must start with "${w.id}."`);
      if (keys.has(s.image)) problems.push(`duplicate image key "${s.image}"`);
      keys.add(s.image);
    });
  }
  return problems;
}

/** The alt text for a step's screenshot. */
export const stepAlt = (w: Pick<GuideWalkthrough, "title">, index: number, text: string) => `${w.title}, step ${index + 1}: ${text}`.slice(0, 200);
