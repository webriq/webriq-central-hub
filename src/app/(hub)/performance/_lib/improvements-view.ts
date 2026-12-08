// Task 530 — pure view logic for /performance/improvements. No I/O. API: GET/POST /api/performance/improvements, PATCH …/[id] (task 529).
// Errors come back as { error, fields? } (fields: { <field>: "required" | message }), shown under each field.

export type ImprovementStatus = "proposed" | "live" | "verified";

export type Improvement = {
  id: string;
  title: string;
  description: string | null;
  status: ImprovementStatus;
  live_at: string | null;
  wiki_page_id: string | null;
  wiki_page_title: string | null;
  evidence: string | null;
  metric_before: string | null;
  metric_after: string | null;
  submitted_by: string;
  submitted_by_name: string | null;
  verified_by: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  is_test: boolean;
  created_at: string;
};

export type ImprovementsResponse = { quarter: string | null; verified_count: number; target: number; items: Improvement[]; unavailable?: boolean };

export type Viewer = { userId: string; role: string; canVerify: boolean };

export const TARGET = 3;
export const FIRST_QUARTER = "2027-Q1";
/** R18: the December 2026 trial. Its verified entries are listed (collapsed, last) under Earlier quarters, never counted. */
export const TRIAL_KEY = "2026-12-trial";
export const TRIAL_GROUP_NOTE = "Practice run, not counted in any quarter";
/** Earlier quarters fetched for the "Earlier quarters" group: the last two years at most. */
export const EARLIER_QUARTERS_MAX = 8;
export const DEFINITION =
  "Verified means live, used in real work, documented in the wiki, with a measured benefit, checked by someone who didn't submit it.";
export const OWN_SUBMISSION = "You submitted this, so someone else verifies it.";
export const TRIAL_NOTE =
  "December 2026 is a trial run. Improvements you log and verify now are practice; counting starts on January 1 with Q1 2027.";

const QUARTER_RE = /^(\d{4})-Q([1-4])$/;

/** Quarter keys before `current`, newest first, back to Q1 2027 (at most EARLIER_QUARTERS_MAX). None for the trial or Q1 2027. */
export function earlierQuarterKeys(current: string | null): string[] {
  const m = current ? QUARTER_RE.exec(current) : null;
  if (!m) return [];
  let year = +m[1];
  let q = +m[2];
  const keys: string[] = [];
  while (keys.length < EARLIER_QUARTERS_MAX) {
    q -= 1;
    if (q === 0) { q = 4; year -= 1; }
    const key = `${year}-Q${q}`;
    if (key < FIRST_QUARTER) break;
    keys.push(key);
  }
  return keys;
}

/** The trial's list is fetched for the Earlier quarters group once a 2027 quarter is current (not during the trial itself). */
export const includeTrialGroup = (current: string | null) => !!current && QUARTER_RE.test(current);

export const quarterLabel = (key: string) => {
  const m = QUARTER_RE.exec(key);
  return m ? `Q${m[2]} ${m[1]}` : key === TRIAL_KEY ? "Trial · December 2026" : key;
};

export type Header = { count: number; target: number; text: string; trial: boolean };

/** R18 / 8a: only 2027 quarters count. During the trial the header shows 0 and when counting starts. */
export function headerFor(res: Pick<ImprovementsResponse, "quarter" | "verified_count"> | null): Header {
  const quarter = res?.quarter ?? null;
  if (!quarter || !QUARTER_RE.test(quarter)) return { count: 0, target: TARGET, text: `0 of ${TARGET} verified · counting starts Q1 2027`, trial: true };
  const count = Math.max(0, res?.verified_count ?? 0);
  return { count, target: TARGET, text: `${count} of ${TARGET} verified this quarter`, trial: false };
}

export type EarlierGroup = { key: string; label: string; items: Improvement[]; trial: boolean };

/**
 * The current list as the API returns it (open entries + verified in this period), and the verified entries of earlier quarters, grouped
 * newest quarter first, the trial group always last and only when it has verified rows. A row appears once: an id already in the current
 * list (or an earlier group) is dropped.
 */
export function splitRows(current: Improvement[], earlier: { key: string; items: Improvement[] }[]): { current: Improvement[]; earlier: EarlierGroup[] } {
  const seen = new Set(current.map((r) => r.id));
  const groups: EarlierGroup[] = [];
  const ordered = [...earlier.filter((g) => g.key !== TRIAL_KEY), ...earlier.filter((g) => g.key === TRIAL_KEY)];
  for (const g of ordered) {
    const items = g.items
      .filter((r) => r.status === "verified" && !seen.has(r.id))
      .sort((a, b) => (b.verified_at ?? "").localeCompare(a.verified_at ?? ""));
    items.forEach((r) => seen.add(r.id));
    if (items.length) groups.push({ key: g.key, label: quarterLabel(g.key), items, trial: g.key === TRIAL_KEY });
  }
  return { current: sortCurrent(current), earlier: groups };
}

