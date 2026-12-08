"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, ChevronRight, Lightbulb, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { SectionCard } from "@/app/(hub)/dashboard/_components/dashboard-shared";
import { PERFORMANCE_RULES_HREF } from "../../_components/performance-nav";
import {
  DEFINITION, OWN_SUBMISSION, STATUS_PILL, STATUS_WORD, TRIAL_GROUP_NOTE, TRIAL_KEY, TRIAL_NOTE, benefitText, earlierQuarterKeys, includeTrialGroup, errorsFromResponse, headerFor, rowActions,
  splitRows, validateAdd, validateVerify, wikiHref,
  type AddForm, type EarlierGroup, type FieldErrors, type Improvement, type ImprovementsResponse, type Viewer, type VerifyForm,
} from "../_lib/improvements-view";
import { WikiPageSelect } from "./wiki-page-select";

// Task 530 — the improvements register page. Reads GET /api/performance/improvements (current period) and, for the collapsed "Earlier
// quarters" group, the same endpoint once per earlier 2027 quarter in parallel. Writes: POST (add), PATCH { status: 'live' }, PATCH
// { verify }. The server enforces every rule (RLS + the 227 RPCs); the page hides what the viewer can't do and shows a refusal inline.
// Names are attribution only: nothing here counts or ranks per person.

const INPUT = "rounded-lg border px-3 py-2 text-[13px] text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-[#007BFF]";
const PRIMARY = "inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-[#007BFF] px-3.5 text-[13px] font-semibold text-white transition-colors hover:bg-[#0063D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#007BFF] disabled:opacity-60 md:min-h-9";
const SUBMIT = "inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-[13px] font-semibold text-white transition-colors hover:bg-slate-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#007BFF] disabled:opacity-60 md:min-h-9";
const SECONDARY = "inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:opacity-60 md:min-h-8";

async function readJson(res: Response): Promise<unknown> {
  return res.json().catch(() => null);
}

type Loaded = { ok: true; data: ImprovementsResponse; current: Improvement[]; earlier: EarlierGroup[] } | { ok: false; error: string };

/** The current period's list plus, in parallel, each earlier 2027 quarter's verified entries (a failed earlier quarter is skipped). */
async function fetchImprovements(): Promise<Loaded> {
  try {
    const res = await fetch("/api/performance/improvements", { cache: "no-store" });
    const body = await readJson(res);
    if (!res.ok) return { ok: false, error: errorsFromResponse(res.status, body).form ?? "Couldn't load improvements." };
    const data = body as ImprovementsResponse;
    const prior = await Promise.all(
      [...earlierQuarterKeys(data.quarter), ...(includeTrialGroup(data.quarter) ? [TRIAL_KEY] : [])].map((key) =>
        fetch(`/api/performance/improvements?quarter=${encodeURIComponent(key)}`, { cache: "no-store" })
          .then((r) => (r.ok ? (r.json() as Promise<ImprovementsResponse>) : null))
          .then((r) => ({ key, items: r?.items ?? [] }))
          .catch(() => ({ key, items: [] as Improvement[] })),
      ),
    );
    const split = splitRows(data.items ?? [], prior);
    return { ok: true, data, current: split.current, earlier: split.earlier };
  } catch {
    return { ok: false, error: "Couldn't load improvements. Check your connection and try again." };
  }
}

