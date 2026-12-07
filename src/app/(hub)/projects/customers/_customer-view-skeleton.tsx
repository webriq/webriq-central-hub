import { Bar } from "../_nav-panel/_panel-skeleton";

// Task 535 — matches _customer-projects.tsx box for box: phone back link, name + summary line with
// the "Customer profile" pill, then project cards at the real card height (px-4 py-3: title row,
// phase line, stats line). Used by customers/loading.tsx and the main area's Suspense fallback.
export function CustomerViewSkeleton() {
  return (
    <div aria-hidden className="max-w-350 mx-auto px-4 sm:px-8 pt-6 pb-8">
      <div className="mb-3 flex min-h-11 items-center md:hidden"><Bar className="h-3 w-24" /></div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        {/* Heights measured on the real view (task 535 test): name 27px, summary 20px (mt-0.5), pill 36px (44px on phones). */}
        <div>
          <div className="flex h-6.75 items-center"><Bar className="h-5 w-56" /></div>
          <div className="mt-0.5 flex h-5 items-center"><Bar className="h-3.5 w-72" /></div>
        </div>
        <Bar className="h-11 w-36 rounded-full sm:h-9" />
      </div>
      <div className="flex flex-col gap-2">
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2 rounded-[14px] border border-[#E2E7F2] bg-white px-4 py-3">
            {/* Row heights measured on the real card: 25.5 / 20 / 20px. */}
            <div className="flex h-6.5 items-center gap-3"><Bar className="h-3.5 w-48" /><Bar className="h-3 w-24" /><span className="flex-1" /><Bar className="h-4 w-20" /></div>
            <div className="flex h-5 items-center"><Bar className="h-3 w-32" /></div>
            <div className="flex h-5 items-center gap-4"><Bar className="h-3 w-20" /><Bar className="h-3 w-16" /><Bar className="h-3 w-20" /><Bar className="h-3 w-24" /></div>
          </div>
        ))}
      </div>
    </div>
  );
}