const STATUS_ORDER: Record<ImprovementStatus, number> = { verified: 0, live: 1, proposed: 2 };

/** Verified first (newest verification first), then live, then proposed (newest first). */
export function sortCurrent(rows: Improvement[]): Improvement[] {
  return [...rows].sort((a, b) =>
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    (b.verified_at ?? "").localeCompare(a.verified_at ?? "") ||
    b.created_at.localeCompare(a.created_at),
  );
}

const MARK_LIVE_ROLES = new Set(["pm", "admin", "super_admin"]);

export type RowActions = { markLive: boolean; verify: "show" | "own" | "none" };

/** Mirrors the RPC rules (migration 227): mark live = submitter or pm / admin / super_admin; verify = performance.verify_improvement and not the submitter. */
export function rowActions(item: Pick<Improvement, "status" | "submitted_by">, viewer: Viewer): RowActions {
  const own = item.submitted_by === viewer.userId;
  return {
    markLive: item.status === "proposed" && (own || MARK_LIVE_ROLES.has(viewer.role)),
    verify: item.status !== "live" ? "none" : own ? "own" : viewer.canVerify ? "show" : "none",
  };
}

export const STATUS_WORD: Record<ImprovementStatus, string> = { proposed: "Proposed", live: "Live", verified: "Verified" };
export const STATUS_PILL: Record<ImprovementStatus, string> = {
  proposed: "border-slate-200 bg-slate-50 text-slate-600",
  live: "border-[#BFDBFE] bg-[#EFF6FF] text-[#0063D6]",
  verified: "border-[#BBE5CC] bg-[#E9F7EF] text-[#1E7A47]",
};

/** "8 → 3" when both numbers are in; one side alone when only one is; null when neither. */
export function benefitText(item: Pick<Improvement, "metric_before" | "metric_after">): string | null {
  const b = item.metric_before?.trim();
  const a = item.metric_after?.trim();
  if (b && a) return `${b} → ${a}`;
  return b || a || null;
}

export const wikiHref = (pageId: string) => `/wiki?page=${encodeURIComponent(pageId)}`;

// ── Forms ──

export type AddForm = { title: string; description: string; wiki_page_id: string | null; status: "proposed" | "live" };
export type VerifyForm = { evidence: string; metric_before: string; metric_after: string; wiki_page_id: string | null };
export type FieldErrors = Partial<Record<string, string>>;

export const TITLE_MAX = 200;

export function validateAdd(f: AddForm): FieldErrors {
  const e: FieldErrors = {};
  if (!f.title.trim()) e.title = "Enter a title.";
  else if (f.title.length > TITLE_MAX) e.title = `Keep the title under ${TITLE_MAX} characters.`;
  return e;
}

/** Every verify field is required, the wiki page included (the API would fall back to the entry's page; the page asks for it explicitly). */
export function validateVerify(f: VerifyForm): FieldErrors {
  const e: FieldErrors = {};
  if (!f.evidence.trim()) e.evidence = "Say where it's used.";
  if (!f.metric_before.trim()) e.metric_before = "Enter the number before.";
  if (!f.metric_after.trim()) e.metric_after = "Enter the number after.";
  if (!f.wiki_page_id) e.wiki_page_id = "Pick the wiki page that documents it.";
  return e;
}

const ERROR_TEXT: Record<string, string> = {
  own_submission: OWN_SUBMISSION,
  not_permitted: "You don't have permission to do this.",
  not_found: "This improvement no longer exists. Refresh the page.",
  already_verified: "Someone already verified this. Refresh to see it.",
  not_live: "Mark it live before verifying it.",
  wiki_page_not_found: "That wiki page wasn't found.",
};

/** Capitalised, ending in a period only when it doesn't already end in . ! or ? */
export function sentence(v: string): string {
  const t = v.trim();
  if (!t) return "Check this field.";
  const c = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(c) ? c : `${c}.`;
}

/** Turns an error response into a form-level message and per-field messages. */
export function errorsFromResponse(status: number, body: unknown): { form: string | null; fields: FieldErrors } {
  const b = (body && typeof body === "object" ? body : {}) as { error?: unknown; fields?: unknown; unavailable?: unknown };
  const fields: FieldErrors = {};
  if (b.fields && typeof b.fields === "object") {
    for (const [k, v] of Object.entries(b.fields as Record<string, unknown>)) {
      fields[k] = v === "required" ? "This is required." : typeof v === "string" ? sentence(v) : "Check this field.";
    }
  }
  const code = typeof b.error === "string" ? b.error : "";
  if (b.unavailable || status === 503) return { form: "The improvements register isn't available yet.", fields };
  if (ERROR_TEXT[code]) return { form: ERROR_TEXT[code], fields };
  if (Object.keys(fields).length) return { form: null, fields };
  if (status === 401) return { form: "Your session ended. Sign in again.", fields };
  if (status === 403) return { form: ERROR_TEXT.not_permitted, fields };
  return { form: "Something went wrong. Try again.", fields };
}
