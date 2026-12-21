"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Check, LifeBuoy, Loader2, Pencil, Tag, Trash2, UserPlus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { tagNameError } from "@/lib/helpdesk/tags";
import type { HelpdeskUserStatus, HelpdeskUserView } from "@/lib/helpdesk/client-users";

// Task 666 (R1/R4) — customer page › Helpdesk users: who can sign in to WebriQ Helpdesk for this customer (invite, resend,
// remove/restore) and the customer's Helpdesk tags (rename/delete). Shown only with helpdesk.manage_client_users; the
// routes check it again. Fixed light, like the rest of this page.

type TagRow = { id: string; name: string; uses: number };

const STATUS_PILL: Record<HelpdeskUserStatus, { label: string; cls: string }> = {
  active: { label: "Active", cls: "bg-green-50 text-green-700" },
  invited: { label: "Invited", cls: "bg-amber-50 text-amber-700" },
  removed: { label: "Removed", cls: "bg-slate-100 text-slate-500" },
};

const sectionCls = "bg-white border border-slate-200 rounded-xl p-5 shadow-sm mb-4";
const titleCls = "text-[10px] font-bold text-slate-400 tracking-wider uppercase";
const inputCls = "w-full text-sm py-2 px-3 border border-slate-200 rounded-lg text-slate-900 bg-white outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/15";
const ghostBtn = "inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 cursor-pointer disabled:opacity-50 disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40";

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";

async function readError(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? fallback;
}

export default function HelpdeskUsersTab({ customerId }: { customerId: string }) {
  const base = `/api/customers/${encodeURIComponent(customerId)}`;
  const [users, setUsers] = useState<HelpdeskUserView[] | null>(null);
  const [tags, setTags] = useState<TagRow[] | null>(null);
  const [notApplied, setNotApplied] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    const [u, t] = await Promise.all([fetch(`${base}/helpdesk-users`), fetch(`${base}/helpdesk-tags`)]);
    if (!u.ok || !t.ok) {
      setLoadError(await readError(u.ok ? t : u, "Couldn't load Helpdesk users."));
      setUsers([]);
      setTags([]);
      return;
    }
    const [ub, tb] = await Promise.all([u.json(), t.json()]);
    setNotApplied(ub.notApplied === true || tb.notApplied === true);
    setUsers(ub.users ?? []);
    setTags(tb.tags ?? []);
  }, [base]);

  useEffect(() => { load(); }, [load]);

  if (users === null || tags === null) {
    return (
      <div className={cn(sectionCls, "flex items-center gap-2 text-sm text-slate-400")} role="status">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading Helpdesk users…
      </div>
    );
  }

  if (notApplied) {
    return (
      <div className={cn(sectionCls, "text-sm text-slate-500")}>
        <div className={cn(titleCls, "mb-2")}>WebriQ Helpdesk</div>
        The Helpdesk isn&apos;t switched on yet (migration 259 is not applied). Client users can be added once it is.
      </div>
    );
  }

  return (
    <>
      <UsersPanel base={base} users={users} reload={load} loadError={loadError} />
      <TagsPanel base={base} tags={tags} reload={load} />
    </>
  );
}