export function ImprovementsPage({ viewer }: { viewer: Viewer }) {
  const [data, setData] = useState<ImprovementsResponse | null>(null);
  const [earlier, setEarlier] = useState<EarlierGroup[]>([]);
  const [current, setCurrent] = useState<Improvement[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null); // one verify form at a time, shown above the list
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null);

  const apply = useCallback((r: Loaded) => {
    if (r.ok) {
      setData(r.data);
      setCurrent(r.current);
      setEarlier(r.earlier);
      setLoadError(null);
    } else {
      setLoadError(r.error);
    }
    setLoading(false);
  }, []);
  const load = useCallback(() => fetchImprovements().then(apply), [apply]);

  useEffect(() => {
    let alive = true;
    void fetchImprovements().then((r) => { if (alive) apply(r); });
    return () => { alive = false; };
  }, [apply]);

  const header = headerFor(data);

  const markLive = async (item: Improvement) => {
    setBusyId(item.id);
    setRowError(null);
    try {
      const res = await fetch(`/api/performance/improvements/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "live" }) });
      if (!res.ok) {
        setRowError({ id: item.id, text: errorsFromResponse(res.status, await readJson(res)).form ?? "Couldn't mark it live." });
        return;
      }
      toast.success(`“${item.title}” is live`);
      await load();
    } catch {
      setRowError({ id: item.id, text: "Couldn't reach the server. Try again." });
    } finally {
      setBusyId(null);
    }
  };

  const onVerified = async (item: Improvement) => {
    setVerifyingId(null);
    toast.success(`“${item.title}” is verified`);
    await load();
  };

  const actionsFor = (item: Improvement) => (
    <RowActionsCell
      item={item}
      viewer={viewer}
      busy={busyId === item.id}
      verifying={verifyingId === item.id}
      error={rowError?.id === item.id ? rowError.text : null}
      onMarkLive={() => void markLive(item)}
      onVerify={() => { setRowError(null); setVerifyingId(item.id); }}
    />
  );
  const verifying = verifyingId ? current.find((i) => i.id === verifyingId) ?? null : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-heading text-[22px] font-semibold text-slate-900">Improvements</h1>
          <p className="text-[13px] text-slate-500">
            {data?.quarter && !header.trial ? `${data.quarter.replace(/^(\d{4})-Q(\d)$/, "Q$2 $1")} · ` : ""}an improvement counts in the quarter it&apos;s verified ·{" "}
            <Link href={PERFORMANCE_RULES_HREF} className="text-[#0063D6] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">How the score works</Link>
          </p>
        </div>
        <button type="button" className={PRIMARY} onClick={() => setAdding(true)} disabled={adding}>
          <Plus size={14} aria-hidden="true" /> Add improvement
        </button>
      </div>

      <section aria-labelledby="improvements-count" className="rounded-xl border border-slate-200 bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
        <p id="improvements-count" className="text-[15px] text-slate-900">
          {header.trial ? (
            <span className="font-semibold">{header.text}</span>
          ) : (
            <>
              <span className="font-heading text-[28px] font-bold leading-none">{header.count}</span>{" "}
              <span className="font-semibold">of {header.target} verified this quarter</span>
            </>
          )}
        </p>
        <p className="mt-2 text-[13px] text-slate-600">{DEFINITION}</p>
        {header.trial && <p className="mt-2 rounded-lg border border-[#F0D896] bg-[#FFF3D6] px-3 py-2 text-[12px] text-[#8A5A00]">{TRIAL_NOTE}</p>}
      </section>

      {adding && <AddFormPanel onCancel={() => setAdding(false)} onDone={() => { setAdding(false); void load(); }} />}

      {verifying && <VerifyFormPanel key={verifying.id} item={verifying} onCancel={() => setVerifyingId(null)} onDone={() => void onVerified(verifying)} />}

      {loadError ? (
        <p role="alert" className="flex items-center gap-2 rounded-lg border border-[#F5C2BD] bg-[#FDECEA] px-3 py-2 text-[13px] text-[#B42318]">
          <AlertTriangle size={14} aria-hidden="true" /> {loadError}
          <button type="button" onClick={() => void load()} className="ml-auto font-semibold underline-offset-2 hover:underline">Try again</button>
        </p>
      ) : loading && !data ? (
        <div className="flex items-center gap-2 text-[13px] text-slate-500"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading improvements…</div>
      ) : current.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-slate-200 bg-white px-6 py-10 text-center">
          <Lightbulb size={28} className="text-slate-400" aria-hidden="true" />
          <p className="text-[14px] text-slate-700">No improvements yet this quarter.</p>
          {!adding && (
            <button type="button" className={SECONDARY} onClick={() => setAdding(true)}>
              <Plus size={14} aria-hidden="true" /> Add improvement
            </button>
          )}
        </div>
      ) : (
        <ImprovementList title="This quarter" items={current} actionsFor={actionsFor} />
      )}

      {earlier.length > 0 && (
        <details className="group rounded-xl border border-slate-200 bg-white">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-5 py-3 text-[13px] font-semibold text-slate-900 focus-visible:outline-2 focus-visible:outline-[#007BFF]">
            <ChevronRight size={14} className="transition-transform group-open:rotate-90" aria-hidden="true" />
            Earlier quarters <span className="font-normal text-slate-500">· {earlier.filter((g) => !g.trial).reduce((n, g) => n + g.items.length, 0)} verified</span>
          </summary>
          <div className="flex flex-col gap-4 border-t border-slate-100 p-4">
            {earlier.map((g) =>
              g.trial ? (
                <details key={g.key} className="group/trial rounded-xl border border-dashed border-slate-200">
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-[13px] font-semibold text-slate-700 focus-visible:outline-2 focus-visible:outline-[#007BFF]">
                    <ChevronRight size={14} className="transition-transform group-open/trial:rotate-90" aria-hidden="true" />
                    {g.label} <span className="font-normal text-slate-500">· {TRIAL_GROUP_NOTE}</span>
                  </summary>
                  <div className="p-3 pt-0">
                    <ImprovementList title={`${g.label} · ${TRIAL_GROUP_NOTE}`} items={g.items} actionsFor={() => null} />
                  </div>
                </details>
              ) : (
                <ImprovementList key={g.key} title={g.label} items={g.items} actionsFor={() => null} />
              ),
            )}
          </div>
        </details>
      )}
    </div>
  );
}

// ── The list: a table from 560px up, stacked cards below ──

function ImprovementList({ title, items, actionsFor }: { title: string; items: Improvement[]; actionsFor: (i: Improvement) => ReactNode }) {
  return (
    <SectionCard title={title} trailing={<span className="text-[12px] text-slate-500">{items.length} {items.length === 1 ? "entry" : "entries"}</span>} noPad>
      <div className="relative hidden overflow-x-auto min-[560px]:block">
        <table className="w-full min-w-[980px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              <th scope="col" className="px-5 py-2.5">Improvement</th>
              <th scope="col" className="px-3 py-2.5">Status</th>
              <th scope="col" className="px-3 py-2.5">Evidence of use</th>
              <th scope="col" className="px-3 py-2.5">Measured benefit</th>
              <th scope="col" className="px-3 py-2.5">Docs</th>
              <th scope="col" className="px-3 py-2.5">Submitted by</th>
              <th scope="col" className="px-3 py-2.5">Verified by</th>
              <th scope="col" className="px-5 py-2.5"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className="border-b border-slate-100 align-top transition-colors hover:bg-slate-50">
                <td className="px-5 py-2.5"><Title item={i} /></td>
                <td className="px-3 py-2.5"><StatusPill status={i.status} /></td>
                <td className="px-3 py-2.5 text-slate-700">{i.evidence || "—"}</td>
                <td className="px-3 py-2.5 text-slate-700">{benefitText(i) ?? "—"}</td>
                <td className="px-3 py-2.5"><WikiLink item={i} /></td>
                <td className="px-3 py-2.5 text-slate-700">{i.submitted_by_name ?? "—"}</td>
                <td className="px-3 py-2.5 text-slate-700">{i.verified_by_name ?? "—"}</td>
                <td className="px-5 py-2.5">{actionsFor(i)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="divide-y divide-slate-100 min-[560px]:hidden">
        {items.map((i) => (
          <li key={i.id} className="flex flex-col gap-2 px-4 py-3 text-[13px]">
            <div className="flex items-start justify-between gap-2">
              <Title item={i} />
              <StatusPill status={i.status} />
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-slate-500">Evidence</dt><dd className="text-slate-800">{i.evidence || "—"}</dd>
              <dt className="text-slate-500">Benefit</dt><dd className="text-slate-800">{benefitText(i) ?? "—"}</dd>
              <dt className="text-slate-500">Docs</dt><dd><WikiLink item={i} /></dd>
              <dt className="text-slate-500">Submitted by</dt><dd className="text-slate-800">{i.submitted_by_name ?? "—"}</dd>
              <dt className="text-slate-500">Verified by</dt><dd className="text-slate-800">{i.verified_by_name ?? "—"}</dd>
            </dl>
            {actionsFor(i)}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

function Title({ item }: { item: Improvement }) {
  return (
    <span className="min-w-0">
      <span className="font-medium text-slate-900">{item.title}</span>
      {item.is_test && <span className="ml-2 rounded-full border border-slate-200 px-1.5 text-[10px] text-slate-500">Test</span>}
      {item.description && <span className="block text-[12px] text-slate-500">{item.description}</span>}
    </span>
  );
}

function StatusPill({ status }: { status: Improvement["status"] }) {
  return <span className={cn("inline-flex shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold", STATUS_PILL[status])}>{STATUS_WORD[status]}</span>;
}

function WikiLink({ item }: { item: Improvement }) {
  if (!item.wiki_page_id) return <span className="text-slate-500">—</span>;
  return (
    <Link href={wikiHref(item.wiki_page_id)} className="text-[#0063D6] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[#007BFF]">
      {item.wiki_page_title ? `Wiki: ${item.wiki_page_title}` : "Wiki page"}
    </Link>
  );
}

function RowActionsCell({ item, viewer, busy, verifying, error, onMarkLive, onVerify }: {
  item: Improvement; viewer: Viewer; busy: boolean; verifying: boolean; error: string | null; onMarkLive: () => void; onVerify: () => void;
}) {
  const a = rowActions(item, viewer);
  if (!a.markLive && a.verify === "none" && !error) return null;
  return (
    <div className="flex flex-col items-start gap-1">
      {a.markLive && (
        <button type="button" className={SECONDARY} onClick={onMarkLive} disabled={busy}>
          {busy && <Loader2 size={12} className="animate-spin" aria-hidden="true" />} Mark live
        </button>
      )}
      {a.verify === "show" && !verifying && (
        <button type="button" className={SECONDARY} onClick={onVerify}>Verify</button>
      )}
      {a.verify === "own" && <p className="max-w-48 text-[11px] text-slate-500">{OWN_SUBMISSION}</p>}
      {error && <p role="alert" className="max-w-56 text-[11px] text-[#B42318]">{error}</p>}
    </div>
  );
}

// ── Forms ──

function Field({ label, error, required, children, htmlFor }: { label: string; error?: string; required?: boolean; children: ReactNode; htmlFor: string }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={htmlFor} className="text-[12px] font-medium text-slate-700">{label}{required && <span className="text-[#D93A2B]"> *</span>}</label>
      {children}
      {error && <p id={`${htmlFor}-error`} className="text-[12px] text-[#B42318]">{error}</p>}
    </div>
  );
}

function AddFormPanel({ onCancel, onDone }: { onCancel: () => void; onDone: () => void }) {
  const [form, setForm] = useState<AddForm>({ title: "", description: "", wiki_page_id: null, status: "proposed" });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = validateAdd(form);
    setErrors(v);
    setFormError(null);
    if (Object.keys(v).length) return;
    setSaving(true);
    try {
      const res = await fetch("/api/performance/improvements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: form.title.trim(), description: form.description.trim() || null, wiki_page_id: form.wiki_page_id, status: form.status }),
      });
      if (!res.ok) {
        const mapped = errorsFromResponse(res.status, await readJson(res));
        setErrors(mapped.fields);
        setFormError(mapped.form);
        return;
      }
      toast.success("Improvement added");
      onDone();
    } catch {
      setFormError("Couldn't reach the server. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <SectionCard title="Add improvement">
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Field label="Title" htmlFor="imp-title" error={errors.title} required>
          <input id="imp-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={200} aria-invalid={errors.title ? true : undefined} aria-describedby={errors.title ? "imp-title-error" : undefined} className={cn(INPUT, errors.title ? "border-[#D93A2B]" : "border-slate-200")} />
        </Field>
        <Field label="Description" htmlFor="imp-description" error={errors.description}>
          <textarea id="imp-description" rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What changed, and what should it improve?" className={cn(INPUT, errors.description ? "border-[#D93A2B]" : "border-slate-200")} />
        </Field>
        <WikiPageSelect value={form.wiki_page_id} onChange={(id) => setForm({ ...form, wiki_page_id: id })} error={errors.wiki_page_id} />
        <fieldset className="flex flex-col gap-1">
          <legend className="text-[12px] font-medium text-slate-700">Status</legend>
          <div className="flex flex-wrap gap-4 text-[13px] text-slate-800">
            {(["proposed", "live"] as const).map((s) => (
              <label key={s} className="inline-flex min-h-11 items-center gap-2 md:min-h-0">
                <input type="radio" name="imp-status" value={s} checked={form.status === s} onChange={() => setForm({ ...form, status: s })} />
                {s === "proposed" ? "Proposed: not in use yet" : "Live: already in use"}
              </label>
            ))}
          </div>
          {errors.status && <p className="text-[12px] text-[#B42318]">{errors.status}</p>}
        </fieldset>
        {formError && <p role="alert" className="text-[12px] text-[#B42318]">{formError}</p>}
        <div className="flex gap-2">
          <button type="submit" className={SUBMIT} disabled={saving}>{saving && <Loader2 size={12} className="animate-spin" aria-hidden="true" />} Save improvement</button>
          <button type="button" className={SECONDARY} onClick={onCancel} disabled={saving}>Cancel</button>
        </div>
      </form>
    </SectionCard>
  );
}

function VerifyFormPanel({ item, onCancel, onDone }: { item: Improvement; onCancel: () => void; onDone: () => void }) {
  const [form, setForm] = useState<VerifyForm>({ evidence: "", metric_before: "", metric_after: "", wiki_page_id: item.wiki_page_id });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const p = `verify-${item.id}`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = validateVerify(form);
    setErrors(v);
    setFormError(null);
    if (Object.keys(v).length) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/performance/improvements/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verify: { evidence: form.evidence.trim(), metric_before: form.metric_before.trim(), metric_after: form.metric_after.trim(), wiki_page_id: form.wiki_page_id } }),
      });
      if (!res.ok) {
        const mapped = errorsFromResponse(res.status, await readJson(res));
        setErrors(mapped.fields);
        setFormError(mapped.form);
        return;
      }
      onDone();
    } catch {
      setFormError("Couldn't reach the server. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const text = (key: "evidence" | "metric_before" | "metric_after", label: string, placeholder: string) => (
    <Field label={label} htmlFor={`${p}-${key}`} error={errors[key]} required>
      <input id={`${p}-${key}`} autoFocus={key === "evidence"} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} placeholder={placeholder} aria-invalid={errors[key] ? true : undefined} aria-describedby={errors[key] ? `${p}-${key}-error` : undefined} className={cn(INPUT, errors[key] ? "border-[#D93A2B]" : "border-slate-200")} />
    </Field>
  );

  return (
    <SectionCard title={`Verify “${item.title}”`}>
    <form onSubmit={submit} noValidate aria-label={`Verify ${item.title}`} className="flex flex-col gap-3">
      <p className="text-[12px] text-slate-600">Verify only what you checked yourself. A verified improvement can&apos;t be changed.</p>
      {text("evidence", "Evidence of use", "Where it's used, e.g. used on 6 launches")}
      <div className="grid gap-3 min-[560px]:grid-cols-2">
        {text("metric_before", "Metric before", "e.g. 8 go-live defects per launch")}
        {text("metric_after", "Metric after", "e.g. 3 go-live defects per launch")}
      </div>
      <WikiPageSelect value={form.wiki_page_id} valueTitle={item.wiki_page_id === form.wiki_page_id ? item.wiki_page_title : null} onChange={(id) => setForm({ ...form, wiki_page_id: id })} error={errors.wiki_page_id} required />
      {formError && <p role="alert" className="text-[12px] text-[#B42318]">{formError}</p>}
      <div className="flex gap-2">
        <button type="submit" className={SUBMIT} disabled={saving}>{saving && <Loader2 size={12} className="animate-spin" aria-hidden="true" />} Verify improvement</button>
        <button type="button" className={SECONDARY} onClick={onCancel} disabled={saving}>Cancel</button>
      </div>
    </form>
    </SectionCard>
  );
}
