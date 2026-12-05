// Task 549: route-level skeleton for /dashboard only. It lives in the `(overview)` route group
// next to page.tsx, so it does not wrap the child routes (tasks, timelogs, users, settings, chat,
// pipeline). Content-only (the hub shell already paints) and role-neutral: it mirrors
// PMDashboard's wrapper, head, 4 stat tiles and 3-column cards, which most roles render. The
// developer branch keeps its own inner Suspense fallback (`_dev/_skeleton`).

const tile = "rounded-xl border border-slate-200 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05)]";
const bone = "max-w-full animate-pulse motion-reduce:animate-none bg-[#EDF0F7] rounded";

export default function DashboardLoading() {
  return (
    <div className="py-6 px-4 sm:px-8 flex flex-col gap-5 bg-[#F4F6FB] min-h-full">
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex flex-col gap-2">
          <span className={`${bone} h-6 w-64`} />
          <span className={`${bone} h-4 w-96 max-w-full`} />
        </div>
        <span className={`${bone} h-9 w-32 rounded-full`} />
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-3.5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${tile} p-5 flex flex-col gap-3`}>
            <span className={`${bone} h-3.5 w-28`} />
            <span className={`${bone} h-8 w-20`} />
            <span className={`${bone} h-3 w-32`} />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 items-start lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`${tile} p-[18px] flex flex-col gap-3`}>
            <span className={`${bone} h-4 w-36`} />
            {[0, 1, 2, 3].map((j) => (
              <span key={j} className={`${bone} h-10`} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
