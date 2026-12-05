"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { Building2, FolderKanban, ChevronRight, ChartGantt } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useGreeting } from "@/hooks/use-greeting";
import { cn } from "@/lib/utils";
import { V2_ROUTES } from "@/config/constants";
import { KpiCard, SectionCard, SkeletonRow, OnboardingStatusPill } from "./dashboard-shared";
import type { OnboardingProjectListItem } from "../../projects/_v2-listing/_onboarding-list";
import { projectResolverHref } from "@/app/(hub)/projects/_classification-tabs";

function WorkspaceCard({ customersCount, projectsCount, loading }: {
  customersCount: number;
  projectsCount: number;
  loading: boolean;
}) {
  return (
    <SectionCard title="Your workspace" noPad>
      <div className="divide-y divide-(--c-border)">
        <Link href={V2_ROUTES.CUSTOMERS} className="group flex items-center gap-3 px-5 py-3 hover:bg-(--c-track) transition-colors">
          <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-slate-50">
            <Building2 size={14} className="text-(--c-sky)" />
          </div>
          <span className="text-[12px] text-(--c-sub) flex-1">Customers</span>
          <span className="text-[13px] font-semibold text-(--c-text)">{loading ? "—" : customersCount}</span>
          <ChevronRight size={13} className="text-(--c-muted) shrink-0 transition-transform group-hover:translate-x-0.5" />
        </Link>
        <Link href={V2_ROUTES.PROJECTS_LEGACY} className="group flex items-center gap-3 px-5 py-3 hover:bg-(--c-track) transition-colors">
          <div className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0 bg-slate-50">
            <FolderKanban size={14} className="text-(--c-blue)" />
          </div>
          <span className="text-[12px] text-(--c-sub) flex-1">Projects</span>
          <span className="text-[13px] font-semibold text-(--c-text)">{loading ? "—" : projectsCount}</span>
          <ChevronRight size={13} className="text-(--c-muted) shrink-0 transition-transform group-hover:translate-x-0.5" />
        </Link>
      </div>
    </SectionCard>
  );
}

interface Props {
  userId: string;
  displayName: string | null;
  excludeTest: boolean; // task 476 — see pm-dashboard.tsx
  greetingHidden?: boolean; // task 554 — server saw the greeting already faded (see pm-dashboard.tsx)
}

export default function MarketingDashboard({ displayName, excludeTest, greetingHidden = false }: Props) {
  const { visible, faded, text, dateLabel, dismiss } = useGreeting(displayName);

  const [trackerProjects, setTrackerProjects] = useState<OnboardingProjectListItem[]>([]);
  const [customersCount, setCustomersCount] = useState(0);
  const [projectsCount, setProjectsCount] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const supabase = createClient();
    const customers = supabase.from("customers").select("customer_id", { count: "exact", head: true });
    const projects = supabase.from("projects").select("id", { count: "exact", head: true });
    Promise.all([
      fetch("/api/onboarding/projects").then(r => r.json()).catch(() => ({ projects: [] })),
      excludeTest ? customers.eq("is_test", false) : customers,
      excludeTest ? projects.eq("is_test", false) : projects,
    ]).then(([trackerResult, customersResult, projectsResult]) => {
      setTrackerProjects((trackerResult.projects ?? []) as OnboardingProjectListItem[]);
      setCustomersCount(customersResult.count ?? 0);
      setProjectsCount(projectsResult.count ?? 0);
      setLoading(false);
    });
  }, [excludeTest]);

  const inProgressCount = trackerProjects.filter(p => p.status === "in_progress").length;
  const scheduledCount  = trackerProjects.filter(p => p.status === "scheduled").length;
  const draftCount      = trackerProjects.filter(p => p.status === "draft").length;

  const needsAttention = trackerProjects
    .filter(p => p.status === "draft" || p.status === "scheduled")
    .slice(0, 6);

  return (
    <div className="py-6.5 px-4 sm:px-8 flex flex-col gap-6 pm-light">
      {/* Greeting */}
      <AnimatePresence>
        {visible && text && (
          <motion.div
            className={cn("cursor-pointer select-none min-w-0 max-w-full", faded && "pointer-events-none")}
            aria-hidden={faded || undefined}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: faded ? 0 : 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: faded ? 0.6 : 0.35 }}
            onClick={dismiss}
            title="Click to dismiss"
          >
            <h1 title={text} className="font-heading text-[22px] font-bold text-(--c-text) tracking-[-0.02em] truncate">{text}</h1>
            <p className="text-[13px] text-(--c-sub) mt-0.5">{dateLabel} · Marketing workspace</p>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Task 554: reserve the greeting's h1 + p until the client-picked text mounts (see pm-dashboard.tsx). */}
      {!text && !greetingHidden && (
        <div aria-hidden className="invisible select-none min-w-0 max-w-full">
          <h1 className="font-heading text-[22px] font-bold tracking-[-0.02em] truncate">&nbsp;</h1>
          <p className="text-[13px] mt-0.5">Wednesday, September 30 · 2026 · Marketing workspace</p>
        </div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <KpiCard label="Total tracked" value={loading ? "—" : trackerProjects.length} />
        <KpiCard label="In progress" value={loading ? "—" : inProgressCount} accentClass="text-(--c-blue)" />
        <KpiCard label="Scheduled" value={loading ? "—" : scheduledCount} accentClass="text-(--c-amber)" />
        <KpiCard label="Draft" value={loading ? "—" : draftCount} accentClass="text-(--c-muted)" />
      </div>

      {/* Main Body */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        {/* Needs attention */}
        <div className="flex-1 min-w-0">
          <SectionCard
            title="Needs your attention"
            trailing={<span className="text-[11px] text-(--c-sub)">{needsAttention.length} not yet started</span>}
            noPad
          >
            {loading ? (
              <div className="p-5 space-y-3">
                <SkeletonRow /><SkeletonRow />
              </div>
            ) : needsAttention.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 gap-3">
                <div className="w-12 h-12 rounded-2xl flex items-center justify-center bg-slate-50">
                  <ChartGantt size={22} className="text-(--c-violet)" />
                </div>
                <div className="text-center">
                  <div className="text-[14px] font-bold text-(--c-text)">All caught up.</div>
                  <p className="text-[12px] text-(--c-muted) mt-1">Every tracked project has started its programme.</p>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-(--c-border)">
                {needsAttention.map(item => (
                  <Link
                    key={item.id}
                    href={item.project_id ? projectResolverHref(item.project_id) : V2_ROUTES.PROJECTS}
                    className="group flex items-center gap-3 px-5 py-3.5 hover:bg-(--c-track) transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-0.5">
                        <span className="text-[13px] text-(--c-text) truncate">{item.project_name}</span>
                        <OnboardingStatusPill status={item.status} />
                      </div>
                      <span className="text-[11px] text-(--c-muted) truncate block">{item.company_name}</span>
                    </div>
                    <ChevronRight size={14} className="text-(--c-muted) shrink-0 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                ))}
              </div>
            )}
          </SectionCard>
        </div>

        {/* Right rail */}
        <div className="w-full lg:w-72 shrink-0 flex flex-col gap-4">
          <WorkspaceCard customersCount={customersCount} projectsCount={projectsCount} loading={loading} />
        </div>
      </div>
    </div>
  );
}
