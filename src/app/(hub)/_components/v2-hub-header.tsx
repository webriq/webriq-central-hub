"use client";

import { useState, useRef } from "react";
import { usePathname } from "next/navigation";
import { HelpCircle, Menu, Sparkles } from "lucide-react";
import { V2_ROUTES } from "@/config/constants";
import NotificationBell from "./notification-bell";
import TimerHeaderWidget from "./timer-header-widget";

// Breadcrumb map — path prefix → label hierarchy
const BREADCRUMB_MAP: Record<string, { section: string; page: string }> = {
  [V2_ROUTES.DASHBOARD]:           { section: "Work",      page: "Dashboard" },
  [V2_ROUTES.PROJECTS]:            { section: "Work",      page: "Projects" },
  [V2_ROUTES.CUSTOMERS]:           { section: "Work",      page: "Customers" },
  [V2_ROUTES.DASHBOARD_TASKS]:     { section: "Work",      page: "Desk" },
  [V2_ROUTES.DASHBOARD_PIPELINE]:  { section: "Work",      page: "Pipeline" },
  [V2_ROUTES.DASHBOARD_CHAT]:      { section: "Work",      page: "AI Chat" },
  [V2_ROUTES.ORCHESTRATION_SIMULATE]: { section: "Work",    page: "Orchestration · Simulate" },
  [V2_ROUTES.ORCHESTRATION]:       { section: "Work",      page: "Orchestration" },
  [V2_ROUTES.DASHBOARD_TIMELOGS]:  { section: "Work",      page: "Time Logs" },
  [V2_ROUTES.SETTINGS]:            { section: "Admin",     page: "Settings" },
  [V2_ROUTES.DASHBOARD_USERS]:     { section: "Admin",     page: "Users" },
  [V2_ROUTES.WIKI]:                  { section: "Knowledge", page: "Wiki" },
};

function getBreadcrumb(pathname: string): { section: string; page: string } {
  // Exact match first
  if (BREADCRUMB_MAP[pathname]) return BREADCRUMB_MAP[pathname];
  // Prefix match (longest first)
  const sorted = Object.entries(BREADCRUMB_MAP).sort((a, b) => b[0].length - a[0].length);
  for (const [prefix, crumb] of sorted) {
    if (pathname.startsWith(prefix + "/")) return crumb;
  }
  return { section: "WebriQ", page: "Hub" };
}

interface V2HubHeaderProps {
  /** Task 512 — phone nav drawer (hamburger below md). */
  navOpen: boolean;
  onOpenNav: () => void;
  hamburgerRef: React.Ref<HTMLButtonElement>;
  chatButtonRef: React.Ref<HTMLButtonElement>;
  chatOpen: boolean;
  onOpenChat: () => void;
  onOpenWithMessage: (message: string) => void;
}

export default function V2HubHeader({ navOpen, onOpenNav, hamburgerRef, chatButtonRef, chatOpen, onOpenChat, onOpenWithMessage }: V2HubHeaderProps) {
  const pathname = usePathname();
  const [query, setQuery] = useState("");
  const [inputFocused, setInputFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const crumb = getBreadcrumb(pathname);
  const isActive = chatOpen || inputFocused;

  function handleQueryKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && query.trim()) {
      onOpenWithMessage(query.trim());
      setQuery("");
    }
  }

  return (
    <header className="h-16 bg-white border-b border-slate-200 flex items-center px-4 sm:px-6 gap-4 shrink-0 relative z-30">
      {/* Phone nav drawer opener (below md) */}
      <button
        ref={hamburgerRef}
        type="button"
        aria-label="Open menu"
        aria-expanded={navOpen}
        aria-controls="hub-sidebar"
        onClick={onOpenNav}
        className="md:hidden -ml-3 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007BFF]/40 cursor-pointer"
      >
        <Menu size={20} aria-hidden />
      </button>

      {/* Breadcrumb */}
      <nav className="hidden sm:flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden whitespace-nowrap">
        <span className="shrink-0 text-[14px] text-slate-400">{crumb.section}</span>
        <span className="shrink-0 text-[14px] text-slate-300">/</span>
        <span className="min-w-0 truncate text-[14px] font-medium text-slate-900">{crumb.page}</span>
      </nav>

      {/* OpsChat input bar */}
      <div className="hidden lg:block shrink-0 lg:w-60 xl:w-85">
        <div
          onClick={() => inputRef.current?.focus()}
          className="flex w-full items-center gap-2.5 px-3 sm:px-5 py-3.5 rounded-full cursor-text transition-all duration-150"
          style={
            isActive
              ? {
                  background: "linear-gradient(#ffffff, #ffffff) padding-box, linear-gradient(90deg, #F59E0B, #F97316) border-box",
                  border: "1.5px solid transparent",
                  boxShadow: "0 0 0 3px rgba(245,158,11,0.15)",
                }
              : {
                  background: "#F8FAFC",
                  border: "1.5px solid #E2E8F0",
                }
          }
        >
          <span
            className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
            style={{ background: "linear-gradient(135deg, #F59E0B, #F97316)" }}
          >
            <Sparkles size={13} color="#FFFFFF" />
          </span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={handleQueryKeyDown}
            onFocus={() => setInputFocused(true)}
            onBlur={() => setInputFocused(false)}
            placeholder="Ask anything — tasks, tickets, leaves…"
            className="text-[13px] text-slate-700 flex-1 bg-transparent outline-none placeholder:text-slate-400 min-w-0"
          />
          <kbd className="hidden xl:inline text-[11px] text-slate-300 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 font-mono shrink-0">
            ⌘K
          </kbd>
        </div>
      </div>

      {/* Right controls */}
      <div className="flex items-center gap-3 shrink-0 max-sm:ml-auto sm:grow sm:basis-0 justify-end">
        {/* Timer widget */}
        <TimerHeaderWidget />

        {/* Notification bell */}
        <NotificationBell />

        {/* Help */}
        <button aria-label="Help" className="p-1.5 max-md:flex max-md:size-11 max-md:items-center max-md:justify-center rounded-lg text-slate-500 hover:bg-slate-50 transition-colors cursor-pointer">
          <HelpCircle size={18} />
        </button>

        {/* Ops Chat icon — manual trigger */}
        <button
          ref={chatButtonRef}
          onClick={onOpenChat}
          className="w-8 h-8 max-md:size-11 rounded-full flex items-center justify-center cursor-pointer transition-all duration-150 shrink-0"
          style={{
            background: chatOpen
              ? "linear-gradient(135deg, #F59E0B, #F97316)"
              : "#F1F5F9",
            boxShadow: chatOpen ? "0 0 0 3px rgba(245,158,11,0.15)" : "none",
          }}
          aria-label="Open Ops Chat"
        >
          <Sparkles size={16} color={chatOpen ? "#FFFFFF" : "#94A3B8"} />
        </button>
      </div>
    </header>
  );
}
