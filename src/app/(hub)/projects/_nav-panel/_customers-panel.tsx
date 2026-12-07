"use client";

import { use, useMemo, useState } from "react";
import { AlertTriangle, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { customersViewHref } from "../_classification-tabs";
import { CountPill, PanelAside, PanelHeading, PanelLink, RiskSlot, WhenRiskReady } from "./_panel-parts";
import { PanelList, type PanelEntry } from "./_panel-list";
import type { NavRisk, NavTotals, RecentCustomer } from "./_load-nav-counts";

// By customer panel (task 534; task 535: pinned search + filter, load-more list with scroll
// indicator, "Recent" group). Totals arrive with the page; at-risk badges stream in from `risk`.
// The same groups are the whole page on phones until a customer is picked (CustomersPhoneList).

type Customer = NavTotals["customers"][number];

type Props = {
  customers: Customer[];
  recent: RecentCustomer[];
  selectedId: string | null;
  risk: Promise<NavRisk>;
};

function matches(c: { customer_id: string; company_name: string }, q: string) {
  return !q || c.company_name.toLowerCase().includes(q) || c.customer_id.toLowerCase().includes(q);
}

/** Search + "At risk only" state and the filtered groups. `use(risk)` runs only once the filter is on (it's offered only after signals load). */
function useCustomerFilters(customers: Customer[], recent: RecentCustomer[], risk: Promise<NavRisk>) {
  const [query, setQuery] = useState("");
  const [riskOnly, setRiskOnly] = useState(false);
  const riskData = riskOnly ? use(risk) : null;
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    const keep = (c: { customer_id: string; company_name: string }) =>
      matches(c, q) && (!riskData || (riskData.byCustomer[c.customer_id] ?? 0) > 0);
    return { recent: recent.filter(keep), all: customers.filter(keep) };
  }, [customers, recent, q, riskData]);
  return { query, setQuery, riskOnly, setRiskOnly, filtered, resetKey: `${q}|${riskOnly}` };
}

type Filters = ReturnType<typeof useCustomerFilters>;

const FILTER_PILL = "inline-flex h-7 items-center gap-1.5 self-start rounded-full border px-2.5 text-[11.5px] transition-colors";

function CustomerFilters({ f, risk }: { f: Filters; risk: Promise<NavRisk> }) {
  return (
    <div className="flex flex-col gap-2 px-4">
      <div className="relative">
        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#5F6A88]" aria-hidden />
        <input
          value={f.query}
          onChange={(e) => f.setQuery(e.target.value)}
          placeholder="Search customers…"
          aria-label="Search customers"
          className="h-8 w-full rounded-[10px] border border-[#E2E7F2] bg-[#F4F6FB] pl-7 pr-2 text-[12.5px] text-[#3A4565] outline-none transition-colors placeholder:text-[#5F6A88] focus:border-[#007BFF] focus:bg-white focus:ring-[3px] focus:ring-[#007BFF]/[0.14]"
        />
      </div>
      <WhenRiskReady
        risk={risk}
        fallback={<span aria-hidden className={cn(FILTER_PILL, "border-[#E2E7F2] bg-white text-[#3A4565] opacity-50")}><AlertTriangle size={12} /> At risk only</span>}
      >
        <button
          type="button"
          role="switch"
          aria-checked={f.riskOnly}
          onClick={() => f.setRiskOnly(!f.riskOnly)}
          className={cn(
            FILTER_PILL,
            "cursor-pointer outline-none focus-visible:ring-[3px] focus-visible:ring-[#007BFF]/30",
            f.riskOnly ? "border-[#C0392B] bg-[#FDE8E6] font-semibold text-[#C0392B]" : "border-[#E2E7F2] bg-white text-[#3A4565] hover:border-[#A8C6F5]",
          )}
        >
          <AlertTriangle size={12} aria-hidden /> At risk only
        </button>
      </WhenRiskReady>
    </div>
  );
}

function CustomerRow({ c, selected, risk, subtitle }: { c: Customer; selected: boolean; risk: Promise<NavRisk>; subtitle?: string }) {
  return (
    <PanelLink href={customersViewHref(c.customer_id)} active={selected}>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{c.company_name}</span>
        {subtitle && <span className="block truncate text-[11px] font-normal text-[#5F6A88]">{subtitle}</span>}
      </span>
      <RiskSlot risk={risk} pick={(r) => r.byCustomer[c.customer_id] ?? 0} />
      <CountPill count={c.total} />
    </PanelLink>
  );
}

function recentSubtitle(c: RecentCustomer) {
  return c.lastProjectName ? `Last opened: ${c.lastProjectName}` : "Viewed in panel";
}

function buildEntries(f: Filters, selectedId: string | null, risk: Promise<NavRisk>): PanelEntry[] {
  const { recent, all } = f.filtered;
  const entries: PanelEntry[] = [];
  if (recent.length > 0) {
    entries.push({ key: "h:recent", kind: "heading", render: () => <PanelHeading>Recent</PanelHeading> });
    for (const c of recent) {
      entries.push({ key: `r:${c.customer_id}`, kind: "recent", render: () => <CustomerRow c={c} selected={c.customer_id === selectedId} risk={risk} subtitle={recentSubtitle(c)} /> });
    }
    entries.push({ key: "h:all", kind: "heading", render: () => <PanelHeading>All customers</PanelHeading> });
  }
  for (const c of all) {
    entries.push({ key: `a:${c.customer_id}`, kind: "row", render: () => <CustomerRow c={c} selected={c.customer_id === selectedId} risk={risk} /> });
  }
  return entries;
}

const totalAtRiskCustomers = (r: NavRisk) => Object.values(r.byCustomer).filter((n) => n > 0).length;

export function CustomersPanel({ customers, recent, selectedId, risk }: Props) {
  const f = useCustomerFilters(customers, recent, risk);
  const entries = buildEntries(f, selectedId, risk);
  return (
    <PanelAside
      title="Customers"
      label="Customers"
      railBadge={<RiskSlot risk={risk} pick={totalAtRiskCustomers} compact className="w-auto justify-center" />}
      header={<CustomerFilters f={f} risk={risk} />}
    >
      {entries.length === 0 ? (
        <p className="px-4 py-3 text-[12.5px] text-[#5F6A88]">No customers match.</p>
      ) : (
        <PanelList key={f.resetKey} entries={entries} label="Customer list" moreNoun="more customers" />
      )}
    </PanelAside>
  );
}

/** Phone: the customer groups as the page body (<main> scrolls; every row rendered). */
export function CustomersPhoneList({ customers, recent, selectedId, risk }: Props) {
  const f = useCustomerFilters(customers, recent, risk);
  const entries = buildEntries(f, selectedId, risk);
  return (
    <div className="mx-4 my-4 rounded-[14px] border border-[#E2E7F2] bg-white py-3">
      <div className="pb-2"><CustomerFilters f={f} risk={risk} /></div>
      {entries.length === 0 ? (
        <p className="px-4 py-3 text-[12.5px] text-[#5F6A88]">No customers match.</p>
      ) : (
        <nav aria-label="Customers">
          {entries.map((e) => (
            // min-h-11 for touch targets; recent rows already exceed it.
            <div key={e.key} className={e.kind === "row" ? "h-11" : e.kind === "recent" ? "h-12" : "h-7"}>{e.render()}</div>
          ))}
        </nav>
      )}
    </div>
  );
}
