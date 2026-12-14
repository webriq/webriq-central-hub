"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDown, Loader2, Lock, RotateCcw } from "lucide-react";
import { GRID_ROLES, LOCKED_RULES, PERMISSIONS, validateCell, type PermissionDef, type RlsArea, type Scope } from "@/lib/permissions/catalog";
import { cn } from "@/lib/utils";
import { DATE_TIME_FULL, LocalDateTime } from "@/components/local-date-time";

// Task 508 — Settings › Role permissions. One select per (action, role), limited to the scopes
// validateCell() accepts (phase 1: narrow-only). Each change PATCHes one cell; the page refresh
// reloads the recent-changes list.

export type GridCell = { scope: Scope; statuses: string[] | null };
export type GridValues = Record<string, Record<string, GridCell>>; // action → role → cell
export type HistoryEntry = { id: string; role: string; action: string; oldScope: string | null; newScope: string | null; by: string; at: string };

const ROLE_LABEL: Record<string, string> = { pm: "PM", developer: "Developer", marketing: "Marketing", hr: "HR" };
const DEFS: readonly PermissionDef[] = PERMISSIONS;
const AREAS = [...new Set(DEFS.map((d) => d.area))];

function scopeLabel(def: PermissionDef, scope: Scope): string {
  if (scope === "all") return "All";
  if (scope === "own") return `Own (${def.own ?? "their own"})`;
  if (scope === "member") return "Member projects";
  return "None";
}

function defaultCell(def: PermissionDef, role: string): GridCell {
  return { scope: def.defaults[role as keyof PermissionDef["defaults"]], statuses: def.params ? [...def.params.statuses] : null };
}

const sameCell = (a: GridCell, b: GridCell) =>
  a.scope === b.scope && JSON.stringify([...(a.statuses ?? [])].sort()) === JSON.stringify([...(b.statuses ?? [])].sort());

