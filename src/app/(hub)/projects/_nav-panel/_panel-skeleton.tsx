import { cn } from "@/lib/utils";
import { CLASSIFICATION_TABS } from "../_classification-tabs";
import { ASIDE_CLASS, ENTRY_CLASS, EXPANDED_CLASS, RAIL_CLASS } from "./_panel-styles";

// Task 535 — loading skeletons that match the real panels box for box: same aside width (and the
// collapsed rail, from the same data-projects-panel CSS), same pinned-header heights, same fixed
// row height (ENTRY_CLASS), so the loading → loaded swap doesn't move anything. Server component.

const PULSE = "animate-pulse motion-reduce:animate-none bg-[#EDF0F7]";

/** Pulsing placeholder bar — also used by customers/_customer-view-skeleton.tsx. */
export function Bar({ className }: { className: string }) {
  return <span aria-hidden className={cn("block rounded-md", PULSE, className)} />;
}

function SkeletonRow({ wide }: { wide: boolean }) {
  return (
    <div className={cn(ENTRY_CLASS.row, "mx-2 flex items-center gap-2 px-2.5")}>
      <Bar className={cn("h-3", wide ? "w-32" : "w-24")} />
      <span className="flex-1" />
      <Bar className="h-3.5 w-5 rounded-full" />
    </div>
  );
}

function SkeletonTitle() {
  return (
    <div className="flex h-12 shrink-0 items-end justify-between px-4 pb-2">
      <Bar className="h-3 w-20" />
      <Bar className="h-5 w-5" />
    </div>
  );
}

/** Desktop panel skeleton (hidden below md). */
export function PanelSkeleton({ variant }: { variant: "products" | "customers" }) {
  const rows = variant === "products" ? CLASSIFICATION_TABS.length : 30;
  return (
    <aside aria-hidden className={ASIDE_CLASS}>
      <div className={RAIL_CLASS}>
        <Bar className="h-7 w-7" />
      </div>
      <div className={cn(EXPANDED_CLASS, "overflow-hidden")}>
        <SkeletonTitle />
        <div className="shrink-0 pb-2">
          {variant === "customers" ? (
            <div className="flex flex-col gap-2 px-4">
              <Bar className="h-8 w-full rounded-[10px]" />
              <Bar className="h-7 w-24 rounded-full" />
            </div>
          ) : (
            <>
              <div className={cn(ENTRY_CLASS.row, "mx-2 flex items-center gap-2 px-2.5")}><Bar className="h-3 w-24" /></div>
              <div className={cn(ENTRY_CLASS.row, "mx-2 flex items-center justify-between px-2.5")}><Bar className="h-3 w-20" /><Bar className="h-4 w-7 rounded-full" /></div>
            </>
          )}
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          {Array.from({ length: rows }, (_, i) => <SkeletonRow key={i} wide={i % 3 !== 1} />)}
        </div>
      </div>
    </aside>
  );
}

/** Phone chip row skeleton (By product). */
export function ProductsChipsSkeleton() {
  return (
    <div aria-hidden className="flex gap-2 overflow-hidden px-4 pt-3 pb-1">
      {CLASSIFICATION_TABS.map((t) => <Bar key={t.id} className="h-11 w-32 shrink-0 rounded-full" />)}
    </div>
  );
}

/** Phone customer list skeleton (By customer, no customer picked). */
export function CustomersPhoneListSkeleton() {
  return (
    <div aria-hidden className="mx-4 my-4 rounded-[14px] border border-[#E2E7F2] bg-white py-3 md:hidden">
      <div className="flex flex-col gap-2 px-4 pb-2">
        <Bar className="h-8 w-full rounded-[10px]" />
        <Bar className="h-7 w-24 rounded-full" />
      </div>
      {Array.from({ length: 10 }, (_, i) => (
        <div key={i} className="mx-2 flex h-11 items-center gap-2 px-2.5">
          <Bar className={cn("h-3", i % 3 === 1 ? "w-24" : "w-36")} />
          <span className="flex-1" />
          <Bar className="h-3.5 w-5 rounded-full" />
        </div>
      ))}
    </div>
  );
}
