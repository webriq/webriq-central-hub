"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { ClipboardList } from "lucide-react";
import {
  CLASSIFICATION_TABS, classificationStatusReportHref, classificationTabHref, type ClassificationTabId,
} from "../_classification-tabs";
import {
  AtRiskToggle, AtRiskTogglePlaceholder, CountPill, PanelAside, PanelChip, PanelLink, RiskSlot, WhenRiskReady,
} from "./_panel-parts";
import { PanelList, type PanelEntry } from "./_panel-list";
import type { NavRisk } from "./_load-nav-counts";

// By product panel (task 534; layout/streaming task 535): pinned header with the active
// classification's Status report and the "At risk only" switch (listing only, ?risk=1), then the
// classification list with counts. At-risk badges stream in from `risk` (a promise, read with use()).
// Shown on /projects/<slug> and /projects/<slug>/status-report only — never on project pages.

type Props = {
  activeTab: ClassificationTabId;
  totals: Record<ClassificationTabId, number>;
  risk: Promise<NavRisk>;
};

function useRiskToggleHref(activeTab: ClassificationTabId) {
  const searchParams = useSearchParams();
  const on = searchParams.get("risk") === "1";
  const p = new URLSearchParams(searchParams.toString());
  if (on) p.delete("risk"); else p.set("risk", "1");
  p.delete("page");
  const query = p.toString();
  return { on, href: `${classificationTabHref(activeTab)}${query ? `?${query}` : ""}` };
}

const totalAtRisk = (r: NavRisk) => Object.values(r.byClassification).reduce((n, c) => n + c, 0);

export function ProductsPanel({ activeTab, totals, risk }: Props) {
  const pathname = usePathname();
  const onStatusReport = pathname.endsWith("/status-report");
  const toggle = useRiskToggleHref(activeTab);

  const entries: PanelEntry[] = CLASSIFICATION_TABS.map((tab) => ({
    key: tab.id,
    kind: "row",
    render: () => (
      <PanelLink href={classificationTabHref(tab.id)} active={!onStatusReport && tab.id === activeTab}>
        <span className="min-w-0 flex-1 truncate">{tab.classification}</span>
        <RiskSlot risk={risk} pick={(r) => r.byClassification[tab.id]} />
        <CountPill count={totals[tab.id]} />
      </PanelLink>
    ),
  }));

  return (
    <PanelAside
      title="Products"
      label="Product classifications"
      railBadge={<RiskSlot risk={risk} pick={totalAtRisk} compact className="w-auto justify-center" />}
      header={
        <>
          <div className="h-9">
            <PanelLink href={classificationStatusReportHref(activeTab)} active={onStatusReport}>
              <ClipboardList size={14} className="shrink-0 text-[#5F6A88]" aria-hidden />
              <span className="min-w-0 flex-1 truncate">Status report</span>
            </PanelLink>
          </div>
          {!onStatusReport && (
            <WhenRiskReady risk={risk} fallback={<AtRiskTogglePlaceholder />}>
              <AtRiskToggle href={toggle.href} on={toggle.on} />
            </WhenRiskReady>
          )}
        </>
      }
    >
      <PanelList entries={entries} label="Classifications" />
    </PanelAside>
  );
}

/** Phone variant: a horizontal chip row above the listing. */
export function ProductsChips({ activeTab, totals, risk }: Props) {
  const pathname = usePathname();
  const onStatusReport = pathname.endsWith("/status-report");
  return (
    <nav aria-label="Product classifications" className="relative flex gap-2 overflow-x-auto px-4 pt-3 pb-1">
      {CLASSIFICATION_TABS.map((tab) => {
        const href = onStatusReport ? classificationStatusReportHref(tab.id) : classificationTabHref(tab.id);
        return (
          <PanelChip key={tab.id} href={href} active={tab.id === activeTab}>
            {tab.classification}
            <RiskSlot risk={risk} pick={(r) => r.byClassification[tab.id]} />
            <CountPill count={totals[tab.id]} />
          </PanelChip>
        );
      })}
    </nav>
  );
}