export function RolePermissions({ initial, history, migrated, missingText, rlsConverted }: {
  initial: GridValues; history: HistoryEntry[]; migrated: boolean; missingText: string; rlsConverted: Record<RlsArea, boolean>;
}) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState<string | null>(null); // `${action}:${role}` or `${action}:reset`
  const [errors, setErrors] = useState<Record<string, string>>({}); // action → message

  const cellOf = (def: PermissionDef, role: string) => values[def.key]?.[role] ?? defaultCell(def, role);

  async function save(def: PermissionDef, role: string, next: GridCell): Promise<boolean> {
    const res = await fetch("/api/v2/settings/role-permissions", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role, action: def.key, scope: next.scope, params: def.params ? { statuses: next.statuses ?? [] } : null }),
    }).catch(() => null);
    if (!res?.ok) {
      const msg = res ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : null;
      setErrors((e) => ({ ...e, [def.key]: msg ?? "Couldn't save. Check your connection and try again." }));
      return false;
    }
    setValues((v) => ({ ...v, [def.key]: { ...v[def.key], [role]: next } }));
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== def.key)));
    return true;
  }

  async function change(def: PermissionDef, role: string, next: GridCell) {
    setSaving(`${def.key}:${role}`);
    const ok = await save(def, role, next);
    setSaving(null);
    if (ok) {
      toast.success(`${def.label}: ${ROLE_LABEL[role]} updated`);
      router.refresh();
    }
  }

  async function reset(def: PermissionDef) {
    setSaving(`${def.key}:reset`);
    let ok = true;
    for (const role of GRID_ROLES) {
      if (!sameCell(cellOf(def, role), defaultCell(def, role))) ok = (await save(def, role, defaultCell(def, role))) && ok;
    }
    setSaving(null);
    if (ok) {
      toast.success(`${def.label}: reset to default`);
      router.refresh();
    }
  }

  return (
    <section aria-labelledby="role-permissions-heading" className="space-y-4 rounded-xl border border-[#E2E7F2] bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <header>
        <h2 id="role-permissions-heading" className="text-[15px] font-semibold text-[#0B1533]">Role permissions</h2>
        <p className="mt-1 text-[13px] text-[#5F6A88]">
          What each role can do. Admin and Super Admin always have full access. A setting can narrow a role&apos;s default; the Projects, Customers, Desk, Tasks
          and Time logs actions can also be widened once their RLS migration (201 projects, 203 customers, 211 desk, 214 tasks and time logs, 216 tickets) is applied. Programme actions can be narrowed, not widened. Adding deliverables applies to Hub pages and the API only; the other programme actions are also enforced in the database once migration 251 is applied (until then the database still allows the old roles). Changes apply on each user&apos;s next page load.
        </p>
      </header>

      {!migrated && (
        <p role="alert" className="rounded-lg border border-[#FFE3A3] bg-[#FFF3D6] px-4 py-3 text-[13px] text-[#8A5A00]">{missingText}</p>
      )}

      {AREAS.map((area) => (
        <details key={area} open={area === "Tasks"} className="group rounded-lg border border-[#E2E7F2]">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-4 py-2.5 text-[13px] font-semibold text-[#0B1533] transition-colors hover:bg-[#F6F8FC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B5BDB]">
            <ChevronDown size={14} aria-hidden className="-rotate-90 transition-transform group-open:rotate-0" />
            {area}
          </summary>
          <div className="relative overflow-x-auto border-t border-[#E2E7F2]">
            <table className="w-full text-left text-[12px]">
              <thead className="bg-[#F6F8FC] text-[11px] uppercase tracking-wide text-[#5F6A88]">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Action</th>
                  {GRID_ROLES.map((r) => <th key={r} scope="col" className="px-3 py-2 font-medium">{ROLE_LABEL[r]}</th>)}
                  <th scope="col" className="w-10 px-2 py-2"><span className="sr-only">Reset</span></th>
                </tr>
              </thead>
              <tbody>
                {DEFS.filter((d) => d.area === area).map((def) => {
                  const changed = GRID_ROLES.some((r) => !sameCell(cellOf(def, r), defaultCell(def, r)));
                  return (
                    <tr key={def.key} className="border-t border-[#EEF1F7] align-top">
                      <th scope="row" className="px-4 py-2.5 font-normal text-[#3A4565]">
                        {def.label}
                        {errors[def.key] && <p role="alert" className="mt-1 text-[11px] text-[#C92A2A]">{errors[def.key]}</p>}
                      </th>
                      {GRID_ROLES.map((role) => (
                        <td key={role} className="px-3 py-2">
                          <Cell def={def} role={role} rlsConverted={rlsConverted} cell={cellOf(def, role)} busy={saving !== null && saving.startsWith(def.key + ":")}
                            spinning={saving === `${def.key}:${role}`} disabled={!migrated} onChange={(next) => change(def, role, next)} />
                        </td>
                      ))}
                      <td className="px-2 py-2">
                        {changed && (
                          <button type="button" aria-label={`Reset "${def.label}" to default`} title="Reset to default"
                            disabled={saving !== null || !migrated} onClick={() => reset(def)}
                            className="rounded-md p-1.5 text-[#5F6A88] transition-colors hover:bg-[#EEF1F7] hover:text-[#0B1533] focus-visible:outline-2 focus-visible:outline-[#3B5BDB] disabled:opacity-50">
                            {saving === `${def.key}:reset` ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <RotateCcw size={14} aria-hidden />}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      ))}

      <div>
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-[#0B1533]"><Lock size={13} aria-hidden /> Not configurable</h3>
        <ul className="mt-2 space-y-1 text-[12px] text-[#3A4565]">
          {LOCKED_RULES.map((r) => <li key={r.label}>{r.label} <span className="text-[#5F6A88]">({r.why})</span></li>)}
        </ul>
      </div>

      <div>
        <h3 className="text-[13px] font-semibold text-[#0B1533]">Recent changes</h3>
        {history.length === 0 ? (
          <p className="mt-2 text-[12px] text-[#5F6A88]">No changes yet. Every change made here is listed with who made it.</p>
        ) : (
          <ul className="mt-2 divide-y divide-[#EEF1F7] text-[12px] text-[#3A4565]">
            {history.map((h) => {
              const def = DEFS.find((d) => d.key === h.action);
              const label = (s: string | null) => (s && def ? scopeLabel(def, s as Scope) : s ?? "removed");
              return (
                <li key={h.id} className="py-1.5">
                  <span className="font-medium">{def?.label ?? h.action}</span> · {ROLE_LABEL[h.role] ?? h.role}:{" "}
                  {h.oldScope === h.newScope ? "statuses changed" : `${label(h.oldScope)} → ${label(h.newScope)}`}
                  <span className="text-[#5F6A88]"> · {h.by} · <LocalDateTime iso={h.at} options={DATE_TIME_FULL} /></span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

function Cell({ def, role, rlsConverted, cell, busy, spinning, disabled, onChange }: {
  def: PermissionDef; role: string; rlsConverted: Record<RlsArea, boolean>; cell: GridCell; busy: boolean; spinning: boolean; disabled: boolean; onChange: (next: GridCell) => void;
}) {
  // Only the scopes the API accepts for this role (narrow-only unless the key has a ceiling, see validateCell).
  const options = def.scopes.filter((s) => validateCell(def.key, role, s, null, rlsConverted) === null);
  if (options.length <= 1) return <span className="text-[#5F6A88]">{scopeLabel(def, cell.scope)}</span>;

  const choices = def.params?.statuses ?? [];
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
      <select aria-label={`${def.label} for ${ROLE_LABEL[role]}`} value={cell.scope} disabled={busy || disabled}
        onChange={(e) => onChange({ ...cell, scope: e.target.value as Scope })}
        className="w-full rounded-md border border-[#D5DBE8] bg-white px-2 py-1 text-[12px] text-[#0B1533] transition-colors hover:border-[#B8C1D6] focus-visible:outline-2 focus-visible:outline-[#3B5BDB] disabled:opacity-60">
        {options.map((s) => <option key={s} value={s}>{scopeLabel(def, s)}</option>)}
      </select>
      {spinning && <Loader2 size={13} className="shrink-0 animate-spin text-[#5F6A88]" aria-label="Saving" />}
      </div>
      {choices.length > 0 && cell.scope !== "none" && (
        <fieldset className="space-y-0.5" disabled={busy || disabled}>
          <legend className="sr-only">Statuses allowed</legend>
          {choices.map((st) => {
            const on = cell.statuses?.includes(st) ?? false;
            return (
              <label key={st} className={cn("flex items-center gap-1.5 text-[11px]", on ? "text-[#0B1533]" : "text-[#5F6A88]")}>
                <input type="checkbox" checked={on} className="accent-[#3B5BDB]"
                  onChange={() => onChange({ ...cell, statuses: on ? (cell.statuses ?? []).filter((x) => x !== st) : [...(cell.statuses ?? []), st] })} />
                {st.replace(/_/g, " ")}
              </label>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}
