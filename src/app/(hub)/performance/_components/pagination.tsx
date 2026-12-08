"use client";

export function Pagination({ page, pages, onPage, busy }: { page: number; pages: number; onPage: (p: number) => void; busy?: boolean }) {
  if (pages <= 1) return null;
  const btn = "min-h-11 rounded-lg border border-slate-200 px-3 text-[12px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-[#007BFF] disabled:opacity-50 md:min-h-9";
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-3 border-t border-slate-100 px-5 py-3">
      <button type="button" className={btn} disabled={page <= 1 || busy} onClick={() => onPage(page - 1)}>Previous</button>
      <span className="text-[12px] text-slate-500">Page {page} of {pages}</span>
      <button type="button" className={btn} disabled={page >= pages || busy} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}
