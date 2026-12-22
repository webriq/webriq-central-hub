"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft, ArrowRight, Check, CheckCircle2, Circle, Clock, CloudUpload,
  FileText, Plus, Trash2, Sparkles, AlertTriangle, ListChecks, X, Eye, Pencil,
  Monitor, Tablet, Smartphone, Folder, Lock, LayoutGrid, List, Code2,
  MoreVertical, FolderPlus, FolderInput, Share2, ChevronRight, Loader2,
  Users, Crown, ArrowRightLeft, CircleQuestionMark, FileSpreadsheet, FileImage,
  FileCode2, Link2, KeyRound, FolderOpen, RefreshCw,
} from "lucide-react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { html as htmlLang } from "@codemirror/lang-html";
import { markdown as markdownLang } from "@codemirror/lang-markdown";
import { githubLight } from "@uiw/codemirror-theme-github";
import { marked } from "marked";
import * as XLSX from "xlsx";
import mammoth from "mammoth";
import { cn } from "@/lib/utils";
import { usePermissions } from "@/components/permissions-provider";
import { can } from "@/lib/permissions/can";
import { uploaderByLabel } from "@/lib/uploads/uploader-label";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { stepKeyToWizardParams } from "./_wizard-step-params";

// CodeMirror uses browser-only APIs — dynamic-imported with ssr:false, same isolation
// pattern this codebase already uses for recharts.
const CodeMirror = dynamic(() => import("@uiw/react-codemirror"), { ssr: false });
import { getPhaseByNumber, internalDeliverablesForSubPhase } from "@/config/customer-phases";
import { isBrowserImage } from "@/config/design-file-types";
import { mustDownloadFile } from "@/lib/uploads/inline-safety";
import type { InternalDeliverableConfig } from "@/config/customer-phases";
import type { OnboardingInternalDeliverableRow, Database } from "@/types/database";
import type { ProgrammeDeliverableRow } from "@/lib/programme/view-model";
import type { SaveStatus } from "@/types/onboarding";
import SaveIndicator from "@/components/onboarding/save-indicator";
import { POWERPOINT_MIME_TYPES, POWERPOINT_PREVIEWABLE_MIME_TYPES } from "@/config/powerpoint-types";
import { useProjectsBase } from "@/app/(hub)/projects/[classification]/[projectId]/_use-projects-base";

// Task 514 — `uploader_name` comes from GET/POST /assets (511); absent/null renders "by Unknown".
type AssetRow = Database["public"]["Tables"]["customer_assets"]["Row"] & { uploader_name?: string | null };
type AssetFolder = Database["public"]["Tables"]["customer_asset_folders"]["Row"];

type ContactEntry = { fullName: string; position: string; email: string; phone: string; socialMedia: string };

const EMAIL_RE = /^\S+@\S+\.\S+$/;
const PHONE_RE = /^[+\d][\d\s\-().]{6,19}$/;

function isValidEmail(v: string): boolean {
  return EMAIL_RE.test(v.trim());
}

function isValidPhone(v: string): boolean {
  return PHONE_RE.test(v.trim());
}

function isValidUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function stripHtml(html: string): string {
  return html.replace(/<[^>]*>/g, "").trim();
}

// Thin shadcn Tooltip composition for icon-only buttons throughout this file — wraps a single
// child (the actual button/element, which keeps its own aria-label for a11y) via Base UI's
// `render` prop instead of duplicating <Tooltip><TooltipTrigger><TooltipContent> at every call
// site. `side` defaults to "top" but every call site picks whichever side keeps the bubble clear
// of nearby text per the surrounding layout.
function IconTip({ label, side = "top", children }: { label: string; side?: "top" | "bottom" | "left" | "right"; children: React.ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}

// Task 146's read-only mode (pm on steps 1-5/7, or any role once past the active phase) hides
// the add/upload controls entirely — this renders in their place so the restriction is visible
// (message + not-allowed cursor) instead of the control just silently disappearing. `compact` is
// for the inline "add row" spots (contacts, tags); the default box matches an upload dropzone's
// footprint so the layout doesn't jump when the real dropzone would've been there.
function ReadOnlyHint({ compact }: { compact?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center gap-1.5 text-[#5F6A88] cursor-not-allowed select-none",
        compact
          ? "text-[11px] mt-1"
          : "justify-center rounded-2xl border border-dashed border-[#E2E7F2] bg-[#F9FAFD] py-4 text-[12px]"
      )}
    >
      <Lock size={compact ? 10 : 13} />
      Read-only — you don&apos;t have edit access to this step.
    </div>
  );
}

