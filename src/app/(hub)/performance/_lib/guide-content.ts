// Task 585 — the Team Performance guide content: walkthroughs → steps → { text, image }. Pure data, no server imports (the check, the page, the
// image route and the upload script all read it). `image` is a storage key: the object `<key>.png` in the private `performance-guide` bucket
// (migration 231), or null for a step with no screenshot. Screenshots are never committed (they show real client data): they are uploaded by
// scripts/585-upload-guide-screenshots.ts. To change a step, edit its text or its image key here; to swap a screenshot, re-upload the file.

import { MEASURES, MINIMUM_SCORE, PROVISIONAL_BUSINESS_DAYS, SCORECARD_CACHE_SECONDS, TARGET_SCORE, WATCH_SCORE } from "@/lib/scorecard/score";
import { ESCALATION_DATA_USED, ESCALATION_RULES } from "@/lib/scorecard/escalation";
import { MEASURE_COPY, MEASURE_TARGET_TEXT } from "./measure-copy";
import { DEFAULT_THRESHOLD, MOOD_LABEL, REASON_LABEL } from "@/lib/desk/triage";
import { KIND_LABEL, TICKET_KINDS } from "@/lib/desk/ticket-kind";
import { SLA_DEADLINE_MODE, slaPolicyText } from "@/lib/scorecard/sla-deadline";
import { SLA_SEVERITY_LABEL, SLA_SEVERITY_ORDER, type SlaLimits } from "@/lib/scorecard/sla-versions";

export type GuideStep = { text: string; image: string | null };

// Task 624 / 638 — the SLA list's priority column in words. The days are the ones in force today (Settings › SLA deadlines, task 638), passed in by the Guide page;
// this file holds no numbers of its own. With no limits (not set up, or they could not be read) the step names the setting instead of guessing. The wording follows
// the SLA clock switch (task 605).
function slaLimitText(days: number): string {
  if (SLA_DEADLINE_MODE !== "calendar_days") return `within ${slaPolicyText(days, "business_days")}`;
  return days === 0 ? "the same day" : `within ${days} day${days === 1 ? "" : "s"}`;
}
function slaPriorityStepText(limits: SlaLimits | null): string {
  const clock = SLA_DEADLINE_MODE === "calendar_days"
    ? "Days are calendar days in Manila time (weekends count), and a ticket is on time if it's answered or fixed by the end of that day. A ticket keeps the days that were in force when it was created."
    : "The clock counts business hours only, 07:00–19:00 Mon–Fri Manila time.";
  if (!limits) return `On the SLA page each ticket also shows its priority, which sets its deadlines. The days for each priority are set by an admin in Settings › SLA deadlines. ${clock}`;
  const text = SLA_SEVERITY_ORDER.map((s) => {
    const r = slaLimitText(limits[s].reply), f = slaLimitText(limits[s].close);
    const word = SLA_SEVERITY_LABEL[s];
    return r === f ? `${word}: first reply and fix ${r}.` : `${word}: first reply ${r}, fixed ${f}.`;
  }).join(" ");
  return `On the SLA page each ticket also shows its priority, which sets its deadlines. These are today's days; an admin can change them in Settings › SLA deadlines, and a change applies only to tickets created after it. ${text} ${clock}`;
}
export type GuideWalkthrough = { id: string; title: string; summary?: string; steps: readonly GuideStep[] };