function UsersPanel({ base, users, reload, loadError }: { base: string; users: HelpdeskUserView[]; reload: () => Promise<void>; loadError: string | null }) {
  const [adding, setAdding] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  async function addUser(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    if (!fullName.trim() || !email.trim()) { setFormError("Enter a full name and an email."); return; }
    setSaving(true);
    const res = await fetch(`${base}/helpdesk-users`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fullName, email }),
    });
    if (!res.ok) {
      setSaving(false);
      setFormError(await readError(res, "Couldn't add this user."));
      return;
    }
    const body = (await res.json()) as { restored: boolean; inviteError: string | null };
    // Refresh first, then close the form: closing first showed the old (often empty) list for a moment.
    await reload();
    setSaving(false);
    if (body.inviteError) toast.warning(`User added, but ${body.inviteError.charAt(0).toLowerCase()}${body.inviteError.slice(1)}`);
    else toast.success(body.restored ? `Access restored — invite sent to ${email.trim()}` : `Invite sent to ${email.trim()}`);
    setFullName("");
    setEmail("");
    setAdding(false);
  }

  async function act(userId: string, kind: "invite" | "remove" | "restore") {
    setBusyId(userId);
    const res = kind === "invite"
      ? await fetch(`${base}/helpdesk-users/${userId}/invite`, { method: "POST" })
      : await fetch(`${base}/helpdesk-users/${userId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: kind }),
        });
    if (!res.ok) {
      setBusyId(null);
      setConfirmRemoveId(null);
      toast.error(await readError(res, "Something went wrong. Try again."));
      return;
    }
    // Keep the row's spinner until its new status is on screen.
    if (kind !== "invite") await reload();
    setBusyId(null);
    setConfirmRemoveId(null);
    toast.success(kind === "invite" ? "Invite sent" : kind === "remove" ? "Access removed — they've been signed out" : "Access restored");
  }

  return (
    <div className={sectionCls}>
      <div className="mb-1 flex items-center justify-between gap-3">
        <div className={titleCls}>Helpdesk users ({users.filter((u) => u.status !== "removed").length})</div>
        {!adding && (
          <button type="button" onClick={() => { setFormError(null); setAdding(true); }} className={cn(ghostBtn, "border-brand/30 text-brand hover:border-brand/50 hover:text-brand")}>
            <UserPlus className="h-3.5 w-3.5" aria-hidden /> Add user
          </button>
        )}
      </div>
      <p className="mb-4 text-xs text-slate-500">
        People at this customer who sign in to WebriQ Helpdesk to send requests and follow them. Everyone here sees all of
        this customer&apos;s Helpdesk requests.
      </p>

      {adding && (
        <form onSubmit={addUser} className="mb-4 rounded-lg border border-slate-200 bg-slate-50/60 p-3.5" noValidate>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="hd-name" className="mb-1 block text-xs font-semibold text-slate-600">Full name</label>
              <input id="hd-name" value={fullName} onChange={(e) => setFullName(e.target.value)} className={inputCls} placeholder="Chris Underwood" autoComplete="off" />
            </div>
            <div>
              <label htmlFor="hd-email" className="mb-1 block text-xs font-semibold text-slate-600">Email</label>
              <input id="hd-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} placeholder="chris@company.com" autoComplete="off" />
            </div>
          </div>
          {formError && <p role="alert" className="mt-2.5 text-xs font-medium text-red-600">{formError}</p>}
          <div className="mt-3 flex items-center gap-2">
            <button type="submit" disabled={saving} className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-brand px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-brand/90 disabled:cursor-default disabled:opacity-60">
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
              {saving ? "Sending invite…" : "Send invite"}
            </button>
            <button type="button" onClick={() => setAdding(false)} className={ghostBtn}>Cancel</button>
            <span className="text-[11px] text-slate-400">They get an email to set a password.</span>
          </div>
        </form>
      )}

      {loadError && <p role="alert" className="mb-3 text-xs font-medium text-red-600">{loadError}</p>}

      {users.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center">
          <LifeBuoy className="mx-auto h-6 w-6 text-slate-300" aria-hidden />
          <p className="mt-2 text-[13px] text-slate-500">No Helpdesk users yet.</p>
          {!adding && (
            <button type="button" onClick={() => setAdding(true)} className={cn(ghostBtn, "mt-3")}>
              <UserPlus className="h-3.5 w-3.5" aria-hidden /> Add the first user
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-slate-100 text-left text-[11px] font-semibold text-slate-400">
                <th scope="col" className="py-2 pr-3 font-semibold">Name</th>
                <th scope="col" className="py-2 pr-3 font-semibold">Status</th>
                <th scope="col" className="hidden py-2 pr-3 font-semibold md:table-cell">Added</th>
                <th scope="col" className="hidden py-2 pr-3 font-semibold md:table-cell">Last sign-in</th>
                <th scope="col" className="py-2 font-semibold"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const pill = STATUS_PILL[u.status];
                const busy = busyId === u.userId;
                return (
                  <tr key={u.userId} className="border-b border-slate-50 last:border-0">
                    <td className="py-2.5 pr-3">
                      <div className={cn("font-semibold", u.status === "removed" ? "text-slate-400" : "text-slate-800")}>{u.fullName ?? u.email}</div>
                      <div className="text-xs text-slate-500">{u.email}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className={cn("inline-block rounded-full px-2 py-px text-[11px] font-semibold", pill.cls)}>{pill.label}</span>
                    </td>
                    <td className="hidden py-2.5 pr-3 text-xs text-slate-500 md:table-cell">
                      {fmtDate(u.addedAt)}{u.addedByName ? ` · ${u.addedByName}` : ""}
                    </td>
                    <td className="hidden py-2.5 pr-3 text-xs text-slate-500 md:table-cell">{fmtDate(u.lastSignInAt)}</td>
                    <td className="py-2.5 text-right">
                      <div className="flex flex-wrap justify-end gap-1.5">
                        {busy && <Loader2 className="h-4 w-4 animate-spin self-center text-slate-400" aria-label="Working" />}
                        {u.status === "removed" ? (
                          <button type="button" disabled={busy} onClick={() => act(u.userId, "restore")} className={ghostBtn}>Restore access</button>
                        ) : confirmRemoveId === u.userId ? (
                          <>
                            <span className="self-center text-[11px] text-slate-500">Remove and sign them out?</span>
                            <button type="button" disabled={busy} onClick={() => act(u.userId, "remove")} className={cn(ghostBtn, "border-red-200 text-red-600 hover:border-red-300 hover:text-red-700")}>Remove</button>
                            <button type="button" disabled={busy} onClick={() => setConfirmRemoveId(null)} className={ghostBtn}>Cancel</button>
                          </>
                        ) : (
                          <>
                            <button type="button" disabled={busy} onClick={() => act(u.userId, "invite")} className={ghostBtn}>
                              {u.status === "invited" ? "Resend invite" : "Send password link"}
                            </button>
                            <button type="button" disabled={busy} onClick={() => setConfirmRemoveId(u.userId)} className={ghostBtn}>Remove access</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function TagsPanel({ base, tags, reload }: { base: string; tags: TagRow[]; reload: () => Promise<void> }) {
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  async function rename(id: string) {
    const invalid = tagNameError(draft);
    if (invalid) { setError(invalid); return; }
    setBusyId(id);
    const res = await fetch(`${base}/helpdesk-tags/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: draft }) });
    setBusyId(null);
    if (!res.ok) { setError(await readError(res, "Couldn't rename the tag.")); return; }
    setEditId(null);
    toast.success("Tag renamed");
    await reload();
  }

  async function remove(id: string) {
    setBusyId(id);
    const res = await fetch(`${base}/helpdesk-tags/${id}`, { method: "DELETE" });
    setBusyId(null);
    setConfirmDeleteId(null);
    if (!res.ok) { toast.error(await readError(res, "Couldn't delete the tag.")); return; }
    toast.success("Tag deleted");
    await reload();
  }

  return (
    <div className={sectionCls}>
      <div className={cn(titleCls, "mb-1")}>Helpdesk tags ({tags.length})</div>
      <p className="mb-4 text-xs text-slate-500">Tags this customer&apos;s people add to their requests (for example &ldquo;External&rdquo;, &ldquo;Internal&rdquo;). They create them from the Helpdesk; you can rename or delete them here.</p>
      {tags.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-5 text-center text-[13px] text-slate-500">
          <Tag className="mx-auto mb-1.5 h-5 w-5 text-slate-300" aria-hidden />
          No tags yet. They appear here when someone adds one in the Helpdesk.
        </div>
      ) : (
        <ul className="divide-y divide-slate-50">
          {tags.map((t) => {
            const busy = busyId === t.id;
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-2 py-2">
                {editId === t.id ? (
                  <form onSubmit={(e) => { e.preventDefault(); rename(t.id); }} className="flex flex-1 flex-wrap items-center gap-2">
                    <label htmlFor={`tag-${t.id}`} className="sr-only">Tag name</label>
                    <input id={`tag-${t.id}`} value={draft} onChange={(e) => { setDraft(e.target.value); setError(null); }} maxLength={60} className={cn(inputCls, "max-w-60 py-1")} autoFocus />
                    <button type="submit" disabled={busy} aria-label="Save tag name" className={ghostBtn}><Check className="h-3.5 w-3.5" aria-hidden /></button>
                    <button type="button" onClick={() => setEditId(null)} aria-label="Cancel renaming" className={ghostBtn}><X className="h-3.5 w-3.5" aria-hidden /></button>
                    {error && <span role="alert" className="text-xs font-medium text-red-600">{error}</span>}
                  </form>
                ) : (
                  <>
                    <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700">{t.name}</span>
                    <span className="text-xs text-slate-400">{t.uses === 1 ? "1 request" : `${t.uses} requests`}</span>
                    <div className="ml-auto flex gap-1.5">
                      {confirmDeleteId === t.id ? (
                        <>
                          <span className="self-center text-[11px] text-slate-500">{t.uses > 0 ? "Delete and remove it from those requests?" : "Delete this tag?"}</span>
                          <button type="button" disabled={busy} onClick={() => remove(t.id)} className={cn(ghostBtn, "border-red-200 text-red-600 hover:border-red-300 hover:text-red-700")}>Delete</button>
                          <button type="button" onClick={() => setConfirmDeleteId(null)} className={ghostBtn}>Cancel</button>
                        </>
                      ) : (
                        <>
                          <button type="button" onClick={() => { setEditId(t.id); setDraft(t.name); setError(null); }} aria-label={`Rename ${t.name}`} className={ghostBtn}><Pencil className="h-3.5 w-3.5" aria-hidden /></button>
                          <button type="button" onClick={() => setConfirmDeleteId(t.id)} aria-label={`Delete ${t.name}`} className={ghostBtn}><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
                        </>
                      )}
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