// Wraps arbitrary body HTML in a self-contained, readable document (headings, code blocks,
// tables, blockquotes styled) — shared by the Markdown viewer/preview (below) and the Docx
// thumbnail/preview (mammoth's converted HTML, see DocxFilePreview), since both just need
// unstyled body markup dressed up the same way.
function htmlBodyDocument(body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.65; color: #1e293b; max-width: 760px; margin: 0 auto; padding: 32px 24px; }
    h1, h2, h3, h4 { font-weight: 700; line-height: 1.3; margin-top: 1.5em; margin-bottom: 0.5em; }
    h1 { font-size: 1.85em; } h2 { font-size: 1.45em; } h3 { font-size: 1.15em; }
    p { margin: 0.75em 0; }
    a { color: #3358f4; }
    code { background: #f1f5f9; padding: 0.15em 0.4em; border-radius: 4px; font-size: 0.9em; }
    pre { background: #0f172a; color: #e2e8f0; padding: 14px 16px; border-radius: 8px; overflow-x: auto; }
    pre code { background: none; padding: 0; color: inherit; }
    blockquote { border-left: 3px solid #cbd5e1; margin: 1em 0; padding: 0.25em 1em; color: #64748b; }
    table { border-collapse: collapse; width: 100%; margin: 1em 0; }
    th, td { border: 1px solid #e2e8f0; padding: 6px 10px; text-align: left; }
    img { max-width: 100%; }
    ul, ol { padding-left: 1.4em; }
    hr { border: none; border-top: 1px solid #e2e8f0; margin: 2em 0; }
  </style></head><body>${body}</body></html>`;
}

// `marked.parse()` alone only returns unstyled body markup, not a full styled page.
function markdownToHtmlDocument(md: string): string {
  return htmlBodyDocument(marked.parse(md, { async: false }) as string);
}

interface OnboardingWizardProps {
  project: {
    id: string;
    name: string;
    customer_id: string;
    project_id: string | null;
    company_name: string;
    contact_name: string | null;
    contact_email: string | null;
    primary_contact_phone: string | null;
  };
  deliverables: ProgrammeDeliverableRow[];
  internalDeliverables: OnboardingInternalDeliverableRow[];
  wizardData: Record<string, unknown>;
  currentDay: number;
  // Task 146: pm gets read-only steps 1-5/7, full Step 6 file/folder access, no checklist
  // editing anywhere, and no Complete Phase 1 action. Developer never reaches this component.
  role: string | null;
  // Task 160: whether Phase 1 is still the project's DB-active phase. false once Phase 1 has
  // been jumped past (status becomes "skipped"/"completed") — locks every step, including
  // storage-kb (no PM carve-out), for every role. Viewing existing content/files stays available.
  isPhaseActive: boolean;
  initialStepKey?: string;
  onBack: () => void;
  // The API returns the bare row (no phase_number) — callers merge it over the row they hold.
  onDeliverableChange: (updated: Partial<ProgrammeDeliverableRow> & { id: string }) => void;
  onInternalDeliverableChange: (updated: OnboardingInternalDeliverableRow) => void;
  // Task 156 — Phase 1 access management moved here from the Timeline page (_onboarding-detail
  // .tsx), which still owns the actual phase1Members state/handlers and the Wizard-entry
  // restriction gate; this component only renders the UI and calls the passed-down handlers.
  canManagePhase1: boolean;
  phase1Members: WizardMemberRow[];
  phase1Busy: boolean;
  phase1Error: string | null;
  onAddPhase1Member: (userId: string) => void;
  onRemovePhase1Member: (userId: string) => void;
  onTransferPhaseOwnership: (userId: string) => void;
}

// Mirrors _onboarding-detail.tsx's MemberRow exactly — duplicated locally (not imported) to
// avoid a circular import between the two files (OnboardingDetail imports OnboardingWizard),
// matching this codebase's page-scoped-UI convention of inlining small shared shapes.
type WizardMemberRow = { id: string; user_id: string; is_owner: boolean; full_name: string | null; role: string | null };

// HTML Mockup editor's preview-pane viewport presets — 768/390 are standard tablet/mobile
// breakpoints, not on Tailwind's spacing scale, hence the arbitrary-value width classes.
const PREVIEW_SIZES = [
  // `width` is the virtual/design viewport the page renders at, scaled to fit the actual
  // preview pane (see the scale-to-fit logic in HtmlEditorModal) — not the pane's own width.
  // Desktop needs a real desktop width (not 100% of the pane, which is usually narrower than
  // the page's own responsive breakpoint, e.g. 900px, and would trigger its mobile layout
  // instead) — 1280px matches Tailwind's `xl` breakpoint.
  { key: "full", label: "Desktop", icon: Monitor, width: 1280 },
  { key: "tablet", label: "Tablet", icon: Tablet, width: 768 },
  { key: "mobile", label: "Mobile", icon: Smartphone, width: 390 },
] as const;
type PreviewSizeKey = (typeof PREVIEW_SIZES)[number]["key"];

// Storage/KB File Explorer — role-picker options, copied from the Customers → Assets tab's
// "Add Asset" modal (src/app/(hub)/customers/[customerId]/client.tsx) to keep the same
// visual/behavioral convention, per this codebase's page-scoped UI rule (inline the pattern
// rather than importing a component across two otherwise-unrelated pages).
const ASSET_ROLE_OPTIONS = [
  { value: "super_admin", label: "Super Admin" },
  { value: "admin", label: "Admin" },
  { value: "pm", label: "PM" },
  { value: "developer", label: "Developer" },
] as const;
const ASSET_ROLE_LABELS: Record<string, string> = Object.fromEntries(ASSET_ROLE_OPTIONS.map((r) => [r.value, r.label]));

// Type badge for the Credentials & links list (task 140) — copied from the Customers →
// Assets tab (src/app/(hub)/customers/[customerId]/client.tsx) per the page-scoped UI
// convention, same as ASSET_ROLE_OPTIONS above.
const ASSET_TYPE_LABELS: Record<"link" | "credential", string> = { link: "LINK", credential: "CRED" };
const ASSET_TYPE_CLS: Record<"link" | "credential", string> = { link: "bg-[#E5F1FF] text-[#007BFF]", credential: "bg-[#FFF3D6] text-[#8A5A00]" };
const assetTypeCls = (type: "link" | "credential") => ASSET_TYPE_CLS[type];

function formatFileSize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// `finishing` covers the gap XHR's `upload.onprogress` can't see: it only tracks bytes
// leaving the browser, so it hits 100 as soon as the request body is fully sent — before the
// server has processed/stored the file and before the second (asset-record) request even
// starts. Without a distinct state here, the bar sits at "100%" doing nothing for that whole
// window, which reads as broken/frozen instead of still working.
// `stage` is only ever set by the HTML Mockup step — every other step's upload progress entry
// resolves and clears once "finishing" completes. HTML Mockup keeps its entry alive one phase
// longer ("generating") while the paired MD build spec is produced, so the bar reads as one
// continuous action instead of finishing early and then the file list changing again on its own.
type UploadProgressEntry = { id: string; name: string; progress: number; finishing?: boolean; stage?: "generating" };
type UploadedAsset = { path: string; filename: string; size: number; mimeType: string };
type MockupSpecStatus = "generating" | "ready" | "error";

// XMLHttpRequest (not fetch) is required here specifically because it's the only browser API
// that exposes real upload byte-progress (`upload.onprogress`) — used by every `handle*Upload`
// step handler below to drive a live per-file progress bar.
function uploadFileWithProgress(url: string, formData: FormData, onProgress: (pct: number) => void): Promise<UploadedAsset> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error("Failed to upload file"));
        }
      } else {
        let message = "Failed to upload file";
        try { message = JSON.parse(xhr.responseText).error ?? message; } catch { /* keep default */ }
        reject(new Error(message));
      }
    };
    xhr.onerror = () => reject(new Error("Failed to upload file"));
    xhr.send(formData);
  });
}

// Phase 1 completion transition — content sourced from the QBR spec's own "2.4 Phase 1
// Checklist (Item Completion Criteria)" table. Presented as narrative context for what
// Phase 1 covered, not as a live-validated readiness gate — none of these 6 map to a real
// queryable signal today (e.g. "all team members have access" has no membership model to
// check), so this is a fixed animated sequence, not derived from actual per-item status.
const PHASE1_COMPLETION_CRITERIA = [
  { label: "Kickoff meeting held", detail: "Meeting notes filed" },
  { label: "Storage folder created", detail: "All team members have access" },
  { label: "PF knowledge base live", detail: "All KB categories populated" },
  { label: "All 8 deliverables filed", detail: "Correct sub-folders, accessible" },
  { label: "HTML mockup complete", detail: "Internal review approved" },
  { label: "Client call completed", detail: "Written sign-off received" },
] as const;
const PHASE1_TRANSITION_STAGGER = 0.22; // seconds between each criterion animating in

const phase1 = getPhaseByNumber(1);
const STEPS = phase1.deliverables; // 7 sub-phases, in day order

// Task 156 — Phase 1 access management, relocated here from the Timeline page's AccessPanel
// (task 153/155) since managing who's on this specific phase belongs inside the phase's own
// workspace. Role-filtered <select> add-pickers (small bounded pools, matching task 155's
// scope decision for Phase 1 — search-to-add stayed project-members-only). Panel container
// mirrors renderPermissionsPanel's existing shape in this file for visual consistency.
function PhaseAccessPanel({
  members, staffDirectory, busy, error, onAdd, onRemove, onTransferOwnership, onClose,
}: {
  members: WizardMemberRow[];
  staffDirectory: { id: string; full_name: string | null; role: string }[];
  busy: boolean;
  error: string | null;
  onAdd: (userId: string) => void;
  onRemove: (userId: string) => void;
  onTransferOwnership: (userId: string) => void;
  onClose: () => void;
}) {
  const textMuted = "text-[#5F6A88]";
  const textPrimary = "text-[#0B1533]";
  const memberIds = new Set(members.map((m) => m.user_id));

  const marketingOptions = staffDirectory
    .filter((p) => p.role === "marketing" && !memberIds.has(p.id))
    .map((p) => ({ id: p.id, label: p.full_name ?? "Unnamed" }));
  const pmOptions = staffDirectory
    .filter((p) => p.role === "pm" && !memberIds.has(p.id))
    .map((p) => ({ id: p.id, label: p.full_name ?? "Unnamed" }));

  const renderSelect = (options: { id: string; label: string }[], placeholder: string) => (
    <select
      value=""
      disabled={busy || options.length === 0}
      onChange={(e) => { if (e.target.value) onAdd(e.target.value); e.target.value = ""; }}
      className={cn(
        "rounded-full border border-dashed px-2.5 py-1 text-[11px] disabled:opacity-50",
        "bg-white border-[#E2E7F2] text-[#5F6A88]"
      )}
    >
      <option value="">{options.length === 0 ? "No one available" : placeholder}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>{o.label}</option>
      ))}
    </select>
  );

  return (
    <div className={cn("flex flex-col gap-2 px-3 py-2.5 rounded-lg mb-3 border", "bg-[#F4F6FB] border-[#EDF0F7]")}>
      <div className="flex items-center justify-between">
        <span className={cn("text-[10px] font-semibold uppercase tracking-wide", textMuted)}>Phase 1 access — owner + assigned Marketing/PM</span>
        <IconTip label="Close">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close access management"
            className={cn("p-2 rounded-md cursor-pointer border-none bg-transparent transition-colors", textMuted, "hover:bg-[#E2E7F2]")}
          >
            <X size={12} />
          </button>
        </IconTip>
      </div>
      {error && <p className="text-[11px] text-[#C0392B]">{error}</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        {members.length === 0 && <span className={cn("text-[11.5px]", textMuted)}>No members yet — open to any Marketing/PM.</span>}
        {members.map((m) => (
          <div key={m.user_id} className={cn("inline-flex items-center gap-1.5 rounded-full border py-1 pl-1 pr-2 text-[11.5px]", "border-[#E2E7F2] bg-white")}>
            <div className="flex h-5 w-5 items-center justify-center rounded-full bg-[#E5F1FF] text-[9px] font-bold text-[#007BFF]">
              {(m.full_name ?? "?").slice(0, 1).toUpperCase()}
            </div>
            <span className={cn("font-medium", textPrimary)}>{m.full_name ?? "Unnamed"}</span>
            <span className={textMuted}>{m.role ?? ""}</span>
            {m.is_owner && <Crown size={11} className="text-[#8A5A00]" aria-label="Owner" />}
            {!m.is_owner && (m.role === "marketing" || m.role === "admin" || m.role === "super_admin") && (
              <IconTip label="Transfer ownership to this person">
                <button
                  type="button"
                  onClick={() => onTransferOwnership(m.user_id)}
                  disabled={busy}
                  aria-label="Transfer ownership to this person"
                  className={cn("cursor-pointer rounded-full border-none bg-transparent p-2 transition-colors disabled:opacity-50", textMuted, "hover:text-[#007BFF]")}
                >
                  <ArrowRightLeft size={11} />
                </button>
              </IconTip>
            )}
            {!m.is_owner && (
              <IconTip label="Remove">
                <button
                  type="button"
                  onClick={() => onRemove(m.user_id)}
                  disabled={busy}
                  aria-label={`Remove ${m.full_name ?? "person"}`}
                  className={cn("cursor-pointer rounded-full border-none bg-transparent p-2 transition-colors disabled:opacity-50", textMuted, "hover:text-[#C0392B]")}
                >
                  <X size={11} />
                </button>
              </IconTip>
            )}
          </div>
        ))}
        {renderSelect(marketingOptions, "+ Add marketing agent")}
        {renderSelect(pmOptions, "+ Add PM")}
      </div>
      <p className={cn("flex items-center gap-1 text-[10.5px]", textMuted)}>
        Adding a PM unlocks Step 6 (Storage folder + KB) for them, and adds them as a project
        member (visible on the Onboarding list) automatically.
      </p>
    </div>
  );
}

export default function OnboardingWizard({
  project, deliverables, internalDeliverables, wizardData, currentDay, role, isPhaseActive, initialStepKey,
  onBack, onDeliverableChange, onInternalDeliverableChange,
  canManagePhase1, phase1Members, phase1Busy, phase1Error,
  onAddPhase1Member, onRemovePhase1Member, onTransferPhaseOwnership,
}: OnboardingWizardProps) {
  const projectsBase = useProjectsBase();
  const router = useRouter();
  const [phase1AccessOpen, setPhase1AccessOpen] = useState(false);
  const [stepIdx, setStepIdx] = useState(() => {
    const idx = STEPS.findIndex((s) => s.key === initialStepKey);
    return idx >= 0 ? idx : 0;
  });
  // Task 150(c): keeps the ?phase=&deliverable= query params in sync with every step transition
  // (Continue, Back-within-wizard, Steps-indicator jump) without threading router.push through
  // each of those call sites individually. Ref starts at the step already reflected by the URL
  // on mount (either the server-rendered searchParams, or the plain project URL the parent
  // pushed to just before opening the wizard) so mount itself never fires a redundant push.
  const lastPushedStepKeyRef = useRef(STEPS[stepIdx].key);
  useEffect(() => {
    const key = STEPS[stepIdx].key;
    if (lastPushedStepKeyRef.current === key) return;
    lastPushedStepKeyRef.current = key;
    const stepParams = stepKeyToWizardParams(key);
    if (!stepParams) return;
    const projectUrlKey = project.project_id ?? project.id;
    // Task 276 (Phase 3) — was `${V2_ROUTES.PORTFOLIO_TRACKER}/${projectUrlKey}?...`.
    // Task 277 — `/timeline`, not the bare project URL: Overview (bare `${projectsBase}/[id]`)
    // is now a "coming soon" placeholder with no Wizard-reopen logic; the swimlane/Wizard host
    // moved to `/timeline`.
    router.push(`${projectsBase}/${projectUrlKey}/timeline?phase=${stepParams.phase}&deliverable=${stepParams.deliverable}`, { scroll: false });
  }, [stepIdx, project.project_id, project.id, router]);
  const [done, setDone] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const [showTransition, setShowTransition] = useState(false);

  const kickoffData = (wizardData.kickoff as Record<string, unknown>) ?? {};
  const outcomeTargetData = (wizardData["outcome-target"] as Record<string, unknown>) ?? {};
  const migrationChecklistData = (wizardData["migration-checklist"] as Record<string, unknown>) ?? {};
  const contentMapData = (wizardData["content-map"] as Record<string, unknown>) ?? {};
  const clientSignoffData = (wizardData["client-signoff"] as Record<string, unknown>) ?? {};

  const initialContacts = (kickoffData.contacts as ContactEntry[] | undefined) ?? [];
  const defaultContacts: ContactEntry[] =
    initialContacts.length > 0
      ? initialContacts
      : [{
        fullName: project.contact_name ?? "",
        position: "",
        email: project.contact_email ?? "",
        phone: project.primary_contact_phone ?? "",
        socialMedia: "",
      }];
  const [contacts, setContacts] = useState<ContactEntry[]>(defaultContacts);
  // additionalNotes replaces directAccess (task 129) — fall back to the old key so already-saved
  // "Direct access notes" content isn't silently lost for in-progress projects.
  const [additionalNotes, setAdditionalNotes] = useState(
    (kickoffData.additionalNotes as string) ?? (kickoffData.directAccess as string) ?? ""
  );
  const [businessFacts, setBusinessFacts] = useState((kickoffData.businessFacts as string) ?? "");
  const [websiteUrl, setWebsiteUrl] = useState((kickoffData.websiteUrl as string) ?? "");
  const [websiteUrlError, setWebsiteUrlError] = useState<string | null>(null);
  const [competitorUrls, setCompetitorUrls] = useState<string[]>((kickoffData.competitorUrls as string[]) ?? []);
  const [competitorInput, setCompetitorInput] = useState("");
  const [competitorInputError, setCompetitorInputError] = useState<string | null>(null);

  const [businessFactsFiles, setBusinessFactsFiles] = useState<AssetRow[]>([]);
  const [businessFactsUploadError, setBusinessFactsUploadError] = useState<string | null>(null);
  const [businessFactsUploadProgress, setBusinessFactsUploadProgress] = useState<UploadProgressEntry[]>([]);
  const [viewingBusinessFactsFileId, setViewingBusinessFactsFileId] = useState<string | null>(null);

  const [checklistValidationError, setChecklistValidationError] = useState<string | null>(null);
  const [contactsFieldError, setContactsFieldError] = useState(false);
  const [businessFactsFieldError, setBusinessFactsFieldError] = useState(false);
  const [outcomeFieldError, setOutcomeFieldError] = useState(false);

  const [incompleteItems, setIncompleteItems] = useState<InternalDeliverableConfig[]>([]);
  const [showIncompleteModal, setShowIncompleteModal] = useState(false);
  const [showForceConfirmModal, setShowForceConfirmModal] = useState(false);
  // Whether finalizeMarkAllDone should advance stepIdx/complete the phase after marking items
  // done — true for the Continue/Complete gate's own "mark all as done" (unchanged behavior),
  // false when opened from the per-step checklist's inline "Mark All as Done" button, which
  // should only check items off and leave the user on the current step (task 161).
  const [markAllAdvance, setMarkAllAdvance] = useState(true);
  // Alert for the Steps-indicator's own gate — set when a forward click is blocked because some
  // step between the current position and the target isn't done/overdue yet; null hides the
  // alert. targetIdx carries the specific blocking step so the popup can offer a "go there"
  // shortcut instead of just naming it in prose.
  const [stepGateAlert, setStepGateAlert] = useState<{ message: string; targetIdx: number } | null>(null);

  // Escape dismisses whichever of the three custom modals below is currently open.
  useEffect(() => {
    if (!showIncompleteModal && !showForceConfirmModal && !stepGateAlert) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setShowIncompleteModal(false);
      setShowForceConfirmModal(false);
      setStepGateAlert(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showIncompleteModal, showForceConfirmModal, stepGateAlert]);

  const isContactsValid = contacts.length > 0 && contacts.every((c) => c.fullName.trim() !== "" && isValidEmail(c.email));
  const isBusinessFactsFilled = stripHtml(businessFacts).length > 0 || businessFactsFiles.length > 0;

  const [kickoffSaveStatus, setKickoffSaveStatus] = useState<SaveStatus>("idle");
  const [kickoffLastSavedAt, setKickoffLastSavedAt] = useState<Date | null>(null);
  const [kickoffSaveError, setKickoffSaveError] = useState<string | null>(null);
  const lastKickoffSavedRef = useRef<string>(
    JSON.stringify({
      contacts: defaultContacts,
      additionalNotes: (kickoffData.additionalNotes as string) ?? (kickoffData.directAccess as string) ?? "",
      businessFacts: (kickoffData.businessFacts as string) ?? "",
      websiteUrl: (kickoffData.websiteUrl as string) ?? "",
      competitorUrls: (kickoffData.competitorUrls as string[]) ?? [],
    })
  );

  // documentsNote (free-text "Documents (branding / proposals / collateral)" note) removed
  // (task 141) — superseded by real Branding/Proposals/Collateral sub-folders under
  // "Business Files" in the File Explorer below. dnsAccess/credentialsNote textareas were
  // already removed earlier (task 140 follow-up) — superseded by the structured
  // "Credentials & links" list.

  const [uploadedFiles, setUploadedFiles] = useState<AssetRow[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Storage/KB File Explorer — every Phase 1 asset across all steps, categorized into
  // folders. Fetched from the generic (already role-filtered server-side) assets endpoint
  // and filtered client-side, since the dataset is small and no phase/project query param
  // exists on that route.
  const [phase1Assets, setPhase1Assets] = useState<AssetRow[]>([]);
  const [phase1AssetsError, setPhase1AssetsError] = useState<string | null>(null);
  const [permissionsUpdatingId, setPermissionsUpdatingId] = useState<string | null>(null);
  // Folder tree (task 141) — fetched (and, on first load, provisioned + backfilled
  // server-side) before phase1Assets, so assets already carry a real folder_id by the
  // time they're rendered.
  const [phase1Folders, setPhase1Folders] = useState<AssetFolder[]>([]);
  const [phase1FoldersError, setPhase1FoldersError] = useState<string | null>(null);
  const [phase1Loading, setPhase1Loading] = useState(true);
  const [movingAssetId, setMovingAssetId] = useState<string | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  // Folder permissions/rename/delete + file rename (task 144).
  const [folderPermissionsUpdatingId, setFolderPermissionsUpdatingId] = useState<string | null>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [deletingFolderId, setDeletingFolderId] = useState<string | null>(null);
  const [renamingAssetId, setRenamingAssetId] = useState<string | null>(null);
  // Sharing picker (task 138) — lightweight staff directory for the File Explorer's
  // permissions panel.
  const [staffDirectory, setStaffDirectory] = useState<{ id: string; full_name: string | null; role: string }[]>([]);

  // Credentials & links list (task 140) — non-file Phase 1 assets, sourced from the same
  // phase1Assets state the File Explorer already fetches; no separate fetch needed.
  const [showAddCredentialLink, setShowAddCredentialLink] = useState(false);
  // Which type the "+ Add" modal opens pre-selected to (task 198) — set right before opening
  // the modal from whichever tab's "+ Add" button was clicked.
  const [addCredentialLinkType, setAddCredentialLinkType] = useState<"link" | "credential">("link");
  // Keyed by `${assetId}::${fieldIndex}` — per-field reveal, not per-asset (task 140 follow-up).
  const [revealedCredentialFields, setRevealedCredentialFields] = useState<Set<string>>(new Set());
  const [credentialLinkDeleteError, setCredentialLinkDeleteError] = useState<string | null>(null);
  // Project Files / Credentials / Links tabs (task 198) — local UI state only, resets on
  // remount; doesn't need to persist across wizard steps.
  const [assetTab, setAssetTab] = useState<"files" | "credentials" | "links">("files");

  const [outcomeText, setOutcomeText] = useState((outcomeTargetData.outcomeText as string) ?? "");
  const [outcomeFiles, setOutcomeFiles] = useState<AssetRow[]>([]);
  const [outcomeUploadError, setOutcomeUploadError] = useState<string | null>(null);
  const [outcomeUploadProgress, setOutcomeUploadProgress] = useState<UploadProgressEntry[]>([]);
  const [viewingOutcomeFileId, setViewingOutcomeFileId] = useState<string | null>(null);
  const [viewerFile, setViewerFile] = useState<AssetRow | null>(null);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [viewerError, setViewerError] = useState<string | null>(null);
  // Satisfied by either typed text or an uploaded document — an attachment is an
  // alternative to typing, not an additive "supporting" extra.
  const isOutcomeFilled = stripHtml(outcomeText).length > 0 || outcomeFiles.length > 0;

  const [outcomeSaveStatus, setOutcomeSaveStatus] = useState<SaveStatus>("idle");
  const [outcomeLastSavedAt, setOutcomeLastSavedAt] = useState<Date | null>(null);
  const [outcomeSaveError, setOutcomeSaveError] = useState<string | null>(null);
  const lastOutcomeSavedRef = useRef<string>(
    JSON.stringify({ outcomeText: (outcomeTargetData.outcomeText as string) ?? "" })
  );

  const [migrationChecklistText, setMigrationChecklistText] = useState((migrationChecklistData.checklistText as string) ?? "");
  const [migrationChecklistFiles, setMigrationChecklistFiles] = useState<AssetRow[]>([]);
  const [migrationChecklistUploadError, setMigrationChecklistUploadError] = useState<string | null>(null);
  const [migrationChecklistUploadProgress, setMigrationChecklistUploadProgress] = useState<UploadProgressEntry[]>([]);
  const [viewingMigrationChecklistFileId, setViewingMigrationChecklistFileId] = useState<string | null>(null);
  // Satisfied by either typed text or an uploaded document — same either/or pattern as Outcome Target.
  const isMigrationChecklistFilled = stripHtml(migrationChecklistText).length > 0 || migrationChecklistFiles.length > 0;
  const [migrationChecklistFieldError, setMigrationChecklistFieldError] = useState(false);

  const [migrationChecklistSaveStatus, setMigrationChecklistSaveStatus] = useState<SaveStatus>("idle");
  const [migrationChecklistLastSavedAt, setMigrationChecklistLastSavedAt] = useState<Date | null>(null);
  const [migrationChecklistSaveError, setMigrationChecklistSaveError] = useState<string | null>(null);
  const lastMigrationChecklistSavedRef = useRef<string>(
    JSON.stringify({ checklistText: (migrationChecklistData.checklistText as string) ?? "" })
  );

  const [contentMapText, setContentMapText] = useState((contentMapData.contentMapText as string) ?? "");
  const [contentMapFiles, setContentMapFiles] = useState<AssetRow[]>([]);
  const [contentMapUploadError, setContentMapUploadError] = useState<string | null>(null);
  const [contentMapUploadProgress, setContentMapUploadProgress] = useState<UploadProgressEntry[]>([]);
  const [viewingContentMapFileId, setViewingContentMapFileId] = useState<string | null>(null);
  // Satisfied by either typed text or an uploaded document — same either/or pattern as Outcome Target.
  const isContentMapFilled = stripHtml(contentMapText).length > 0 || contentMapFiles.length > 0;
  const [contentMapFieldError, setContentMapFieldError] = useState(false);

  const [contentMapSaveStatus, setContentMapSaveStatus] = useState<SaveStatus>("idle");
  const [contentMapLastSavedAt, setContentMapLastSavedAt] = useState<Date | null>(null);
  const [contentMapSaveError, setContentMapSaveError] = useState<string | null>(null);
  const lastContentMapSavedRef = useRef<string>(
    JSON.stringify({ contentMapText: (contentMapData.contentMapText as string) ?? "" })
  );

  // HTML Mockup — file-only, no rich text alternative (a mockup is inherently a file).
  const [htmlMockupFiles, setHtmlMockupFiles] = useState<AssetRow[]>([]);
  const [htmlMockupUploadError, setHtmlMockupUploadError] = useState<string | null>(null);
  const [htmlMockupUploadProgress, setHtmlMockupUploadProgress] = useState<UploadProgressEntry[]>([]);
  const [viewingHtmlMockupFileId, setViewingHtmlMockupFileId] = useState<string | null>(null);
  const isHtmlMockupFilled = htmlMockupFiles.length > 0;
  const [htmlMockupFieldError, setHtmlMockupFieldError] = useState(false);
  // Task 199 — auto-generated MD build spec paired 1:1 with each HTML mockup, keyed by the
  // HTML asset's id (not the spec's own id) so a row can be found from its source in O(1).
  const [htmlMockupSpecs, setHtmlMockupSpecs] = useState<Record<string, AssetRow>>({});
  const [htmlMockupSpecStatus, setHtmlMockupSpecStatus] = useState<Record<string, MockupSpecStatus>>({});
  const [editingHtmlAsset, setEditingHtmlAsset] = useState<AssetRow | null>(null);
  const [editingHtmlContent, setEditingHtmlContent] = useState<string | null>(null);
  const [editingHtmlLoadError, setEditingHtmlLoadError] = useState<string | null>(null);

  const [signoffNotes, setSignoffNotes] = useState((clientSignoffData.signoffNotes as string) ?? "");
  const [signoffFiles, setSignoffFiles] = useState<AssetRow[]>([]);
  const [signoffUploadError, setSignoffUploadError] = useState<string | null>(null);
  const [signoffUploadProgress, setSignoffUploadProgress] = useState<UploadProgressEntry[]>([]);
  const [viewingSignoffFileId, setViewingSignoffFileId] = useState<string | null>(null);
  // Gates the "signoff-agreement-filed" checklist item only (handleValidatedInternalToggle) —
  // not the Complete Phase 1 button itself, which is gated on the checklist being marked done,
  // not on this field directly (task 135 follow-up).
  const isSignoffFilled = stripHtml(signoffNotes).length > 0 || signoffFiles.length > 0;
  const [signoffFieldError, setSignoffFieldError] = useState(false);

  const [signoffSaveStatus, setSignoffSaveStatus] = useState<SaveStatus>("idle");
  const [signoffLastSavedAt, setSignoffLastSavedAt] = useState<Date | null>(null);
  const [signoffSaveError, setSignoffSaveError] = useState<string | null>(null);
  const lastSignoffSavedRef = useRef<string>(
    JSON.stringify({ signoffNotes: (clientSignoffData.signoffNotes as string) ?? "" })
  );

  const [localDeliverables, setLocalDeliverables] = useState(deliverables);
  const [localInternal, setLocalInternal] = useState(internalDeliverables);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  // Real bug found during Round 3 QA: when the Wizard opens directly from a URL that already
  // carries ?phase=&deliverable= (a deep link, a bookmark, or a browser refresh while the
  // Wizard was open), `_onboarding-detail.tsx` renders it before its own `deliverables`/
  // `internalDeliverables` fetch resolves, so this component first mounts with empty arrays.
  // useState only captures that initial (empty) snapshot — without this sync, every step's
  // status chip is permanently stuck on "Pending" (0/0 complete) for the rest of the session,
  // even after every real toggle succeeds server-side, because `.map`-based updates elsewhere
  // in this file have nothing to match against in an array that never received the real data.
  // Adjusts state during render (React's documented pattern for this — matches
  // prevStepIdxForValidation's own use of the same idiom further below in this file) rather
  // than a useEffect, so it can't trigger the extra commit-then-cascade render a setState-in-
  // effect would, and it can't loop: it only ever fires on the one empty→populated transition,
  // never again afterward, so it can't clobber a later optimistic local update either.
  const [prevDeliverablesProp, setPrevDeliverablesProp] = useState(deliverables);
  if (deliverables !== prevDeliverablesProp) {
    setPrevDeliverablesProp(deliverables);
    if (localDeliverables.length === 0 && deliverables.length > 0) setLocalDeliverables(deliverables);
  }
  const [prevInternalDeliverablesProp, setPrevInternalDeliverablesProp] = useState(internalDeliverables);
  if (internalDeliverables !== prevInternalDeliverablesProp) {
    setPrevInternalDeliverablesProp(internalDeliverables);
    if (localInternal.length === 0 && internalDeliverables.length > 0) setLocalInternal(internalDeliverables);
  }

  // Task 172: each step's own uploaded-file list (businessFactsFiles, outcomeFiles,
  // migrationChecklistFiles, contentMapFiles, htmlMockupFiles, signoffFiles) is
  // useState<AssetRow[]>([]) with no seeding from server data — unlike this same step's text
  // fields, which correctly initialize from kickoffData/outcomeTargetData/etc. The files
  // themselves ARE persisted correctly (a real Storage upload + a customer_assets row tagged
  // with a step-specific `label`) and already show up in phase1Assets (fetched further below,
  // and already powering the Storage/KB File Explorer's correct post-refresh view) — nothing
  // connected the two, so a refresh always showed every step's own upload widget as empty
  // regardless of what's actually in the database. Seeded here from phase1Assets, filtered by
  // label, using the same "only fire on the one empty→populated transition" idiom as
  // localDeliverables/localInternal above (no extra prevProp tracking needed — phase1Assets is
  // this component's own state, and only these six handlers ever add rows carrying these exact
  // labels, each already keeping its own list in sync on upload/remove) so a later optimistic
  // upload/removal is never clobbered by a stale phase1Assets snapshot.
  if (businessFactsFiles.length === 0 && phase1Assets.length > 0) {
    const seeded = phase1Assets.filter((a) => a.label === "Business Facts").sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (seeded.length > 0) setBusinessFactsFiles(seeded);
  }
  if (outcomeFiles.length === 0 && phase1Assets.length > 0) {
    const seeded = phase1Assets.filter((a) => a.label === "Outcome Target").sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (seeded.length > 0) setOutcomeFiles(seeded);
  }
  if (migrationChecklistFiles.length === 0 && phase1Assets.length > 0) {
    const seeded = phase1Assets.filter((a) => a.label === "Migration Checklist").sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (seeded.length > 0) setMigrationChecklistFiles(seeded);
  }
  if (contentMapFiles.length === 0 && phase1Assets.length > 0) {
    const seeded = phase1Assets.filter((a) => a.label === "Content Map").sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (seeded.length > 0) setContentMapFiles(seeded);
  }
  if (htmlMockupFiles.length === 0 && phase1Assets.length > 0) {
    const seeded = phase1Assets.filter((a) => a.label === "HTML Mockup").sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (seeded.length > 0) setHtmlMockupFiles(seeded);
  }
  if (Object.keys(htmlMockupSpecs).length === 0 && phase1Assets.length > 0) {
    const seededSpecs = phase1Assets.filter((a) => a.label === "Mockup Build Spec" && a.source_asset_id);
    if (seededSpecs.length > 0) {
      setHtmlMockupSpecs(Object.fromEntries(seededSpecs.map((s) => [s.source_asset_id as string, s])));
      setHtmlMockupSpecStatus((prev) => ({
        ...Object.fromEntries(seededSpecs.map((s) => [s.source_asset_id as string, "ready" as const])),
        ...prev,
      }));
    }
  }
  if (signoffFiles.length === 0 && phase1Assets.length > 0) {
    const seeded = phase1Assets.filter((a) => a.label === "Signed Agreement").sort((a, b) => a.created_at.localeCompare(b.created_at));
    if (seeded.length > 0) setSignoffFiles(seeded);
  }

  const kickoffSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const outcomeSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const outcomeProgressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const migrationChecklistSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const contentMapSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const signoffSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Moved up from just above the render return (still used there) so the auto-progress
  // effect below — and any other hook — can reference `step` safely, without depending on
  // a value computed after the early `if (done) return`.
  const step = STEPS[stepIdx];
  const stepRow = localDeliverables.find((r) => r.deliverable_key === step.key);
  const stepStatus = stepRow?.status ?? "pending";
  const stepInternal = internalDeliverablesForSubPhase(step.key);
  const isLastStep = stepIdx === STEPS.length - 1;

  // Display-only status for the header chip (task 171 Round 3) — `stepStatus` above stays the
  // real, server-persisted value used for navigation gating and doneCount; this layers three
  // additional "in progress" triggers on top of it purely for what the chip shows, so the user
  // sees intent immediately without waiting on a network round-trip:
  //   1. Today's programme day has reached the step's scheduled start day, even with nothing
  //      filled in yet.
  //   2. The step's own field (RTE text or an uploaded file) has content, even before today's
  //      programme day reaches the step's start.
  //   3. Some (but not all) checklist items are already checked — some items don't require a
  //      field at all, so this can be true independent of triggers 1/2.
  // "Done" always wins outright once every checklist item is checked (unaffected by this).
  const stepOwnFieldFilled = (): boolean => {
    switch (step.key) {
      case "kickoff": return isBusinessFactsFilled;
      case "outcome-target": return isOutcomeFilled;
      case "migration-checklist": return isMigrationChecklistFilled;
      case "content-map": return isContentMapFilled;
      case "html-mockup": return isHtmlMockupFilled;
      case "client-signoff": return isSignoffFilled;
      default: return false; // storage-kb has no single "own field" — file explorer only
    }
  };
  const anyChecklistItemDone = stepInternal.some((item) => (localInternal.find((r) => r.deliverable_key === item.key)?.status ?? "pending") === "done");
  const displayStepStatus: "pending" | "in_progress" | "done" =
    stepStatus === "done"
      ? "done"
      : (currentDay >= step.dayStart || stepOwnFieldFilled() || anyChecklistItemDone)
        ? "in_progress"
        : "pending";

  // checklistValidationError renders unconditionally under whichever step's checklist is
  // currently on screen — without this it kept showing a previous step's validation message
  // (e.g. Outcome target's) after navigating away to a different, unrelated step. Resetting
  // during render (React's "adjusting state when a prop changes" pattern) instead of in an
  // effect avoids the extra commit-then-cascade render a useEffect setState would trigger.
  const [prevStepIdxForValidation, setPrevStepIdxForValidation] = useState(stepIdx);
  if (stepIdx !== prevStepIdxForValidation) {
    setPrevStepIdxForValidation(stepIdx);
    setChecklistValidationError(null);
  }

  // Task 146: pm gets read-only fields on every step except storage-kb (Step 6, where file/
  // folder management stays live), and can never edit any checklist item (including Step 6's
  // own) or complete Phase 1 — that stays marketing/admin/super_admin-only.
  // Task 160: the PM storage-kb carve-out only applies while Phase 1 is still the DB's active
  // phase — once jumped past, every step (including storage-kb) is read-only for every role.
  // Task 509e PR 2a: the role test is now three configurable keys (defaults: marketing only, so pm is read-only as before; hr, whom the
  // API already refused, is now read-only here too). `isReadOnlyRole` = cannot fill the fields or the checklist.
  const perms = usePermissions(role);
  const canEditWizardData = can(perms, "programme.edit_wizard_data") === "all";
  const canUpdateDeliverables = can(perms, "programme.update_deliverables") === "all";
  const canCompletePhase = can(perms, "programme.complete_phase") === "all";
  const isReadOnlyRole = !canEditWizardData || !canUpdateDeliverables;
  const isStepReadOnly = (!canEditWizardData && step.key !== "storage-kb") || !isPhaseActive;
  const canEditChecklist = canUpdateDeliverables && isPhaseActive;

  const doneCount = localDeliverables.filter((d) => d.status === "done").length;

  // Debounced autosave — Kickoff fields. Skips scheduling when nothing has
  // changed since the last successful save (including the initially loaded
  // data), and drives kickoffSaveStatus so the UI can show live feedback.
  useEffect(() => {
    const payload = { contacts, additionalNotes, businessFacts, websiteUrl, competitorUrls };
    const payloadJson = JSON.stringify(payload);
    if (payloadJson === lastKickoffSavedRef.current) return;

    if (kickoffSaveRef.current) clearTimeout(kickoffSaveRef.current);
    kickoffSaveRef.current = setTimeout(() => {
      setKickoffSaveStatus("saving");
      fetch(`/api/projects/${project.id}/programme/wizard-data`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subPhaseKey: "kickoff", data: payload }),
      })
        .then((res) => {
          if (!res.ok) throw new Error("Failed to save");
          lastKickoffSavedRef.current = payloadJson;
          setKickoffSaveStatus("saved");
          setKickoffLastSavedAt(new Date());
        })
        .catch(() => {
          setKickoffSaveStatus("error");
          setKickoffSaveError("Failed to save changes");
        });
    }, 2000);
    return () => { if (kickoffSaveRef.current) clearTimeout(kickoffSaveRef.current); };
  }, [project.id, contacts, additionalNotes, businessFacts, websiteUrl, competitorUrls]);

  // Fetch the folder tree, then Phase 1 assets, for the Storage/KB File Explorer — small
  // dataset, fetched once on mount rather than gated to only when the storage-kb step is
  // active, since switching steps shouldn't show a loading flash for what's normally a
  // handful of files. Folders are fetched first: that call idempotently provisions the
  // system folders and backfills any asset missing a folder_id (task 141), so the
  // subsequent assets fetch already returns fully-filed rows.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const foldersRes = await fetch(
          `/api/customers/${project.customer_id}/assets/folders?projectId=${project.id}&phaseNumber=1`
        );
        if (!foldersRes.ok) throw new Error("Failed to fetch folders");
        const folders: AssetFolder[] = await foldersRes.json();
        if (cancelled) return;
        setPhase1Folders(folders);
      } catch {
        if (!cancelled) setPhase1FoldersError("Failed to load folders.");
      }

      try {
        const assetsRes = await fetch(`/api/customers/${project.customer_id}/assets`);
        if (!assetsRes.ok) throw new Error("Failed to fetch assets");
        const data: AssetRow[] = await assetsRes.json();
        if (cancelled) return;
        setPhase1Assets(data.filter((a) => a.phase_number === 1 && a.project_id === project.id));
      } catch {
        if (!cancelled) setPhase1AssetsError("Failed to load project files.");
      }

      if (!cancelled) setPhase1Loading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [project.customer_id, project.id]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/staff-directory")
      .then((res) => (res.ok ? res.json() : []))
      .then((data: { id: string; full_name: string | null; role: string }[]) => {
        if (!cancelled) setStaffDirectory(Array.isArray(data) ? data : []);
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced autosave — Outcome target field. Same skip-if-unchanged +
  // save-status pattern as the Kickoff effect above.
  useEffect(() => {
    const payload = { outcomeText };
    const payloadJson = JSON.stringify(payload);
    if (payloadJson === lastOutcomeSavedRef.current) return;

    if (outcomeSaveRef.current) clearTimeout(outcomeSaveRef.current);
    outcomeSaveRef.current = setTimeout(() => {
      setOutcomeSaveStatus("saving");
      fetch(`/api/projects/${project.id}/programme/wizard-data`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subPhaseKey: "outcome-target", data: payload }),
      })
        .then((res) => {
          if (!res.ok) throw new Error("Failed to save");
          lastOutcomeSavedRef.current = payloadJson;
          setOutcomeSaveStatus("saved");
          setOutcomeLastSavedAt(new Date());
        })
        .catch(() => {
          setOutcomeSaveStatus("error");
          setOutcomeSaveError("Failed to save changes");
        });
    }, 2000);
    return () => { if (outcomeSaveRef.current) clearTimeout(outcomeSaveRef.current); };
  }, [project.id, outcomeText]);

  // Debounced autosave — Migration checklist field. Same skip-if-unchanged +
  // save-status pattern as the Outcome target effect above.
  useEffect(() => {
    const payload = { checklistText: migrationChecklistText };
    const payloadJson = JSON.stringify(payload);
    if (payloadJson === lastMigrationChecklistSavedRef.current) return;

    if (migrationChecklistSaveRef.current) clearTimeout(migrationChecklistSaveRef.current);
    migrationChecklistSaveRef.current = setTimeout(() => {
      setMigrationChecklistSaveStatus("saving");
      fetch(`/api/projects/${project.id}/programme/wizard-data`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subPhaseKey: "migration-checklist", data: payload }),
      })
        .then((res) => {
          if (!res.ok) throw new Error("Failed to save");
          lastMigrationChecklistSavedRef.current = payloadJson;
          setMigrationChecklistSaveStatus("saved");
          setMigrationChecklistLastSavedAt(new Date());
        })
        .catch(() => {
          setMigrationChecklistSaveStatus("error");
          setMigrationChecklistSaveError("Failed to save changes");
        });
    }, 2000);
    return () => { if (migrationChecklistSaveRef.current) clearTimeout(migrationChecklistSaveRef.current); };
  }, [project.id, migrationChecklistText]);

  // Debounced autosave — Content map field. Same skip-if-unchanged + save-status
  // pattern as the Migration checklist effect above.
  useEffect(() => {
    const payload = { contentMapText };
    const payloadJson = JSON.stringify(payload);
    if (payloadJson === lastContentMapSavedRef.current) return;

    if (contentMapSaveRef.current) clearTimeout(contentMapSaveRef.current);
    contentMapSaveRef.current = setTimeout(() => {
      setContentMapSaveStatus("saving");
      fetch(`/api/projects/${project.id}/programme/wizard-data`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subPhaseKey: "content-map", data: payload }),
      })
        .then((res) => {
          if (!res.ok) throw new Error("Failed to save");
          lastContentMapSavedRef.current = payloadJson;
          setContentMapSaveStatus("saved");
          setContentMapLastSavedAt(new Date());
        })
        .catch(() => {
          setContentMapSaveStatus("error");
          setContentMapSaveError("Failed to save changes");
        });
    }, 2000);
    return () => { if (contentMapSaveRef.current) clearTimeout(contentMapSaveRef.current); };
  }, [project.id, contentMapText]);

  // Debounced autosave — Client sign-off field. Same skip-if-unchanged + save-status
  // pattern as the Content map effect above.
  useEffect(() => {
    const payload = { signoffNotes };
    const payloadJson = JSON.stringify(payload);
    if (payloadJson === lastSignoffSavedRef.current) return;

    if (signoffSaveRef.current) clearTimeout(signoffSaveRef.current);
    signoffSaveRef.current = setTimeout(() => {
      setSignoffSaveStatus("saving");
      fetch(`/api/projects/${project.id}/programme/wizard-data`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subPhaseKey: "client-signoff", data: payload }),
      })
        .then((res) => {
          if (!res.ok) throw new Error("Failed to save");
          lastSignoffSavedRef.current = payloadJson;
          setSignoffSaveStatus("saved");
          setSignoffLastSavedAt(new Date());
        })
        .catch(() => {
          setSignoffSaveStatus("error");
          setSignoffSaveError("Failed to save changes");
        });
    }, 2000);
    return () => { if (signoffSaveRef.current) clearTimeout(signoffSaveRef.current); };
  }, [project.id, signoffNotes]);

  const setInternalStatus = async (key: string, status: "pending" | "in_progress" | "done") => {
    setTogglingKey(`internal-${key}`);
    try {
      const res = await fetch(`/api/projects/${project.id}/programme/internal-deliverables/${key}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) return;
      const { internalDeliverable, deliverable }: { internalDeliverable: OnboardingInternalDeliverableRow; deliverable: ProgrammeDeliverableRow | null } = await res.json();
      // Match by deliverable_key, not id: the PATCH route now upserts (task 135 follow-up), so
      // a project whose row didn't exist yet gets one created on first toggle with a brand-new
      // id that was never in localInternal — an id-keyed .map would silently no-op (0 matches),
      // leaving the checklist item stuck showing "pending" until a full page reload re-fetched
      // internalDeliverables from the server. deliverable_key is stable and unique per project
      // regardless of whether the row pre-existed.
      setLocalInternal((prev) => {
        const exists = prev.some((d) => d.deliverable_key === internalDeliverable.deliverable_key);
        return exists
          ? prev.map((d) => (d.deliverable_key === internalDeliverable.deliverable_key ? internalDeliverable : d))
          : [...prev, internalDeliverable];
      });
      onInternalDeliverableChange(internalDeliverable);
      if (deliverable) {
        setLocalDeliverables((prev) => prev.map((d) => (d.id === deliverable.id ? deliverable : d)));
        onDeliverableChange(deliverable);
      }
    } finally {
      setTogglingKey(null);
    }
  };

  // Auto-progress Outcome Target: flips the "outcome-target-filed" checklist item from
  // pending to in_progress on its own — either once the step's scheduled day (dayStart)
  // arrives, or as soon as the user starts filling in the step (text typed or a file
  // attached) — without requiring an explicit click. The server's existing auto-derive-
  // from-siblings logic (internal-deliverables PATCH route) then flows this through to the
  // sub-phase's own `customer_deliverables` status. Never fires once the item has already
  // progressed past pending (in_progress/done), so it won't fight a later explicit "done".
  useEffect(() => {
    if (step.key !== "outcome-target") return;
    const outcomeFiledRow = localInternal.find((r) => r.deliverable_key === "outcome-target-filed");
    if ((outcomeFiledRow?.status ?? "pending") !== "pending") return;
    const dateReached = currentDay >= step.dayStart;
    if (!dateReached && !isOutcomeFilled) return;
    // Deferred (not called synchronously in the effect body) since setInternalStatus's first
    // statement is itself a setState call — matches this file's existing setTimeout-wrapped
    // effect pattern used for the autosave effects above.
    outcomeProgressRef.current = setTimeout(() => {
      setInternalStatus("outcome-target-filed", "in_progress");
    }, 0);
    return () => { if (outcomeProgressRef.current) clearTimeout(outcomeProgressRef.current); };
    // setInternalStatus omitted deliberately: redefined every render but closes over stable
    // values (project.id never changes) for this call's purposes; including it would re-fire
    // this effect every render for no behavioral benefit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.key, step.dayStart, currentDay, isOutcomeFilled, localInternal]);

  // Internal-deliverable checklist items are a simple pending/done toggle — "in_progress" is
  // reserved for the parent step/phase's own status (auto-derived from these items), not
  // something an individual checklist item sits in.
  const toggleInternalStatus = (current: string) => (current === "done" ? "pending" : "done") as "pending" | "done";

  // folderId (task 141): the File Explorer always passes the currently-open folder's id,
  // so a file uploaded from inside a folder lands in that folder directly — replacing the
  // previous hardcoded `label: "Documents"` (which always landed in "Business Files"
  // regardless of which folder was open when "Add file" was clicked).
  const handleUpload = async (file: File, folderId: string | null) => {
    setUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("project_id", project.project_id ?? project.id);
      const uploadRes = await fetch(`/api/customers/${project.customer_id}/assets/upload`, { method: "POST", body: formData });
      if (!uploadRes.ok) {
        const json = await uploadRes.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to upload file");
      }
      const uploaded = await uploadRes.json();
      const res = await fetch(`/api/customers/${project.customer_id}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "file",
          label: "Documents",
          file_path: uploaded.path,
          file_name: uploaded.filename,
          file_size: uploaded.size,
          file_mime_type: uploaded.mimeType,
          phase_number: 1,
          project_id: project.id,
          folder_id: folderId,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to save asset");
      }
      const newAsset: AssetRow = await res.json();
      setUploadedFiles((prev) => [...prev, newAsset]);
      // Also reflected in the Storage/KB File Explorer's own asset list — kept in sync so a
      // file added from the explorer's "Add file" action (which reuses this same handler)
      // shows up immediately without a refetch.
      setPhase1Assets((prev) => [...prev, newAsset]);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "Failed to upload file");
    } finally {
      setUploading(false);
    }
  };

  const handleBusinessFactsUpload = async (file: File) => {
    const tempId = crypto.randomUUID();
    setBusinessFactsUploadProgress((prev) => [...prev, { id: tempId, name: file.name, progress: 0 }]);
    setBusinessFactsUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("project_id", project.project_id ?? project.id);
      const uploaded = await uploadFileWithProgress(
        `/api/customers/${project.customer_id}/assets/upload`,
        formData,
        (pct) => setBusinessFactsUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, progress: pct, finishing: pct >= 100 } : p)))
      );
      setBusinessFactsUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, finishing: true } : p)));
      const res = await fetch(`/api/customers/${project.customer_id}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "file",
          label: "Business Facts",
          file_path: uploaded.path,
          file_name: uploaded.filename,
          file_size: uploaded.size,
          file_mime_type: uploaded.mimeType,
          phase_number: 1,
          project_id: project.id,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to save asset");
      }
      const newAsset: AssetRow = await res.json();
      setBusinessFactsFiles((prev) => [...prev, newAsset]);
    } catch (err) {
      setBusinessFactsUploadError(err instanceof Error ? err.message : "Failed to upload file");
    } finally {
      setBusinessFactsUploadProgress((prev) => prev.filter((p) => p.id !== tempId));
    }
  };

  // Also doubles as the Storage/KB File Explorer's "Remove" action (any Phase 1 asset, not
  // just "Documents"-labeled ones) — kept in sync with phase1Assets the same way handleUpload
  // above is.
  const handleRemoveFile = async (id: string) => {
    setUploadedFiles((prev) => prev.filter((f) => f.id !== id));
    setPhase1Assets((prev) => prev.filter((f) => f.id !== id));
    try {
      await fetch(`/api/customers/${project.customer_id}/assets?id=${id}`, { method: "DELETE" });
    } catch {
      setUploadError("Failed to remove file");
    }
  };

  const handleRemoveBusinessFactsFile = async (id: string) => {
    setBusinessFactsFiles((prev) => prev.filter((f) => f.id !== id));
    try {
      await fetch(`/api/customers/${project.customer_id}/assets?id=${id}`, { method: "DELETE" });
    } catch {
      setBusinessFactsUploadError("Failed to remove file");
    }
  };

  // In-app preview — reuses the shared viewerFile/viewerUrl/viewerLoading/viewerError state,
  // same as handleViewOutcomeFile.
  const handleViewBusinessFactsFile = async (id: string) => {
    const file = businessFactsFiles.find((f) => f.id === id);
    if (!file) return;
    setViewerFile(file);
    setViewerUrl(null);
    setViewerError(null);
    setViewerLoading(true);
    setViewingBusinessFactsFileId(id);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${id}/file-url`);
      if (!res.ok) throw new Error("Failed to get file URL");
      const { url } = await res.json();
      setViewerUrl(url);
    } catch {
      setViewerError("Failed to load file preview.");
    } finally {
      setViewerLoading(false);
      setViewingBusinessFactsFileId(null);
    }
  };

  const handleOutcomeFileUpload = async (file: File) => {
    const tempId = crypto.randomUUID();
    setOutcomeUploadProgress((prev) => [...prev, { id: tempId, name: file.name, progress: 0 }]);
    setOutcomeUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("project_id", project.project_id ?? project.id);
      const uploaded = await uploadFileWithProgress(
        `/api/customers/${project.customer_id}/assets/upload`,
        formData,
        (pct) => setOutcomeUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, progress: pct, finishing: pct >= 100 } : p)))
      );
      setOutcomeUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, finishing: true } : p)));
      const res = await fetch(`/api/customers/${project.customer_id}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "file",
          label: "Outcome Target",
          file_path: uploaded.path,
          file_name: uploaded.filename,
          file_size: uploaded.size,
          file_mime_type: uploaded.mimeType,
          phase_number: 1,
          project_id: project.id,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to save asset");
      }
      const newAsset: AssetRow = await res.json();
      setOutcomeFiles((prev) => [...prev, newAsset]);
    } catch (err) {
      setOutcomeUploadError(err instanceof Error ? err.message : "Failed to upload file");
    } finally {
      setOutcomeUploadProgress((prev) => prev.filter((p) => p.id !== tempId));
    }
  };

  const handleRemoveOutcomeFile = async (id: string) => {
    setOutcomeFiles((prev) => prev.filter((f) => f.id !== id));
    try {
      await fetch(`/api/customers/${project.customer_id}/assets?id=${id}`, { method: "DELETE" });
    } catch {
      setOutcomeUploadError("Failed to remove file");
    }
  };

  // In-app preview (not a new tab / download) — fetches the same signed URL client.tsx's
  // handleOpenAssetFile uses, but renders it inside FileViewerModal instead of window.open.
  const handleViewOutcomeFile = async (id: string) => {
    const file = outcomeFiles.find((f) => f.id === id);
    if (!file) return;
    setViewerFile(file);
    setViewerUrl(null);
    setViewerError(null);
    setViewerLoading(true);
    setViewingOutcomeFileId(id);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${id}/file-url`);
      if (!res.ok) throw new Error("Failed to get file URL");
      const { url } = await res.json();
      setViewerUrl(url);
    } catch {
      setViewerError("Failed to load file preview.");
    } finally {
      setViewerLoading(false);
      setViewingOutcomeFileId(null);
    }
  };

  const closeFileViewer = () => {
    setViewerFile(null);
    setViewerUrl(null);
    setViewerError(null);
  };

  // Generic viewer entry point for the Storage/KB File Explorer — takes the asset row
  // directly (rather than looking it up by id in a step-specific local array, the way
  // handleViewOutcomeFile and its equivalents do), since the explorer shows files uploaded
  // by any step. Reuses the same shared viewerFile/viewerUrl/viewerLoading/viewerError state.
  const handleViewAsset = async (asset: AssetRow) => {
    setViewerFile(asset);
    setViewerUrl(null);
    setViewerError(null);
    setViewerLoading(true);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${asset.id}/file-url`);
      if (!res.ok) throw new Error("Failed to get file URL");
      const { url } = await res.json();
      setViewerUrl(url);
    } catch {
      setViewerError("Failed to load file preview.");
    } finally {
      setViewerLoading(false);
    }
  };

  // Accepts either/both keys — the new PATCH route (task 138) applies whichever is present,
  // so toggling a role doesn't require re-sending the current specific-people selection and
  // vice versa.
  const handlePermissionsChange = async (
    assetId: string,
    updates: { allowed_roles?: string[]; allowed_user_ids?: string[] }
  ) => {
    setPermissionsUpdatingId(assetId);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${assetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      if (!res.ok) throw new Error();
      const updated: AssetRow = await res.json();
      setPhase1Assets((prev) => prev.map((a) => (a.id === assetId ? updated : a)));
    } catch {
      setPhase1AssetsError("Failed to update file permissions.");
    } finally {
      setPermissionsUpdatingId(null);
    }
  };

  // Move a single file to a different folder (task 141) — also the primitive bulk moves
  // loop over, one PATCH per selected asset, since the small dataset here doesn't warrant
  // a dedicated bulk endpoint.
  const handleMoveAsset = async (assetId: string, folderId: string | null) => {
    setMovingAssetId(assetId);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${assetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ folder_id: folderId }),
      });
      if (!res.ok) throw new Error();
      const updated: AssetRow = await res.json();
      setPhase1Assets((prev) => prev.map((a) => (a.id === assetId ? updated : a)));
    } catch {
      setPhase1AssetsError("Failed to move file.");
    } finally {
      setMovingAssetId(null);
    }
  };

  // Create a folder at root (parentFolderId: null) or nested inside any existing folder
  // (task 141) — the new folders route provisions/backfills lazily, so this is purely
  // additive against whatever's already in phase1Folders.
  const handleCreateFolder = async (name: string, parentFolderId: string | null): Promise<AssetFolder | null> => {
    setCreatingFolder(true);
    setPhase1FoldersError(null);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, phaseNumber: 1, name, parent_folder_id: parentFolderId }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to create folder");
      }
      const created: AssetFolder = await res.json();
      setPhase1Folders((prev) => [...prev, created]);
      return created;
    } catch (err) {
      setPhase1FoldersError(err instanceof Error ? err.message : "Failed to create folder");
      return null;
    } finally {
      setCreatingFolder(false);
    }
  };

  // Folder role/user sharing (task 144) — same shape as handlePermissionsChange, targeting
  // the folders PATCH route instead.
  const handleFolderPermissionsChange = async (
    folderId: string,
    updates: { allowed_roles?: string[]; allowed_user_ids?: string[] }
  ) => {
    setFolderPermissionsUpdatingId(folderId);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/folders/${folderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updates),
      });
      if (!res.ok) throw new Error();
      const updated: AssetFolder = await res.json();
      setPhase1Folders((prev) => prev.map((f) => (f.id === folderId ? updated : f)));
    } catch {
      setPhase1FoldersError("Failed to update folder permissions.");
    } finally {
      setFolderPermissionsUpdatingId(null);
    }
  };

  // Rename is allowed on any folder, including system-provisioned ones — cosmetic only,
  // folder membership is folder_id-based since task 141's provisioning backfill (task 144).
  const handleRenameFolder = async (folderId: string, name: string): Promise<boolean> => {
    setRenamingFolderId(folderId);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/folders/${folderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to rename folder");
      }
      const updated: AssetFolder = await res.json();
      setPhase1Folders((prev) => prev.map((f) => (f.id === folderId ? updated : f)));
      return true;
    } catch (err) {
      setPhase1FoldersError(err instanceof Error ? err.message : "Failed to rename folder");
      return false;
    } finally {
      setRenamingFolderId(null);
    }
  };

  // Delete is blocked server-side on system folders and non-empty folders (task 144) —
  // the UI also disables the button client-side for the same reasons, this is the
  // authoritative check.
  const handleDeleteFolder = async (folderId: string): Promise<boolean> => {
    setDeletingFolderId(folderId);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/folders/${folderId}`, { method: "DELETE" });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to delete folder");
      }
      setPhase1Folders((prev) => prev.filter((f) => f.id !== folderId));
      return true;
    } catch (err) {
      setPhase1FoldersError(err instanceof Error ? err.message : "Failed to delete folder");
      return false;
    } finally {
      setDeletingFolderId(null);
    }
  };

  // File rename (task 144) — display-name only, file_path/Storage object untouched.
  const handleRenameAsset = async (assetId: string, fileName: string): Promise<boolean> => {
    setRenamingAssetId(assetId);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${assetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_name: fileName }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to rename file");
      }
      const updated: AssetRow = await res.json();
      setPhase1Assets((prev) => prev.map((a) => (a.id === assetId ? updated : a)));
      return true;
    } catch (err) {
      setPhase1AssetsError(err instanceof Error ? err.message : "Failed to rename file");
      return false;
    } finally {
      setRenamingAssetId(null);
    }
  };

  const handleDeleteCredentialLink = async (assetId: string) => {
    setCredentialLinkDeleteError(null);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets?id=${assetId}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      setPhase1Assets((prev) => prev.filter((a) => a.id !== assetId));
    } catch {
      setCredentialLinkDeleteError("Failed to remove item.");
    }
  };

  const handleMigrationChecklistUpload = async (file: File) => {
    const tempId = crypto.randomUUID();
    setMigrationChecklistUploadProgress((prev) => [...prev, { id: tempId, name: file.name, progress: 0 }]);
    setMigrationChecklistUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("project_id", project.project_id ?? project.id);
      const uploaded = await uploadFileWithProgress(
        `/api/customers/${project.customer_id}/assets/upload`,
        formData,
        (pct) => setMigrationChecklistUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, progress: pct, finishing: pct >= 100 } : p)))
      );
      setMigrationChecklistUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, finishing: true } : p)));
      const res = await fetch(`/api/customers/${project.customer_id}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "file",
          label: "Migration Checklist",
          file_path: uploaded.path,
          file_name: uploaded.filename,
          file_size: uploaded.size,
          file_mime_type: uploaded.mimeType,
          phase_number: 1,
          project_id: project.id,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to save asset");
      }
      const newAsset: AssetRow = await res.json();
      setMigrationChecklistFiles((prev) => [...prev, newAsset]);
    } catch (err) {
      setMigrationChecklistUploadError(err instanceof Error ? err.message : "Failed to upload file");
    } finally {
      setMigrationChecklistUploadProgress((prev) => prev.filter((p) => p.id !== tempId));
    }
  };

  const handleRemoveMigrationChecklistFile = async (id: string) => {
    setMigrationChecklistFiles((prev) => prev.filter((f) => f.id !== id));
    try {
      await fetch(`/api/customers/${project.customer_id}/assets?id=${id}`, { method: "DELETE" });
    } catch {
      setMigrationChecklistUploadError("Failed to remove file");
    }
  };

  // In-app preview — reuses the shared viewerFile/viewerUrl/viewerLoading/viewerError state,
  // same as handleViewOutcomeFile.
  const handleViewMigrationChecklistFile = async (id: string) => {
    const file = migrationChecklistFiles.find((f) => f.id === id);
    if (!file) return;
    setViewerFile(file);
    setViewerUrl(null);
    setViewerError(null);
    setViewerLoading(true);
    setViewingMigrationChecklistFileId(id);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${id}/file-url`);
      if (!res.ok) throw new Error("Failed to get file URL");
      const { url } = await res.json();
      setViewerUrl(url);
    } catch {
      setViewerError("Failed to load file preview.");
    } finally {
      setViewerLoading(false);
      setViewingMigrationChecklistFileId(null);
    }
  };

  const handleContentMapUpload = async (file: File) => {
    const tempId = crypto.randomUUID();
    setContentMapUploadProgress((prev) => [...prev, { id: tempId, name: file.name, progress: 0 }]);
    setContentMapUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("project_id", project.project_id ?? project.id);
      const uploaded = await uploadFileWithProgress(
        `/api/customers/${project.customer_id}/assets/upload`,
        formData,
        (pct) => setContentMapUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, progress: pct, finishing: pct >= 100 } : p)))
      );
      setContentMapUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, finishing: true } : p)));
      const res = await fetch(`/api/customers/${project.customer_id}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "file",
          label: "Content Map",
          file_path: uploaded.path,
          file_name: uploaded.filename,
          file_size: uploaded.size,
          file_mime_type: uploaded.mimeType,
          phase_number: 1,
          project_id: project.id,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to save asset");
      }
      const newAsset: AssetRow = await res.json();
      setContentMapFiles((prev) => [...prev, newAsset]);
    } catch (err) {
      setContentMapUploadError(err instanceof Error ? err.message : "Failed to upload file");
    } finally {
      setContentMapUploadProgress((prev) => prev.filter((p) => p.id !== tempId));
    }
  };

  const handleRemoveContentMapFile = async (id: string) => {
    setContentMapFiles((prev) => prev.filter((f) => f.id !== id));
    try {
      await fetch(`/api/customers/${project.customer_id}/assets?id=${id}`, { method: "DELETE" });
    } catch {
      setContentMapUploadError("Failed to remove file");
    }
  };

  // In-app preview — reuses the shared viewerFile/viewerUrl/viewerLoading/viewerError state,
  // same as handleViewOutcomeFile/handleViewMigrationChecklistFile.
  const handleViewContentMapFile = async (id: string) => {
    const file = contentMapFiles.find((f) => f.id === id);
    if (!file) return;
    setViewerFile(file);
    setViewerUrl(null);
    setViewerError(null);
    setViewerLoading(true);
    setViewingContentMapFileId(id);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${id}/file-url`);
      if (!res.ok) throw new Error("Failed to get file URL");
      const { url } = await res.json();
      setViewerUrl(url);
    } catch {
      setViewerError("Failed to load file preview.");
    } finally {
      setViewerLoading(false);
      setViewingContentMapFileId(null);
    }
  };

  const handleSignoffUpload = async (file: File) => {
    const tempId = crypto.randomUUID();
    setSignoffUploadProgress((prev) => [...prev, { id: tempId, name: file.name, progress: 0 }]);
    setSignoffUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("project_id", project.project_id ?? project.id);
      const uploaded = await uploadFileWithProgress(
        `/api/customers/${project.customer_id}/assets/upload`,
        formData,
        (pct) => setSignoffUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, progress: pct, finishing: pct >= 100 } : p)))
      );
      setSignoffUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, finishing: true } : p)));
      const res = await fetch(`/api/customers/${project.customer_id}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "file",
          label: "Signed Agreement",
          file_path: uploaded.path,
          file_name: uploaded.filename,
          file_size: uploaded.size,
          file_mime_type: uploaded.mimeType,
          phase_number: 1,
          project_id: project.id,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to save asset");
      }
      const newAsset: AssetRow = await res.json();
      setSignoffFiles((prev) => [...prev, newAsset]);
    } catch (err) {
      setSignoffUploadError(err instanceof Error ? err.message : "Failed to upload file");
    } finally {
      setSignoffUploadProgress((prev) => prev.filter((p) => p.id !== tempId));
    }
  };

  const handleRemoveSignoffFile = async (id: string) => {
    setSignoffFiles((prev) => prev.filter((f) => f.id !== id));
    try {
      await fetch(`/api/customers/${project.customer_id}/assets?id=${id}`, { method: "DELETE" });
    } catch {
      setSignoffUploadError("Failed to remove file");
    }
  };

  // In-app preview — reuses the shared viewerFile/viewerUrl/viewerLoading/viewerError state,
  // same as handleViewOutcomeFile/handleViewContentMapFile.
  const handleViewSignoffFile = async (id: string) => {
    const file = signoffFiles.find((f) => f.id === id);
    if (!file) return;
    setViewerFile(file);
    setViewerUrl(null);
    setViewerError(null);
    setViewerLoading(true);
    setViewingSignoffFileId(id);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${id}/file-url`);
      if (!res.ok) throw new Error("Failed to get file URL");
      const { url } = await res.json();
      setViewerUrl(url);
    } catch {
      setViewerError("Failed to load file preview.");
    } finally {
      setViewerLoading(false);
      setViewingSignoffFileId(null);
    }
  };

  // Task 199 — phase 2 of the upload: calls the paired-MD generation endpoint for one HTML
  // mockup asset. Doubles as the "Regenerate" action (progressId omitted) since the API route
  // itself decides create-vs-overwrite based on whether a paired spec already exists. A
  // generation failure only ever marks that one row's status "error" — it never touches
  // htmlMockupFiles, so the already-successful HTML upload is never rolled back or hidden.
  const generateMockupSpecFor = async (htmlAsset: AssetRow, progressId?: string) => {
    setHtmlMockupSpecStatus((prev) => ({ ...prev, [htmlAsset.id]: "generating" }));
    if (progressId) {
      setHtmlMockupUploadProgress((prev) => prev.map((p) => (p.id === progressId ? { ...p, stage: "generating" } : p)));
    }
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${htmlAsset.id}/generate-md`, { method: "POST" });
      if (!res.ok) throw new Error("Failed to generate build spec");
      const mdAsset: AssetRow = await res.json();
      setHtmlMockupSpecs((prev) => ({ ...prev, [htmlAsset.id]: mdAsset }));
      setHtmlMockupSpecStatus((prev) => ({ ...prev, [htmlAsset.id]: "ready" }));
      // Keep the Storage/KB File Explorer's own asset list in sync too — otherwise the
      // generated spec (and, on first generation, the file explorer's very first sighting of
      // it) only appears after a full page reload, same gap handleUpload/handleRemoveFile
      // already close for that step's own direct actions.
      setPhase1Assets((prev) => (prev.some((a) => a.id === mdAsset.id) ? prev.map((a) => (a.id === mdAsset.id ? mdAsset : a)) : [...prev, mdAsset]));
    } catch {
      setHtmlMockupSpecStatus((prev) => ({ ...prev, [htmlAsset.id]: "error" }));
    } finally {
      if (progressId) {
        setHtmlMockupUploadProgress((prev) => prev.filter((p) => p.id !== progressId));
      }
    }
  };

  const handleRegenerateMockupSpec = (htmlAsset: AssetRow) => {
    void generateMockupSpecFor(htmlAsset);
  };

  const handleHtmlMockupUpload = async (file: File) => {
    const tempId = crypto.randomUUID();
    setHtmlMockupUploadProgress((prev) => [...prev, { id: tempId, name: file.name, progress: 0 }]);
    setHtmlMockupUploadError(null);
    let newAsset: AssetRow;
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("project_id", project.project_id ?? project.id);
      const uploaded = await uploadFileWithProgress(
        `/api/customers/${project.customer_id}/assets/upload`,
        formData,
        (pct) => setHtmlMockupUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, progress: pct, finishing: pct >= 100 } : p)))
      );
      setHtmlMockupUploadProgress((prev) => prev.map((p) => (p.id === tempId ? { ...p, finishing: true } : p)));
      // Files off wizard steps are normally left unfiled (folder_id null) and only land in
      // their system folder once the Storage/KB step's own mount-time backfill runs — which
      // means "unfiled" until the next full page load. The "HTML Mockup" system folder is
      // already provisioned by that same mount-time fetch (phase1Folders), so it's filed here
      // explicitly instead, and its paired spec inherits the same folder_id server-side.
      const htmlMockupFolderId = phase1Folders.find((f) => f.name === "HTML Mockup" && f.parent_folder_id === null)?.id ?? null;
      const res = await fetch(`/api/customers/${project.customer_id}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "file",
          label: "HTML Mockup",
          file_path: uploaded.path,
          file_name: uploaded.filename,
          file_size: uploaded.size,
          file_mime_type: uploaded.mimeType,
          phase_number: 1,
          project_id: project.id,
          folder_id: htmlMockupFolderId,
        }),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to save asset");
      }
      newAsset = await res.json();
      setHtmlMockupFiles((prev) => [...prev, newAsset]);
      setPhase1Assets((prev) => [...prev, newAsset]);
    } catch (err) {
      setHtmlMockupUploadError(err instanceof Error ? err.message : "Failed to upload file");
      setHtmlMockupUploadProgress((prev) => prev.filter((p) => p.id !== tempId));
      return;
    }
    // Upload has already succeeded and committed at this point — generation runs as phase 2
    // of the same progress entry, but its own failure is handled entirely inside
    // generateMockupSpecFor and can't unwind the upload above.
    await generateMockupSpecFor(newAsset, tempId);
  };

  const handleRemoveHtmlMockupFile = async (id: string) => {
    const pairedSpecEntry = Object.entries(htmlMockupSpecs).find(([, spec]) => spec.id === id);
    if (pairedSpecEntry) {
      // Removing the paired MD spec row directly (not its source HTML) — only clear this
      // step's own local spec-tracking state, htmlMockupFiles is untouched.
      const [sourceId] = pairedSpecEntry;
      setHtmlMockupSpecs((prev) => {
        const next = { ...prev };
        delete next[sourceId];
        return next;
      });
      setHtmlMockupSpecStatus((prev) => {
        const next = { ...prev };
        delete next[sourceId];
        return next;
      });
      setPhase1Assets((prev) => prev.filter((f) => f.id !== id));
    } else {
      // Removing an HTML mockup — the server cascades its paired MD row (and storage object)
      // automatically (task 199 migration + DELETE route), so drop both locally too.
      const pairedSpecId = htmlMockupSpecs[id]?.id;
      setHtmlMockupFiles((prev) => prev.filter((f) => f.id !== id));
      setHtmlMockupSpecs((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setHtmlMockupSpecStatus((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setPhase1Assets((prev) => prev.filter((f) => f.id !== id && f.id !== pairedSpecId));
    }
    try {
      await fetch(`/api/customers/${project.customer_id}/assets?id=${id}`, { method: "DELETE" });
    } catch {
      setHtmlMockupUploadError("Failed to remove file");
    }
  };

  // In-app read-only preview — reuses the shared viewerFile/viewerUrl/viewerLoading/viewerError
  // state, same as every other step's file viewer. Looks in both the HTML mockup list and the
  // paired-spec map since task 199's spec rows aren't part of htmlMockupFiles.
  const handleViewHtmlMockupFile = async (id: string) => {
    const file = htmlMockupFiles.find((f) => f.id === id) ?? Object.values(htmlMockupSpecs).find((f) => f.id === id);
    if (!file) return;
    setViewerFile(file);
    setViewerUrl(null);
    setViewerError(null);
    setViewerLoading(true);
    setViewingHtmlMockupFileId(id);
    try {
      const res = await fetch(`/api/customers/${project.customer_id}/assets/${id}/file-url`);
      if (!res.ok) throw new Error("Failed to get file URL");
      const { url } = await res.json();
      setViewerUrl(url);
    } catch {
      setViewerError("Failed to load file preview.");
    } finally {
      setViewerLoading(false);
      setViewingHtmlMockupFileId(null);
    }
  };

  // Opens the editable split-view modal — fetches the file's raw HTML text via the same
  // signed-URL endpoint the read-only viewer uses, then a plain fetch(url) for the content.
  const handleOpenHtmlEditor = async (asset: AssetRow) => {
    setEditingHtmlAsset(asset);
    setEditingHtmlContent(null);
    setEditingHtmlLoadError(null);
    try {
      const urlRes = await fetch(`/api/customers/${project.customer_id}/assets/${asset.id}/file-url`);
      if (!urlRes.ok) throw new Error();
      const { url } = await urlRes.json();
      const contentRes = await fetch(url);
      if (!contentRes.ok) throw new Error();
      setEditingHtmlContent(await contentRes.text());
    } catch {
      setEditingHtmlLoadError("Failed to load file content.");
    }
  };

  const closeHtmlEditor = () => {
    setEditingHtmlAsset(null);
    setEditingHtmlContent(null);
    setEditingHtmlLoadError(null);
  };

  // "Edit HTML" button inside FileViewerModal — closes the read-only viewer and opens the
  // editable split-view modal for the same file in one go. Both state updates land in the same
  // render (closeFileViewer + handleOpenHtmlEditor both fire synchronously before any await),
  // so the two modals' AnimatePresence exit/enter animations run concurrently as a crossfade
  // instead of a hard cut.
  const handleEditHtmlFromViewer = (asset: AssetRow) => {
    closeFileViewer();
    handleOpenHtmlEditor(asset);
  };

  const handleHtmlEditorSaved = (assetId: string, newSize: number) => {
    setHtmlMockupFiles((prev) => prev.map((f) => (f.id === assetId ? { ...f, file_size: newSize } : f)));
  };

  // Validates field-dependent checklist items before letting them reach "done" — intercepts
  // the click instead of touching the shared internal-deliverables PATCH route. Used for every
  // step's checklist items (not just Kickoff's original two) since it's a no-op passthrough to
  // setInternalStatus for any key it doesn't specifically validate.
  const handleValidatedInternalToggle = (key: string, currentStatus: string) => {
    if (!canEditChecklist) return; // pm: checklist is locked on every step (task 146)
    const target = toggleInternalStatus(currentStatus);
    if (target === "done") {
      if (key === "kickoff-contacts-confirmed" && !isContactsValid) {
        setChecklistValidationError("Add at least one contact with a name and valid email before confirming contacts.");
        setContactsFieldError(true);
        return;
      }
      if (key === "kickoff-goals-timeline-filed" && !isBusinessFactsFilled) {
        setChecklistValidationError("Fill in Business Facts — text or an attached document — before marking this done.");
        setBusinessFactsFieldError(true);
        return;
      }
      if (key === "outcome-target-filed" && !isOutcomeFilled) {
        setChecklistValidationError("Fill in the agreed measurable outcomes — text or an attached document — before marking this done.");
        setOutcomeFieldError(true);
        return;
      }
      if (key === "implementation-file" && !isMigrationChecklistFilled) {
        setChecklistValidationError("Fill in the migration checklist / audit notes — text or an attached document — before marking this done.");
        setMigrationChecklistFieldError(true);
        return;
      }
      if ((key === "cluster-topics-schedules" || key === "publishing-plan") && !isContentMapFilled) {
        setChecklistValidationError("Fill in the content clusters and publishing schedule — text or an attached document — before marking this done.");
        setContentMapFieldError(true);
        return;
      }
      if (key === "html-md-files" && !isHtmlMockupFilled) {
        setChecklistValidationError("Upload at least one mockup file before marking this done.");
        setHtmlMockupFieldError(true);
        return;
      }
      if (key === "signoff-agreement-filed" && !isSignoffFilled) {
        setChecklistValidationError("Add sign-off call notes or upload the signed agreement before marking this done.");
        setSignoffFieldError(true);
        return;
      }
    }
    setChecklistValidationError(null);
    setInternalStatus(key, target);
  };

  // Shared gate for "advance past the currently-viewed step" — gates on any incomplete
  // internal-deliverable checklist item for the current step (html-mockup's own file requirement
  // is validated at the checklist-item level instead — see handleValidatedInternalToggle — not
  // duplicated here, which previously caused a false-positive block when the checklist item was
  // already done from an earlier session but the file list, which isn't hydrated from
  // customer_assets on mount, was empty in the current session), plus Outcome target/Migration
  // checklist/Content map's own required-field checks (each has a text-or-file either/or, so
  // isn't blocked by the same file-hydration gap in the common case where at least some text was
  // saved). None of these three ever hard-blocks with no way forward: Outcome target's field is
  // also the "outcome-target-filed" checklist item, so it's already caught by — and gets the
  // normal Mark-all-as-done → force-confirm bypass from — the stepInternal gate below; Migration
  // checklist/Content map have no checklist item tied to their own field, so falling through to
  // the same "Missing required fields" force-confirm modal directly (with nothing to list, since
  // there's no matching item) still gives an equivalent "proceed anyway" escape hatch instead of
  // a dead end. Shared by both the Continue button and the step indicator (task 200 follow-up) —
  // clicking a nav item that's blocked by the step you're currently on now surfaces the same
  // field-level red highlighting / incomplete-items modal Continue does, instead of a generic
  // popup that names the step without showing what's actually missing on it.
  // Returns true when the current step is actually clear to advance past (no UI shown); false
  // when it opened a modal/set field errors and the caller should not advance.
  const validateCurrentStepForAdvance = (): boolean => {
    // pm can't fill in any of these gated fields/checklists (read-only), so none of these
    // guards can ever be satisfied for that role — always clear to advance (task 146).
    if (isReadOnlyRole) return true;
    let fieldMissing = false;
    if (step.key === "outcome-target" && !isOutcomeFilled) {
      setOutcomeFieldError(true);
      fieldMissing = true;
    }
    if (step.key === "migration-checklist" && !isMigrationChecklistFilled) {
      setMigrationChecklistFieldError(true);
      fieldMissing = true;
    }
    if (step.key === "content-map" && !isContentMapFilled) {
      setContentMapFieldError(true);
      fieldMissing = true;
    }
    if (stepInternal.length > 0) {
      const incomplete = stepInternal.filter((item) => {
        const row = localInternal.find((r) => r.deliverable_key === item.key);
        return (row?.status ?? "pending") !== "done";
      });
      if (incomplete.length > 0) {
        setIncompleteItems(incomplete);
        setShowIncompleteModal(true);
        return false;
      }
    }
    if (fieldMissing) {
      setIncompleteItems([]);
      setShowForceConfirmModal(true);
      return false;
    }
    return true;
  };

  const handleContinueClick = () => {
    if (!validateCurrentStepForAdvance()) return;
    setStepIdx((s) => s + 1);
  };

  // isLastStep's "Mark all as done" completes Phase 1 directly instead of advancing stepIdx —
  // there's no next step to land on (task 135 follow-up: client-signoff routes its incomplete
  // checklist through this same modal/bypass flow instead of a standalone inline block).
  const finalizeMarkAllDone = async (items: InternalDeliverableConfig[]) => {
    await Promise.all(items.map((item) => setInternalStatus(item.key, "done")));
    setShowIncompleteModal(false);
    setShowForceConfirmModal(false);
    setIncompleteItems([]);
    setChecklistValidationError(null);
    setContactsFieldError(false);
    setBusinessFactsFieldError(false);
    const advance = markAllAdvance;
    setMarkAllAdvance(true);
    if (!advance) return;
    if (isLastStep) {
      await completePhase();
    } else {
      setStepIdx((s) => s + 1);
    }
  };

  // "Mark all as done" from the incomplete-checklist modal — defers to the required-fields
  // confirmation modal if any gated item (Kickoff's two, Outcome target's, html-mockup's file
  // requirement, or Client Sign-off's agreement requirement) would otherwise fail the same
  // validation handleValidatedInternalToggle applies per-item.
  const handleMarkAllDone = () => {
    const hasFailing = incompleteItems.some(
      (item) =>
        (item.key === "kickoff-contacts-confirmed" && !isContactsValid) ||
        (item.key === "kickoff-goals-timeline-filed" && !isBusinessFactsFilled) ||
        (item.key === "outcome-target-filed" && !isOutcomeFilled) ||
        (item.key === "implementation-file" && !isMigrationChecklistFilled) ||
        ((item.key === "cluster-topics-schedules" || item.key === "publishing-plan") && !isContentMapFilled) ||
        (item.key === "html-md-files" && !isHtmlMockupFilled) ||
        (item.key === "signoff-agreement-filed" && !isSignoffFilled)
    );
    if (hasFailing) {
      setShowForceConfirmModal(true);
      return;
    }
    finalizeMarkAllDone(incompleteItems);
  };

  const handleForceProceed = () => {
    finalizeMarkAllDone(incompleteItems);
  };

  const handleReview = () => {
    setShowForceConfirmModal(false);
    setShowIncompleteModal(false);
    if (!isContactsValid) setContactsFieldError(true);
    if (!isBusinessFactsFilled) setBusinessFactsFieldError(true);
    if (!isOutcomeFilled) setOutcomeFieldError(true);
    if (!isMigrationChecklistFilled) setMigrationChecklistFieldError(true);
    if (!isContentMapFilled) setContentMapFieldError(true);
    if (!isHtmlMockupFilled) setHtmlMockupFieldError(true);
    if (!isSignoffFilled) setSignoffFieldError(true);
  };

  // Per-step checklist header's "Mark All as Done" button — reuses the same incomplete-items
  // modal (and its field-validation/force-confirm-bypass logic in handleMarkAllDone) as the
  // Continue/Complete gate, but flags finalizeMarkAllDone to skip the advance/complete side
  // effect since this button is just a checklist convenience, not a step-navigation action.
  const handleMarkAllChecklistDone = () => {
    if (!canEditChecklist || stepInternal.length === 0) return;
    const incomplete = stepInternal.filter((item) => {
      const row = localInternal.find((r) => r.deliverable_key === item.key);
      return (row?.status ?? "pending") !== "done";
    });
    if (incomplete.length === 0) return;
    setMarkAllAdvance(false);
    setIncompleteItems(incomplete);
    setShowIncompleteModal(true);
  };

  // A step is "cleared" for gating purposes only once its own deliverable is actually done —
  // deliberately no overdue auto-bypass here (a prior version had one, which let an overdue-but-
  // empty step be skipped straight past via the step indicator while Continue on that same step
  // still hard-blocked on the same incomplete checklist; the two gates disagreeing was the bug).
  // Continue's own "force proceed anyway" modal is the only sanctioned way past incomplete data —
  // this keeps both navigation paths honoring that same rule instead of one silently punching
  // through it once a step's due date passes.
  const isStepCleared = (j: number): boolean => {
    const status = localDeliverables.find((r) => r.deliverable_key === STEPS[j].key)?.status ?? "pending";
    return status === "done";
  };

  // Steps indicator — clicking a circle jumps straight to that step. Already-reached steps
  // (i <= stepIdx) are always open to revisit. Jumping forward is allowed as far as every step
  // from the current position up to (but not including) the target is cleared — task 200 fix:
  // this used to hard-cap at exactly stepIdx + 1 regardless of completion, so an already-done
  // intervening step still blocked the jump. PM mirrors handleContinueClick's own pm bypass
  // (read-only viewing, no data at risk) — never gated, can jump anywhere.
  const handleStepIndicatorClick = (i: number) => {
    if (i === stepIdx) return;
    if (i < stepIdx || isReadOnlyRole) {
      setStepIdx(i);
      return;
    }
    let blockingIdx: number | null = null;
    for (let j = stepIdx; j < i; j++) {
      if (!isStepCleared(j)) {
        blockingIdx = j;
        break;
      }
    }
    if (blockingIdx === null) {
      setStepIdx(i);
      return;
    }
    // The step currently on screen is the one blocking the jump (always true for a click on the
    // very next step, and possibly true for a further jump too) — run the same field-level
    // validation Continue uses instead of just naming the step in a popup, so the user sees
    // exactly what's missing (red field border + inline message, or the incomplete-items modal)
    // right where they're already looking.
    if (blockingIdx === stepIdx) {
      if (validateCurrentStepForAdvance()) setStepIdx(i);
      return;
    }
    setStepGateAlert({
      message: `Complete "${STEPS[blockingIdx].name}" first before jumping ahead — steps must be cleared in order.`,
      targetIdx: blockingIdx,
    });
  };

  const completePhase = async () => {
    setCompleting(true);
    setCompleteError(null);
    setShowTransition(true);
    try {
      const res = await fetch(`/api/projects/${project.id}/programme/complete-phase`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phase_number: 1 }),
      });
      if (!res.ok) throw new Error();
      setDone(true);
    } catch {
      setCompleteError("Failed to complete Phase 1 — please try again.");
      setShowTransition(false);
    } finally {
      setCompleting(false);
    }
  };

  // Client sign-off is gated on its own checklist (both items marked done), not directly on the
  // notes/file fields — a deliberate live-run correction (task 135 follow-up). Routes through
  // the same incomplete-checklist modal / "Mark all as done" / force-confirm bypass flow as
  // handleContinueClick, since there's no Continue button on the last step to reach it from
  // otherwise; finalizeMarkAllDone completes Phase 1 instead of advancing stepIdx when isLastStep.
  const handleComplete = async () => {
    if (step.key === "client-signoff" && stepInternal.length > 0) {
      const incomplete = stepInternal.filter((item) => {
        const row = localInternal.find((r) => r.deliverable_key === item.key);
        return (row?.status ?? "pending") !== "done";
      });
      if (incomplete.length > 0) {
        setIncompleteItems(incomplete);
        setShowIncompleteModal(true);
        return;
      }
    }
    await completePhase();
  };

  const textPrimary = "text-[#0B1533]";
  const textMuted = "text-[#5F6A88]";
  const cardCls = "bg-white border border-[#E2E7F2] rounded-xl";

  // Kickoff-step-only Field styling, matching the New Project wizard's
  // rounded-[9px]/border-[1.5px]/focus-glow look — fixed-light v2.0 tokens.
  const kickoffLabelCls = cn("block text-[13px] font-medium mb-1.5", textPrimary);
  const kickoffInputCls = cn(
    "w-full text-sm rounded-[10px] px-3.5 py-[11px] border-[1.5px] outline-none transition-[border-color,box-shadow] duration-150 font-[inherit]",
    "bg-white border-[#E2E7F2] text-[#0B1533] placeholder:text-[#5F6A88] focus:border-[#007BFF] focus:shadow-[0_0_0_3px_rgba(0,123,255,0.14)]",
    "disabled:cursor-not-allowed"
  );

  if (showTransition && !done) {
    return <PhaseCompletionTransition />;
  }

  if (done) {
    return (
      <div className={cn(cardCls, "max-w-lg mx-auto p-8 text-center mt-8")}>
        <div className="w-16 h-16 rounded-full bg-[#177E48] flex items-center justify-center mx-auto mb-5">
          <Check size={30} className="text-white" strokeWidth={2.5} />
        </div>
        <div className={cn("text-lg font-bold mb-1.5 font-heading", textPrimary)}>Phase 1 complete</div>
        <p className={cn("text-[13px] mb-5", textMuted)}>{project.company_name} has been handed over to the PM — the project is now visible in Customers/Projects.</p>
        <div className="flex flex-col gap-2 mb-5 text-left">
          {[
            `${doneCount} of ${localDeliverables.length} deliverables marked done`,
            `${localInternal.filter((d) => d.status === "done").length} of ${localInternal.length} internal deliverables marked done`,
            `${uploadedFiles.length} files uploaded to project folder`,
            `PM notified — Phase 2 begins`,
          ].map((label, i) => (
            <div key={i} className={cn("flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border text-[12px] font-medium", "border-[#177E48]/25 bg-[#E3F5EA] text-[#0B1533]")}>
              <CheckCircle2 size={14} className="text-[#177E48] shrink-0" /> {label}
            </div>
          ))}
        </div>
        <button onClick={onBack} className="w-full text-[13px] font-semibold text-white bg-[#007BFF] rounded-lg py-2.5 hover:opacity-90 transition-opacity border-none cursor-pointer">
          Back to Onboarding Timeline
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className={cn(cardCls, "p-4")}>
        <div className="flex items-center gap-3 mb-3">
          <button onClick={() => (stepIdx === 0 ? onBack() : setStepIdx((s) => s - 1))} className={cn("inline-flex items-center gap-1.5 text-[12px] font-medium bg-transparent border-none cursor-pointer p-0", textMuted)}>
            <ArrowLeft size={13} /> {stepIdx === 0 ? "Back to timeline" : "Previous step"}
          </button>
          <div className="flex-1" />
          <div className={cn("text-[12px] font-mono", textMuted)}>{project.company_name} · Day {currentDay} of 15</div>
        </div>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <div className={cn("text-base font-bold font-heading", textPrimary)}>Onboarding Wizard</div>
            {canManagePhase1 && (
              <button
                type="button"
                onClick={() => setPhase1AccessOpen((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors",
                  phase1AccessOpen
                    ? "border-[#007BFF] text-[#007BFF] bg-[#E5F1FF]"
                    : cn("border-[#E2E7F2]", textMuted, "hover:border-[#A8C6F5]")
                )}
              >
                <Users size={12} /> Access
              </button>
            )}
          </div>
          <div className={cn("rounded-lg px-3 py-1.5 border text-center", "border-[#E5F1FF] bg-[#F0F7FF]")}>
            <div className="text-[15px] font-bold font-mono text-[#007BFF] leading-none">{doneCount}/{localDeliverables.length}</div>
            <div className={cn("text-[10px] mt-0.5", textMuted)}>complete</div>
          </div>
        </div>
        {phase1AccessOpen && canManagePhase1 && (
          <PhaseAccessPanel
            members={phase1Members}
            staffDirectory={staffDirectory}
            busy={phase1Busy}
            error={phase1Error}
            onAdd={onAddPhase1Member}
            onRemove={onRemovePhase1Member}
            onTransferOwnership={onTransferPhaseOwnership}
            onClose={() => setPhase1AccessOpen(false)}
          />
        )}
        {/* p-1 -m-1 keeps the active step's ring-4 glow from being clipped by the scroll
            container's edge — horizontally on the first/last circle, and vertically on every
            circle (overflow-x-auto forces the browser to also compute overflow-y as non-visible
            per spec, so the ring's top/bottom bleed needs the same clearance as its left/right). */}
        <div className="flex items-center gap-1 overflow-x-auto p-1 -m-1">
          {STEPS.map((s, i) => {
            // Done reflects real per-step completion (localDeliverables status), not position
            // relative to stepIdx — task 200 fix: the old i < stepIdx check showed a step as
            // checked merely because you'd scrolled past it while viewing a later step, and
            // hid the check on a step you'd already completed but navigated back before.
            const done = (localDeliverables.find((r) => r.deliverable_key === s.key)?.status ?? "pending") === "done";
            return (
              <div key={s.key} className="flex items-center flex-1 last:flex-none min-w-8">
                <IconTip label={`${s.name} · Day ${s.dayStart === s.dayEnd ? s.dayStart : `${s.dayStart}–${s.dayEnd}`}`} side="bottom">
                  <button
                    type="button"
                    onClick={() => handleStepIndicatorClick(i)}
                    aria-label={`Go to ${s.name}`}
                    className="flex flex-col items-center gap-1 bg-transparent border-none p-0 cursor-pointer transition-opacity hover:opacity-80"
                  >
                    <div className={cn(
                      "w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0",
                      i === stepIdx ? "bg-[#007BFF] text-white ring-4 ring-[#007BFF]/15" : done ? "bg-[#007BFF] text-white" : "bg-[#EDF0F7] text-[#5F6A88]"
                    )}>
                      {done && i !== stepIdx ? <Check size={11} /> : i + 1}
                    </div>
                    <span className={cn("text-[9px] whitespace-nowrap max-w-16 truncate", i === stepIdx ? cn("font-semibold", textPrimary) : textMuted)}>{s.name}</span>
                  </button>
                </IconTip>
                {i < STEPS.length - 1 && <div className={cn("flex-1 h-0.5 mx-1.5 -mt-4", done ? "bg-[#007BFF]" : "bg-[#E2E7F2]")} />}
              </div>
            );
          })}
        </div>
      </div>

      <div className={cn(cardCls, "p-6")}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <div className={cn("text-base font-bold font-heading", textPrimary)}>{step.name}</div>
              {(() => {
                // Status chip (task 171 feedback round) — replaces the old full-width
                // WizardDeliverableRow "quoted title" row; same pending/in_progress/done
                // vocabulary and tones, now living beside the step title instead of its own
                // section.
                const cfg: Record<string, { cls: string; icon: React.ReactNode; label: string }> = {
                  done: { cls: "text-[#177E48] bg-[#E3F5EA]", icon: <CheckCircle2 size={11} />, label: "Done" },
                  in_progress: { cls: "text-[#007BFF] bg-[#F0F7FF]", icon: <Clock size={11} />, label: "In progress" },
                  pending: { cls: "text-[#5F6A88] bg-[#EDF0F7]", icon: <Circle size={11} />, label: "Pending" },
                };
                const c = cfg[displayStepStatus] ?? cfg.pending;
                return (
                  <span className={cn("inline-flex items-center gap-1 text-[10px] font-semibold rounded-[7px] px-1.5 py-0.5", c.cls)}>
                    {c.icon} {c.label}
                  </span>
                );
              })()}
              {(() => {
                // Deadline badge (task 171, Requirement B) — status-tinted, mono, per
                // DESIGN.md's day-counter typography convention. "Done" is now conveyed by the
                // status chip above, so this only needs to carry the day/urgency information.
                const dayRange = step.dayStart === step.dayEnd ? `DAY ${step.dayStart}` : `DAY ${step.dayStart}–${step.dayEnd}`;
                if (stepStatus === "done") {
                  return <span className="font-mono text-[10px] font-semibold uppercase tracking-wide rounded-[7px] px-1.5 py-0.5 text-[#177E48] bg-[#E3F5EA]">{dayRange}</span>;
                }
                if (currentDay > step.dayEnd) {
                  return <span className="font-mono text-[10px] font-semibold uppercase tracking-wide rounded-[7px] px-1.5 py-0.5 text-[#C0392B] bg-[#FDE8E6]">OVERDUE · DUE DAY {step.dayEnd}</span>;
                }
                if (currentDay >= step.dayStart) {
                  return <span className="font-mono text-[10px] font-semibold uppercase tracking-wide rounded-[7px] px-1.5 py-0.5 text-[#8A5A00] bg-[#FFF3D6]">DUE DAY {step.dayEnd}</span>;
                }
                return <span className="font-mono text-[10px] font-semibold uppercase tracking-wide rounded-[7px] px-1.5 py-0.5 text-[#5F6A88] bg-[#EDF0F7]">{dayRange}</span>;
              })()}
            </div>
            <p className={cn("text-[12.5px]", textMuted)}>{step.description}</p>
          </div>
          {step.key === "kickoff" && (
            <SaveIndicator status={kickoffSaveStatus} lastSavedAt={kickoffLastSavedAt} error={kickoffSaveError} />
          )}
          {step.key === "outcome-target" && (
            <SaveIndicator status={outcomeSaveStatus} lastSavedAt={outcomeLastSavedAt} error={outcomeSaveError} />
          )}
          {step.key === "migration-checklist" && (
            <SaveIndicator status={migrationChecklistSaveStatus} lastSavedAt={migrationChecklistLastSavedAt} error={migrationChecklistSaveError} />
          )}
          {step.key === "content-map" && (
            <SaveIndicator status={contentMapSaveStatus} lastSavedAt={contentMapLastSavedAt} error={contentMapSaveError} />
          )}
          {step.key === "client-signoff" && (
            <SaveIndicator status={signoffSaveStatus} lastSavedAt={signoffLastSavedAt} error={signoffSaveError} />
          )}
        </div>

        {/* Main content (left) + checklist sidebar (right) — task 171 feedback round: the
            checklist used to be a full-width section below all step content, forcing a scroll
            to reach it; it's now a sticky side column so it stays in view alongside whichever
            field the user is filling in. */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_1px_272px] gap-6 items-start">
          <div className="min-w-0">
            {step.key === "kickoff" && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-4 mb-5">
                <div className="flex flex-col gap-4">
                  <ContactsField contacts={contacts} onChange={setContacts} hasError={contactsFieldError && !isContactsValid} disabled={isStepReadOnly} />
                  <div>
                    <label className={kickoffLabelCls}>Current website URL</label>
                    <input
                      value={websiteUrl}
                      onChange={(e) => { setWebsiteUrl(e.target.value); setWebsiteUrlError(null); }}
                      onBlur={() => setWebsiteUrlError(websiteUrl.trim() && !isValidUrl(websiteUrl.trim()) ? "Enter a full URL starting with http:// or https://" : null)}
                      placeholder="https://client.com"
                      className={kickoffInputCls}
                      disabled={isStepReadOnly}
                    />
                    {isStepReadOnly ? <ReadOnlyHint compact /> : <p className={cn("text-[11px] mt-1", textMuted)}>Leave blank if none.</p>}
                    {websiteUrlError && <p className="text-[11px] text-[#C0392B] mt-1">{websiteUrlError}</p>}
                  </div>
                  <div>
                    <TagField
                      label="Competitor / reference URLs"
                      tags={competitorUrls}
                      input={competitorInput}
                      setInput={(v) => { setCompetitorInput(v); setCompetitorInputError(null); }}
                      onAdd={() => {
                        const v = competitorInput.trim();
                        if (!v) return;
                        if (!isValidUrl(v)) { setCompetitorInputError("Enter a full URL starting with http:// or https://"); return; }
                        setCompetitorUrls((c) => [...c, v]);
                        setCompetitorInput("");
                        setCompetitorInputError(null);
                      }}
                      onRemove={(i) => setCompetitorUrls((c) => c.filter((_, j) => j !== i))}
                      placeholder="https://competitor.com"
                      disabled={isStepReadOnly}
                    />
                    {competitorInputError && <p className="text-[11px] text-[#C0392B] mt-1">{competitorInputError}</p>}
                  </div>
                </div>
                <div className="flex flex-col gap-4">
                  <div>
                    <RichTextField
                      label="Business facts"
                      value={businessFacts}
                      onChange={setBusinessFacts}
                      placeholder="History, services, value proposition, service areas, target customers… (required — text or an attachment)"
                      minHeightClass="min-h-[104px]"
                      maxHeightClass="max-h-[280px]"
                      hasError={businessFactsFieldError && !isBusinessFactsFilled}
                      disabled={isStepReadOnly}
                    />
                    {businessFactsUploadError && <p className="text-[12px] text-[#C0392B] mt-2">{businessFactsUploadError}</p>}
                    <FileUploadBox
                      files={businessFactsFiles}
                      uploading={businessFactsUploadProgress.length > 0}
                      uploadProgress={businessFactsUploadProgress}
                      onFile={handleBusinessFactsUpload}
                      onRemove={handleRemoveBusinessFactsFile}
                      onView={handleViewBusinessFactsFile}
                      viewingId={viewingBusinessFactsFileId}
                      hasError={businessFactsFieldError && !isBusinessFactsFilled}
                      disabled={isStepReadOnly}
                      loading={phase1Loading}
                    />
                  </div>
                  <RichTextField
                    label="Additional Notes"
                    value={additionalNotes}
                    onChange={setAdditionalNotes}
                    placeholder="Leave blank if none."
                    minHeightClass="min-h-[80px]"
                    maxHeightClass="max-h-[220px]"
                    disabled={isStepReadOnly}
                  />
                </div>
              </div>
            )}

            {step.key === "storage-kb" && (
              <div className="mb-5">
                {/* Project Files / Credentials / Links tabs (task 198) — same pill-tab visual
                pattern as the Tasks/Issues/Milestones tabs on the project detail page, but
                switched locally (this is one wizard step, not a set of routes). */}
                <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
                  <div className="flex items-center gap-1 bg-[#F4F6FB] rounded-full p-1">
                    {([
                      { id: "files", label: "Project files" },
                      { id: "credentials", label: "Credentials" },
                      { id: "links", label: "Links" },
                    ] as const).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setAssetTab(tab.id)}
                        className={cn(
                          "px-3 py-1.5 rounded-full text-[12px] font-medium transition-colors cursor-pointer border-none",
                          assetTab === tab.id
                            ? "bg-white text-[#0B1533] shadow-[0_1px_2px_rgba(7,17,51,.05)]"
                            : "bg-transparent text-[#5F6A88] hover:text-[#0B1533]"
                        )}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {assetTab === "files" && (
                  <StorageFileExplorer
                    assets={phase1Assets}
                    error={phase1AssetsError}
                    folders={phase1Folders}
                    foldersError={phase1FoldersError}
                    loading={phase1Loading}
                    rootLabel={project.project_id ?? project.id}
                    onView={handleViewAsset}
                    viewingId={viewerLoading ? (viewerFile?.id ?? null) : null}
                    onPermissionsChange={handlePermissionsChange}
                    permissionsUpdatingId={permissionsUpdatingId}
                    onUpload={handleUpload}
                    uploading={uploading}
                    uploadError={uploadError}
                    onRemove={handleRemoveFile}
                    onMove={handleMoveAsset}
                    movingAssetId={movingAssetId}
                    onCreateFolder={handleCreateFolder}
                    creatingFolder={creatingFolder}
                    onFolderPermissionsChange={handleFolderPermissionsChange}
                    folderPermissionsUpdatingId={folderPermissionsUpdatingId}
                    onRenameFolder={handleRenameFolder}
                    renamingFolderId={renamingFolderId}
                    onDeleteFolder={handleDeleteFolder}
                    deletingFolderId={deletingFolderId}
                    onRenameAsset={handleRenameAsset}
                    renamingAssetId={renamingAssetId}
                    staffDirectory={staffDirectory}
                    customerId={project.customer_id}
                  />
                )}

                {assetTab === "credentials" && (() => {
                  const credentials = phase1Assets.filter((a): a is AssetRow & { type: "credential" } => a.type === "credential");
                  return (
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className={cn("text-[10px] font-semibold uppercase tracking-wide", textMuted)}>
                          {credentials.length} credential{credentials.length === 1 ? "" : "s"}
                        </span>
                        <button
                          type="button"
                          onClick={() => { setAddCredentialLinkType("credential"); setShowAddCredentialLink(true); }}
                          className="inline-flex items-center gap-1 text-[11.5px] font-medium px-2.5 py-1.5 rounded-full cursor-pointer border transition-colors border-[#E2E7F2] bg-white text-[#007BFF] hover:border-[#A8C6F5]"
                        >
                          <Plus size={12} /> Add credential
                        </button>
                      </div>
                      {credentialLinkDeleteError && <p className="text-[11.5px] text-[#C0392B] mb-1.5">{credentialLinkDeleteError}</p>}
                      {credentials.length === 0 ? (
                        <div className={cn("flex flex-col items-center justify-center gap-2 py-10 rounded-xl border border-dashed text-center", "border-[#E2E7F2] bg-[#F9FAFD]")}>
                          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FFF3D6] text-[#8A5A00]">
                            <KeyRound size={18} />
                          </div>
                          <p className={cn("text-[12.5px]", textMuted)}>No credentials added yet — they&apos;ll show up here once you add one.</p>
                          <button
                            type="button"
                            onClick={() => { setAddCredentialLinkType("credential"); setShowAddCredentialLink(true); }}
                            className="text-[11.5px] font-medium text-[#007BFF] hover:opacity-70 transition-opacity cursor-pointer border-none bg-transparent"
                          >
                            Add a credential
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {credentials.map((asset) => {
                            // Per-field sensitivity (task 140 follow-up) — each field carries its own
                            // `masked` flag; fields saved before this change (or the whole-asset
                            // `masked` toggle) fall back to the asset-level flag so nothing regresses
                            // to plaintext-by-default.
                            const credentialFields = Array.isArray(asset.fields)
                              ? (asset.fields as { label: string; value: string; masked?: boolean }[])
                              : [];
                            return (
                              <div key={asset.id} className={cn("flex items-start gap-3 px-3 py-2.5 rounded-lg", "bg-[#F4F6FB]")}>
                                <span className={cn("text-[10px] font-bold rounded px-1.5 py-px shrink-0 mt-0.5", assetTypeCls(asset.type))}>
                                  {ASSET_TYPE_LABELS[asset.type]}
                                </span>
                                <span className={cn("text-[12px] font-semibold shrink-0 w-32 truncate mt-0.5", textPrimary)}>{asset.label}</span>
                                <div className="flex-1 min-w-0 flex flex-col gap-1">
                                  {credentialFields.map((field, i) => {
                                    const fieldKey = `${asset.id}::${i}`;
                                    const fieldRevealed = revealedCredentialFields.has(fieldKey);
                                    const isSensitive = field.masked ?? asset.masked;
                                    return (
                                      <div key={i} className="flex items-center gap-2">
                                        <span className={cn("text-[11px] font-mono shrink-0", textMuted)}>{field.label}:</span>
                                        <span className={cn("text-[11px] font-mono truncate", textPrimary)}>
                                          {isSensitive && !fieldRevealed ? "••••••••" : field.value}
                                        </span>
                                        {isSensitive && (
                                          <button
                                            type="button"
                                            onClick={() => setRevealedCredentialFields((prev) => {
                                              const next = new Set(prev);
                                              if (fieldRevealed) next.delete(fieldKey); else next.add(fieldKey);
                                              return next;
                                            })}
                                            className="text-[10.5px] font-medium text-[#007BFF] bg-transparent border-none cursor-pointer shrink-0"
                                          >
                                            {fieldRevealed ? "Hide" : "Show"}
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                                <div className="flex items-center gap-2 shrink-0 mt-0.5">
                                  <IconTip label="Remove">
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteCredentialLink(asset.id)}
                                      aria-label={`Remove ${asset.label}`}
                                      className="p-2 rounded-md cursor-pointer border-none bg-transparent text-[#C0392B] hover:bg-[#FDE8E6] transition-colors"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </IconTip>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {assetTab === "links" && (() => {
                  const links = phase1Assets.filter((a): a is AssetRow & { type: "link" } => a.type === "link");
                  return (
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className={cn("text-[10px] font-semibold uppercase tracking-wide", textMuted)}>
                          {links.length} link{links.length === 1 ? "" : "s"}
                        </span>
                        <button
                          type="button"
                          onClick={() => { setAddCredentialLinkType("link"); setShowAddCredentialLink(true); }}
                          className="inline-flex items-center gap-1 text-[11.5px] font-medium px-2.5 py-1.5 rounded-full cursor-pointer border transition-colors border-[#E2E7F2] bg-white text-[#007BFF] hover:border-[#A8C6F5]"
                        >
                          <Plus size={12} /> Add link
                        </button>
                      </div>
                      {credentialLinkDeleteError && <p className="text-[11.5px] text-[#C0392B] mb-1.5">{credentialLinkDeleteError}</p>}
                      {links.length === 0 ? (
                        <div className={cn("flex flex-col items-center justify-center gap-2 py-10 rounded-xl border border-dashed text-center", "border-[#E2E7F2] bg-[#F9FAFD]")}>
                          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#E5F1FF] text-[#007BFF]">
                            <Link2 size={18} />
                          </div>
                          <p className={cn("text-[12.5px]", textMuted)}>No links added yet — they&apos;ll show up here once you add one.</p>
                          <button
                            type="button"
                            onClick={() => { setAddCredentialLinkType("link"); setShowAddCredentialLink(true); }}
                            className="text-[11.5px] font-medium text-[#007BFF] hover:opacity-70 transition-opacity cursor-pointer border-none bg-transparent"
                          >
                            Add a link
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {links.map((asset) => (
                            <div key={asset.id} className={cn("flex items-start gap-3 px-3 py-2.5 rounded-lg", "bg-[#F4F6FB]")}>
                              <span className={cn("text-[10px] font-bold rounded px-1.5 py-px shrink-0 mt-0.5", assetTypeCls(asset.type))}>
                                {ASSET_TYPE_LABELS[asset.type]}
                              </span>
                              <span className={cn("text-[12px] font-semibold shrink-0 w-32 truncate mt-0.5", textPrimary)}>{asset.label}</span>
                              <span className={cn("flex-1 min-w-0 text-[11px] font-mono truncate mt-0.5", textMuted)}>{asset.value}</span>
                              <div className="flex items-center gap-2 shrink-0 mt-0.5">
                                <a href={asset.value ?? "#"} target="_blank" rel="noopener noreferrer" className="text-[11px] font-medium text-[#007BFF] hover:opacity-70 transition-opacity">
                                  Open
                                </a>
                                <IconTip label="Remove">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCredentialLink(asset.id)}
                                    aria-label={`Remove ${asset.label}`}
                                    className="p-2 rounded-md cursor-pointer border-none bg-transparent text-[#C0392B] hover:bg-[#FDE8E6] transition-colors"
                                  >
                                    <Trash2 size={12} />
                                  </button>
                                </IconTip>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {showAddCredentialLink && (
              <AddCredentialLinkModal
                customerId={project.customer_id}
                projectId={project.id}
                staffDirectory={staffDirectory}
                initialType={addCredentialLinkType}
                onClose={() => setShowAddCredentialLink(false)}
                onCreated={(asset) => setPhase1Assets((prev) => [...prev, asset])}
              />
            )}

            {step.key === "outcome-target" && (
              <div className="mb-5">
                <UploadFirstField
                  richTextLabel="Agreed measurable outcomes"
                  richTextPlaceholder="e.g. Increase organic traffic 40% by Day 90, 3x qualified leads by Day 120…"
                  textValue={outcomeText}
                  onTextChange={setOutcomeText}
                  hasError={outcomeFieldError && !isOutcomeFilled}
                  errorMessage="Add the agreed measurable outcomes — text or an attached document — before continuing."
                  uploadLabel="Agreed measurable outcomes"
                  uploadHint="Upload a KPI or targets sheet — or add typed notes below instead. One of the two is required."
                  uploadError={outcomeUploadError}
                  files={outcomeFiles}
                  uploading={outcomeUploadProgress.length > 0}
                  uploadProgress={outcomeUploadProgress}
                  onFile={handleOutcomeFileUpload}
                  onRemove={handleRemoveOutcomeFile}
                  onView={handleViewOutcomeFile}
                  viewingId={viewingOutcomeFileId}
                  disabled={isStepReadOnly}
                  loading={phase1Loading}
                />
              </div>
            )}

            {step.key === "migration-checklist" && (
              <div className="mb-5">
                <UploadFirstField
                  richTextLabel="Migration checklist / audit notes"
                  richTextPlaceholder="e.g. Pages to migrate, redirects needed, content gaps found in the audit…"
                  textValue={migrationChecklistText}
                  onTextChange={setMigrationChecklistText}
                  hasError={migrationChecklistFieldError && !isMigrationChecklistFilled}
                  errorMessage="Add the migration checklist / audit notes — text or an attached document — before continuing."
                  uploadLabel="Migration checklist / audit notes"
                  uploadHint="Upload a site audit spreadsheet — or add typed notes below instead. One of the two is required."
                  uploadError={migrationChecklistUploadError}
                  files={migrationChecklistFiles}
                  uploading={migrationChecklistUploadProgress.length > 0}
                  uploadProgress={migrationChecklistUploadProgress}
                  onFile={handleMigrationChecklistUpload}
                  onRemove={handleRemoveMigrationChecklistFile}
                  onView={handleViewMigrationChecklistFile}
                  viewingId={viewingMigrationChecklistFileId}
                  disabled={isStepReadOnly}
                  loading={phase1Loading}
                />
              </div>
            )}

            {step.key === "content-map" && (
              <div className="mb-5">
                <UploadFirstField
                  richTextLabel="Content clusters & 90-day publishing schedule"
                  richTextPlaceholder="e.g. Topic clusters, target keywords, publishing cadence through Day 90…"
                  textValue={contentMapText}
                  onTextChange={setContentMapText}
                  hasError={contentMapFieldError && !isContentMapFilled}
                  errorMessage="Add the content clusters and publishing schedule — text or an attached document — before continuing."
                  uploadLabel="Content clusters & 90-day publishing schedule"
                  uploadHint="Upload a content calendar spreadsheet — or add typed notes below instead. One of the two is required."
                  uploadError={contentMapUploadError}
                  files={contentMapFiles}
                  uploading={contentMapUploadProgress.length > 0}
                  uploadProgress={contentMapUploadProgress}
                  onFile={handleContentMapUpload}
                  onRemove={handleRemoveContentMapFile}
                  onView={handleViewContentMapFile}
                  viewingId={viewingContentMapFileId}
                  disabled={isStepReadOnly}
                  loading={phase1Loading}
                />
              </div>
            )}

            {step.key === "client-signoff" && (
              <div className="mb-5">
                <UploadFirstField
                  richTextLabel="Sign-off call notes"
                  richTextPlaceholder="e.g. Scope, mockup, and migration plan discussed and approved; handover topics covered…"
                  textValue={signoffNotes}
                  onTextChange={setSignoffNotes}
                  hasError={signoffFieldError && !isSignoffFilled}
                  errorMessage="Add sign-off call notes or upload the signed agreement before continuing."
                  uploadLabel="Sign-off call notes"
                  uploadHint="Upload the signed agreement — or add typed notes below instead. One of the two is required."
                  uploadError={signoffUploadError}
                  files={signoffFiles}
                  uploading={signoffUploadProgress.length > 0}
                  uploadProgress={signoffUploadProgress}
                  onFile={handleSignoffUpload}
                  onRemove={handleRemoveSignoffFile}
                  onView={handleViewSignoffFile}
                  viewingId={viewingSignoffFileId}
                  disabled={isStepReadOnly}
                  loading={phase1Loading}
                />
              </div>
            )}

            {step.key === "html-mockup" && (
              <div className="mb-5">
                <label className={kickoffLabelCls}>Mockup file</label>
                <p className={cn("text-[11px] mb-1.5", textMuted)}>Upload the HTML mockup for client approval — HTML files can be edited directly in-app. A Markdown build spec is generated automatically for each one.</p>
                {htmlMockupUploadError && <p className="text-[12px] text-[#C0392B] mb-2">{htmlMockupUploadError}</p>}
                <HtmlMockupFileList
                  files={htmlMockupFiles}
                  uploading={htmlMockupUploadProgress.length > 0}
                  uploadProgress={htmlMockupUploadProgress}
                  onFile={handleHtmlMockupUpload}
                  onRemove={handleRemoveHtmlMockupFile}
                  onView={handleViewHtmlMockupFile}
                  onEdit={handleOpenHtmlEditor}
                  viewingId={viewingHtmlMockupFileId}
                  disabled={isStepReadOnly}
                  hasError={htmlMockupFieldError && !isHtmlMockupFilled}
                  loading={phase1Loading}
                  specs={htmlMockupSpecs}
                  specStatus={htmlMockupSpecStatus}
                  onRegenerateSpec={handleRegenerateMockupSpec}
                />
                {htmlMockupFieldError && !isHtmlMockupFilled && (
                  <p className="text-[11px] text-[#C0392B] mt-1">Upload at least one mockup file before continuing.</p>
                )}
              </div>
            )}

          </div>

          {/* Light vertical divider between the main content and the checklist sidebar — visible
            at the lg breakpoint only, matching the columns it separates. */}
          {stepInternal.length > 0 && <div className="hidden lg:block self-stretch w-px bg-[#E2E7F2]" />}

          {/* Checklist sidebar (task 171 feedback round) — sticky so it stays visible while the
            main column (which can be much taller, e.g. Storage/KB's file explorer) is scrolled.
            The old WizardDeliverableRow "quoted title" row was removed; the step's own
            pending/in_progress/done status now lives in the header next to the step name. */}
          {stepInternal.length > 0 && (
            <div className={cn("rounded-2xl border p-3.5 lg:sticky lg:top-4", "border-[#E2E7F2] bg-white")}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className={cn("text-[10.5px] font-semibold uppercase tracking-wide flex items-center gap-1.5", textMuted)}>
                  <ListChecks size={11} /> Checklist
                </div>
                {canEditChecklist && stepInternal.some((item) => (localInternal.find((r) => r.deliverable_key === item.key)?.status ?? "pending") !== "done") && (
                  <button
                    onClick={handleMarkAllChecklistDone}
                    className={cn(
                      "text-[10px] font-semibold rounded-full px-2 py-1 border cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-[#007BFF] focus-visible:outline-offset-2",
                      "border-[#E2E7F2] text-[#3A4565] bg-white hover:border-[#A8C6F5]"
                    )}
                  >
                    Mark all
                  </button>
                )}
              </div>
              <div className="flex flex-col gap-1">
                {stepInternal.map((id) => {
                  const row = localInternal.find((r) => r.deliverable_key === id.key);
                  const iStatus = row?.status ?? "pending";
                  const isDone = iStatus === "done";
                  const itemLabel = (
                    <span className={cn("text-[12px] leading-snug", isDone ? cn(textMuted, "line-through") : textPrimary)}>{id.name}</span>
                  );
                  // Deadline tag (task 171, Requirement C) — every item in `stepInternal` belongs
                  // to the current step (internalDeliverablesForSubPhase(step.key)), so they all
                  // share step.dayStart/dayEnd; individual checklist items carry no day of their
                  // own. Matches DESIGN.md's "Checklist row" spec: right-aligned mono DAY N / PENDING.
                  const itemNotStarted = currentDay < step.dayStart;
                  const itemOverdue = currentDay > step.dayEnd;
                  const tagCls = itemNotStarted
                    ? "text-[#5F6A88] bg-[#EDF0F7]"
                    : itemOverdue
                      ? "text-[#C0392B] bg-[#FDE8E6]"
                      : "text-[#8A5A00] bg-[#FFF3D6]";
                  return (
                    <button
                      key={id.key}
                      onClick={() => handleValidatedInternalToggle(id.key, iStatus)}
                      disabled={togglingKey === `internal-${id.key}` || !canEditChecklist}
                      className={cn(
                        "w-full flex items-start gap-2 p-1.5 rounded-md bg-transparent border-none text-left transition-colors disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-[#007BFF] focus-visible:outline-offset-2",
                        canEditChecklist ? "cursor-pointer" : "cursor-not-allowed",
                        canEditChecklist && "hover:bg-[#F0F7FF]"
                      )}
                    >
                      <span
                        className={cn(
                          "shrink-0 mt-0.5 h-[17px] w-[17px] rounded-[5px] border flex items-center justify-center transition-colors",
                          isDone ? "bg-[#177E48] border-[#177E48]" : "border-[#E2E7F2] bg-white"
                        )}
                      >
                        {isDone && <Check size={10} strokeWidth={3} className="text-white" />}
                      </span>
                      <span className="flex-1 min-w-0 flex flex-col gap-1">
                        <Tooltip>
                          <TooltipTrigger render={itemLabel} />
                          <TooltipContent side="left">
                            {canEditChecklist ? (isDone ? "Uncheck" : "Mark as Done") : "Read-only — you don't have edit access to this step"}
                          </TooltipContent>
                        </Tooltip>
                        {!isDone && (
                          <span className={cn("self-start font-mono text-[9px] font-semibold uppercase tracking-wide rounded-[7px] px-1.5 py-0.5", tagCls)}>
                            {itemNotStarted ? "PENDING" : `DAY ${step.dayEnd}`}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
                {checklistValidationError && (
                  <p className="text-[11px] text-[#C0392B] mt-1">{checklistValidationError}</p>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Complete-Phase-1 context cards (task 171 feedback round) — deliberately outside the
          step panel above (they're not part of "Client call — sign-off", they're context about
          finishing the whole phase) and above the footer nav, as their own equal-width row
          instead of one long stacked banner. */}
      {isLastStep && canCompletePhase && isPhaseActive && (
        <div className={cn("grid gap-4", doneCount < localDeliverables.length ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1")}>
          {doneCount < localDeliverables.length && (
            <div className={cn("rounded-2xl border p-4 flex flex-col gap-2", "border-[#FBE4B0] bg-[#FFFAF0]")}>
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#FFF3D6] text-[#8A5A00]">
                <AlertTriangle size={16} />
              </div>
              <div className="text-[12.5px] font-semibold text-[#8A5A00]">
                {localDeliverables.length - doneCount} deliverable{localDeliverables.length - doneCount !== 1 ? "s" : ""} not yet done
              </div>
              <p className="text-[12px] leading-relaxed text-[#8A5A00]/90">
                You can still complete Phase 1, but outstanding items will be flagged to the PM.
              </p>
            </div>
          )}
          <div className={cn("rounded-2xl border p-4 flex flex-col gap-2", "border-[#E5F1FF] bg-[#F0F7FF]")}>
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#E5F1FF] text-[#007BFF]">
              <Sparkles size={16} />
            </div>
            <div className="text-[12.5px] font-semibold text-[#007BFF]">What happens when you complete</div>
            <p className="text-[12px] leading-relaxed text-[#3A4565]">
              Marking Phase 1 complete will notify the PM, make the project visible in Customers/Projects, and start Day 16 tracking for Phase 2.
            </p>
          </div>
        </div>
      )}

      <div className={cn(cardCls, "p-4")}>
        {isLastStep && canCompletePhase && isPhaseActive && completeError && <p className="text-[12px] text-[#C0392B] mb-3">{completeError}</p>}
        <div className="flex items-center justify-between">
          <button
            onClick={() => (stepIdx === 0 ? onBack() : setStepIdx((s) => s - 1))}
            className={cn(
              "inline-flex items-center gap-1.5 text-[13px] font-medium rounded-full px-4 py-2 border cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-[#007BFF] focus-visible:outline-offset-2",
              "border-[#E2E7F2] text-[#3A4565] bg-white hover:border-[#A8C6F5]"
            )}
          >
            <ArrowLeft size={14} /> {stepIdx === 0 ? "Cancel" : "Back"}
          </button>
          <span className={cn("text-[12px] font-mono", textMuted)}>Step {stepIdx + 1} of {STEPS.length}</span>
          {!isLastStep ? (
            // Confirm/navigate — v2.0 blue, per DESIGN.md's Buttons spec.
            <button onClick={handleContinueClick} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-white bg-[#007BFF] rounded-full px-4 py-2 hover:bg-[#0063D6] transition-colors border-none cursor-pointer focus-visible:outline-2 focus-visible:outline-[#007BFF] focus-visible:outline-offset-2">
              Continue <ArrowRight size={14} />
            </button>
          ) : !canCompletePhase || !isPhaseActive ? (
            // pm can view every step but never completes Phase 1 — that's Marketing/Admin/
            // Super Admin's call, gated server-side too (complete-phase route, task 146).
            // Task 160: an inactive (jumped-past) phase can't be marked complete either, for
            // any role — there's nothing left to "complete" once the jump moved past it.
            <span className={cn("text-[12px]", textMuted)}>
              {!canCompletePhase ? "Only Marketing/Admin can complete Phase 1" : "Phase 1 is no longer active"}
            </span>
          ) : (
            // CTA — v2.0 orange, one per screen (task 171, Requirement E). Flat fill, no
            // gradient, per DESIGN.md's "no gradient text/glassmorphism/decorative blur" rule.
            <button
              onClick={handleComplete}
              disabled={completing}
              className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#471F02] rounded-full px-4 py-2 border-none cursor-pointer disabled:opacity-45 bg-[#FB914E] hover:bg-[#E2762F] hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-[#007BFF] focus-visible:outline-offset-2"
            >
              {completing ? "Completing…" : <><Check size={14} strokeWidth={2.5} /> Complete Phase 1 &amp; notify PM</>}
            </button>
          )}
        </div>
      </div>

      {showIncompleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#071133]/40 p-4" onClick={() => setShowIncompleteModal(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="incomplete-checklist-title" className={cn(cardCls, "w-full max-w-md shadow-xl overflow-hidden")} onClick={(e) => e.stopPropagation()}>
            <div className={cn("flex items-center justify-between px-5 py-4 border-b", "border-[#EDF0F7]")}>
              <h2 id="incomplete-checklist-title" className={cn("text-[15px] font-semibold", textPrimary)}>Incomplete checklist items</h2>
              <IconTip label="Close" side="bottom">
                <button onClick={() => setShowIncompleteModal(false)} aria-label="Close" className={cn("p-2 rounded-md cursor-pointer border-none bg-transparent", textMuted)}>
                  <X size={16} />
                </button>
              </IconTip>
            </div>
            <div className="p-5 flex flex-col gap-2">
              <p className={cn("text-[13px] mb-1", textMuted)}>The following items in &quot;{step.name}&quot; haven&apos;t been marked done yet:</p>
              {incompleteItems.map((item) => (
                <div key={item.key} className={cn("flex items-center gap-2 text-[13px] px-3 py-2 rounded-lg", "bg-[#F4F6FB]")}>
                  {/* Empty checkbox, not a radio circle — matches the live checklist's own
                      unchecked-item square (17px, 5px radius) elsewhere in this file (task 200
                      follow-up: this was a stray Circle icon, reading as a radio button next to
                      what's actually a checklist). */}
                  <span className="shrink-0 h-[17px] w-[17px] rounded-[5px] border border-[#E2E7F2] bg-white" />
                  <span className={textPrimary}>{item.name}</span>
                </div>
              ))}
            </div>
            <div className={cn("flex items-center justify-end gap-2 px-5 py-4 border-t", "border-[#EDF0F7] bg-[#F4F6FB]")}>
              <button
                onClick={() => setShowIncompleteModal(false)}
                className={cn("px-4 py-2 rounded-full border text-[13px] font-medium cursor-pointer bg-transparent transition-colors", "border-[#E2E7F2] text-[#3A4565] hover:border-[#A8C6F5] hover:bg-[#F4F6FB]")}
              >
                Cancel
              </button>
              <button
                onClick={handleMarkAllDone}
                className="px-4 py-2 rounded-full bg-[#007BFF] text-white text-[13px] font-semibold cursor-pointer border-none shadow-[0_2px_10px_rgba(0,123,255,0.3)] transition-colors hover:bg-[#0063D6]"
              >
                Mark all as done
              </button>
            </div>
          </div>
        </div>
      )}

      {showForceConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#071133]/40 p-4" onClick={handleReview}>
          <div role="dialog" aria-modal="true" aria-labelledby="force-confirm-title" className={cn(cardCls, "w-full max-w-sm shadow-xl overflow-hidden")} onClick={(e) => e.stopPropagation()}>
            <div className="p-5">
              <div className="flex items-center gap-2 mb-2">
                <AlertTriangle size={16} className="text-[#8A5A00] shrink-0" />
                <h2 id="force-confirm-title" className={cn("text-[15px] font-semibold", textPrimary)}>Missing required fields</h2>
              </div>
              <p className={cn("text-[13px]", textMuted)}>
                There are still required data or fields to fill out. You can proceed anyway and mark these items as done, or go back and review what&apos;s missing.
              </p>
            </div>
            <div className={cn("flex items-center justify-end gap-2 px-5 py-4 border-t", "border-[#EDF0F7] bg-[#F4F6FB]")}>
              <button
                onClick={handleReview}
                className={cn("px-4 py-2 rounded-full border text-[13px] font-medium cursor-pointer bg-transparent transition-colors", "border-[#E2E7F2] text-[#3A4565] hover:border-[#A8C6F5] hover:bg-[#F4F6FB]")}
              >
                Review
              </button>
              <button
                onClick={handleForceProceed}
                className="px-4 py-2 rounded-full bg-[#007BFF] text-white text-[13px] font-semibold cursor-pointer border-none shadow-[0_2px_10px_rgba(0,123,255,0.3)] transition-colors hover:bg-[#0063D6]"
              >
                Yes, proceed
              </button>
            </div>
          </div>
        </div>
      )}

      {stepGateAlert && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#071133]/40 p-4" onClick={() => setStepGateAlert(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="step-gate-title" className={cn(cardCls, "w-full max-w-sm shadow-xl overflow-hidden")} onClick={(e) => e.stopPropagation()}>
            <div className="p-5">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 bg-[#FFF3D6]">
                  <AlertTriangle size={15} className="text-[#8A5A00]" />
                </div>
                <div className="pt-0.5">
                  <h2 id="step-gate-title" className={cn("text-[15px] font-semibold mb-1", textPrimary)}>Step not available yet</h2>
                  <p className={cn("text-[13px]", textMuted)}>{stepGateAlert.message}</p>
                </div>
              </div>
            </div>
            <div className={cn("flex items-center justify-end gap-2 px-5 py-4 border-t", "border-[#EDF0F7] bg-[#F4F6FB]")}>
              <button
                onClick={() => setStepGateAlert(null)}
                className={cn("px-4 py-2 rounded-full border text-[13px] font-medium cursor-pointer bg-transparent transition-colors", "border-[#E2E7F2] text-[#3A4565] hover:border-[#A8C6F5] hover:bg-[#F4F6FB]")}
              >
                Stay here
              </button>
              <button
                onClick={() => {
                  setStepIdx(stepGateAlert.targetIdx);
                  setStepGateAlert(null);
                }}
                className="px-4 py-2 rounded-full bg-[#007BFF] text-white text-[13px] font-semibold cursor-pointer border-none shadow-[0_2px_10px_rgba(0,123,255,0.3)] transition-colors hover:bg-[#0063D6]"
              >
                Go to &quot;{STEPS[stepGateAlert.targetIdx].name}&quot;
              </button>
            </div>
          </div>
        </div>
      )}

      <AnimatePresence>
        {viewerFile && (
          <FileViewerModal
            key="file-viewer"
            file={viewerFile}
            url={viewerUrl}
            loading={viewerLoading}
            error={viewerError}
            onClose={closeFileViewer}
            onEditHtml={handleEditHtmlFromViewer}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {editingHtmlAsset && (
          <HtmlEditorModal
            key="html-editor"
            file={editingHtmlAsset}
            initialHtml={editingHtmlContent}
            loadError={editingHtmlLoadError}
            customerId={project.customer_id}
            onClose={closeHtmlEditor}
            onSaved={handleHtmlEditorSaved}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function TagField({
  label, tags, input, setInput, onAdd, onRemove, placeholder, disabled,
}: {
  label: string; tags: string[]; input: string; setInput: (v: string) => void;
  onAdd: () => void; onRemove: (i: number) => void; placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <div>
      <label className={cn("block text-[13px] font-medium mb-1.5", "text-[#0B1533]")}>{label}</label>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-2">
          {tags.map((t, i) => (
            <span key={i} className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#007BFF] bg-[#E5F1FF] rounded-md px-2.5 py-1">
              {t}
              {!disabled && (
                <IconTip label="Remove">
                  <button onClick={() => onRemove(i)} className="bg-transparent border-none cursor-pointer text-[#007BFF] p-0 flex" aria-label={`Remove ${t}`}>
                    <Trash2 size={10} />
                  </button>
                </IconTip>
              )}
            </span>
          ))}
        </div>
      )}
      {disabled && <ReadOnlyHint compact />}
      {!disabled && (
        <div className="flex gap-2">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onAdd(); } }}
            placeholder={placeholder}
            className={cn(
              "flex-1 text-sm rounded-[9px] px-3.5 py-[11px] border-[1.5px] outline-none transition-[border-color,box-shadow] duration-150 font-[inherit]",
              "bg-white border-[#E2E7F2] text-[#0B1533] placeholder:text-[#5F6A88] focus:border-[#007BFF] focus:shadow-[0_0_0_3px_rgba(0,123,255,0.14)]"
            )}
          />
          <IconTip label="Add" side="bottom">
            <button
              type="button"
              onClick={onAdd}
              aria-label="Add"
              className={cn(
                "inline-flex items-center justify-center w-11 h-11 shrink-0 rounded-[9px] border-[1.5px] bg-transparent cursor-pointer transition-colors",
                "border-[#007BFF]/25 text-[#007BFF] hover:bg-[#007BFF]/5"
              )}
            >
              <Plus size={16} />
            </button>
          </IconTip>
        </div>
      )}
    </div>
  );
}

function ContactsField({
  contacts, onChange, hasError, disabled,
}: {
  contacts: ContactEntry[]; onChange: (contacts: ContactEntry[]) => void; hasError?: boolean;
  disabled?: boolean;
}) {
  const textPrimary = "text-[#0B1533]";
  const textMuted = "text-[#5F6A88]";
  const miniInputCls = cn(
    "w-full text-[13px] rounded-[9px] px-3 py-2.5 border-[1.5px] outline-none transition-[border-color,box-shadow] duration-150 font-[inherit]",
    "bg-white border-[#E2E7F2] text-[#0B1533] placeholder:text-[#5F6A88] focus:border-[#007BFF] focus:shadow-[0_0_0_3px_rgba(0,123,255,0.14)]",
    "disabled:cursor-not-allowed"
  );

  const updateContact = (i: number, patch: Partial<ContactEntry>) => {
    onChange(contacts.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  };
  const removeContact = (i: number) => onChange(contacts.filter((_, j) => j !== i));
  const addContact = () => onChange([...contacts, { fullName: "", position: "", email: "", phone: "", socialMedia: "" }]);

  return (
    <div>
      <label className={cn("block text-[13px] font-medium mb-1.5", textPrimary)}>Contacts</label>
      <div className="flex flex-col gap-3">
        {contacts.map((c, i) => {
          const emailInvalid = c.email.trim() !== "" && !isValidEmail(c.email);
          const phoneInvalid = c.phone.trim() !== "" && !isValidPhone(c.phone);
          const cardHasError = hasError && (c.fullName.trim() === "" || c.email.trim() === "" || !isValidEmail(c.email));
          return (
            <div
              key={i}
              className={cn(
                "rounded-[9px] border-[1.5px] p-3 flex flex-col gap-2 transition-[border-color,box-shadow] duration-150",
                "border-[#E2E7F2] bg-white",
                cardHasError && "border-[#C0392B] shadow-[0_0_0_3px_rgba(239,68,68,0.25)]"
              )}
            >
              <div className="flex items-center justify-between">
                {i === 0 ? (
                  <span className="inline-flex items-center text-[10px] font-semibold text-[#007BFF] bg-[#E5F1FF] rounded-full px-2 py-0.5">Primary Contact</span>
                ) : (
                  <span className={cn("text-[10px] font-medium", textMuted)}>Contact {i + 1}</span>
                )}
                {i > 0 && !disabled && (
                  <button
                    type="button"
                    onClick={() => removeContact(i)}
                    className="bg-transparent border-none cursor-pointer text-[#C0392B] p-0 flex items-center gap-1 text-[11px]"
                    aria-label={`Remove contact ${i + 1}`}
                  >
                    <Trash2 size={11} /> Remove
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input value={c.fullName} onChange={(e) => updateContact(i, { fullName: e.target.value })} placeholder="Full name" className={miniInputCls} disabled={disabled} />
                <input value={c.position} onChange={(e) => updateContact(i, { position: e.target.value })} placeholder="Position (optional)" className={miniInputCls} disabled={disabled} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <input value={c.email} onChange={(e) => updateContact(i, { email: e.target.value })} placeholder="Email" className={cn(miniInputCls, emailInvalid && "border-[#C0392B]")} disabled={disabled} />
                  {emailInvalid && <p className="text-[10px] text-[#C0392B] mt-0.5">Enter a valid email.</p>}
                </div>
                <div>
                  <input value={c.phone} onChange={(e) => updateContact(i, { phone: e.target.value })} placeholder="Phone (optional)" className={cn(miniInputCls, phoneInvalid && "border-[#C0392B]")} disabled={disabled} />
                  {phoneInvalid && <p className="text-[10px] text-[#C0392B] mt-0.5">Enter a valid phone number.</p>}
                </div>
              </div>
              <input
                value={c.socialMedia}
                onChange={(e) => updateContact(i, { socialMedia: e.target.value })}
                placeholder="Social media accounts (optional, comma-separated)"
                className={miniInputCls}
                disabled={disabled}
              />
            </div>
          );
        })}
      </div>
      {disabled && <ReadOnlyHint compact />}
      {!disabled && (
        <IconTip label="Add contact" side="bottom">
          <button
            type="button"
            onClick={addContact}
            aria-label="Add contact"
            className={cn(
              "inline-flex items-center justify-center w-11 h-11 mt-2 rounded-[9px] border-[1.5px] bg-transparent cursor-pointer transition-colors",
              "border-[#007BFF]/25 text-[#007BFF] hover:bg-[#007BFF]/5"
            )}
          >
            <Plus size={16} />
          </button>
        </IconTip>
      )}
    </div>
  );
}

// Module-scope pill toggle switch (task 171) — promoted from AddCredentialLinkModal's local
// copy so UploadFirstField (below) and AddCredentialLinkModal's "Sensitive" toggle share one
// implementation, matching this file's page-scoped-UI convention of one shared component per
// file rather than per-usage duplicates.
function Switch({ checked, onChange, label: ariaLabel }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer border-none focus-visible:outline-2 focus-visible:outline-[#007BFF] focus-visible:outline-offset-2",
        checked ? "bg-[#007BFF]" : "bg-[#E2E7F2]"
      )}
    >
      <span className={cn("inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform", checked ? "translate-x-[18px]" : "translate-x-[3px]")} />
    </button>
  );
}

// Upload-first, RTE-optional field (task 171, Requirement D) — used by Outcome Target,
// Migration Checklist, and 90-day Content Map only. The file upload is the primary, full-width
// action; the RichTextField is hidden behind a labeled Switch, defaulting open only when the
// field already has saved text content (existing projects don't lose visibility of prior notes).
// The "either text or a file satisfies this field" validation logic (isOutcomeFilled, etc.) is
// unchanged by this component — it only controls what's visible, not what counts as filled.
function UploadFirstField({
  richTextLabel, richTextPlaceholder, textValue, onTextChange, hasError, errorMessage,
  uploadLabel, uploadHint, uploadError, files, uploading, uploadProgress, onFile, onRemove, onView, viewingId, disabled, loading,
}: {
  richTextLabel: string; richTextPlaceholder: string; textValue: string; onTextChange: (html: string) => void;
  hasError?: boolean; errorMessage?: string;
  uploadLabel: string; uploadHint: string; uploadError: string | null;
  files: AssetRow[]; uploading: boolean; uploadProgress: UploadProgressEntry[]; onFile: (file: File) => void;
  onRemove: (id: string) => void; onView: (id: string) => void; viewingId: string | null; disabled?: boolean; loading?: boolean;
}) {
  const hasExistingText = stripHtml(textValue).length > 0;
  const [notesOpen, setNotesOpen] = useState(hasExistingText);
  const textMuted = "text-[#5F6A88]";
  const textPrimary = "text-[#0B1533]";
  // Nothing to reveal and typing isn't available — hide the toggle entirely rather than
  // offering a control that opens onto an empty, non-editable editor.
  const showToggle = !disabled || hasExistingText;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <label className={cn("block text-[13px] font-medium mb-1.5", textPrimary)}>{uploadLabel}</label>
        <p className={cn("text-[11px] mb-1.5", textMuted)}>{uploadHint}</p>
        {uploadError && <p className="text-[12px] text-[#C0392B] mb-2">{uploadError}</p>}
        <FileUploadBox
          files={files}
          uploading={uploading}
          uploadProgress={uploadProgress}
          onFile={onFile}
          onRemove={onRemove}
          onView={onView}
          viewingId={viewingId}
          disabled={disabled}
          hasError={hasError}
          loading={loading}
        />
      </div>
      {showToggle && (
        <div className="flex items-center gap-2">
          <Switch checked={notesOpen} onChange={setNotesOpen} label={`Show typed notes editor for ${uploadLabel}`} />
          <span className={cn("text-[12px] font-medium", textPrimary)}>
            Prefer to type notes instead of uploading a document? Add typed notes
          </span>
        </div>
      )}
      {notesOpen && (
        <RichTextField
          label={richTextLabel}
          value={textValue}
          onChange={onTextChange}
          placeholder={richTextPlaceholder}
          minHeightClass="min-h-[160px]"
          maxHeightClass="max-h-[360px]"
          hasError={hasError}
          disabled={disabled}
        />
      )}
      {/* Error message lives outside the notesOpen block (task 171 Round 3 fix) — it must stay
          visible even when the RTE toggle is off, since the upload box (always visible) is
          equally a valid way to satisfy this field. */}
      {hasError && errorMessage && <p className="text-[11px] text-[#C0392B]">{errorMessage}</p>}
    </div>
  );
}

function RichTextField({
  label, value, onChange, placeholder, minHeightClass = "min-h-[80px]", maxHeightClass, hasError, disabled,
}: {
  label: string; value: string; onChange: (html: string) => void; placeholder?: string;
  minHeightClass?: string; maxHeightClass?: string; hasError?: boolean;
  disabled?: boolean;
}) {
  const editor = useEditor({
    // StarterKit v3 already bundles Underline — don't add @tiptap/extension-underline
    // separately here, that causes a "Duplicate extension names" runtime warning.
    extensions: [StarterKit],
    content: value,
    editable: !disabled,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: cn(
          "outline-none px-3.5 py-[11px] text-sm [&_p]:my-1 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0",
          "[&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_li]:my-0.5",
          minHeightClass,
          // maxHeightClass caps growth and scrolls internally once content exceeds it —
          // opt-in per field (undefined = unbounded growth, the original behavior).
          maxHeightClass && cn(maxHeightClass, "overflow-y-auto"),
          "text-[#0B1533]"
        ),
      },
    },
    onUpdate: ({ editor: e }) => onChange(e.getHTML()),
  });

  // Keeps the editor's editable state in sync if `disabled` changes after mount (the
  // `editable` option above only applies at creation) — task 146's PM read-only mode.
  useEffect(() => {
    editor?.setEditable(!disabled);
  }, [editor, disabled]);

  const textPrimary = "text-[#0B1533]";
  const textMuted = "text-[#5F6A88]";

  const marks: { label: string; title: string; cls: string; action: () => void; active: () => boolean }[] = [
    { label: "B", title: "Bold", cls: "font-bold", action: () => editor?.chain().focus().toggleBold().run(), active: () => editor?.isActive("bold") ?? false },
    { label: "I", title: "Italic", cls: "italic", action: () => editor?.chain().focus().toggleItalic().run(), active: () => editor?.isActive("italic") ?? false },
    { label: "U", title: "Underline", cls: "underline", action: () => editor?.chain().focus().toggleUnderline().run(), active: () => editor?.isActive("underline") ?? false },
  ];

  return (
    <div>
      <label className={cn("block text-[13px] font-medium mb-1.5", textPrimary)}>{label}</label>
      <div
        className={cn(
          "rounded-[9px] border-[1.5px] overflow-hidden transition-[border-color,box-shadow] duration-150",
          "bg-white",
          hasError
            ? "border-[#C0392B] shadow-[0_0_0_3px_rgba(192,57,43,0.25)] focus-within:border-[#C0392B] focus-within:shadow-[0_0_0_3px_rgba(192,57,43,0.35)]"
            : "border-[#E2E7F2] focus-within:border-[#007BFF] focus-within:shadow-[0_0_0_3px_rgba(0,123,255,0.14)]",
          disabled && "cursor-not-allowed"
        )}
      >
        {!disabled && (
          <div className={cn("flex items-center gap-0.5 px-2 py-1.5 border-b", "border-[#EDF0F7] bg-[#F4F6FB]/50")}>
            {marks.map((btn) => (
              <IconTip key={btn.title} label={btn.title} side="bottom">
                <button
                  type="button"
                  onClick={btn.action}
                  className={cn(
                    "text-[12px] w-7 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors border-none",
                    btn.cls,
                    btn.active() ? "bg-[#E5F1FF] text-[#007BFF]" : "text-[#5F6A88] hover:bg-[#EDF0F7]"
                  )}
                >
                  {btn.label}
                </button>
              </IconTip>
            ))}
            <span className={cn("w-px h-4 mx-0.5", "bg-[#E2E7F2]")} />
            <IconTip label="Bullet List" side="bottom">
              <button
                type="button"
                onClick={() => editor?.chain().focus().toggleBulletList().run()}
                className={cn(
                  "text-[11px] px-2 h-7 rounded-md flex items-center justify-center cursor-pointer transition-colors border-none",
                  (editor?.isActive("bulletList") ?? false) ? "bg-[#E5F1FF] text-[#007BFF]" : "text-[#5F6A88] hover:bg-[#EDF0F7]"
                )}
              >
                • List
              </button>
            </IconTip>
          </div>
        )}
        <EditorContent editor={editor} />
      </div>
      {disabled && <ReadOnlyHint compact />}
      {placeholder && <p className={cn("text-[11px] mt-1", textMuted)}>{placeholder}</p>}
    </div>
  );
}

function FileUploadBox({
  files, uploading, uploadProgress, onFile, onRemove, onView, viewingId, disabled, hasError, loading,
}: {
  files: AssetRow[]; uploading: boolean; uploadProgress?: UploadProgressEntry[]; onFile: (file: File) => void; onRemove?: (id: string) => void;
  onView?: (id: string) => void; viewingId?: string | null; disabled?: boolean; hasError?: boolean; loading?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const textMuted = "text-[#5F6A88]";
  const textPrimary = "text-[#0B1533]";

  function handleFiles(fileList: FileList | null) {
    if (!fileList) return;
    Array.from(fileList).forEach((f) => onFile(f));
  }

  return (
    <div className="mt-2.5">
      {disabled ? (
        <ReadOnlyHint />
      ) : (
        <>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }}
          />
          <button
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setIsDragOver(false); handleFiles(e.dataTransfer.files); }}
            className={cn(
              "group w-full min-h-[168px] flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed py-8 text-center cursor-pointer transition-colors duration-150 disabled:opacity-60",
              hasError
                ? "border-[#C0392B] shadow-[0_0_0_3px_rgba(192,57,43,0.25)] bg-[#FDE8E6]/30"
                : isDragOver ? "border-[#007BFF] bg-[#F0F7FF]" : "border-[#C7D2E8] bg-[#F9FAFD] hover:border-[#007BFF] hover:bg-[#F0F7FF]"
            )}
          >
            <div className={cn(
              "flex h-12 w-12 items-center justify-center rounded-full transition-all duration-150 group-hover:scale-105",
              hasError ? "bg-[#C0392B] text-white" : isDragOver ? "bg-[#007BFF] text-white" : "bg-[#E5F1FF] text-[#007BFF]"
            )}>
              <CloudUpload size={22} strokeWidth={1.75} />
            </div>
            <div className={cn("text-[13px] font-medium", textPrimary)}>
              {uploading ? "Uploading…" : <>Drag &amp; drop a file, or <span className="text-[#007BFF]">browse</span></>}
            </div>
            {!uploading && <div className={cn("text-[11px]", textMuted)}>Any document, spreadsheet, or image</div>}
          </button>
        </>
      )}
      {uploadProgress && uploadProgress.length > 0 && (
        <div className="mt-2 flex flex-col gap-1.5">
          {uploadProgress.map((p) => (
            <div key={p.id} className={cn("flex flex-col gap-1.5 px-2.5 py-2 rounded-lg", "bg-[#F4F6FB]")}>
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-md bg-[#E5F1FF] flex items-center justify-center shrink-0">
                  <FileText size={11} className="text-[#007BFF]" />
                </div>
                <div className={cn("text-[11.5px] font-medium truncate flex-1", textPrimary)}>{p.name}</div>
                <div className={cn("flex items-center gap-1 text-[10.5px] tabular-nums shrink-0", textMuted)}>
                  {p.finishing ? (
                    <>
                      <Loader2 size={10} className="animate-spin motion-reduce:animate-none" />
                      Finishing…
                    </>
                  ) : (
                    `${p.progress}%`
                  )}
                </div>
              </div>
              <div className={cn("h-1.5 rounded-full overflow-hidden", "bg-[#E2E7F2]")}>
                <div className="h-full rounded-full bg-[#007BFF] transition-[width]" style={{ width: `${p.progress}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
      {loading ? (
        <div className="mt-2 flex flex-col gap-1.5" aria-label="Checking for previously uploaded files">
          <div className={cn("h-11 rounded-lg animate-pulse motion-reduce:animate-none", "bg-[#EDF0F7]")} />
        </div>
      ) : files.length > 0 && (
        <div className="mt-2 flex flex-col gap-1.5">
          {files.map((f) => (
            <div key={f.id} className={cn("flex items-center gap-2 px-2.5 py-2 rounded-lg", "bg-[#F4F6FB]")}>
              <div className="w-6 h-6 rounded-md bg-[#E5F1FF] flex items-center justify-center shrink-0">
                <FileText size={11} className="text-[#007BFF]" />
              </div>
              <div className="min-w-0 flex-1">
                <div className={cn("text-[11.5px] font-medium truncate", textPrimary)}>{f.file_name}</div>
                <div title={uploaderByLabel(f.uploader_name ?? null)} className={cn("text-[10px] truncate", textMuted)}>{uploaderByLabel(f.uploader_name ?? null)}</div>
              </div>
              {onView && (
                <IconTip label="View">
                  <button
                    type="button"
                    onClick={() => onView(f.id)}
                    disabled={viewingId === f.id}
                    aria-label={`View ${f.file_name}`}
                    className="shrink-0 p-2 rounded-md cursor-pointer border-none bg-transparent text-[#007BFF] hover:bg-[#E5F1FF] transition-colors disabled:opacity-50"
                  >
                    <Eye size={12} />
                  </button>
                </IconTip>
              )}
              {onRemove && !disabled && (
                <IconTip label="Remove">
                  <button
                    type="button"
                    onClick={() => onRemove(f.id)}
                    aria-label={`Remove ${f.file_name}`}
                    className="shrink-0 p-2 rounded-md cursor-pointer border-none bg-transparent text-[#C0392B] hover:bg-[#FDE8E6] transition-colors"
                  >
                    <Trash2 size={12} />
                  </button>
                </IconTip>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Finder-style file browser for the Storage/KB step — groups every Phase 1 asset (uploaded by
// any step) into folders by label, with an inline expandable permissions panel per file
// (rather than a floating popover, to avoid click-outside/positioning edge cases for a small,
// low-traffic internal tool control) reusing the exact role-toggle-pill visual pattern from
// the Customers → Assets tab's "Add Asset" modal.
function StorageFileExplorer({
  assets, error, folders, foldersError, loading, rootLabel, onView, viewingId,
  onPermissionsChange, permissionsUpdatingId, onUpload, uploading, uploadError, onRemove,
  onMove, movingAssetId, onCreateFolder, creatingFolder,
  onFolderPermissionsChange, folderPermissionsUpdatingId,
  onRenameFolder, renamingFolderId, onDeleteFolder, deletingFolderId,
  onRenameAsset, renamingAssetId, staffDirectory, customerId,
}: {
  assets: AssetRow[]; error: string | null;
  folders: AssetFolder[]; foldersError: string | null;
  loading: boolean; rootLabel: string;
  onView: (asset: AssetRow) => void; viewingId: string | null;
  onPermissionsChange: (assetId: string, updates: { allowed_roles?: string[]; allowed_user_ids?: string[] }) => Promise<void>;
  permissionsUpdatingId: string | null;
  onUpload: (file: File, folderId: string | null) => void; uploading: boolean; uploadError: string | null;
  onRemove: (assetId: string) => Promise<void>;
  onMove: (assetId: string, folderId: string | null) => Promise<void>; movingAssetId: string | null;
  onCreateFolder: (name: string, parentFolderId: string | null) => Promise<AssetFolder | null>; creatingFolder: boolean;
  onFolderPermissionsChange: (folderId: string, updates: { allowed_roles?: string[]; allowed_user_ids?: string[] }) => Promise<void>;
  folderPermissionsUpdatingId: string | null;
  onRenameFolder: (folderId: string, name: string) => Promise<boolean>; renamingFolderId: string | null;
  onDeleteFolder: (folderId: string) => Promise<boolean>; deletingFolderId: string | null;
  onRenameAsset: (assetId: string, fileName: string) => Promise<boolean>; renamingAssetId: string | null;
  staffDirectory: { id: string; full_name: string | null; role: string }[];
  // Thumbnail lazy signed-url fetch (task 198) — same per-asset file-url endpoint the
  // viewer already uses, just called per visible grid card instead of on click.
  customerId: string;
}) {
  const textPrimary = "text-[#0B1533]";
  const textMuted = "text-[#5F6A88]";
  const inputRef = useRef<HTMLInputElement>(null);

  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [permissionsOpenId, setPermissionsOpenId] = useState<string | null>(null);
  const [openFileMenuId, setOpenFileMenuId] = useState<string | null>(null);
  const [openFolderMenuId, setOpenFolderMenuId] = useState<string | null>(null);
  // Right-click context menu (task 198 follow-up) — same Actions items as the kebab dropdown,
  // just anchored at the cursor instead of the kebab button. Coordinates are clamped to the
  // viewport at render time so the menu never spills off-screen near an edge.
  const [contextMenu, setContextMenu] = useState<{ kind: "file" | "folder"; id: string; x: number; y: number } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [newFolderModalOpen, setNewFolderModalOpen] = useState(false);
  const [newFolderParentId, setNewFolderParentId] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderError, setNewFolderError] = useState<string | null>(null);
  const [moveModalAssetIds, setMoveModalAssetIds] = useState<string[] | null>(null);
  const [bulkSharePanelOpen, setBulkSharePanelOpen] = useState(false);
  const [bulkRoles, setBulkRoles] = useState<string[]>([]);
  const [bulkUserIds, setBulkUserIds] = useState<string[]>([]);
  const [bulkPersonSearch, setBulkPersonSearch] = useState("");
  const [bulkPersonDropdownOpen, setBulkPersonDropdownOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  // Per-file "Share with specific people" search — reset whenever a different file's
  // Permissions panel is opened/closed (only one is ever open at a time via permissionsOpenId).
  const [filePersonSearch, setFilePersonSearch] = useState("");
  const [filePersonDropdownOpen, setFilePersonDropdownOpen] = useState(false);
  // Folder Permissions panel (task 144) — same shape as the per-file one above, its own
  // search state since a folder panel and a file panel could theoretically both be open.
  const [folderPermissionsOpenId, setFolderPermissionsOpenId] = useState<string | null>(null);
  const [folderPersonSearch, setFolderPersonSearch] = useState("");
  const [folderPersonDropdownOpen, setFolderPersonDropdownOpen] = useState(false);
  // Shared rename modal (task 144) — used for both folder rename and file rename.
  const [renameTarget, setRenameTarget] = useState<{ kind: "folder" | "file"; id: string } | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  // Drag-and-drop zone (task 198) — the whole content area is a drop target. At root, only
  // folder tiles are valid drops: `dragOverFolderId` tracks which tile is currently hovered,
  // and while it's null the container's own dragover handler sets dropEffect="none" so the
  // browser paints its native not-allowed cursor over empty root space. Inside a folder, the
  // container itself accepts a drop anywhere; a sub-folder tile's handler still calls
  // stopPropagation so a drop landing on it routes into that sub-folder instead of the
  // currently-open one. `dragCounterRef` is the standard enter/leave-counting technique for
  // a drop zone with nested children (folder tiles, file cards) — a plain isDragOver boolean
  // (as FileUploadBox uses for its single-target case) flickers when the pointer crosses a
  // child element's boundary inside the same zone.
  const [isDraggingOverZone, setIsDraggingOverZone] = useState(false);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const dragCounterRef = useRef(0);

  const uploadFiles = (fileList: FileList | null, folderId: string | null) => {
    if (!fileList) return;
    Array.from(fileList).forEach((f) => onUpload(f, folderId));
  };

  const handleZoneDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDraggingOverZone(true);
  };
  const handleZoneDragLeave = () => {
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingOverZone(false);
      setDragOverFolderId(null);
    }
  };
  const handleZoneDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    // Reached only when the pointer is over empty zone space, not a folder tile — folder
    // tiles stop propagation on their own dragover below.
    e.dataTransfer.dropEffect = currentFolderId === null ? "none" : "copy";
  };
  const handleZoneDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingOverZone(false);
    setDragOverFolderId(null);
    if (currentFolderId === null) return; // root: empty space never accepts a drop
    uploadFiles(e.dataTransfer.files, currentFolderId);
  };
  const handleFolderTileDragOver = (e: React.DragEvent<HTMLButtonElement>, folderId: string) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    setDragOverFolderId(folderId);
  };
  const handleFolderTileDragLeave = (e: React.DragEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setDragOverFolderId((id) => (id === null ? id : null));
  };
  const handleFolderTileDrop = (e: React.DragEvent<HTMLButtonElement>, folderId: string) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingOverZone(false);
    setDragOverFolderId(null);
    uploadFiles(e.dataTransfer.files, folderId);
  };

  const closeBulkSharePanel = () => {
    setBulkSharePanelOpen(false);
    setBulkPersonSearch("");
    setBulkPersonDropdownOpen(false);
  };

  const navigateTo = (folderId: string | null) => {
    setCurrentFolderId(folderId);
    setSelectedIds(new Set());
    setPermissionsOpenId(null);
    setOpenFileMenuId(null);
    setOpenFolderMenuId(null);
    setFolderPermissionsOpenId(null);
    closeBulkSharePanel();
  };

  const foldersById = new Map(folders.map((f) => [f.id, f]));
  const childrenOf = (parentId: string | null) => folders.filter((f) => f.parent_folder_id === parentId);

  const breadcrumb: AssetFolder[] = [];
  {
    let cur = currentFolderId ? foldersById.get(currentFolderId) ?? null : null;
    while (cur) {
      breadcrumb.unshift(cur);
      cur = cur.parent_folder_id ? foldersById.get(cur.parent_folder_id) ?? null : null;
    }
  }

  const childFolders = childrenOf(currentFolderId);
  const filesHere = assets.filter((a) => (a.folder_id ?? null) === currentFolderId);

  const folderTreeFlat: { folder: AssetFolder; depth: number }[] = [];
  const flattenTree = (parentId: string | null, depth: number) => {
    for (const f of childrenOf(parentId)) {
      folderTreeFlat.push({ folder: f, depth });
      flattenTree(f.id, depth + 1);
    }
  };
  flattenTree(null, 0);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const getPermissionInfo = (f: AssetRow) => {
    const roleRestricted = !!f.allowed_roles && f.allowed_roles.length > 0;
    const userRestricted = !!f.allowed_user_ids && f.allowed_user_ids.length > 0;
    const restricted = roleRestricted || userRestricted;
    const permissionBadge = [
      roleRestricted ? f.allowed_roles!.map((r) => ASSET_ROLE_LABELS[r] ?? r).join(", ") : null,
      userRestricted ? `${f.allowed_user_ids!.length} ${f.allowed_user_ids!.length === 1 ? "person" : "people"}` : null,
    ].filter(Boolean).join(" + ") || "All roles";
    return { roleRestricted, userRestricted, restricted, permissionBadge };
  };

  // Search-to-add person picker (mirrors AddCredentialLinkModal's pattern) — reused by
  // both the per-file Permissions panel and the bulk Share panel, since listing every
  // staff directory entry as toggle pills doesn't scale for a large directory.
  const renderPersonPicker = (
    selectedUserIds: string[],
    onAdd: (personId: string) => void,
    onRemove: (personId: string) => void,
    search: string,
    setSearch: (v: string) => void,
    dropdownOpen: boolean,
    setDropdownOpen: (v: boolean) => void
  ) => {
    const selectedPeople = selectedUserIds
      .map((id) => staffDirectory.find((p) => p.id === id))
      .filter((p): p is { id: string; full_name: string | null; role: string } => !!p);
    const filteredPeople = staffDirectory
      .filter((p) => !selectedUserIds.includes(p.id))
      .filter((p) => (p.full_name ?? "").toLowerCase().includes(search.toLowerCase()));
    return (
      <div>
        <div className={cn("text-[10px] font-semibold uppercase tracking-wide mb-1", textMuted)}>Share with specific people</div>
        {selectedPeople.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-1.5">
            {selectedPeople.map((person) => (
              <span
                key={person.id}
                className={cn("inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full text-[11px] font-medium", "bg-[#E5F1FF] text-[#007BFF]")}
              >
                {person.full_name ?? "Unnamed"}
                <IconTip label="Remove">
                  <button
                    type="button"
                    onClick={() => onRemove(person.id)}
                    aria-label={`Remove ${person.full_name ?? "person"}`}
                    className="p-2 rounded-full cursor-pointer border-none bg-transparent text-[#007BFF] hover:bg-[#E5F1FF] transition-colors"
                  >
                    <X size={10} />
                  </button>
                </IconTip>
              </span>
            ))}
          </div>
        )}
        <div className="relative">
          <input
            type="text"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setDropdownOpen(true); }}
            onFocus={() => setDropdownOpen(true)}
            onBlur={() => setTimeout(() => setDropdownOpen(false), 150)}
            placeholder="Search people…"
            className={cn(
              "w-full text-[11.5px] rounded-md px-2.5 py-1.5 border outline-none transition-colors font-[inherit]",
              "bg-white border-[#E2E7F2] text-[#0B1533] placeholder:text-[#5F6A88] focus:border-[#007BFF]"
            )}
          />
          {dropdownOpen && (
            <div className={cn("absolute z-30 mt-1 w-full max-h-32 overflow-y-auto rounded-lg border shadow-lg", "bg-white border-[#E2E7F2]")}>
              {filteredPeople.length === 0 ? (
                <div className={cn("px-2.5 py-1.5 text-[11.5px]", textMuted)}>{staffDirectory.length === 0 ? "No staff directory entries found." : "No matches."}</div>
              ) : (
                filteredPeople.map((person) => (
                  <button
                    key={person.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => { onAdd(person.id); setSearch(""); }}
                    className={cn("w-full text-left px-2.5 py-1.5 text-[11.5px] cursor-pointer border-none bg-transparent transition-colors", "text-[#3A4565] hover:bg-[#EDF0F7]")}
                  >
                    {person.full_name ?? "Unnamed"}
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderPermissionsPanel = (f: AssetRow, roleRestricted: boolean) => (
    <div className={cn("flex flex-col gap-2 px-2.5 py-2 rounded-lg mt-1 border", "bg-[#F4F6FB] border-[#EDF0F7]")}>
      <div className="flex items-center justify-between">
        <span className={cn("text-[10px] font-semibold uppercase tracking-wide", textMuted)}>Permissions</span>
        <IconTip label="Close" side="bottom">
          <button
            type="button"
            onClick={() => { setPermissionsOpenId(null); setFilePersonSearch(""); setFilePersonDropdownOpen(false); }}
            aria-label="Close permissions"
            className={cn("p-2 rounded-md cursor-pointer border-none bg-transparent transition-colors", textMuted, "hover:bg-[#E2E7F2]")}
          >
            <X size={12} />
          </button>
        </IconTip>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => onPermissionsChange(f.id, { allowed_roles: [] })}
          className={cn(
            "px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors",
            !roleRestricted ? "bg-[#007BFF] text-white border-[#007BFF]" : "bg-transparent text-[#5F6A88] border-[#E2E7F2] hover:border-[#E2E7F2]"
          )}
        >
          All
        </button>
        {ASSET_ROLE_OPTIONS.map((role) => {
          const active = f.allowed_roles?.includes(role.value) ?? false;
          return (
            <button
              key={role.value}
              type="button"
              onClick={() => {
                const current = f.allowed_roles ?? [];
                const next = active ? current.filter((r) => r !== role.value) : [...current, role.value];
                onPermissionsChange(f.id, { allowed_roles: next });
              }}
              className={cn(
                "px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors",
                active ? "bg-[#007BFF] text-white border-[#007BFF]" : "bg-transparent text-[#5F6A88] border-[#E2E7F2] hover:border-[#E2E7F2]"
              )}
            >
              {role.label}
            </button>
          );
        })}
      </div>
      {renderPersonPicker(
        f.allowed_user_ids ?? [],
        (personId) => onPermissionsChange(f.id, { allowed_user_ids: [...(f.allowed_user_ids ?? []), personId] }),
        (personId) => onPermissionsChange(f.id, { allowed_user_ids: (f.allowed_user_ids ?? []).filter((id) => id !== personId) }),
        filePersonSearch, setFilePersonSearch, filePersonDropdownOpen, setFilePersonDropdownOpen
      )}
    </div>
  );

  // Folder Permissions panel (task 144) — same role-pill + renderPersonPicker shape as
  // renderPermissionsPanel above, targeting a folder via onFolderPermissionsChange instead.
  const renderFolderPermissionsPanel = (folder: AssetFolder) => {
    const roleRestricted = !!folder.allowed_roles && folder.allowed_roles.length > 0;
    return (
      <div className={cn("flex flex-col gap-2 px-2.5 py-2 rounded-lg mt-1 mb-1 border", "bg-[#F4F6FB] border-[#EDF0F7]")}>
        <div className="flex items-center justify-between">
          <span className={cn("text-[10px] font-semibold uppercase tracking-wide", textMuted)}>Permissions</span>
          <IconTip label="Close" side="bottom">
            <button
              type="button"
              onClick={() => { setFolderPermissionsOpenId(null); setFolderPersonSearch(""); setFolderPersonDropdownOpen(false); }}
              aria-label="Close permissions"
              className={cn("p-2 rounded-md cursor-pointer border-none bg-transparent transition-colors", textMuted, "hover:bg-[#E2E7F2]")}
            >
              <X size={12} />
            </button>
          </IconTip>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => onFolderPermissionsChange(folder.id, { allowed_roles: [] })}
            className={cn(
              "px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors",
              !roleRestricted ? "bg-[#007BFF] text-white border-[#007BFF]" : "bg-transparent text-[#5F6A88] border-[#E2E7F2] hover:border-[#E2E7F2]"
            )}
          >
            All
          </button>
          {ASSET_ROLE_OPTIONS.map((role) => {
            const active = folder.allowed_roles?.includes(role.value) ?? false;
            return (
              <button
                key={role.value}
                type="button"
                onClick={() => {
                  const current = folder.allowed_roles ?? [];
                  const next = active ? current.filter((r) => r !== role.value) : [...current, role.value];
                  onFolderPermissionsChange(folder.id, { allowed_roles: next });
                }}
                className={cn(
                  "px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors",
                  active ? "bg-[#007BFF] text-white border-[#007BFF]" : "bg-transparent text-[#5F6A88] border-[#E2E7F2] hover:border-[#E2E7F2]"
                )}
              >
                {role.label}
              </button>
            );
          })}
        </div>
        {renderPersonPicker(
          folder.allowed_user_ids ?? [],
          (personId) => onFolderPermissionsChange(folder.id, { allowed_user_ids: [...(folder.allowed_user_ids ?? []), personId] }),
          (personId) => onFolderPermissionsChange(folder.id, { allowed_user_ids: (folder.allowed_user_ids ?? []).filter((id) => id !== personId) }),
          folderPersonSearch, setFolderPersonSearch, folderPersonDropdownOpen, setFolderPersonDropdownOpen
        )}
      </div>
    );
  };

  const openRenameModal = (kind: "folder" | "file", id: string, currentName: string) => {
    setRenameTarget({ kind, id });
    setRenameValue(currentName);
    setRenameError(null);
  };

  const submitRename = async () => {
    if (!renameTarget) return;
    const value = renameValue.trim();
    if (!value) {
      setRenameError("Enter a name.");
      return;
    }
    const ok =
      renameTarget.kind === "folder"
        ? await onRenameFolder(renameTarget.id, value)
        : await onRenameAsset(renameTarget.id, value);
    if (ok) setRenameTarget(null);
    else setRenameError(`Failed to rename ${renameTarget.kind === "folder" ? "folder" : "file"} — the name may already be in use.`);
  };

  // Shared Actions list for a file — used by both the kebab dropdown (fileMenu below) and the
  // right-click context menu, so the two triggers can't drift out of sync. `closeMenu` lets
  // each caller wire its own "how do I close myself" (kebab clears openFileMenuId, context menu
  // clears contextMenu).
  const renderFileMenuItems = (f: AssetRow, closeMenu: () => void) => (
    <>
      <button
        type="button"
        onClick={() => { closeMenu(); onView(f); }}
        disabled={viewingId === f.id}
        className={cn("flex items-center gap-2 px-3 py-1.5 text-[12px] text-left cursor-pointer border-none bg-transparent disabled:opacity-50 w-full", textPrimary, "hover:bg-[#EDF0F7]")}
      >
        <Eye size={13} /> View
      </button>
      <button
        type="button"
        onClick={() => {
          closeMenu();
          setFilePersonSearch("");
          setFilePersonDropdownOpen(false);
          setPermissionsOpenId((id) => (id === f.id ? null : f.id));
        }}
        disabled={permissionsUpdatingId === f.id}
        className={cn("flex items-center gap-2 px-3 py-1.5 text-[12px] text-left cursor-pointer border-none bg-transparent disabled:opacity-50 w-full", textPrimary, "hover:bg-[#EDF0F7]")}
      >
        <Lock size={13} /> Permissions
      </button>
      <button
        type="button"
        onClick={() => { closeMenu(); openRenameModal("file", f.id, f.file_name ?? ""); }}
        disabled={renamingAssetId === f.id}
        className={cn("flex items-center gap-2 px-3 py-1.5 text-[12px] text-left cursor-pointer border-none bg-transparent disabled:opacity-50 w-full", textPrimary, "hover:bg-[#EDF0F7]")}
      >
        <Pencil size={13} /> Rename
      </button>
      <button
        type="button"
        onClick={() => { closeMenu(); setMoveModalAssetIds([f.id]); }}
        disabled={movingAssetId === f.id}
        className={cn("flex items-center gap-2 px-3 py-1.5 text-[12px] text-left cursor-pointer border-none bg-transparent disabled:opacity-50 w-full", textPrimary, "hover:bg-[#EDF0F7]")}
      >
        <FolderInput size={13} /> Move to folder
      </button>
      <button
        type="button"
        onClick={() => { closeMenu(); onRemove(f.id); }}
        className="flex items-center gap-2 px-3 py-1.5 text-[12px] text-left cursor-pointer border-none bg-transparent text-[#C0392B] hover:bg-[#FDE8E6] w-full"
      >
        <Trash2 size={13} /> Remove
      </button>
    </>
  );

  const fileMenu = (f: AssetRow) => (
    <div className="relative">
      <IconTip label="Actions">
        <button
          type="button"
          onClick={() => setOpenFileMenuId((id) => (id === f.id ? null : f.id))}
          aria-label={`Actions for ${f.file_name}`}
          className={cn("shrink-0 p-2 rounded-md cursor-pointer border-none transition-colors", textMuted, "hover:bg-[#E2E7F2]")}
        >
          <MoreVertical size={14} />
        </button>
      </IconTip>
      {openFileMenuId === f.id && (
        <div
          className={cn(
            "absolute right-0 top-full mt-1 z-20 w-40 rounded-lg border shadow-lg py-1 flex flex-col",
            "bg-white border-[#E2E7F2]"
          )}
        >
          {renderFileMenuItems(f, () => setOpenFileMenuId(null))}
        </div>
      )}
    </div>
  );

  // Shared Actions list for a folder — mirrors renderFileMenuItems above, used by both the
  // kebab dropdown and the right-click context menu.
  const renderFolderMenuItems = (folder: AssetFolder, closeMenu: () => void) => {
    const isEmpty = childrenOf(folder.id).length === 0 && !assets.some((a) => a.folder_id === folder.id);
    const deleteDisabled = folder.is_system || !isEmpty || deletingFolderId === folder.id;
    const deleteTitle = folder.is_system ? "System folders can't be deleted" : !isEmpty ? "Folder is not empty" : "Delete";
    return (
      <>
        <button
          type="button"
          onClick={() => { closeMenu(); openNewFolderModal(folder.id); }}
          className={cn("flex items-center gap-2 px-3 py-1.5 text-[12px] text-left w-full cursor-pointer border-none bg-transparent", textPrimary, "hover:bg-[#EDF0F7]")}
        >
          <FolderPlus size={13} /> New sub-folder
        </button>
        <button
          type="button"
          onClick={() => {
            closeMenu();
            setFolderPersonSearch("");
            setFolderPersonDropdownOpen(false);
            setFolderPermissionsOpenId((id) => (id === folder.id ? null : folder.id));
          }}
          disabled={folderPermissionsUpdatingId === folder.id}
          className={cn("flex items-center gap-2 px-3 py-1.5 text-[12px] text-left w-full cursor-pointer border-none bg-transparent disabled:opacity-50", textPrimary, "hover:bg-[#EDF0F7]")}
        >
          <Lock size={13} /> Permissions
        </button>
        <button
          type="button"
          onClick={() => { closeMenu(); openRenameModal("folder", folder.id, folder.name); }}
          disabled={renamingFolderId === folder.id}
          className={cn("flex items-center gap-2 px-3 py-1.5 text-[12px] text-left w-full cursor-pointer border-none bg-transparent disabled:opacity-50", textPrimary, "hover:bg-[#EDF0F7]")}
        >
          <Pencil size={13} /> Rename
        </button>
        <IconTip label={deleteTitle}>
          <button
            type="button"
            onClick={() => { closeMenu(); onDeleteFolder(folder.id); }}
            disabled={deleteDisabled}
            className="flex items-center gap-2 px-3 py-1.5 text-[12px] text-left w-full cursor-pointer border-none bg-transparent text-[#C0392B] hover:bg-[#FDE8E6] disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-not-allowed"
          >
            <Trash2 size={13} /> Delete
          </button>
        </IconTip>
      </>
    );
  };

  // Bordered pill buttons (task 198) — "New folder" and "Add file" used to render as plain
  // text links, easy to miss at a glance; both now match the Ghost button spec (bordered,
  // icon + label) so they read as actionable buttons immediately.
  const uploadInput = (
    <>
      <input ref={inputRef} type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onUpload(f, currentFolderId); e.target.value = ""; }} />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={uploading}
        className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-1.5 rounded-full cursor-pointer border transition-colors disabled:opacity-60 border-[#E2E7F2] bg-white text-[#007BFF] hover:border-[#A8C6F5]"
      >
        <Plus size={13} /> {uploading ? "Uploading…" : "Add file"}
      </button>
    </>
  );

  const openNewFolderModal = (parentId: string | null) => {
    setNewFolderParentId(parentId);
    setNewFolderName("");
    setNewFolderError(null);
    setNewFolderModalOpen(true);
  };

  const submitNewFolder = async () => {
    const name = newFolderName.trim();
    if (!name) {
      setNewFolderError("Enter a folder name.");
      return;
    }
    const created = await onCreateFolder(name, newFolderParentId);
    if (created) setNewFolderModalOpen(false);
    else setNewFolderError("Failed to create folder — it may already exist here.");
  };

  const runMove = async (targetFolderId: string | null) => {
    if (!moveModalAssetIds) return;
    setBulkBusy(true);
    await Promise.all(moveModalAssetIds.map((id) => onMove(id, targetFolderId)));
    setBulkBusy(false);
    setMoveModalAssetIds(null);
    setSelectedIds(new Set());
    closeBulkSharePanel();
  };

  const runBulkDelete = async () => {
    closeBulkSharePanel();
    setBulkBusy(true);
    await Promise.all(Array.from(selectedIds).map((id) => onRemove(id)));
    setBulkBusy(false);
    setSelectedIds(new Set());
  };

  const runBulkShare = async () => {
    setBulkBusy(true);
    await Promise.all(
      Array.from(selectedIds).map((id) => onPermissionsChange(id, { allowed_roles: bulkRoles, allowed_user_ids: bulkUserIds }))
    );
    setBulkBusy(false);
    setSelectedIds(new Set());
    closeBulkSharePanel();
  };

  return (
    <div className={cn("rounded-lg overflow-visible", "bg-white")}>
      {(openFileMenuId || openFolderMenuId || contextMenu) && (
        <div
          className="fixed inset-0 z-10"
          onClick={() => { setOpenFileMenuId(null); setOpenFolderMenuId(null); setContextMenu(null); }}
          onContextMenu={(e) => { e.preventDefault(); setContextMenu(null); }}
        />
      )}
      {contextMenu && (() => {
        const item =
          contextMenu.kind === "file"
            ? assets.find((a) => a.id === contextMenu.id)
            : folders.find((f) => f.id === contextMenu.id);
        if (!item) return null;
        return (
          <div
            className={cn("fixed z-20 w-44 rounded-lg border shadow-lg py-1 flex flex-col", "bg-white border-[#E2E7F2]")}
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            {contextMenu.kind === "file"
              ? renderFileMenuItems(item as AssetRow, () => setContextMenu(null))
              : renderFolderMenuItems(item as AssetFolder, () => setContextMenu(null))}
          </div>
        );
      })()}
      {(error || foldersError) && <p className="text-[12px] text-[#C0392B] px-1 pb-2">{error || foldersError}</p>}

      {selectedIds.size > 0 ? (
        <div className={cn("flex items-center gap-1 p-2 rounded-lg mb-2", "bg-[#EDF0F7]")}>
          <IconTip label="Clear selection">
            <button
              type="button"
              onClick={() => { setSelectedIds(new Set()); closeBulkSharePanel(); }}
              aria-label="Clear selection"
              className={cn("p-2 rounded-md cursor-pointer border-none bg-transparent transition-colors", textMuted, "hover:bg-[#E2E7F2]")}
            >
              <X size={14} />
            </button>
          </IconTip>
          <span className={cn("text-[12px] font-medium mr-1", textPrimary)}>{selectedIds.size} selected</span>
          <div className="flex-1" />
          <IconTip label="Share">
            <button
              type="button"
              onClick={() => {
                setBulkSharePanelOpen((v) => {
                  if (v) { setBulkPersonSearch(""); setBulkPersonDropdownOpen(false); }
                  return !v;
                });
                setBulkRoles([]);
                setBulkUserIds([]);
              }}
              disabled={bulkBusy}
              aria-label="Share"
              className={cn("p-2 rounded-md cursor-pointer border-none transition-colors disabled:opacity-50", bulkSharePanelOpen ? "bg-[#E5F1FF] text-[#007BFF]" : cn(textMuted, "hover:bg-[#E2E7F2]"))}
            >
              <Share2 size={14} />
            </button>
          </IconTip>
          <IconTip label="Move to folder">
            <button
              type="button"
              onClick={() => { closeBulkSharePanel(); setMoveModalAssetIds(Array.from(selectedIds)); }}
              disabled={bulkBusy}
              aria-label="Move to folder"
              className={cn("p-2 rounded-md cursor-pointer border-none transition-colors disabled:opacity-50", textMuted, "hover:bg-[#E2E7F2]")}
            >
              <FolderInput size={14} />
            </button>
          </IconTip>
          <IconTip label="Delete">
            <button
              type="button"
              onClick={runBulkDelete}
              disabled={bulkBusy}
              aria-label="Delete"
              className="p-2 rounded-md cursor-pointer border-none transition-colors disabled:opacity-50 text-[#C0392B] hover:bg-[#FDE8E6]"
            >
              <Trash2 size={14} />
            </button>
          </IconTip>
        </div>
      ) : (
        <div className="flex items-center gap-2 flex-wrap mb-2">
          <div className="flex items-center gap-1 flex-1 min-w-0">
            {loading ? (
              <span className={cn("text-[12px] font-medium", textMuted)}>Loading folders…</span>
            ) : (
              <>
                {currentFolderId === null ? (
                  <span className={cn("text-[12px] font-medium px-1 py-0.5 truncate max-w-[160px] opacity-60", textMuted)}>
                    {rootLabel}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => navigateTo(null)}
                    className={cn("text-[12px] font-medium cursor-pointer border-none bg-transparent px-1 py-0.5 rounded transition-colors truncate max-w-[160px]", textMuted, "hover:text-[#007BFF]")}
                  >
                    {rootLabel}
                  </button>
                )}
                {breadcrumb.map((f) => (
                  <span key={f.id} className="flex items-center gap-1">
                    <ChevronRight size={12} className={textMuted} />
                    <button
                      type="button"
                      onClick={() => navigateTo(f.id)}
                      className={cn(
                        "text-[12px] font-medium cursor-pointer border-none bg-transparent px-1 py-0.5 rounded transition-colors truncate max-w-[140px]",
                        f.id === currentFolderId ? textPrimary : cn(textMuted, "hover:text-[#007BFF]")
                      )}
                    >
                      {f.name}
                    </button>
                  </span>
                ))}
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => openNewFolderModal(currentFolderId)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-[11.5px] font-medium px-2.5 py-1.5 rounded-full cursor-pointer border transition-colors border-[#E2E7F2] bg-white text-[#007BFF] hover:border-[#A8C6F5] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <FolderPlus size={13} /> New folder
          </button>
          {currentFolderId !== null && uploadInput}
          {/* Grid/List toggle — same pill-toggle design as the Projects list's Grid/List view
              switch (src/app/(hub)/projects/_projects-index.tsx): bordered white pill
              container, active state a filled navy pill + white icon. Visible at every level
              (previously folder-only) since bigger folder tiles benefit from a list layout too. */}
          <div className="flex items-center gap-0.5 border border-[#E2E7F2] rounded-full p-1 bg-white">
            <IconTip label="Grid view">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Grid view"
                className={cn("p-1.5 rounded-full cursor-pointer border-none transition-colors", viewMode === "grid" ? "bg-[#071133] text-white" : cn("bg-transparent", textMuted, "hover:text-[#0B1533]"))}
              >
                <LayoutGrid size={14} />
              </button>
            </IconTip>
            <IconTip label="List view">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-label="List view"
                className={cn("p-1.5 rounded-full cursor-pointer border-none transition-colors", viewMode === "list" ? "bg-[#071133] text-white" : cn("bg-transparent", textMuted, "hover:text-[#0B1533]"))}
              >
                <List size={14} />
              </button>
            </IconTip>
          </div>
          <IconTip label="This whole area below is a drag-and-drop zone — at the top level, drop a file onto a folder; inside a folder, drop it anywhere.">
            <button
              type="button"
              aria-label="Drag-and-drop zone help"
              className={cn(
                "inline-flex items-center justify-center w-5 h-5 rounded-full cursor-help transition-colors shrink-0",
                "border-[#C7D2E8] bg-white hover:border-auth-blue hover:text-auth-blue", textMuted
              )}
            >
              <CircleQuestionMark size={20} />
            </button>
          </IconTip>
        </div>
      )}

      {selectedIds.size > 0 && bulkSharePanelOpen && (
        <div className={cn("flex flex-col gap-2 px-2.5 py-2 rounded-lg mb-2 border", "bg-[#F4F6FB] border-[#EDF0F7]")}>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setBulkRoles([])}
              className={cn(
                "px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors",
                bulkRoles.length === 0 ? "bg-[#007BFF] text-white border-[#007BFF]" : "bg-transparent text-[#5F6A88] border-[#E2E7F2] hover:border-[#E2E7F2]"
              )}
            >
              All
            </button>
            {ASSET_ROLE_OPTIONS.map((role) => {
              const active = bulkRoles.includes(role.value);
              return (
                <button
                  key={role.value}
                  type="button"
                  onClick={() => setBulkRoles((prev) => (active ? prev.filter((r) => r !== role.value) : [...prev, role.value]))}
                  className={cn(
                    "px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer transition-colors",
                    active ? "bg-[#007BFF] text-white border-[#007BFF]" : "bg-transparent text-[#5F6A88] border-[#E2E7F2] hover:border-[#E2E7F2]"
                  )}
                >
                  {role.label}
                </button>
              );
            })}
          </div>
          {renderPersonPicker(
            bulkUserIds,
            (personId) => setBulkUserIds((prev) => [...prev, personId]),
            (personId) => setBulkUserIds((prev) => prev.filter((id) => id !== personId)),
            bulkPersonSearch, setBulkPersonSearch, bulkPersonDropdownOpen, setBulkPersonDropdownOpen
          )}
          <div className="flex justify-end">
            <button
              type="button"
              onClick={runBulkShare}
              disabled={bulkBusy}
              className="text-[11.5px] font-medium px-2.5 py-1 rounded-md cursor-pointer border-none bg-[#007BFF] text-white disabled:opacity-60"
            >
              Apply to {selectedIds.size} file{selectedIds.size === 1 ? "" : "s"}
            </button>
          </div>
        </div>
      )}

      {uploadError && <p className="text-[11.5px] text-[#C0392B] mb-1.5">{uploadError}</p>}

      {/* Drag-and-drop zone (task 198 follow-up) — scoped to just the Folders→Files content
          area, not the breadcrumb/toolbar row above it, so dragging over "New folder"/the
          view toggle/"Add file" doesn't paint the zone highlight or eat the drop. */}
      <div
        onDragEnter={handleZoneDragEnter}
        onDragLeave={handleZoneDragLeave}
        onDragOver={handleZoneDragOver}
        onDrop={handleZoneDrop}
        className={cn(
          "rounded-lg transition-colors duration-150",
          isDraggingOverZone && cn(
            "outline-dashed outline-1 outline-offset-4 rounded-lg",
            currentFolderId === null && dragOverFolderId === null
              ? "outline-[#C0392B]/40 cursor-not-allowed"
              : "outline-auth-blue/50 bg-[#F0F7FF]/40"
          )
        )}
      >
        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3" aria-label="Loading folders and files">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className={cn("h-28 rounded-xl animate-pulse motion-reduce:animate-none", "bg-[#EDF0F7]")} />
            ))}
          </div>
        ) : (
          <>
            {childFolders.length === 0 && filesHere.length === 0 && (
              // Enhanced empty state (task 198) — a real drag-and-drop-or-browse panel instead of
              // plain text. The panel itself has no DnD handlers of its own: it lives inside the
              // zone-level container above, which already owns the drop behavior for this level
              // (root: folder tiles only; inside a folder: anywhere) — giving the panel its own
              // handlers would make it a second, competing drop target.
              <button
                type="button"
                onClick={() => (currentFolderId === null ? openNewFolderModal(null) : inputRef.current?.click())}
                disabled={loading}
                className={cn(
                  "group w-full min-h-[168px] flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed py-10 text-center cursor-pointer transition-colors duration-150",
                  "border-[#C7D2E8] bg-[#F9FAFD] hover:border-[#007BFF] hover:bg-[#F0F7FF]"
                )}
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#E5F1FF] text-[#007BFF] transition-transform duration-150 group-hover:scale-105">
                  {currentFolderId === null ? <FolderOpen size={22} strokeWidth={1.75} /> : <CloudUpload size={22} strokeWidth={1.75} />}
                </div>
                <div className={cn("text-[13px] font-medium", textPrimary)}>
                  {currentFolderId === null
                    ? "No folders yet — create one to start organizing files"
                    : <>Drag &amp; drop a file here, or <span className="text-[#007BFF]">browse</span></>}
                </div>
                <div className={cn("text-[11px]", textMuted)}>
                  {currentFolderId === null ? "Click to create a folder" : "Any document, spreadsheet, or image"}
                </div>
              </button>
            )}

            {childFolders.length > 0 && (
              <div className="mb-6">
                <div className={cn("text-[10px] font-semibold uppercase tracking-wide mb-2", textMuted)}>
                  Folders
                </div>
                <div className={cn("grid gap-3", viewMode === "grid" ? "grid-cols-2 sm:grid-cols-3 md:grid-cols-4" : "grid-cols-1")}>
                  {childFolders.map((folder) => {
                    const isDragTarget = dragOverFolderId === folder.id;
                    return (
                      <div key={folder.id} className="flex flex-col">
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => navigateTo(folder.id)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setOpenFolderMenuId(null);
                              setContextMenu({ kind: "folder", id: folder.id, x: Math.min(e.clientX, window.innerWidth - 190), y: Math.min(e.clientY, window.innerHeight - 220) });
                            }}
                            onDragOver={(e) => handleFolderTileDragOver(e, folder.id)}
                            onDragLeave={handleFolderTileDragLeave}
                            onDrop={(e) => handleFolderTileDrop(e, folder.id)}
                            className={cn(
                              "w-full cursor-pointer border text-left transition-colors duration-150 shadow-[0_1px_2px_rgba(7,17,51,.05)]",
                              viewMode === "grid"
                                ? "flex flex-col items-center justify-center gap-2 min-h-26 px-3 py-4 rounded-xl"
                                : "flex items-center gap-3 min-h-14 pl-3.5 pr-9 py-2.5 rounded-xl",
                              isDragTarget
                                ? "border-auth-blue bg-[#EAF2FF]"
                                : "border-[#E2E7F2] bg-white hover:bg-[#F4F8FF] hover:border-[#C7D2E8]"
                            )}
                          >
                            <Folder
                              size={viewMode === "grid" ? 32 : 22}
                              className="text-auth-blue shrink-0"
                              fill="currentColor"
                              fillOpacity={0.18}
                            />
                            {/* Native title attribute (task 198 follow-up) — a Base UI Tooltip trigger
                          here was found in-browser to swallow the first click on the tile
                          (nested inside this same button), so full-name-on-hover uses the
                          native browser tooltip instead of the app's styled one. */}
                            <span
                              title={folder.name}
                              className={cn(
                                "font-medium truncate",
                                textPrimary,
                                viewMode === "grid" ? "text-[12.5px] max-w-full text-center" : "text-[12.5px] flex-1"
                              )}
                            >
                              {folder.name}
                            </span>
                          </button>
                          <IconTip label="Actions">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setOpenFolderMenuId((id) => (id === folder.id ? null : folder.id)); }}
                              aria-label={`Actions for ${folder.name}`}
                              className={cn(
                                "absolute p-2 rounded-md cursor-pointer border-none transition-colors",
                                viewMode === "grid" ? "right-1.5 top-1.5" : "right-1.5 top-1/2 -translate-y-1/2",
                                textMuted, "hover:bg-[#E2E7F2]"
                              )}
                            >
                              <MoreVertical size={13} />
                            </button>
                          </IconTip>
                          {openFolderMenuId === folder.id && (
                            <div className={cn("absolute right-1 top-full mt-1 z-20 w-44 rounded-lg border shadow-lg py-1 flex flex-col", "bg-white border-[#E2E7F2]")}>
                              {renderFolderMenuItems(folder, () => setOpenFolderMenuId(null))}
                            </div>
                          )}
                        </div>
                        {folderPermissionsOpenId === folder.id && renderFolderPermissionsPanel(folder)}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {filesHere.length > 0 && (
              <div>
                <div className={cn("text-[10px] font-semibold uppercase tracking-wide mb-2", textMuted)}>
                  Files
                </div>
                {viewMode === "grid" ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {filesHere.map((f) => {
                      const { roleRestricted, restricted, permissionBadge } = getPermissionInfo(f);
                      const isSelected = selectedIds.has(f.id);
                      return (
                        <div key={f.id} className="flex flex-col">
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => toggleSelect(f.id)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                setOpenFileMenuId(null);
                                setContextMenu({ kind: "file", id: f.id, x: Math.min(e.clientX, window.innerWidth - 170), y: Math.min(e.clientY, window.innerHeight - 200) });
                              }}
                              aria-pressed={isSelected}
                              aria-label={`Select ${f.file_name}`}
                              className={cn(
                                "w-full aspect-square flex flex-col text-left rounded-lg overflow-hidden cursor-pointer border transition-colors duration-150 shadow-[0_1px_2px_rgba(7,17,51,.05)]",
                                isSelected
                                  ? "bg-[#EAF2FF] border-[#007BFF]"
                                  : "bg-white border-[#E2E7F2] hover:bg-[#F4F8FF] hover:border-[#C7D2E8]"
                              )}
                            >
                              <div className="flex items-center gap-2 pl-2.5 pr-8 py-2 shrink-0">
                                <FileText size={14} className="text-[#007BFF] shrink-0" />
                                {/* Native title, not IconTip — see the folder-tile comment above for why. */}
                                <span title={f.file_name ?? "Untitled file"} className={cn("text-[11px] font-medium truncate flex-1", textPrimary)}>{f.file_name}</span>
                              </div>
                              <div className="flex-1 min-h-0 mx-2 mb-2 rounded-md overflow-hidden bg-[#F4F6FB]">
                                <FileThumbnail asset={f} customerId={customerId} />
                              </div>
                              <span title={uploaderByLabel(f.uploader_name ?? null)} className={cn("block truncate px-2 pb-0.5 text-[9.5px] shrink-0", textMuted)}>{uploaderByLabel(f.uploader_name ?? null)}</span>
                              <div className="flex items-center justify-between px-2 pb-2 shrink-0">
                                <span className={cn("text-[9.5px]", textMuted)}>{formatFileSize(f.file_size)}</span>
                                <span className={cn(
                                  "text-[9px] rounded-full px-1.5 py-0.5 whitespace-nowrap",
                                  restricted ? ("bg-[#FFF3D6] text-[#8A5A00]") : ("bg-[#EDF0F7] text-[#5F6A88]")
                                )}>
                                  {permissionBadge}
                                </span>
                              </div>
                            </button>
                            <div className="absolute top-1.5 right-1.5">{fileMenu(f)}</div>
                          </div>
                          {permissionsOpenId === f.id && renderPermissionsPanel(f, roleRestricted)}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {filesHere.map((f) => {
                      const { roleRestricted, restricted, permissionBadge } = getPermissionInfo(f);
                      const isSelected = selectedIds.has(f.id);
                      return (
                        <div key={f.id} className="flex flex-col">
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => toggleSelect(f.id)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                setOpenFileMenuId(null);
                                setContextMenu({ kind: "file", id: f.id, x: Math.min(e.clientX, window.innerWidth - 170), y: Math.min(e.clientY, window.innerHeight - 200) });
                              }}
                              aria-pressed={isSelected}
                              aria-label={`Select ${f.file_name}`}
                              className={cn(
                                "w-full flex items-center gap-2.5 pl-2.5 pr-9 py-2 rounded-lg text-left cursor-pointer border transition-colors duration-150 shadow-[0_1px_2px_rgba(7,17,51,.05)]",
                                isSelected
                                  ? "bg-[#EAF2FF] border-[#007BFF]"
                                  : "bg-white border-[#E2E7F2] hover:bg-[#F4F8FF] hover:border-[#C7D2E8]"
                              )}
                            >
                              <div className="w-6 h-6 rounded-md bg-[#E5F1FF] flex items-center justify-center shrink-0">
                                <FileText size={11} className="text-[#007BFF]" />
                              </div>
                              <div className="flex-1 min-w-0">
                                <div title={f.file_name ?? "Untitled file"} className={cn("text-[11.5px] font-medium truncate", textPrimary)}>{f.file_name}</div>
                                <div className={cn("text-[10px]", textMuted)}>{formatFileSize(f.file_size)}</div>
                                <div title={uploaderByLabel(f.uploader_name ?? null)} className={cn("text-[10px] truncate", textMuted)}>{uploaderByLabel(f.uploader_name ?? null)}</div>
                              </div>
                              <span className={cn(
                                "text-[10px] rounded-full px-2 py-0.5 shrink-0 whitespace-nowrap",
                                restricted ? ("bg-[#FFF3D6] text-[#8A5A00]") : ("bg-[#EDF0F7] text-[#5F6A88]")
                              )}>
                                {permissionBadge}
                              </span>
                            </button>
                            <div className="absolute right-1.5 top-1/2 -translate-y-1/2">{fileMenu(f)}</div>
                          </div>
                          {permissionsOpenId === f.id && renderPermissionsPanel(f, roleRestricted)}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {newFolderModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#071133]/60 p-4" onClick={() => setNewFolderModalOpen(false)}>
          <div className={cn("w-full max-w-sm rounded-xl shadow-xl p-4", "bg-white border border-[#E2E7F2]")} onClick={(e) => e.stopPropagation()}>
            <div className={cn("text-[13px] font-semibold mb-2", textPrimary)}>New folder</div>
            <input
              autoFocus
              value={newFolderName}
              onChange={(e) => { setNewFolderName(e.target.value); setNewFolderError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") submitNewFolder(); }}
              placeholder="Folder name"
              className={cn(
                "w-full text-sm rounded-[9px] px-3 py-2 border-[1.5px] outline-none transition-colors font-[inherit] mb-2",
                "bg-white border-[#E2E7F2] text-[#0B1533] placeholder:text-[#5F6A88] focus:border-[#007BFF]"
              )}
            />
            {newFolderError && <p className="text-[11.5px] text-[#C0392B] mb-2">{newFolderError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setNewFolderModalOpen(false)} className={cn("text-[12px] font-medium px-3 py-1.5 rounded-md cursor-pointer border-none bg-transparent", textMuted)}>
                Cancel
              </button>
              <button type="button" onClick={submitNewFolder} disabled={creatingFolder} className="text-[12px] font-medium px-3 py-1.5 rounded-md cursor-pointer border-none bg-[#007BFF] text-white disabled:opacity-60">
                {creatingFolder ? "Creating…" : "Create"}
              </button>
            </div>
          </div>
        </div>
      )}

      {renameTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#071133]/60 p-4" onClick={() => setRenameTarget(null)}>
          <div className={cn("w-full max-w-sm rounded-xl shadow-xl p-4", "bg-white border border-[#E2E7F2]")} onClick={(e) => e.stopPropagation()}>
            <div className={cn("text-[13px] font-semibold mb-2", textPrimary)}>Rename {renameTarget.kind === "folder" ? "folder" : "file"}</div>
            <input
              autoFocus
              value={renameValue}
              onChange={(e) => { setRenameValue(e.target.value); setRenameError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") submitRename(); }}
              placeholder={renameTarget.kind === "folder" ? "Folder name" : "File name"}
              className={cn(
                "w-full text-sm rounded-[9px] px-3 py-2 border-[1.5px] outline-none transition-colors font-[inherit] mb-2",
                "bg-white border-[#E2E7F2] text-[#0B1533] placeholder:text-[#5F6A88] focus:border-[#007BFF]"
              )}
            />
            {renameError && <p className="text-[11.5px] text-[#C0392B] mb-2">{renameError}</p>}
            {(() => {
              const renameBusy = renameTarget.kind === "folder" ? renamingFolderId === renameTarget.id : renamingAssetId === renameTarget.id;
              return (
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setRenameTarget(null)} className={cn("text-[12px] font-medium px-3 py-1.5 rounded-md cursor-pointer border-none bg-transparent", textMuted)}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={submitRename}
                    disabled={renameBusy}
                    className="text-[12px] font-medium px-3 py-1.5 rounded-md cursor-pointer border-none bg-[#007BFF] text-white disabled:opacity-60"
                  >
                    {renameBusy ? "Saving…" : "Save"}
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {moveModalAssetIds && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#071133]/60 p-4" onClick={() => setMoveModalAssetIds(null)}>
          <div className={cn("w-full max-w-sm rounded-xl shadow-xl p-4 max-h-[70vh] overflow-y-auto", "bg-white border border-[#E2E7F2]")} onClick={(e) => e.stopPropagation()}>
            <div className={cn("text-[13px] font-semibold mb-2", textPrimary)}>
              Move {moveModalAssetIds.length} file{moveModalAssetIds.length === 1 ? "" : "s"} to…
            </div>
            <div className="flex flex-col gap-0.5">
              {folderTreeFlat.map(({ folder, depth }) => (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => runMove(folder.id)}
                  disabled={bulkBusy}
                  style={{ paddingLeft: `${8 + depth * 16}px` }}
                  className={cn("flex items-center gap-1.5 py-1.5 pr-2 rounded-md text-left cursor-pointer border-none bg-transparent transition-colors disabled:opacity-50", textPrimary, "hover:bg-[#EDF0F7]")}
                >
                  <Folder size={13} className="text-[#007BFF] shrink-0" />
                  <span className="text-[12px] truncate">{folder.name}</span>
                </button>
              ))}
            </div>
            <div className="flex justify-end mt-2">
              <button type="button" onClick={() => setMoveModalAssetIds(null)} className={cn("text-[12px] font-medium px-3 py-1.5 rounded-md cursor-pointer border-none bg-transparent", textMuted)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Modeled on the Customers → Assets tab's "Add Asset" modal (task 140) — Type narrowed to
// Credential/Link only, since File already has its own upload flow in StorageFileExplorer.
function AddCredentialLinkModal({
  customerId, projectId, staffDirectory, initialType, onClose, onCreated,
}: {
  customerId: string; projectId: string;
  staffDirectory: { id: string; full_name: string | null; role: string }[];
  initialType?: "link" | "credential";
  onClose: () => void; onCreated: (asset: AssetRow) => void;
}) {
  const [type, setType] = useState<"link" | "credential">(initialType ?? "link");
  const [label, setLabel] = useState("");
  const [value, setValue] = useState("");
  // Per-field sensitivity (task 140 follow-up) — replaces the single whole-credential
  // "Mask value in UI" checkbox; each field carries its own Sensitive switch.
  const [fields, setFields] = useState<{ label: string; value: string; masked: boolean }[]>([{ label: "", value: "", masked: true }]);
  const [allowedRoles, setAllowedRoles] = useState<string[]>([]);
  const [allowedUserIds, setAllowedUserIds] = useState<string[]>([]);
  const [personSearch, setPersonSearch] = useState("");
  const [personDropdownOpen, setPersonDropdownOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const textPrimary = "text-[#0B1533]";
  const textMuted = "text-[#5F6A88]";
  const cardCls = "bg-white border border-[#E2E7F2] rounded-xl";
  // Matches the Kickoff/New Project wizard field convention (rounded-[9px]/border-[1.5px]/
  // focus-glow), per the request to align this modal's fields with the rest of the wizard.
  const fieldLabelCls = cn("block text-[13px] font-medium mb-1.5", textPrimary);
  const fieldInputCls = cn(
    "w-full text-sm rounded-[9px] px-3.5 py-[11px] border-[1.5px] outline-none transition-[border-color,box-shadow] duration-150 font-[inherit]",
    "bg-white border-[#E2E7F2] text-[#0B1533] placeholder:text-[#5F6A88] focus:border-[#007BFF] focus:shadow-[0_0_0_3px_rgba(0,123,255,0.14)]"
  );

  const isValid =
    label.trim().length > 0 &&
    (type === "link" ? value.trim().length > 0 && isValidUrl(value.trim()) : fields.some((f) => f.label.trim() && f.value.trim()));

  const selectedPeople = allowedUserIds
    .map((id) => staffDirectory.find((p) => p.id === id))
    .filter((p): p is { id: string; full_name: string | null; role: string } => !!p);
  const filteredPeople = staffDirectory
    .filter((p) => !allowedUserIds.includes(p.id))
    .filter((p) => (p.full_name ?? "").toLowerCase().includes(personSearch.toLowerCase()));

  const handleSubmit = async () => {
    if (!isValid) return;
    setSaving(true);
    setError(null);
    try {
      const cleanFields = fields.map((f) => ({ label: f.label.trim(), value: f.value.trim(), masked: f.masked })).filter((f) => f.label && f.value);
      const body = {
        type,
        label: label.trim(),
        // Asset-level masked stays a conservative fallback: true if any field is sensitive,
        // so anything reading the old whole-asset flag (e.g. the Customers -> Assets tab)
        // still errs on the side of hiding data rather than exposing a sensitive field.
        masked: cleanFields.some((f) => f.masked),
        allowed_roles: allowedRoles,
        allowed_user_ids: allowedUserIds,
        ...(type === "link" ? { value: value.trim() } : {}),
        ...(type === "credential" ? { fields: cleanFields } : {}),
        phase_number: 1,
        project_id: projectId,
      };
      const res = await fetch(`/api/customers/${customerId}/assets`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json.error ?? "Failed to create asset");
      }
      const created: AssetRow = await res.json();
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create asset");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#071133]/60 p-4" onClick={onClose}>
      <div className={cn(cardCls, "w-full max-w-md shadow-xl overflow-hidden max-h-[90vh] overflow-y-auto")} onClick={(e) => e.stopPropagation()}>
        <div className={cn("flex items-center justify-between gap-3 px-5 py-3.5 border-b", "border-[#EDF0F7]")}>
          <h2 className={cn("text-[14px] font-semibold", textPrimary)}>Add credential / link</h2>
          <IconTip label="Close" side="bottom">
            <button type="button" onClick={onClose} aria-label="Close" className={cn("p-2 rounded-md cursor-pointer border-none bg-transparent hover:bg-[#5F6A88]/10 transition-colors", textMuted)}>
              <X size={16} />
            </button>
          </IconTip>
        </div>
        <div className="p-5 flex flex-col gap-4">
          <div>
            <label className={fieldLabelCls}>Type</label>
            <select
              value={type}
              onChange={(e) => {
                const t = e.target.value as "link" | "credential";
                setType(t);
                setValue("");
                setFields([{ label: "", value: "", masked: true }]);
              }}
              className={fieldInputCls}
            >
              <option value="link">Link</option>
              <option value="credential">Credential</option>
            </select>
          </div>
          <div>
            <label className={fieldLabelCls}>Label</label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={type === "credential" ? "e.g. DNS Access (LastPass)" : "e.g. Staging URL"}
              className={fieldInputCls}
            />
          </div>
          {type === "link" && (
            <div>
              <label className={fieldLabelCls}>Value</label>
              <input type="url" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://" className={fieldInputCls} />
              {value.trim().length > 0 && !isValidUrl(value.trim()) && (
                <p className="text-[11px] text-[#C0392B] mt-1">Must start with http:// or https://</p>
              )}
            </div>
          )}
          {type === "credential" && (
            <div>
              <label className={fieldLabelCls}>Fields</label>
              <div className="flex flex-col gap-2">
                {fields.map((field, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={field.label}
                      onChange={(e) => setFields((prev) => prev.map((f, j) => (j === i ? { ...f, label: e.target.value } : f)))}
                      placeholder="e.g. Username"
                      className={fieldInputCls}
                    />
                    <input
                      type="text"
                      value={field.value}
                      onChange={(e) => setFields((prev) => prev.map((f, j) => (j === i ? { ...f, value: e.target.value } : f)))}
                      placeholder="Value"
                      className={fieldInputCls}
                    />
                    <IconTip label="Sensitive">
                      <div className="flex items-center gap-1 shrink-0">
                        <Switch checked={field.masked} onChange={(v) => setFields((prev) => prev.map((f, j) => (j === i ? { ...f, masked: v } : f)))} label={`Sensitive — ${field.label || "field"}`} />
                      </div>
                    </IconTip>
                    <IconTip label="Remove field">
                      <button
                        type="button"
                        onClick={() => setFields((prev) => prev.filter((_, j) => j !== i))}
                        aria-label="Remove field"
                        className={cn("w-8 h-8 shrink-0 rounded-lg border cursor-pointer bg-transparent leading-none", "border-[#E2E7F2] text-[#5F6A88] hover:text-[#C0392B]")}
                      >
                        ×
                      </button>
                    </IconTip>
                  </div>
                ))}
              </div>
              <p className={cn("text-[10.5px] mt-1.5", textMuted)}>Toggle Sensitive per field to mask it in the list — not the whole credential.</p>
              <button
                type="button"
                onClick={() => setFields((prev) => [...prev, { label: "", value: "", masked: true }])}
                className="mt-2 text-[12px] font-semibold text-[#007BFF] bg-transparent border-none cursor-pointer p-0"
              >
                + Add Field
              </button>
            </div>
          )}
          <div>
            <label className={fieldLabelCls}>Visible To</label>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setAllowedRoles([])}
                className={cn(
                  "px-3 py-1.5 rounded-full text-[12px] font-medium border cursor-pointer transition-colors",
                  allowedRoles.length === 0 ? "bg-[#007BFF] text-white border-[#007BFF]" : "bg-transparent text-[#5F6A88] border-[#E2E7F2] hover:border-[#E2E7F2]"
                )}
              >
                All
              </button>
              {ASSET_ROLE_OPTIONS.map((role) => {
                const active = allowedRoles.includes(role.value);
                return (
                  <button
                    key={role.value}
                    type="button"
                    onClick={() => setAllowedRoles((prev) => (active ? prev.filter((r) => r !== role.value) : [...prev, role.value]))}
                    className={cn(
                      "px-3 py-1.5 rounded-full text-[12px] font-medium border cursor-pointer transition-colors",
                      active ? "bg-[#007BFF] text-white border-[#007BFF]" : "bg-transparent text-[#5F6A88] border-[#E2E7F2] hover:border-[#E2E7F2]"
                    )}
                  >
                    {role.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <label className={fieldLabelCls}>Share with specific people</label>
            {selectedPeople.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-1.5">
                {selectedPeople.map((person) => (
                  <span
                    key={person.id}
                    className={cn("inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1 rounded-full text-[12px] font-medium", "bg-[#E5F1FF] text-[#007BFF]")}
                  >
                    {person.full_name ?? "Unnamed"}
                    <IconTip label="Remove">
                      <button
                        type="button"
                        onClick={() => setAllowedUserIds((prev) => prev.filter((id) => id !== person.id))}
                        aria-label={`Remove ${person.full_name ?? "person"}`}
                        className="p-2 rounded-full cursor-pointer border-none bg-transparent text-[#007BFF] hover:bg-[#E5F1FF] transition-colors"
                      >
                        <X size={10} />
                      </button>
                    </IconTip>
                  </span>
                ))}
              </div>
            )}
            <div className="relative">
              <input
                type="text"
                value={personSearch}
                onChange={(e) => { setPersonSearch(e.target.value); setPersonDropdownOpen(true); }}
                onFocus={() => setPersonDropdownOpen(true)}
                onBlur={() => setTimeout(() => setPersonDropdownOpen(false), 150)}
                placeholder="Search people…"
                className={fieldInputCls}
              />
              {personDropdownOpen && (
                <div className={cn("absolute z-10 mt-1 w-full max-h-40 overflow-y-auto rounded-[9px] border-[1.5px] shadow-lg", "bg-white border-[#E2E7F2]")}>
                  {filteredPeople.length === 0 ? (
                    <div className={cn("px-3 py-2 text-[12.5px]", textMuted)}>{staffDirectory.length === 0 ? "No staff directory entries found." : "No matches."}</div>
                  ) : (
                    filteredPeople.map((person) => (
                      <button
                        key={person.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => { setAllowedUserIds((prev) => [...prev, person.id]); setPersonSearch(""); }}
                        className={cn("w-full text-left px-3 py-2 text-[12.5px] cursor-pointer border-none bg-transparent transition-colors", "text-[#3A4565] hover:bg-[#EDF0F7]")}
                      >
                        {person.full_name ?? "Unnamed"}
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
          {error && <p className="text-[12px] text-[#C0392B] bg-[#FDE8E6] border border-[#C0392B]/20 rounded-lg px-3 py-2">{error}</p>}
        </div>
        <div className={cn("flex items-center justify-end gap-2 px-5 py-4 border-t", "border-[#EDF0F7] bg-[#F4F6FB]")}>
          <button
            type="button"
            onClick={onClose}
            className={cn("px-4 py-2 rounded-lg text-[13px] font-medium cursor-pointer border-none bg-transparent", "text-[#3A4565] hover:bg-[#EDF0F7]")}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={saving || !isValid}
            className="px-4 py-2 rounded-lg bg-[#007BFF] text-white text-[13px] font-semibold cursor-pointer border-none hover:opacity-90 transition-opacity disabled:opacity-60"
          >
            {saving ? "Adding…" : "Add Asset"}
          </button>
        </div>
      </div>
    </div>
  );
}

const OFFICE_MIME_TYPES = [
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ...POWERPOINT_PREVIEWABLE_MIME_TYPES,
];

// Renders the actual preview content, branching on mime type — everything here uses the
// signed URL directly (image/PDF/text) or hands it to a document-rendering service
// (Office Online, since browsers can't render docx/xlsx natively) rather than letting the
// browser fall back to a download prompt.
function FilePreview({ file, url, previewSize }: { file: AssetRow; url: string; previewSize?: PreviewSizeKey }) {
  const mime = file.file_mime_type ?? "";
  const fileName = file.file_name ?? "file";

  if (isBrowserImage(mime)) {
    return (
      <div className="w-full h-full flex items-center justify-center overflow-auto p-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived, per-request Supabase Storage URL; not a static/optimizable src next/image can allowlist */}
        <img src={url} alt={fileName} className="max-w-full max-h-full object-contain" />
      </div>
    );
  }

  if (mime === "application/pdf") {
    return <iframe src={url} title={fileName} className="w-full h-full border-0" />;
  }

  if (OFFICE_MIME_TYPES.includes(mime)) {
    const officeViewerUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(url)}`;
    return <iframe src={officeViewerUrl} title={fileName} className="w-full h-full border-0" />;
  }

  if (mime === "text/html") {
    // Supabase Storage's signed URL serves .html objects with Content-Type: text/plain
    // (a deliberate sanitization — confirmed by inspecting the actual response headers —
    // so browsers won't execute/render arbitrary stored HTML just from a direct link).
    // An <iframe src={url}> would therefore show raw markup as text, not a rendered page.
    // Fetching the content ourselves and injecting it via srcDoc bypasses that header
    // entirely — the browser parses whatever HTML string it's given, regardless of the
    // Content-Type the bytes were served with.
    return <HtmlFilePreview url={url} fileName={fileName} previewSize={previewSize ?? "full"} />;
  }

  if (mime === "text/csv") {
    // Unlike text/plain, browsers render an iframe pointed at Content-Type: text/csv as
    // blank rather than inline text (confirmed: the sandboxed iframe silently showed
    // nothing, no download either — CSV is treated as a "document" type, not literal
    // text, by browser MIME handling). Fetching the content and rendering an actual
    // table client-side sidesteps that entirely and is also just a better preview.
    return <CsvFilePreview url={url} />;
  }

  if (mime === "text/markdown") {
    // Rendered as actual formatted Markdown (headings, lists, code blocks, etc.), not literal
    // source text — a much more useful preview than the raw-text treatment text/plain gets.
    return <MarkdownFilePreview url={url} />;
  }

  // Task 669 — a risky name (.ts, .js, .xml ...) stored as text/plain is served as a download, so an iframe would
  // only trigger a save; it falls through to the "Preview not available" panel and the Download action.
  if (mime === "text/plain" && !mustDownloadFile(fileName, mime)) {
    // Plain text is supposed to show as literal text, so the server's Content-Type (also
    // text/plain here) doesn't need the srcDoc workaround used for text/html above.
    return <iframe src={url} title={fileName} sandbox="" className="w-full h-full border-0 bg-white" />;
  }

  return (
    <div className="w-full h-full flex items-center justify-center px-6 text-center">
      <span className="text-[12.5px] text-[#5F6A88]">Preview not available for this file type.</span>
    </div>
  );
}

const EXCEL_MIME_TYPES = ["application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"];
const WORD_MIME_TYPES = ["application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"];

// Static, color-coded fallback tile — the loading/error placeholder for every lazily-previewed
// mime below, and the permanent result for anything genuinely unrecognized. Google Drive itself
// falls back to an icon like this for formats it can't thumbnail either.
const FILE_TYPE_TILES: { test: (mime: string) => boolean; Icon: typeof FileText; bg: string; fg: string; label: string }[] = [
  { test: (m) => WORD_MIME_TYPES.includes(m), Icon: FileText, bg: "bg-[#E5F1FF]", fg: "text-[#007BFF]", label: "DOC" },
  { test: (m) => EXCEL_MIME_TYPES.includes(m), Icon: FileSpreadsheet, bg: "bg-[#E3F6EA]", fg: "text-[#177E48]", label: "XLS" },
  { test: (m) => POWERPOINT_MIME_TYPES.includes(m), Icon: FileText, bg: "bg-[#FDEEE3]", fg: "text-[#D35400]", label: "PPT" },
  { test: (m) => m === "application/pdf", Icon: FileText, bg: "bg-[#FDE8E6]", fg: "text-[#C0392B]", label: "PDF" },
  { test: (m) => m === "text/html", Icon: FileCode2, bg: "bg-[#FFF3D6]", fg: "text-[#8A5A00]", label: "HTML" },
  { test: (m) => m.startsWith("image/"), Icon: FileImage, bg: "bg-[#F4F6FB]", fg: "text-[#5F6A88]", label: "IMG" },
];

function FileTypeTile({ mime }: { mime: string }) {
  const match = FILE_TYPE_TILES.find((t) => t.test(mime));
  const Icon = match?.Icon ?? FileText;
  return (
    <div className={cn("w-full h-full flex flex-col items-center justify-center gap-1", match?.bg ?? "bg-[#F4F6FB]")}>
      <Icon size={26} className={match?.fg ?? "text-[#5F6A88]"} />
      {match && <span className={cn("text-[9px] font-bold tracking-wide", match.fg)}>{match.label}</span>}
    </div>
  );
}

// Google-Drive-style lazy thumbnail (task 198) — only fetches a signed URL (60s TTL, see the
// file-url route) once the card actually scrolls into view, so opening a folder with many files
// doesn't fire dozens of signed-URL requests at once. Renders its own mime-specific preview
// directly (rather than delegating to FilePreview, which stays untouched for the full
// FileViewerModal — that modal wants Office Online's full-fidelity Word/Excel rendering, a
// downgrade for a thumbnail but the right choice for actually reading the file):
//   - image/*                        → real <img>, object-cover so it reads like a cropped
//                                       screenshot instead of a letterboxed thumbnail.
//   - text/csv, Excel mimes          → CsvFilePreview / ExcelFilePreview (real table content).
//   - text/markdown, text/html       → MarkdownFilePreview / HtmlFilePreview.
//   - Word mimes                     → DocxFilePreview (mammoth-converted HTML).
//   - application/pdf, anything else, or a lazy fetch that errors → FileTypeTile. PDF was
//     tried both as a plain `<iframe src>` and with the `#toolbar=0&navpanes=0` fragment that's
//     supposed to hide Chrome's built-in viewer chrome — verified in-browser that neither
//     avoids the native PDF viewer UI (toolbar/scrollbar, or a "password required" prompt for a
//     protected file) rendering inside the tiny thumbnail box, which looks broken rather than
//     like a preview. The static red "PDF" tile reads better and needs no extra library.
function FileThumbnail({ asset, customerId }: { asset: AssetRow; customerId: string }) {
  const mime = asset.file_mime_type ?? "";
  const isLazyPreviewable =
    isBrowserImage(mime) ||
    mime === "text/csv" ||
    mime === "text/markdown" ||
    mime === "text/html" ||
    EXCEL_MIME_TYPES.includes(mime) ||
    WORD_MIME_TYPES.includes(mime);

  const containerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    if (!isLazyPreviewable) return;
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isLazyPreviewable]);

  useEffect(() => {
    if (!isVisible || !isLazyPreviewable) return;
    let cancelled = false;
    fetch(`/api/customers/${customerId}/assets/${asset.id}/file-url`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch file URL");
        return res.json();
      })
      .then((json: { url: string }) => {
        if (!cancelled) setUrl(json.url);
      })
      .catch(() => {
        if (!cancelled) setErrored(true);
      });
    return () => {
      cancelled = true;
    };
  }, [isVisible, isLazyPreviewable, customerId, asset.id]);

  if (!isLazyPreviewable || errored) {
    return <FileTypeTile mime={mime} />;
  }

  // containerRef stays mounted on every render of this branch — including while url is still
  // null — so the IntersectionObserver effect above always has a real element to attach to;
  // returning a differently-shaped tree (no ref) while loading would leave containerRef.current
  // null forever and the observer would never fire (same pitfall HtmlFilePreview's own comment
  // documents for its ResizeObserver).
  return (
    <div ref={containerRef} className="w-full h-full pointer-events-none overflow-hidden">
      {!url ? (
        <FileTypeTile mime={mime} />
      ) : isBrowserImage(mime) ? (
        // eslint-disable-next-line @next/next/no-img-element -- signed, short-lived, per-request Supabase Storage URL; not a static/optimizable src next/image can allowlist
        <img src={url} alt={asset.file_name ?? "file"} className="w-full h-full object-cover object-top" />
      ) : mime === "text/csv" ? (
        <CsvFilePreview url={url} />
      ) : EXCEL_MIME_TYPES.includes(mime) ? (
        <ExcelFilePreview url={url} />
      ) : mime === "text/markdown" ? (
        <MarkdownFilePreview url={url} />
      ) : mime === "text/html" ? (
        <HtmlFilePreview url={url} fileName={asset.file_name ?? "file"} previewSize="mobile" />
      ) : WORD_MIME_TYPES.includes(mime) ? (
        <DocxFilePreview url={url} />
      ) : (
        <FileTypeTile mime={mime} />
      )}
    </div>
  );
}

// Fetches the HTML file's raw text client-side and renders it via iframe srcDoc — see the
// comment at FilePreview's text/html branch for why src={url} alone doesn't work here.
function HtmlFilePreview({ url, fileName, previewSize }: { url: string; fileName: string; previewSize: PreviewSizeKey }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch HTML content");
        return res.text();
      })
      .then((text) => {
        if (!cancelled) setHtml(text);
      })
      .catch(() => {
        if (!cancelled) setError("Failed to load HTML preview.");
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  // Scale-to-fit — same technique as HtmlEditorModal's live preview pane: measure this
  // wrapper's actual size, then render the iframe at the preset's real design width (e.g.
  // 1280px for Desktop) and visually scale it down to fit, instead of a 1:1 iframe whose
  // narrower modal width would trip the page's own mobile responsive breakpoints.
  const paneRef = useRef<HTMLDivElement>(null);
  const [paneSize, setPaneSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    // Seed the size synchronously from the element's current box — ResizeObserver's spec
    // guarantees an initial callback, but verified in-browser that inside a small grid-item
    // thumbnail card (nested in an aspect-square CSS Grid button) that first callback can be
    // arbitrarily delayed or never arrive within a normal render window. Reading the rect
    // directly here covers the thumbnail case; the observer below still keeps handling genuine
    // later resizes (e.g. the full FileViewerModal, whose pane really can resize).
    const rect = el.getBoundingClientRect();
    if (rect.width > 0) setPaneSize({ width: rect.width, height: rect.height });
    const observer = new ResizeObserver((entries) => {
      const observedRect = entries[0]?.contentRect;
      if (observedRect) setPaneSize({ width: observedRect.width, height: observedRect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const virtualWidth = PREVIEW_SIZES.find((s) => s.key === previewSize)?.width ?? 1280;
  const scale = paneSize.width > 0 ? Math.min(1, paneSize.width / virtualWidth) : 1;
  const virtualHeight = paneSize.height > 0 && scale > 0 ? paneSize.height / scale : paneSize.height;
  const visualWidth = virtualWidth * scale;
  const leftOffset = Math.max(0, (paneSize.width - visualWidth) / 2);

  // paneRef's wrapper stays mounted across all states (unlike the old plain-iframe version)
  // so the ResizeObserver effect above — which only runs once on mount — always finds a real
  // element to observe; conditionally swapping in a differently-shaped div while loading would
  // leave paneRef.current null when that effect fires and the observer would never attach.
  return (
    <div ref={paneRef} className="w-full h-full relative overflow-hidden">
      {error && (
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center">
          <span className="text-[12.5px] text-[#C0392B]">{error}</span>
        </div>
      )}
      {html === null && !error && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-[12.5px] text-[#5F6A88]">Loading preview…</span>
        </div>
      )}
      {html !== null && !error && paneSize.width > 0 && (
        // Empty sandbox = no script execution, no same-origin, no forms/popups/top-nav —
        // renders uploaded HTML visually inert, since this may be unreviewed client content.
        <iframe
          key={previewSize}
          srcDoc={html}
          title={fileName}
          sandbox=""
          className="block border-0 bg-white absolute top-0"
          style={{
            left: leftOffset,
            width: virtualWidth,
            height: virtualHeight,
            transform: `scale(${scale})`,
            transformOrigin: "top left",
          }}
        />
      )}
    </div>
  );
}

// Fetches the CSV file's raw text and renders it as an actual table — a simple split on
// newlines/commas, not a full RFC4180 parser (no quoted-field/escaped-comma handling), which
// is a reasonable tradeoff for a preview of Bert's KPI/targets sheets rather than a general
// CSV engine.
function CsvFilePreview({ url }: { url: string }) {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch CSV content");
        return res.text();
      })
      .then((text) => {
        if (cancelled) return;
        const parsed = text
          .split(/\r\n|\n/)
          .filter((line) => line.length > 0)
          .map((line) => line.split(","));
        setRows(parsed);
      })
      .catch(() => {
        if (!cancelled) setError("Failed to load CSV preview.");
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (error) {
    return (
      <div className="w-full h-full flex items-center justify-center px-6 text-center">
        <span className="text-[12.5px] text-[#C0392B]">{error}</span>
      </div>
    );
  }
  if (rows === null) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <span className="text-[12.5px] text-[#5F6A88]">Loading preview…</span>
      </div>
    );
  }

  const [header, ...body] = rows;
  return (
    // scrollbar-light (globals.css) — the app-wide thumb is a translucent white tuned for the
    // Hub's dark surfaces, effectively invisible white-on-white here; without it the overflow
    // was real and scrollable but impossible to see without already knowing to scroll.
    <div className="w-full h-full overflow-auto p-4 bg-white scrollbar-light">
      <table className="min-w-full text-[12px] border-collapse">
        <thead>
          <tr>
            {header?.map((cell, i) => (
              <th key={i} className="text-left font-semibold text-[#3A4565] px-3 py-2 border-b-2 border-[#E2E7F2] bg-[#F4F6FB] whitespace-nowrap">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, i) => (
            <tr key={i} className={i % 2 === 0 ? "bg-white" : "bg-[#F4F6FB]/50"}>
              {row.map((cell, j) => (
                <td key={j} className="px-3 py-1.5 border-b border-[#EDF0F7] text-[#3A4565] whitespace-nowrap">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Parses the actual .xlsx/.xls binary client-side (via the `xlsx`/SheetJS package already
// used for spreadsheet import at portfolio-tracker/import/_content.tsx) and renders the first
// sheet as a real table — the same "screenshot of the spreadsheet" preview CSV gets, rather
// than a static icon. Reads the sheet as an array-of-arrays (`header: 1`) so merged/irregular
// headers still render something reasonable, unlike sheet_to_json's object-per-row shape.
function ExcelFilePreview({ url }: { url: string }) {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch spreadsheet content");
        return res.arrayBuffer();
      })
      .then((buffer) => {
        if (cancelled) return;
        const workbook = XLSX.read(buffer, { type: "array" });
        const firstSheetName = workbook.SheetNames[0];
        const sheet = firstSheetName ? workbook.Sheets[firstSheetName] : undefined;
        const parsed = sheet
          ? XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, defval: "", raw: false })
          : [];
        setRows(parsed.slice(0, 30).map((row) => row.map((cell) => String(cell ?? ""))));
      })
      .catch(() => {
        if (!cancelled) setError("Failed to load spreadsheet preview.");
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (error) {
    return (
      <div className="w-full h-full flex items-center justify-center px-6 text-center">
        <span className="text-[12.5px] text-[#C0392B]">{error}</span>
      </div>
    );
  }
  if (rows === null) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <span className="text-[12.5px] text-[#5F6A88]">Loading preview…</span>
      </div>
    );
  }

  const [header, ...body] = rows;
  return (
    <div className="w-full h-full overflow-auto p-4 bg-white scrollbar-light">
      <table className="min-w-full text-[12px] border-collapse">
        <thead>
          <tr>
            {header?.map((cell, i) => (
              <th key={i} className="text-left font-semibold text-[#3A4565] px-3 py-2 border-b-2 border-[#E2E7F2] bg-[#F4F6FB] whitespace-nowrap">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, i) => (
            <tr key={i} className={i % 2 === 0 ? "bg-white" : "bg-[#F4F6FB]/50"}>
              {row.map((cell, j) => (
                <td key={j} className="px-3 py-1.5 border-b border-[#EDF0F7] text-[#3A4565] whitespace-nowrap">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Converts the actual .doc/.docx binary client-side (via `mammoth`) to basic HTML — headings,
// paragraphs, lists, bold/italic survive; complex layout/positioning doesn't, but that's a
// reasonable tradeoff for a preview of the document's own text rather than a static icon.
// Rendered through the same htmlBodyDocument styling shell as the Markdown preview.
function DocxFilePreview({ url }: { url: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch document content");
        return res.arrayBuffer();
      })
      .then((buffer) => mammoth.convertToHtml({ arrayBuffer: buffer }))
      .then((result) => {
        if (!cancelled) setHtml(htmlBodyDocument(result.value));
      })
      .catch(() => {
        if (!cancelled) setError("Failed to load document preview.");
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (error) {
    return (
      <div className="w-full h-full flex items-center justify-center px-6 text-center">
        <span className="text-[12.5px] text-[#C0392B]">{error}</span>
      </div>
    );
  }
  if (html === null) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <span className="text-[12.5px] text-[#5F6A88]">Loading preview…</span>
      </div>
    );
  }
  return <iframe srcDoc={html} sandbox="" title="Document preview" className="w-full h-full border-0 bg-white" />;
}

// Fetches the Markdown file's raw text and renders it as actual formatted HTML via
// markdownToHtmlDocument — a much nicer preview than raw source text.
function MarkdownFilePreview({ url }: { url: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch Markdown content");
        return res.text();
      })
      .then((text) => {
        if (!cancelled) setHtml(markdownToHtmlDocument(text));
      })
      .catch(() => {
        if (!cancelled) setError("Failed to load Markdown preview.");
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (error) {
    return (
      <div className="w-full h-full flex items-center justify-center px-6 text-center">
        <span className="text-[12.5px] text-[#C0392B]">{error}</span>
      </div>
    );
  }
  if (html === null) {
    return (
      <div className="w-full h-full flex items-center justify-center">
        <span className="text-[12.5px] text-[#5F6A88]">Loading preview…</span>
      </div>
    );
  }
  return <iframe srcDoc={html} sandbox="" title="Markdown preview" className="w-full h-full border-0 bg-white" />;
}

// In-app file preview modal — deliberately does not window.open()/download the file;
// everything renders inline via <img>/<iframe> so the signed URL is only ever fetched
// by the browser for display, not offered to the user as a download.
function FileViewerModal({
  file, url, loading, error, onClose, onEditHtml,
}: {
  file: AssetRow; url: string | null; loading: boolean; error: string | null; onClose: () => void;
  onEditHtml: (file: AssetRow) => void;
}) {
  const textPrimary = "text-[#0B1533]";
  const textMuted = "text-[#5F6A88]";
  const cardCls = "bg-white border border-[#E2E7F2] rounded-xl";
  const isHtml = file.file_mime_type === "text/html";
  const [previewSize, setPreviewSize] = useState<PreviewSizeKey>("full");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#071133]/60 p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.18, ease: "easeOut" }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="file-viewer-title"
        className={cn(cardCls, "w-[1360px] max-w-[96vw] h-[94vh] shadow-xl overflow-hidden flex flex-col")}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={cn("relative flex items-center justify-between gap-3 px-5 py-3 border-b shrink-0", "border-[#EDF0F7]")}>
          <div className="flex items-center gap-2 min-w-0">
            <FileText size={14} className="text-[#007BFF] shrink-0" />
            <h2 id="file-viewer-title" className={cn("text-[13.5px] font-semibold truncate", textPrimary)}>{file.file_name}</h2>
          </div>
          {isHtml && (
            // Same pill-toggle design as the Projects list's Grid/List view switch
            // (src/app/(hub)/projects/_projects-index.tsx) — icon-only buttons, active state
            // a filled navy pill, real tooltips via the shared Tooltip primitive (IconTip wraps
            // it). Absolutely centered so it sits in the middle of the header regardless of how
            // wide the file name or close button are.
            <div className="absolute left-1/2 -translate-x-1/2 flex items-center gap-0.5 border border-[#E2E7F2] rounded-full p-1 bg-white">
              {PREVIEW_SIZES.map((s) => {
                const Icon = s.icon;
                const active = previewSize === s.key;
                return (
                  <IconTip key={s.key} label={s.label}>
                    <button
                      type="button"
                      onClick={() => setPreviewSize(s.key)}
                      aria-label={s.label}
                      className={cn(
                        "p-1.5 rounded-full transition-colors cursor-pointer border-none",
                        active ? "bg-[#071133] text-white" : "text-[#5F6A88] hover:text-[#0B1533] bg-transparent"
                      )}
                    >
                      <Icon size={15} />
                    </button>
                  </IconTip>
                );
              })}
            </div>
          )}
          <div className="flex items-center gap-1 shrink-0">
            {isHtml && (
              <IconTip label="Edit HTML" side="bottom">
                <button
                  type="button"
                  onClick={() => onEditHtml(file)}
                  aria-label="Edit HTML"
                  className={cn("p-2 rounded-md cursor-pointer border-none bg-transparent hover:bg-[#5F6A88]/10 transition-colors", textMuted)}
                >
                  <Pencil size={16} />
                </button>
              </IconTip>
            )}
            <IconTip label="Close" side="bottom">
              <button
                type="button"
                onClick={onClose}
                aria-label="Close preview"
                className={cn("p-2 rounded-md cursor-pointer border-none bg-transparent hover:bg-[#5F6A88]/10 transition-colors", textMuted)}
              >
                <X size={18} />
              </button>
            </IconTip>
          </div>
        </div>
        {/* min-w-0 alongside min-h-0 — without it, this flex-col item's default min-width:auto
            lets a wide child (e.g. CsvFilePreview's table, which has no upper bound on its
            content) stretch the item past the modal's width instead of triggering that child's
            own overflow-auto scrollbar, so the excess columns get silently clipped by the modal
            card's overflow-hidden with no way to reach them. */}
        <div className="flex-1 min-h-0 min-w-0 relative bg-[#EDF0F7]">
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center">
              <span className={cn("text-[12.5px]", textMuted)}>Loading preview…</span>
            </div>
          )}
          {error && !loading && (
            <div className="absolute inset-0 flex items-center justify-center px-6 text-center">
              <span className="text-[12.5px] text-[#C0392B]">{error}</span>
            </div>
          )}
          {url && !loading && !error && <FilePreview file={file} url={url} previewSize={isHtml ? previewSize : undefined} />}
        </div>
      </motion.div>
    </motion.div>
  );
}

// HTML Mockup's own file list — not bare FileUploadBox, since it adds an "Edit" action
// (text/html and text/markdown only) next to the existing View/Remove ones.
function HtmlMockupFileList({
  files, uploading, uploadProgress, onFile, onRemove, onView, onEdit, viewingId, disabled, hasError, loading,
  specs, specStatus, onRegenerateSpec,
}: {
  files: AssetRow[]; uploading: boolean; uploadProgress?: UploadProgressEntry[]; onFile: (file: File) => void; onRemove: (id: string) => void;
  onView: (id: string) => void; onEdit: (asset: AssetRow) => void; viewingId: string | null;
  disabled?: boolean; hasError?: boolean; loading?: boolean;
  specs: Record<string, AssetRow>; specStatus: Record<string, MockupSpecStatus>; onRegenerateSpec: (asset: AssetRow) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const textMuted = "text-[#5F6A88]";
  const textPrimary = "text-[#0B1533]";

  function handleFiles(fileList: FileList | null) {
    if (!fileList) return;
    Array.from(fileList).forEach((f) => onFile(f));
  }

  return (
    <div className="mt-1">
      {disabled ? (
        <ReadOnlyHint />
      ) : (
        <>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => { handleFiles(e.target.files); e.target.value = ""; }}
          />
          <button
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => { e.preventDefault(); setIsDragOver(false); handleFiles(e.dataTransfer.files); }}
            className={cn(
              "group w-full min-h-[168px] flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed py-8 text-center cursor-pointer transition-colors duration-150 disabled:opacity-60",
              hasError
                ? "border-[#C0392B] shadow-[0_0_0_3px_rgba(192,57,43,0.25)] bg-[#FDE8E6]/30"
                : isDragOver ? "border-[#007BFF] bg-[#F0F7FF]" : "border-[#C7D2E8] bg-[#F9FAFD] hover:border-[#007BFF] hover:bg-[#F0F7FF]"
            )}
          >
            <div className={cn(
              "flex h-12 w-12 items-center justify-center rounded-full transition-all duration-150 group-hover:scale-105",
              hasError ? "bg-[#C0392B] text-white" : isDragOver ? "bg-[#007BFF] text-white" : "bg-[#E5F1FF] text-[#007BFF]"
            )}>
              <CloudUpload size={22} strokeWidth={1.75} />
            </div>
            <div className={cn("text-[13px] font-medium", textPrimary)}>
              {uploading ? "Uploading…" : <>Drag &amp; drop a file, or <span className="text-[#007BFF]">browse</span></>}
            </div>
            {!uploading && <div className={cn("text-[11px]", textMuted)}>Any document, spreadsheet, or image</div>}
          </button>
        </>
      )}
      {uploadProgress && uploadProgress.length > 0 && (
        <div className="mt-2 flex flex-col gap-1.5">
          {uploadProgress.map((p) => {
            const isGenerating = p.stage === "generating";
            return (
              <div key={p.id} className={cn("flex flex-col gap-1.5 px-2.5 py-2 rounded-lg", "bg-[#F4F6FB]")}>
                <div className="flex items-center gap-2">
                  <div className={cn(
                    "w-6 h-6 rounded-md flex items-center justify-center shrink-0",
                    isGenerating ? "bg-[#EFE9FF] text-[#7C3AED]" : "bg-[#E5F1FF] text-[#007BFF]"
                  )}>
                    {isGenerating ? <Sparkles size={11} /> : <FileText size={11} />}
                  </div>
                  <div className={cn("text-[11.5px] font-medium truncate flex-1", textPrimary)}>{p.name}</div>
                  <div className={cn("flex items-center gap-1 text-[10.5px] tabular-nums shrink-0", textMuted)}>
                    {isGenerating ? (
                      <>
                        <Loader2 size={10} className="animate-spin motion-reduce:animate-none" />
                        Generating build spec…
                      </>
                    ) : p.finishing ? (
                      <>
                        <Loader2 size={10} className="animate-spin motion-reduce:animate-none" />
                        Finishing…
                      </>
                    ) : (
                      `${p.progress}%`
                    )}
                  </div>
                </div>
                <div className={cn("h-1.5 rounded-full overflow-hidden", "bg-[#E2E7F2]")}>
                  {isGenerating ? (
                    <div className="h-full w-1/3 rounded-full bg-[#7C3AED] animate-[indeterminate-bar_1.2s_ease-in-out_infinite] motion-reduce:animate-none motion-reduce:w-full" />
                  ) : (
                    <div className="h-full rounded-full bg-[#007BFF] transition-[width]" style={{ width: `${p.progress}%` }} />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {loading ? (
        <div className="mt-2 flex flex-col gap-1.5" aria-label="Checking for previously uploaded files">
          <div className={cn("h-11 rounded-lg animate-pulse motion-reduce:animate-none", "bg-[#EDF0F7]")} />
        </div>
      ) : files.length > 0 && (
        <div className="mt-2 flex flex-col gap-1.5">
          {files.map((f) => {
            const spec = specs[f.id];
            const status = specStatus[f.id];
            return (
              <div key={f.id} className="flex flex-col gap-1.5">
                <div className={cn("flex items-center gap-2 px-2.5 py-2 rounded-lg", "bg-[#F4F6FB]")}>
                  <div className="w-6 h-6 rounded-md bg-[#E5F1FF] flex items-center justify-center shrink-0">
                    <FileText size={11} className="text-[#007BFF]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className={cn("text-[11.5px] font-medium truncate", textPrimary)}>{f.file_name}</div>
                    <div title={uploaderByLabel(f.uploader_name ?? null)} className={cn("text-[10px] truncate", textMuted)}>{uploaderByLabel(f.uploader_name ?? null)}</div>
                  </div>
                  <IconTip label="View">
                    <button
                      type="button"
                      onClick={() => onView(f.id)}
                      disabled={viewingId === f.id}
                      aria-label={`View ${f.file_name}`}
                      className="shrink-0 p-2 rounded-md cursor-pointer border-none bg-transparent text-[#007BFF] hover:bg-[#E5F1FF] transition-colors disabled:opacity-50"
                    >
                      <Eye size={12} />
                    </button>
                  </IconTip>
                  {!disabled && (f.file_mime_type === "text/html" || f.file_mime_type === "text/markdown") && (
                    <IconTip label="Edit">
                      <button
                        type="button"
                        onClick={() => onEdit(f)}
                        aria-label={`Edit ${f.file_name}`}
                        className="shrink-0 p-2 rounded-md cursor-pointer border-none bg-transparent text-[#007BFF] hover:bg-[#E5F1FF] transition-colors"
                      >
                        <Pencil size={12} />
                      </button>
                    </IconTip>
                  )}
                  {!disabled && (
                    <IconTip label="Remove">
                      <button
                        type="button"
                        onClick={() => onRemove(f.id)}
                        aria-label={`Remove ${f.file_name}`}
                        className="shrink-0 p-2 rounded-md cursor-pointer border-none bg-transparent text-[#C0392B] hover:bg-[#FDE8E6] transition-colors"
                      >
                        <Trash2 size={12} />
                      </button>
                    </IconTip>
                  )}
                </div>
                {/* Task 199 — paired MD build spec, nested under its source HTML mockup so the
                  1:1 relationship reads visually, not just in the data model. */}
                {status === "generating" && (
                  <div className="ml-6 flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-dashed border-[#D9CFFB] bg-[#FAF8FF]">
                    <Loader2 size={11} className="text-[#7C3AED] animate-spin motion-reduce:animate-none shrink-0" />
                    <span className="text-[11px] text-[#5F6A88]">Generating build spec…</span>
                  </div>
                )}
                {status === "error" && (
                  <div className="ml-6 flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-dashed border-[#F5C6C0] bg-[#FDE8E6]/40">
                    <AlertTriangle size={11} className="text-[#C0392B] shrink-0" />
                    <span className="text-[11px] text-[#C0392B] flex-1">Build spec generation failed.</span>
                    {!disabled && (
                      <button
                        type="button"
                        onClick={() => onRegenerateSpec(f)}
                        className="shrink-0 text-[11px] font-medium text-[#007BFF] hover:underline cursor-pointer bg-transparent border-none p-0"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                )}
                {status === "ready" && spec && (
                  <div className={cn("ml-6 flex items-center gap-2 px-2.5 py-2 rounded-lg", "bg-[#FAF8FF]")}>
                    <div className="w-6 h-6 rounded-md bg-[#EFE9FF] flex items-center justify-center shrink-0">
                      <Sparkles size={11} className="text-[#7C3AED]" />
                    </div>
                    <div className={cn("text-[11.5px] font-medium truncate flex-1", textPrimary)}>{spec.file_name}</div>
                    <IconTip label="View">
                      <button
                        type="button"
                        onClick={() => onView(spec.id)}
                        disabled={viewingId === spec.id}
                        aria-label={`View ${spec.file_name}`}
                        className="shrink-0 p-2 rounded-md cursor-pointer border-none bg-transparent text-[#007BFF] hover:bg-[#E5F1FF] transition-colors disabled:opacity-50"
                      >
                        <Eye size={12} />
                      </button>
                    </IconTip>
                    {!disabled && (
                      <IconTip label="Edit">
                        <button
                          type="button"
                          onClick={() => onEdit(spec)}
                          aria-label={`Edit ${spec.file_name}`}
                          className="shrink-0 p-2 rounded-md cursor-pointer border-none bg-transparent text-[#007BFF] hover:bg-[#E5F1FF] transition-colors"
                        >
                          <Pencil size={12} />
                        </button>
                      </IconTip>
                    )}
                    {!disabled && (
                      <IconTip label="Regenerate">
                        <button
                          type="button"
                          onClick={() => onRegenerateSpec(f)}
                          aria-label={`Regenerate build spec for ${f.file_name}`}
                          className="shrink-0 p-2 rounded-md cursor-pointer border-none bg-transparent text-[#7C3AED] hover:bg-[#EFE9FF] transition-colors"
                        >
                          <RefreshCw size={12} />
                        </button>
                      </IconTip>
                    )}
                    {!disabled && (
                      <IconTip label="Remove">
                        <button
                          type="button"
                          onClick={() => onRemove(spec.id)}
                          aria-label={`Remove ${spec.file_name}`}
                          className="shrink-0 p-2 rounded-md cursor-pointer border-none bg-transparent text-[#C0392B] hover:bg-[#FDE8E6] transition-colors"
                        >
                          <Trash2 size={12} />
                        </button>
                      </IconTip>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Split-view editor/preview modal for text/html mockups — the editor pane is
// CodeMirror (dynamic-imported, ssr:false); the preview pane renders the editor's
// current in-memory value via srcDoc, debounced, no signed-URL fetch needed.
function HtmlEditorModal({
  file, initialHtml, loadError, customerId, onClose, onSaved,
}: {
  file: AssetRow; initialHtml: string | null; loadError: string | null; customerId: string;
  onClose: () => void; onSaved: (assetId: string, newSize: number) => void;
}) {
  const loaded = initialHtml !== null;
  const isMarkdown = file.file_mime_type === "text/markdown";
  const [value, setValue] = useState(initialHtml ?? "");
  const [previewValue, setPreviewValue] = useState(initialHtml ?? "");
  // Bumped every time previewValue changes and used as the iframe's `key` below — forces React
  // to fully unmount/recreate the <iframe> DOM node (a fresh sandboxed browsing context) on every
  // update instead of updating `srcdoc` on an existing element. Needed because sandboxed srcdoc
  // iframes were observed to render correctly only on their first creation in a tab session and
  // silently fail to re-initialize their content on later re-renders of the same node.
  const [previewRevision, setPreviewRevision] = useState(0);
  const [previewSize, setPreviewSize] = useState<PreviewSizeKey>("full");
  const [showCode, setShowCode] = useState(true);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const seededRef = useRef(false);
  const previewDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Scale-to-fit: measures the actual preview pane size so the iframe can be rendered at its
  // real design width (e.g. 1280px for Desktop) and visually scaled down to fit the pane —
  // "zoomed out", no horizontal scrollbar — rather than either clipping at 1:1 or forcing the
  // page into a narrower responsive layout it wasn't designed to collapse into at pane width.
  const previewPaneRef = useRef<HTMLDivElement>(null);
  const [paneSize, setPaneSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = previewPaneRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setPaneSize({ width: rect.width, height: rect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const previewVirtualWidth = PREVIEW_SIZES.find((s) => s.key === previewSize)?.width ?? 1280;
  const previewScale = paneSize.width > 0 ? Math.min(1, paneSize.width / previewVirtualWidth) : 1;
  const previewVirtualHeight = paneSize.height > 0 && previewScale > 0 ? paneSize.height / previewScale : paneSize.height;
  const previewVisualWidth = previewVirtualWidth * previewScale;
  const previewLeftOffset = Math.max(0, (paneSize.width - previewVisualWidth) / 2);
  // Markdown has no visual rendering of its own — convert to a styled HTML document for the
  // live preview, same treatment the read-only MarkdownFilePreview viewer already gets.
  const previewDocument = isMarkdown ? markdownToHtmlDocument(previewValue) : previewValue;

  useEffect(() => {
    if (initialHtml !== null && !seededRef.current) {
      seededRef.current = true;
      setValue(initialHtml);
      setPreviewValue(initialHtml);
      setPreviewRevision((r) => r + 1);
    }
  }, [initialHtml]);

  useEffect(() => {
    if (previewDebounceRef.current) clearTimeout(previewDebounceRef.current);
    previewDebounceRef.current = setTimeout(() => {
      setPreviewValue(value);
      setPreviewRevision((r) => r + 1);
    }, 300);
    return () => { if (previewDebounceRef.current) clearTimeout(previewDebounceRef.current); };
  }, [value]);

  const textPrimary = "text-[#0B1533]";
  const textMuted = "text-[#5F6A88]";
  const cardCls = "bg-white border border-[#E2E7F2] rounded-xl";

  const handleSave = async () => {
    setSaveStatus("saving");
    setSaveError(null);
    try {
      const res = await fetch(`/api/customers/${customerId}/assets/${file.id}/content`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ html: value }),
      });
      if (!res.ok) throw new Error();
      const updated: AssetRow = await res.json();
      setSaveStatus("saved");
      setSavedAt(new Date());
      onSaved(file.id, updated.file_size ?? new TextEncoder().encode(value).length);
    } catch {
      setSaveStatus("error");
      setSaveError("Failed to save changes");
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15, ease: "easeOut" }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#071133]/60 p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={{ duration: 0.18, ease: "easeOut" }}
        className={cn(cardCls, "w-[96vw] h-[94vh] shadow-xl overflow-hidden flex flex-col")}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={cn("relative flex items-center justify-between gap-3 px-5 py-3 border-b shrink-0", "border-[#EDF0F7]")}>
          <div className="flex items-center gap-2 min-w-0">
            <Pencil size={14} className="text-[#007BFF] shrink-0" />
            <h2 className={cn("text-[13.5px] font-semibold truncate", textPrimary)}>{file.file_name}</h2>
          </div>
          {/* Same pill-toggle design as FileViewerModal's viewport switch (which itself mirrors
              the Projects list's Grid/List view switch) — icon-only, navy-fill active state,
              absolutely centered in the header instead of its own toolbar row above the
              preview pane. The code-editor toggle sits in its own matching pill immediately
              before it, same button styling, active (editor shown) = same navy fill. */}
          <div className="absolute left-1/2 -translate-x-1/2 flex items-center gap-2">
            <div className="flex items-center border border-[#E2E7F2] rounded-full p-1 bg-white">
              <IconTip label={showCode ? "Hide code" : "Show code"} side="bottom">
                <button
                  type="button"
                  onClick={() => setShowCode((v) => !v)}
                  aria-label={showCode ? "Hide code editor" : "Show code editor"}
                  aria-pressed={showCode}
                  className={cn(
                    "p-1.5 rounded-full transition-colors cursor-pointer border-none",
                    showCode ? "bg-[#071133] text-white" : "text-[#5F6A88] hover:text-[#0B1533] bg-transparent"
                  )}
                >
                  <Code2 size={15} />
                </button>
              </IconTip>
            </div>
            <div className="flex items-center gap-0.5 border border-[#E2E7F2] rounded-full p-1 bg-white">
              {PREVIEW_SIZES.map((s) => {
                const Icon = s.icon;
                const active = previewSize === s.key;
                return (
                  <IconTip key={s.key} label={s.label}>
                    <button
                      type="button"
                      onClick={() => setPreviewSize(s.key)}
                      aria-label={s.label}
                      className={cn(
                        "p-1.5 rounded-full transition-colors cursor-pointer border-none",
                        active ? "bg-[#071133] text-white" : "text-[#5F6A88] hover:text-[#0B1533] bg-transparent"
                      )}
                    >
                      <Icon size={15} />
                    </button>
                  </IconTip>
                );
              })}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <SaveIndicator status={saveStatus} lastSavedAt={savedAt} error={saveError} />
            {/* CTA button per _final_design/guide/central-hub-design-system.md §4 Buttons —
                pill radius, orange fill, #471F02 text, hover orange-600 + white text. Same
                classes as the "+ Add client"/"+ New Project" CTAs elsewhere in v2. */}
            <button
              type="button"
              onClick={handleSave}
              disabled={!loaded || saveStatus === "saving"}
              className="inline-flex items-center gap-2 px-[15px] py-2 rounded-full text-[12px] font-semibold transition-colors cursor-pointer bg-[#FB914E] text-[#471F02] hover:bg-[#E2762F] hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              Save
            </button>
            <IconTip label="Close" side="bottom">
              <button
                type="button"
                onClick={onClose}
                aria-label="Close editor"
                className={cn("p-2 rounded-md cursor-pointer border-none bg-transparent hover:bg-[#5F6A88]/10 transition-colors", textMuted)}
              >
                <X size={18} />
              </button>
            </IconTip>
          </div>
        </div>
        {/* flex (not grid) for the split — grid's default 1fr columns can grow past 50% to
            fit a long unwrapped code line's min-content width; flex-1 + min-w-0 on both
            panes guarantees an even, content-independent split, same flex-1/min-h-0 idiom
            already used for the outer scroll area above. When showCode is false the editor
            pane is unmounted entirely rather than hidden, so the preview pane's flex-1
            naturally claims the full row width as the only child. */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          {showCode && (
            <div className={cn("flex-1 min-w-0 min-h-0 overflow-auto border-b lg:border-b-0 lg:border-r", "border-[#E2E7F2]")}>
              {!loaded && !loadError && (
                <div className="h-full flex items-center justify-center"><span className={cn("text-[12.5px]", textMuted)}>Loading…</span></div>
              )}
              {loadError && (
                <div className="h-full flex items-center justify-center px-6 text-center"><span className="text-[12.5px] text-[#C0392B]">{loadError}</span></div>
              )}
              {loaded && (
                <CodeMirror
                  value={value}
                  height="100%"
                  theme={githubLight}
                  extensions={[isMarkdown ? markdownLang() : htmlLang()]}
                  onChange={(v: string) => setValue(v)}
                />
              )}
            </div>
          )}
          <div ref={previewPaneRef} className={cn("flex-1 min-w-0 min-h-0 overflow-hidden relative", "bg-[#EDF0F7]")}>
            {loaded && paneSize.width > 0 && (
              <iframe
                key={previewRevision}
                srcDoc={previewDocument}
                sandbox=""
                title="Live preview"
                className="block border-0 bg-white absolute top-0"
                style={{
                  left: previewLeftOffset,
                  width: previewVirtualWidth,
                  height: previewVirtualHeight,
                  transform: `scale(${previewScale})`,
                  transformOrigin: "top left",
                }}
              />
            )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

// Phase 1's animated closing transition, shown between clicking "Complete Phase 1 & notify
// PM" and the real request resolving. Declarative stagger via framer-motion — no internal
// timer to race against the fetch; each item plays once and holds its final (checked) state,
// and the "Finishing up…" line simply stays visible for as long as the parent keeps this
// component mounted (i.e. until the real request settles), never looping or disappearing.
function PhaseCompletionTransition() {
  const textPrimary = "text-[#0B1533]";
  const textMuted = "text-[#5F6A88]";
  const cardCls = "bg-white border border-[#E2E7F2] rounded-xl";
  const finishingDelay = PHASE1_COMPLETION_CRITERIA.length * PHASE1_TRANSITION_STAGGER + 0.35;

  return (
    <div className={cn(cardCls, "max-w-lg mx-auto p-8 mt-8")}>
      <div className="text-center mb-6">
        <motion.div
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.35 }}
          className="w-14 h-14 rounded-full bg-[#E5F1FF] flex items-center justify-center mx-auto mb-4"
        >
          <Sparkles size={24} className="text-[#007BFF]" />
        </motion.div>
        <div className={cn("text-lg font-bold mb-1 font-heading", textPrimary)}>Wrapping up Phase 1…</div>
        <p className={cn("text-[13px]", textMuted)}>Preparing the project view and handing over to the PM.</p>
      </div>
      <div className="flex flex-col gap-2.5">
        {PHASE1_COMPLETION_CRITERIA.map((item, i) => (
          <motion.div
            key={item.label}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * PHASE1_TRANSITION_STAGGER, duration: 0.3 }}
            className={cn("flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg border", "border-[#EDF0F7] bg-[#F4F6FB]/50")}
          >
            <motion.div
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ delay: i * PHASE1_TRANSITION_STAGGER + 0.15, duration: 0.25 }}
              className="shrink-0 mt-0.5"
            >
              <CheckCircle2 size={16} className="text-[#177E48]" />
            </motion.div>
            <div>
              <div className={cn("text-[13px] font-medium", textPrimary)}>{item.label}</div>
              <div className={cn("text-[11.5px]", textMuted)}>{item.detail}</div>
            </div>
          </motion.div>
        ))}
      </div>
      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: finishingDelay, duration: 0.4 }}
        className={cn("text-center text-[12px] mt-5", textMuted)}
      >
        Finishing up…
      </motion.p>
    </div>
  );
}