// Task 588 — "How the score is calculated". Every number comes from the code the score and the escalation run use (MEASURES, the score
// bands, MEASURE_COPY, ESCALATION_RULES), so the Guide can't drift from them. Plain language; no money amounts (D8).
const upTo = (n: number) => `${n - 0.1}`;
const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
function scoreSteps(): GuideStep[] {
  return [
    {
      text: `The six measures' points are added and rounded once to one decimal, out of 100. The bands are Stable (${TARGET_SCORE} or more), Watch (${WATCH_SCORE} to ${upTo(TARGET_SCORE)}), At risk (${MINIMUM_SCORE} to ${upTo(WATCH_SCORE)}) and Below ${MINIMUM_SCORE}. The score you see decides the band, so a raw 69.98 shows as 70.0 and is not Below ${MINIMUM_SCORE}. The score is calculated live from the six measures and refreshed every ${SCORECARD_CACHE_SECONDS / 60} minutes; a daily snapshot gives the "since yesterday" change.`,
      image: null,
    },
    ...MEASURES.map((m) => ({
      text: `${m.label} · ${m.weight} points · target ${lowerFirst(MEASURE_TARGET_TEXT[m.key])}. ${MEASURE_COPY[m.key].howPoints} Data used: ${MEASURE_COPY[m.key].dataUsed}`,
      image: null,
    })),
    {
      text: `If a measure has nothing to count, it earns full points ("nothing due"). Improvements are the exception: 0 verified earns 0 points. Quarters are calendar quarters in Manila time, starting with Q1 2027; December 2026 is a trial. A finished quarter stays provisional for ${PROVISIONAL_BUSINESS_DAYS} business days, then it is final. For every rule in full, click How the score works at the top of the Overview or on any measure page.`,
      image: null,
    },
    {
      text: `Escalation levels don't change the score. They warn you before an item slips. ${ESCALATION_RULES.map((r) => r.guide).join(" ")} Data used: ${ESCALATION_DATA_USED} The highest level that applies is the one kept, and people are alerted once each time an item is raised.`,
      image: null,
    },
  ];
}

// Task 611 — Desk ticket types (594), AI triage (596/606/609) and the daily triage digest (603). The rules come from the triage code:
// routeTriage (what Live does), neverHiddenBecause (Misdirected and staff senders), moodNeedsAlert (the mood alert) and DEFAULT_THRESHOLD.
// Task 619 — the needs-more-info step (618: display only, in Dry run and Live alike) and its digest section.
const kinds = TICKET_KINDS.map((k) => KIND_LABEL[k]).join(", ");
export const DESK_TICKET_STEPS: readonly GuideStep[] = [
  {
    text: `Mark a ticket's type. Every ticket in the Desk inbox has a Type control, on its row and on the ticket page: Request, or one of the kinds that are not a ticket (${kinds}). Anyone who can change a ticket's status can set it. A ticket marked as not a ticket is left out of SLA, On-time, escalation and the monthly spot-check draw. It stays in the Desk and is not deleted, and setting the type back to Request undoes it.`,
    image: "desk-tickets.type",
  },
  {
    text: "The Filtered view, in the inbox's status list, shows every ticket marked as not a ticket, whether a person or the AI tagged it. The Type filter narrows any view to Requests only or to one kind. If you find a real request in Filtered, set its type back to Request.",
    image: "desk-tickets.filtered",
  },
  {
    text: `AI triage. Every new ticket, by email or from StackShift, is read by AI when it arrives. It decides whether it's a ticket or not (and which kind), suggests a severity, reads the client's mood and says whether the client needs to send more information, each with a quote from the message. Admins choose the mode in Settings › Desk triage: Off, Dry run (the answer is only recorded; nothing changes) or Live. In Live, a ticket gets the AI's severity as its priority, unless an admin has turned off "AI sets the priority" (then the priority stays Normal for email, and for StackShift tickets the help desk's own). When the AI is at least as sure as the threshold (${DEFAULT_THRESHOLD}% unless an admin changes it) that something is not a ticket, it is tagged with its kind and the sender gets no "ticket created" email. Two cases are never hidden and stay normal tickets: when the AI says ${REASON_LABEL.misdirected}, and when the sender is WebriQ staff. If the AI is unsure, fails or doesn't answer in time, the message stays a normal ticket, as it did before triage. The ticket page shows the AI's call, how sure it was and the words it went on.`,
    image: "desk-tickets.triage",
  },
  {
    text: `Mood chips. When the client's mood isn't neutral, the inbox row shows a chip: "${MOOD_LABEL.IRATE} client", "${MOOD_LABEL.FRUSTRATED} client" or "${MOOD_LABEL.SATISFIED} client". In Live, the people chosen in Settings › Desk triage (by default the PMs on the customer's projects) are alerted when a client is ${MOOD_LABEL.IRATE}, or ${MOOD_LABEL.FRUSTRATED} on a High or Critical ticket, unless an admin has turned off "Alert about upset clients" (the chip still shows). If the mood is wrong, open the ticket and pick the right one under AI triage (Client mood). The ticket then shows what the AI said next to your correction.`,
    image: "desk-tickets.mood",
  },
  {
    text: `Needs more info. For a real ticket, the AI also says whether work can start or the client must send more first, and lists what's missing (for example the page URL, a screenshot, steps to reproduce or a login), with the words it went on. The ticket page shows it under AI triage as "Needs more info", and the inbox row shows a "Needs info" chip; hover it to see the list. It only shows, in Dry run and Live alike: it never changes the ticket or replies to the client. Reply and ask the client for what's missing.`,
    image: "desk-tickets.needs-info",
  },
  {
    text: "The AI verdicts view, in the inbox's status list, shows the tickets the AI said are not a ticket and the ones it was unsure about. Open each one: if it's a real request, set its type to Request; if it isn't a ticket, pick its kind. The AI reads a ticket only once, when it arrives, so it never changes your choice back.",
    image: "desk-tickets.ai-verdicts",
  },
  {
    text: `The AI triage digest arrives in the bell at 08:00 Manila, Monday to Friday, for the people an admin chose in Settings › Desk triage (by default all admins and all PMs), and by email too when the escalation email mode is Live (to the Send emails to addresses when that is set to Only these addresses). It covers everything since the last digest (Monday's covers the weekend) and opens the AI verdicts view. Assignees, Assigned PMs and Project owner PMs get a digest of only their own tickets; all admins, all PMs, all developers and named people get the full one. Spam, newsletters and tickets with no customer appear only in the full digest. Review two sections first: "Kept as tickets (AI said not a ticket)", the ${REASON_LABEL.misdirected} calls and staff senders, and "AI unsure", the calls under the threshold; set the type where it's wrong. "Hidden as not a ticket": skim it for real requests. "Corrected by staff": mistakes already fixed, for the record. "Mood alerts sent": check that the people alerted have followed up. "Needs more info": tickets where the client must send more; check that someone has asked them. In Dry run, "Hidden as not a ticket" reads "Would have been hidden" and "Kept as tickets" reads "Would be kept".`,
    image: "desk-tickets.digest",
  },
];

