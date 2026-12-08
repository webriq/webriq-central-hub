"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { FileText, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";

// Task 530 — a plain search select over the Hub wiki (GET /api/wiki/pages, RLS-filtered). No shared wiki picker exists yet; this one is
// page-scoped to Team Performance. The page list loads once per mount.

type WikiOption = { id: string; title: string; product: string };

const MAX_SHOWN = 8;

export function WikiPageSelect({ value, valueTitle, onChange, error, label = "Wiki page", required }: {
  value: string | null;
  valueTitle?: string | null;
  onChange: (id: string | null, title: string | null) => void;
  error?: string;
  label?: string;
  required?: boolean;
}) {
  const id = useId();
  const [pages, setPages] = useState<WikiOption[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/wiki/pages", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((rows: { id: string; title: string; product: string }[]) => {
        if (alive) setPages(rows.map((p) => ({ id: p.id, title: p.title || "Untitled", product: p.product })));
      })
      .catch(() => { if (alive) setLoadFailed(true); });
    return () => { alive = false; };
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!pages || !q) return [];
    return pages.filter((p) => p.title.toLowerCase().includes(q)).slice(0, MAX_SHOWN);
  }, [pages, query]);

  const selectedTitle = value ? (pages?.find((p) => p.id === value)?.title ?? valueTitle ?? "Selected page") : null;
  const errorId = `${id}-error`;

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={`${id}-input`} className="text-[12px] font-medium text-slate-700">
        {label}{required && <span className="text-[#D93A2B]"> *</span>}
      </label>
      {value ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[13px]">
          <span className="flex min-w-0 items-center gap-2 text-slate-900">
            <FileText size={14} className="shrink-0 text-slate-400" aria-hidden="true" />
            <span className="truncate">{selectedTitle}</span>
          </span>
          <button type="button" onClick={() => onChange(null, null)} aria-label="Clear the wiki page" className="rounded p-1 text-slate-500 transition-colors hover:bg-slate-200 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-[#007BFF]">
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ) : (
        <>
          <input
            id={`${id}-input`}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={loadFailed ? "Couldn't load wiki pages" : pages ? "Search wiki pages by title" : "Loading wiki pages…"}
            disabled={loadFailed}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className={cn("rounded-lg border px-3 py-2 text-[13px] text-slate-900 placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-[#007BFF]", error ? "border-[#D93A2B]" : "border-slate-200")}
          />
          {!pages && !loadFailed && <Loader2 size={14} className="animate-spin text-slate-400" aria-label="Loading wiki pages" />}
          {query.trim() && pages && (
            <ul className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white" aria-label="Matching wiki pages">
              {matches.length === 0 ? (
                <li className="px-3 py-2 text-[12px] text-slate-500">No wiki page matches “{query.trim()}”.</li>
              ) : (
                matches.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => { onChange(p.id, p.title); setQuery(""); }}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[13px] text-slate-900 transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#007BFF]"
                    >
                      <span className="truncate">{p.title}</span>
                      <span className="shrink-0 text-[11px] text-slate-500">{p.product}</span>
                    </button>
                  </li>
                ))
              )}
            </ul>
          )}
        </>
      )}
      {error && <p id={errorId} className="text-[12px] text-[#B42318]">{error}</p>}
    </div>
  );
}