// Task 612 — the pages follow the list; alerts don't (Allen, 2026-12-10).
export const PAGES_FOLLOW_SCOPE_TEXT =
  "Every Team Performance page (Overview, the measures, Escalations, Exceptions) shows only the counted projects. Escalations, Exceptions and Waiting on a decision also say how many more sit on projects that don't count. Escalation alerts, the daily digests and the risk chips on Tasks and in the Desk still cover every project.";

function buildGuide(limits: SlaLimits | null): readonly GuideWalkthrough[] {
  return [
  {
    id: "open", title: "Open Team Performance", summary: "For PMs and admins. It tracks the team, never individuals.",
    steps: [
      { text: "In the sidebar, click Team Performance. The group opens with Overview, Escalations, Exceptions, Spot-checks, Improvements, Quarter history and this Guide.", image: "open.sidebar" },
    ],
  },
  {
    id: "overview", title: "Read the Overview",
    steps: [
      { text: "The top shows today's team score out of 100 and its band: Stable, Watch, At risk or Below 70. The target is 90 and the minimum is 70. Use the quarter picker on the right to look at another quarter: a past quarter appears there once it is final, and shows its frozen score (numbers only, no item lists). December 2026 is a trial and doesn't count toward any quarter.", image: "overview.score" },
      { text: "Under the chart are the six measures: On-time, SLA, First pass, Rework, Process and Improvements. Each tile shows the result, the points it earns and its target. Click a tile to see how it's calculated.", image: "overview.tiles" },
      { text: "Needs attention lists the most urgent escalated items; click All escalations for the full list. Waiting on a decision counts what needs a PM or admin: deadline changes, client outcomes, the monthly spot-check and improvements to verify. Click a line to go there.", image: "overview.attention" },
    ],
  },
  { id: "score", title: "How the score is calculated", summary: "Where the number comes from, measure by measure, and what each escalation level means.", steps: scoreSteps() },
  {
    id: "measure", title: "Check one measure",
    steps: [
      { text: "A measure page shows the calculation in plain numbers, a What if? row showing how many points one more or one fewer item would give, what counts and what isn't held against us, and the items counted this quarter with their outcome.", image: "measure.detail" },
      { text: slaPriorityStepText(limits), image: null },
    ],
  },
  {
    id: "deadline", title: "Decide a deadline change", summary: "When a due date moves later, the person moving it picks a reason. A PM who isn't on the project, or an admin, decides whether it's excused.",
    steps: [
      { text: "Open Team Performance › Exceptions. Pending shows the deadline changes waiting for a decision. Each card shows the reason, the old and new date, and when it was logged. Cards marked Needs a reason wait for the person who moved the date to add one.", image: "deadline.list" },
      { text: "Read the reason and the note, then choose. Approve or Acknowledge excuses the change; Reject keeps the original date for scoring. A change logged after the deadline is marked \"Logged too late to excuse\": it can be acknowledged but still counts as late. Only admins decide changes on items with no project.", image: "deadline.decide" },
    ],
  },
  {
    id: "outcome", title: "Record a client outcome",
    steps: [
      { text: "When a PM or admin moves work out of For client approval, the Hub asks what the client said: Accepted, Accepted with minor changes, a major correction (Not done as instructed, Client changed their mind, or New scope, each with a note), or New request. Anything that was missed is listed under Client outcomes to record on the Exceptions page. When every outcome is in, it says so.", image: "outcome.list" },
    ],
  },
  {
    id: "escalation", title: "Handle an escalation", summary: "Each morning at 07:00 Manila (Mon–Fri) the Hub checks every task and Desk ticket and raises a risk level when one is close to slipping.",
    steps: [
      { text: "You're told in the bell at the top right (and by push). Overdue items come together in one daily digest. For what each level means (Stale, High risk, Critical, Overdue and All hands), see How the score is calculated.", image: null },
      { text: "The level also shows as a chip on the task's row in the project's Tasks list.", image: "escalation.chip" },
      { text: "Desk tickets show the same chip in the Desk inbox.", image: "escalation.desk" },
      { text: "Open the item and fix what's behind it: finish the work, log time or a comment if it's moving, or move the date with a reason if the plan has changed. A closed or finished item clears at the next morning's run.", image: "escalation.item" },
    ],
  },
  {
    id: "escalations-page", title: "The Escalations page",
    steps: [
      { text: "Team Performance › Escalations lists the escalated items that count (tasks on counted projects, and tickets whose customer has a counted project or no customer), most urgent first, each with its project, assignees, due date, last activity and how people were notified. A line at the top says how many more sit on projects that don't count; their alerts and chips still go out. \"No one to notify\" means the item reached nobody; admins can fix that in Settings › Escalation.", image: "escalations-page.list" },
      { text: "Use the chips at the top (Critical, Overdue, High risk, Stale) to see one level at a time.", image: "escalations-page.filter" },
    ],
  },
  {
    id: "desk-tickets", title: "Desk tickets: not a ticket, AI triage, mood and missing info",
    summary: `Only real requests count. Mail that isn't a ticket (${kinds}) is tagged so it doesn't count against SLA, and AI helps sort new tickets as they arrive.`,
    steps: DESK_TICKET_STEPS,
  },
  {
    id: "spot-check", title: "Review a spot-check", summary: "Each month the Hub draws a sample of last month's closed work. Each item is reviewed by a PM or admin who isn't on that project.",
    steps: [
      { text: "Open Team Performance › Spot-checks. The top shows how many items are reviewed and passing, and the due date. Items not reviewed by the due date count as failed.", image: "spot-check.list" },
      { text: "Click an item to open its checklist. Mark each line Pass or Fail, add a note if it helps, then Save. An item passes only if every line passes.", image: "spot-check.review" },
    ],
  },
  {
    id: "improvement", title: "Log and verify an improvement", summary: "An improvement counts in the quarter it's verified. Verified means live, used in real work, documented in the wiki, with a measured benefit, and checked by someone who didn't submit it.",
    steps: [
      { text: "Open Team Performance › Improvements. The top shows how many are verified against the target of 3 a quarter.", image: "improvement.list" },
      { text: "Click Add improvement. Give it a title, say what changed and what it should improve, link the wiki page, and choose Proposed (not in use yet) or Live (already in use). Then Save improvement. When it's live, ask a colleague to verify it; you can't verify your own.", image: "improvement.log" },
    ],
  },
  {
    id: "settings", title: "Admins: Settings",
    steps: [
      { text: "Admins only. Settings has a sidebar on the left with one section at a time: Test data, Role permissions, Escalation, Projects that count, Desk triage, Ticket check, Desk reminder, SLA deadlines, AI reply and StackShift tools (on a phone, a row of buttons at the top). Open Escalation for the run settings: the go-live date (only items due on or after it escalate), the email mode (Off, Dry run that logs who would be emailed, or Live), the email cap per run, and Send emails to: the normal recipients, or only up to 5 addresses (for testing; every email is then marked \"[TEST for <name>]\"). Send emails to applies to escalation emails, the AI triage digest and mood alerts. In-app notices are not affected by the email mode or Send emails to: they always go to the real people. Below, each level has who hears about it (Assignees, Assigned PMs, or named people) and its channels. For a Desk ticket, Assigned PMs are the PMs on that customer's projects. If the customer has no PM, the setting \"If a ticket's customer has no PM, alert\" decides: All PMs (the default), Nobody, or named people. Add a named person, such as the desk lead, to reach someone about every ticket. Mood alerts have their own picker, Settings › Desk triage › \"Mood alerts go to\", with the same roles; by default they go to the customer's PMs, or to the fallback above when there is none. Picking a whole group (All PMs, All developers or All admins) also sends a phone push to the whole group. Deactivated people and people without Desk › Inbox access are skipped.", image: "settings.escalation" },
      { text: "Ticket check (Settings › Ticket check): every morning at 05:00 Manila the Hub looks at every ticket in Desk › Tickets that is not closed (Open, On hold, Escalated, In progress, Ready for QA) and tells people about the ones that need a look: no one assigned, no severity, past due, no due date, no update for 3 days, on hold for more than 7 days, or escalated. It only reports; it never changes a ticket. Each person gets one digest with only the tickets they may see, as a bell notice and an email, and nothing if they have none. In Settings, an admin turns the check On or Off, picks Mon–Fri or every day, sets the 3 and 7 days, switches each check on or off, and chooses who is told: Assignees, Assigned PMs, Project owner PM, All PMs, All developers, All admins and named people. Assignees, Assigned PMs and Project owner PM get only their own tickets; the group roles (All PMs, All developers, All admins) and named people get everything. The AI suggestions switch adds an \"AI suggests\" severity for tickets with none and a one-line \"what is needed\" for stale and on-hold tickets; they are never saved to the ticket, so set the severity by hand. Emails follow Settings › Escalation (the email mode and Send emails to), and test-data tickets only reach Test Users.", image: null },
      { text: "Desk reminder (Settings › Desk reminder): every day at 06:00 Manila, weekends included, the Hub sends one list of the Desk tickets that are still open: Reply due today, Close due today and Overdue (the first reply or the close is past due). Each line has the ticket number, subject, customer, severity, why it is listed and a link to the ticket. A ticket is listed once, Overdue first. Each person gets their list as a bell notice and an email, and nothing is sent on a day with nothing due. In Settings an admin turns it On or Off and chooses who gets it: Assignees, Assigned PMs, Project owner PM, All PMs, All developers, All admins and named people. On a Desk ticket, Assignees are the staff who replied in the thread, Assigned PMs are the customer's PMs (if it has none, the Escalation \"no PM\" setting decides), and Project owner PM is the owner of the customer's projects. Assignees, Assigned PMs and Project owner PM get only their own tickets; the group roles (All PMs, All developers, All admins) and named people get the full list. Clients, deactivated users and roles that can't open Desk › Inbox are skipped, and Settings says so next to a named person. Test tickets, tickets tagged as not a ticket, deleted tickets, tickets of customers with no project that counts, and tickets an admin counted as Met in the December trial are left out, so the dates match the Deadlines card on each ticket. Emails follow Settings › Escalation (the email mode and Send emails to).", image: null },
      { text: "AI reply (Settings › AI reply): controls the Suggest reply button in the Desk Reply box. An admin can switch Suggest reply off for everyone (the button disappears; role permissions still decide who has it when it is on), write tone and house rules of up to 1,000 characters that are used in every draft, choose whether the AI reads knowledge base articles and the team's past replies to the same customer (and how many days back, 7 to 365), and pick the draft length: short (about 80 words), medium (about 180, the default) or long (about 300). The house rules shape style and wording only: they cannot override the fixed rules or a staff member's own instruction, and everyone who can use Suggest reply can read them. Customers excluded from AI, test-data rules and the rule that internal articles are never quoted or linked always apply. When our reply is already the latest message on the ticket, the button shows a short note and, without an instruction, writes a short follow-up (about 60 words) instead of repeating the answer; with an instruction it does what the instruction says, and the draft length above applies. Drafts never state a cause nobody confirmed. The AI never sends anything; it only writes a draft.", image: null },
      { text: `Which projects count: admins choose the projects Team Performance scores for each quarter (Settings → Projects that count). Tickets count when their customer has at least one counted project. With no list for a quarter, every project counts. A change after the quarter starts needs a reason and shows on the Exceptions page, and a project added mid-quarter counts from the next quarter. ${PAGES_FOLLOW_SCOPE_TEXT}`, image: null },
      { text: "Count a ticket as Met (December 2026 trial only): on the SLA page an admin can open Count as Met on a late or missed ticket, write a reason of at least 10 characters and save. The ticket then counts as Met, and the row shows the reason. Remove undoes it. Every override is listed on the Exceptions page. Escalation and the Desk are not affected.", image: null },
      { text: "SLA deadlines (Settings › SLA deadlines): set how many days each severity (Critical, High, Normal, Low) gets for the first reply and for closing a Desk ticket. Days are Manila calendar days, weekends and holidays count, and 0 means the same day. Change a number, click Save changes and confirm; Save stays off until something differs. A change applies only to tickets created after you save it: earlier tickets keep the days they started with, so past results and finished quarters don't change. The change history under the numbers shows who changed what and when.", image: null },
    ],
  },
  {
    id: "checklists", title: "Daily, weekly and monthly checklists",
    steps: [
      { text: "Every day (PMs, about 10 minutes): act on your High risk and Critical items before they go Overdue, give on-hold items a reason, decide deadline changes on other PMs' projects, oldest first, and record any missing client outcomes. Check the 08:00 AI triage digest and correct any wrong AI call, and ask the client for what's missing on tickets marked Needs info.", image: null },
      { text: "Every day (admins, about 5 minutes): check the score band and anything new under Needs attention, and decide deadline changes on items with no project.", image: null },
      { text: "Every week: look for anything sitting at Overdue or marked \"No one to notify\", and nudge any decision pending for more than a week. Admins: look through the Desk inbox's Filtered view for real requests tagged by mistake.", image: null },
      { text: "Every month (from the 1st): review your spot-check items within 8 business days of the draw, and get improvements verified by someone else.", image: null },
      { text: "Every quarter: check that pending exceptions are decided before the quarter freezes, then look at Quarter history for the measures that lost points.", image: null },
    ],
  },
];
}

/** The Guide with no SLA numbers (checks, and any page that has no limits). The Guide page uses guideFor(limits). */
export const GUIDE: readonly GuideWalkthrough[] = buildGuide(null);
/** The Guide with the SLA days in force today (task 638). */
export const guideFor = (limits: SlaLimits | null): readonly GuideWalkthrough[] => buildGuide(limits);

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
