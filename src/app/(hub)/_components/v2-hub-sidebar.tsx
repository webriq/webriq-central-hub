"use client";

import { useCallback, useSyncExternalStore, type Ref } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  LayoutDashboard, LayoutGrid, Inbox, Cpu, Users,
  Megaphone, BookOpen, HardDrive, Settings, ChevronLeft, ChevronDown,
  Circle, LogOut, UserCog, Building2, Download, Share, X,
  Clock, ClipboardList, ListChecks, Gauge,
} from "lucide-react";
import { DRIVE_LABEL, TEAM_PERFORMANCE_PAGE_LIVE, V2_ROUTES } from "@/config/constants";
import { isPathAllowedForDepartment } from "@/lib/auth/department-map";
import { cn } from "@/lib/utils";
import Image from "next/image";
import Link from "next/link";
import { signOut } from "@/app/(auth)/actions";
import { useSelfOnlineStatus } from "@/components/presence/use-online-status";
import { classificationTabHref, customersViewHref, isClassificationTabId, type ClassificationTabId } from "@/app/(hub)/projects/_classification-tabs";
import { useLastTab } from "@/app/(hub)/projects/_use-last-tab";
import { hrNavChildren } from "./hr-nav";
import { performanceNavChildren } from "./performance-nav";
import { useInboxUnreadCount } from "@/components/desk/use-inbox-unread";
import { useInstallPrompt } from "@/lib/pwa/use-install-prompt";
import { usePermissions } from "@/components/permissions-provider";
import { can, type Permissions } from "@/lib/permissions/can";
import type { PermissionKey } from "@/lib/permissions/catalog";

// A child is active when the pathname is its href or below it. Since task 474 every project page
// lives under /projects/<slug>/…, so a classification link stays lit on its listing, status report
// and project pages (task 414's project-context workaround is gone).
function isChildActive(pathname: string, href: string): boolean {
  // "/hr" is the HR overview — it must not light up for every /hr/* sibling (task 435).
  if (href === V2_ROUTES.HR) return pathname === href;
  // Same for the Team Performance overview (task 580): "/performance" is the prefix of every sibling page.
  if (href === V2_ROUTES.PERFORMANCE) return pathname === href;
  return pathname === href || pathname.startsWith(href + "/");
}

// Task 534 — "By product" covers every /projects/<classification>/… page (listing, status report,
// project pages; "unclassified" project pages too), whichever classification its href points at.
function isByProductPath(pathname: string): boolean {
  const [, root, slug] = pathname.split("/");
  return `/${root}` === V2_ROUTES.PROJECTS && (isClassificationTabId(slug) || slug === "unclassified");
}

type NavChild = { label: string; href: string; match?: (pathname: string) => boolean };

function childMatches(pathname: string, child: NavChild): boolean {
  return child.match ? child.match(pathname) : isChildActive(pathname, child.href);
}

type NavItem = {
  label: string;
  icon: React.ReactNode;
  href: string;
  exact?: boolean;
  stub?: boolean;
  children?: NavChild[];
};

type NavGroup = {
  group: string;
  items: NavItem[];
};

function getNavGroups(role: string | null, departmentName: string | null, hasDirectReports: boolean, isTestUser: boolean, perms: Permissions, lastProductTab: ClassificationTabId): NavGroup[] {
  const isAdmin = role === "admin" || role === "super_admin";
  // Task 508 — role-gated links are configurable `nav.*` permissions (defaults = the old role checks).
  // They only hide the link; each page keeps its own guard.
  const show = (key: PermissionKey) => can(perms, key) !== "none";

  const workItems: NavItem[] = [
    { label: "Dashboard",     icon: <LayoutDashboard size={18} />, href: V2_ROUTES.DASHBOARD, exact: true },
    // Task 476 — a developer Test User needs Customers to reach test companies.
    ...(show("nav.customers") || isTestUser ? [
      { label: "Customers",   icon: <Building2 size={18} />,       href: V2_ROUTES.CUSTOMERS },
    ] : []),
    {
      label: "Projects",
      icon: <LayoutGrid size={18} />,
      href: V2_ROUTES.PROJECTS,
      // Task 534 — views, not one link per classification: By customer, By product (the
      // classification is picked in the page's own panel; the link returns to the last one used),
      // Legacy. Replaces task 361's six classification links.
      children: [
        { label: "By customer", href: customersViewHref() },
        { label: "By product", href: classificationTabHref(lastProductTab), match: isByProductPath },
        { label: "Legacy", href: V2_ROUTES.PROJECTS_LEGACY },
      ],
    },
    ...(show("nav.desk") ? [
      {
        label: "Desk",
        icon: <Inbox size={18} />,
        href: V2_ROUTES.DESK_INBOX,
        // Task 363 split the old single "Tickets" tab in two: "Inbox" (the raw helpdesk-email
        // inbox, what "Tickets" used to be — renamed from "Mailbox" per user preference) and
        // "Tickets" (a new cross-project listing of issues filed from an Inbox thread message —
        // assignable to developers).
        children: [
          { label: "Inbox",    href: V2_ROUTES.DESK_INBOX },
          { label: "Tickets",  href: V2_ROUTES.DESK_TICKETS },
          { label: "Contacts", href: V2_ROUTES.DESK_CONTACTS },
          // Task 534 — the admin-only StackShift tools (outbox 446, parity 449, step-down 450) moved
          // to Settings › StackShift tools; their routes are unchanged.
        ],
      },
    ] : []),
    // Orders review queue (task 347; route /orders since task 503) — matches the page + API guards:
    // admin / super_admin / pm (task 375 removed pm, task 504 restored it).
    ...(show("nav.orders") ? [
      { label: "Orders", icon: <ClipboardList size={18} />,          href: V2_ROUTES.ORDERS },
    ] : []),
    // Orchestration (task 343) — matches the `/api/assessment|plan|execution|reply|zoho`
    // route guards and the page's own guard: admin / super_admin / pm only.
    ...(show("nav.orchestration") ? [
      { label: "Orchestration", icon: <Cpu size={18} />,             href: V2_ROUTES.ORCHESTRATION },
    ] : []),
    // Team Performance (task 520) — a collapsible group (task 521); children come from performance-nav.ts. Hidden until TEAM_PERFORMANCE_PAGE_LIVE is flipped.
    ...(TEAM_PERFORMANCE_PAGE_LIVE && show("nav.team_performance") ? [
      { label: "Team Performance", icon: <Gauge size={18} />,        href: V2_ROUTES.PERFORMANCE, children: performanceNavChildren() },
    ] : []),
    // Time Logs moved to the "Quick Links" group (task 385) — see quickLinksItems below.
  ];

  const peopleItems: NavItem[] = [
    // Task 435 — HR is a collapsible group (Overview, Leave requests, Calendar, Holidays, …, Users),
    // role-filtered by hrNavChildren(); clients get no HR entry at all.
    ...(show("nav.hr") ? [
      { label: "HR", icon: <Users size={18} />, href: V2_ROUTES.HR, children: hrNavChildren(role, hasDirectReports) },
    ] : []),
    // Task 534 — the Announcements stub is hidden until the feature exists.
  ];

  const knowledgeItems: NavItem[] = [
    { label: "Wiki",          icon: <BookOpen size={18} />,        href: V2_ROUTES.WIKI },
    // Task 436 — personal Drive (My Files + Shared with me live inside the page). Staff only:
    // the page, every /api/drive route and RLS all exclude `client`.
    ...(show("nav.drive") ? [
      { label: DRIVE_LABEL,    icon: <HardDrive size={18} />,       href: V2_ROUTES.DRIVE },
    ] : []),
  ];

  // Task 476 — Test Users get Settings for its Test Data section.
  const adminItems: NavItem[] = isAdmin || isTestUser ? [
    { label: "Settings",      icon: <Settings size={18} />,        href: V2_ROUTES.SETTINGS },
  ] : [];

  // Task 385 — a dedicated bottom-of-sidebar "Quick Links" group (Tasks / Tickets / Time Logs),
  // per user request, instead of scattering these into Work. Tasks (a cross-project table, task
  // 385) and Tickets (a flat duplicate of the existing nested Desk > Tickets entry — genuinely
  // useful here since Desk is a collapsible group, unlike Time Logs which was already flat) share
  // the same admin/super_admin/pm gate as their target pages. Time Logs moved out of workItems
  // above (was already flat there, so the move is a pure relocation, not a duplicate).
  const quickLinksItems: NavItem[] = [
    ...(show("nav.quick_links") ? [
      { label: "Tasks",    icon: <ListChecks size={18} />, href: V2_ROUTES.DASHBOARD_TASKS },
      // Task 534 — Tickets removed here: it duplicated Desk › Tickets.
    ] : []),
    // Task 226 — time_logs RLS grants no role but client/marketing any access
    // (time_logs_manager_read / time_logs_developer_own / time_logs_developer_read_all).
    ...(show("nav.time_logs") ? [
      { label: "Time Logs", icon: <Clock size={18} />,      href: V2_ROUTES.DASHBOARD_TIMELOGS },
    ] : []),
  ];

  // Task 366 — department can further narrow the nav beyond role (e.g. HR/Finance
  // departments), on top of everything already filtered above by role.
  const filterByDept = (items: NavItem[]) =>
    items.filter((item) => isPathAllowedForDepartment(item.href, departmentName));

  const groupDefs: { group: string; items: NavItem[] }[] = [
    { group: "Work",        items: filterByDept(workItems) },
    { group: "People",      items: filterByDept(peopleItems) },
    { group: "Knowledge",   items: filterByDept(knowledgeItems) },
    { group: "Admin",       items: filterByDept(adminItems) },
    { group: "Quick Links", items: filterByDept(quickLinksItems) },
  ];

  return groupDefs.filter((g) => g.items.length > 0);
}

function getInitials(name: string | null): string {
  if (!name) return "??";
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

const ROLE_LABEL: Record<string, string> = {
  admin: "Admin", pm: "PM", developer: "Developer",
  hr: "HR", client: "Client", super_admin: "Super Admin",
  marketing: "Marketing",
};

// Task 512 — the collapsed (rail) choice survives full page loads: localStorage, per browser. Read through
// useSyncExternalStore with a `false` server snapshot so SSR and first client paint agree (a user who collapsed
// it sees one expanded frame on a hard reload). A module-level value backs it when storage is blocked.
const COLLAPSED_KEY = "hub:sidebar-collapsed";
const collapsedListeners = new Set<() => void>();
let collapsedMemory: boolean | null = null;

function readCollapsed(): boolean {
  if (collapsedMemory !== null) return collapsedMemory;
  try { return window.localStorage.getItem(COLLAPSED_KEY) === "1"; } catch { return false; }
}
function setSidebarCollapsed(next: boolean) {
  collapsedMemory = next;
  try { window.localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0"); } catch { /* storage blocked: memory only */ }
  collapsedListeners.forEach((l) => l());
}
function subscribeCollapsed(cb: () => void) {
  collapsedListeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === COLLAPSED_KEY) { collapsedMemory = null; cb(); } };
  window.addEventListener("storage", onStorage);
  return () => { collapsedListeners.delete(cb); window.removeEventListener("storage", onStorage); };
}
function useStoredCollapsed(): boolean {
  return useSyncExternalStore(subscribeCollapsed, readCollapsed, () => false);
}

// Below Tailwind's `md` (768px) the sidebar is an off-canvas drawer and never a rail.
const PHONE_QUERY = "(max-width: 767.98px)";
function subscribePhone(cb: () => void) {
  const mq = window.matchMedia(PHONE_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
function useIsPhone(): boolean {
  return useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE_QUERY).matches, () => false);
}

// Task 534 — manually toggled group expand state survives reloads, same store pattern as the rail choice.
const EXPANDED_KEY = "hub:sidebar-expanded";
const EMPTY_EXPANDED: Record<string, boolean> = {};
const expandedListeners = new Set<() => void>();
let expandedMemory: Record<string, boolean> | null = null;
function readExpanded(): Record<string, boolean> {
  if (expandedMemory !== null) return expandedMemory;
  try {
    const parsed = JSON.parse(localStorage.getItem(EXPANDED_KEY) ?? "{}");
    expandedMemory = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { expandedMemory = {}; }
  return expandedMemory!;
}
function subscribeExpanded(cb: () => void) {
  expandedListeners.add(cb);
  return () => { expandedListeners.delete(cb); };
}
function useStoredExpanded(): [Record<string, boolean>, (label: string, open: boolean) => void] {
  const expanded = useSyncExternalStore(subscribeExpanded, readExpanded, () => EMPTY_EXPANDED);
  const set = useCallback((label: string, open: boolean) => {
    expandedMemory = { ...readExpanded(), [label]: open };
    try { localStorage.setItem(EXPANDED_KEY, JSON.stringify(expandedMemory)); } catch { /* private mode — in-memory only */ }
    expandedListeners.forEach((l) => l());
  }, []);
  return [expanded, set];
}

interface V2HubSidebarProps {
  userRole: string | null;
  departmentName: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  hasDirectReports?: boolean;
  isTestUser?: boolean;
  /** Task 512 — phone drawer (below md): open flag, close handler, id for aria-controls, ref for focus-in on open. */
  id?: string;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  asideRef?: Ref<HTMLElement>;
}

export default function V2HubSidebar({ userRole, departmentName, displayName, avatarUrl, hasDirectReports = false, isTestUser = false, id, mobileOpen = false, onCloseMobile, asideRef }: V2HubSidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const isPhone = useIsPhone();
  // `collapsed` = rail mode: the stored choice, ignored on phones (the drawer always shows the full sidebar).
  const collapsed = useStoredCollapsed() && !isPhone;
  // Collapsible nav items ("Projects" — task 279; "Desk" — task 335), keyed by label.
  // Absent = never manually toggled, so expand state follows the current route.
  // Task 534 — a manual toggle is remembered across reloads (localStorage, per browser).
  const [expanded, setExpanded] = useStoredExpanded();
  const { lastProductTab } = useLastTab();
  const shouldReduceMotion = useReducedMotion();
  const perms = usePermissions(userRole);
  const navGroups = getNavGroups(userRole, departmentName, hasDirectReports, isTestUser, perms, lastProductTab);
  const initials = getInitials(displayName);
  const selfStatus = useSelfOnlineStatus();
  const installHint = useInstallPrompt();
  // Task 490 — live count of Desk Inbox threads with new customer messages, for the roles that can open the Inbox.
  const inboxUnread = useInboxUnreadCount(can(perms, "desk.view_inbox") !== "none");
  const badgeFor = (href: string) => (href === V2_ROUTES.DESK_INBOX ? inboxUnread.count : 0);
  const formatBadge = (n: number) => (n > 99 ? "99+" : String(n));

  return (
    <aside
      id={id}
      ref={asideRef}
      aria-label="Main navigation"
      // Closed phone drawer: invisible + inert so it is neither tabbable nor read by screen readers.
      inert={isPhone && !mobileOpen}
      className={cn(
        "flex flex-col h-screen overflow-hidden bg-[#0F172A] duration-150 ease-out",
        // Tailwind v4 translates with the `translate` property (not `transform`). Visibility only transitions on close (so the slide-out stays visible). On open it flips at once:
        // a transitioning visibility is still `hidden` at t=0, which makes the focus() on open a no-op.
        mobileOpen ? "transition-[width,translate]" : "transition-[width,translate,visibility]",
        // Below md: off-canvas drawer over the content (zero layout width). md+: in-flow as before.
        "max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-50 max-md:shadow-2xl md:shrink-0",
        !mobileOpen && "max-md:-translate-x-full max-md:invisible",
        collapsed ? "w-18" : "w-66"
      )}
    >
      {/* Wordmark + collapse toggle */}
      <div
        className="flex items-center shrink-0 border-b"
        style={{
          height: 64,
          borderColor: "#1E293B",
          paddingLeft: collapsed ? 0 : 24,
          paddingRight: collapsed ? 0 : 8,
          justifyContent: collapsed ? "center" : "space-between",
        }}
      >
        {collapsed ? (
          <button
            onClick={() => setSidebarCollapsed(false)}
            className="flex items-center justify-center cursor-pointer"
            title="Expand sidebar"
            aria-label="Expand sidebar"
          >
            <Image src="/webriq_logo.webp" alt="WebriQ" width={32} height={32} />
          </button>
        ) : (
          <>
            <div className="flex items-center gap-2.5">
              <Image src="/webriq_logo.webp" alt="WebriQ" width={36} height={36} />
              <span className="font-heading text-base font-bold tracking-tight whitespace-nowrap">
                <span className="text-white">WebriQ</span>{" "}
                <span className="text-brand-orange">Central Hub</span>
              </span>
            </div>
            <button
              onClick={() => (isPhone ? onCloseMobile?.() : setSidebarCollapsed(true))}
              className="p-1 max-md:flex max-md:size-11 max-md:items-center max-md:justify-center rounded-md cursor-pointer transition-colors"
              style={{ color: "#64748B" }}
              onMouseEnter={e => (e.currentTarget.style.color = "#94A3B8")}
              onMouseLeave={e => (e.currentTarget.style.color = "#64748B")}
              title={isPhone ? "Close menu" : "Collapse sidebar"}
              aria-label={isPhone ? "Close menu" : "Collapse sidebar"}
            >
              <ChevronLeft size={16} />
            </button>
          </>
        )}
      </div>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto py-4">
        {navGroups.map(group => (
          <div key={group.group} className="mb-2">
            {!collapsed && (
              <div
                className="text-[11px] font-semibold uppercase tracking-[0.06em] px-6 py-2"
                style={{ color: "#475569" }}
              >
                {group.group}
              </div>
            )}
            {group.items.map(item => {
              const hasChildren = !!item.children?.length;
              const childActive = hasChildren && item.children!.some(c => childMatches(pathname, c));
              const active = item.exact
                ? pathname === item.href
                : pathname === item.href || pathname.startsWith(item.href + "/") || childActive;

              if (hasChildren) {
                // Default (never manually toggled) expansion must follow ANY child's active
                // route, not just the group's own `href` — a group whose children live under
                // different path prefixes (Desk: Inbox/Tickets/Contacts; Projects: Legacy)
                // would otherwise collapse the moment the active route was a child other than
                // the one `item.href` itself points at (e.g. landing on Desk > Tickets collapsed
                // the group, since `/desk/tickets` doesn't start with `item.href`'s `/desk/mailbox`).
                const isExpanded = collapsed
                  ? false
                  : (expanded[item.label] ?? (pathname.startsWith(item.href) || childActive));
                // Task 490 — a child's badge is hidden while its group is folded, so flag the parent with a dot.
                const hiddenBadges = isExpanded ? 0 : item.children!.reduce((sum, c) => sum + badgeFor(c.href), 0);
                return (
                  <div key={item.label}>
                    <button
                      onClick={() => {
                        if (collapsed) { router.push(item.href); return; }
                        setExpanded(item.label, !isExpanded);
                      }}
                      title={collapsed ? item.label : undefined}
                      aria-expanded={collapsed ? undefined : isExpanded}
                      className={cn(
                        "w-full flex items-center gap-2.5 border-l-[3px] text-[14px] transition-all duration-150 cursor-pointer",
                        collapsed ? "justify-center py-2.5 px-0" : "px-6 py-2.25",
                        active
                          ? "border-l-[#2563EB] font-medium"
                          : "border-l-transparent font-normal"
                      )}
                      style={{
                        background: active ? "#1E293B" : "transparent",
                        color: active ? "#F1F5F9" : "#94A3B8",
                      }}
                      onMouseEnter={e => {
                        if (collapsed) router.prefetch(item.href);
                        if (!active) {
                          e.currentTarget.style.background = "#1E293B";
                          e.currentTarget.style.color = "#F1F5F9";
                        }
                      }}
                      onMouseLeave={e => {
                        if (!active) {
                          e.currentTarget.style.background = "transparent";
                          e.currentTarget.style.color = "#94A3B8";
                        }
                      }}
                    >
                      <span className="relative shrink-0">
                        {item.icon}
                        {hiddenBadges > 0 && (
                          <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-[#FB914E] ring-2 ring-slate-900">
                            <span className="sr-only">{hiddenBadges} new in {item.label}</span>
                          </span>
                        )}
                      </span>
                      {!collapsed && (
                        <>
                          <span className="flex-1 text-left">{item.label}</span>
                          <ChevronDown
                            size={14}
                            className={cn("shrink-0 transition-transform duration-150", isExpanded ? "rotate-180" : "")}
                          />
                        </>
                      )}
                    </button>
                    <AnimatePresence initial={false}>
                      {isExpanded && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: shouldReduceMotion ? 0 : 0.18, ease: "easeOut" }}
                          className="overflow-hidden"
                        >
                          {item.children!.map(child => {
                            const childIsActive = childMatches(pathname, child);
                            return (
                              // Task 484 — <Link> so the target route's loading shell is prefetched.
                              <Link
                                key={child.label}
                                href={child.href}
                                aria-current={childIsActive ? "page" : undefined}
                                className="w-full flex items-center gap-2.5 border-l-[3px] text-[13px] pl-11.5 pr-6 py-2 transition-all duration-150 cursor-pointer"
                                style={{
                                  borderColor: childIsActive ? "#2563EB" : "transparent",
                                  background: childIsActive ? "#1E293B" : "transparent",
                                  color: childIsActive ? "#F1F5F9" : "#94A3B8",
                                  fontWeight: childIsActive ? 500 : 400,
                                }}
                                onMouseEnter={e => {
                                  if (!childIsActive) {
                                    e.currentTarget.style.background = "#1E293B";
                                    e.currentTarget.style.color = "#F1F5F9";
                                  }
                                }}
                                onMouseLeave={e => {
                                  if (!childIsActive) {
                                    e.currentTarget.style.background = "transparent";
                                    e.currentTarget.style.color = "#94A3B8";
                                  }
                                }}
                              >
                                <span className="flex-1 text-left">{child.label}</span>
                                {badgeFor(child.href) > 0 && (
                                  <span
                                    aria-label={`${badgeFor(child.href)} ${badgeFor(child.href) === 1 ? "thread" : "threads"} with new messages`}
                                    className="min-w-5 rounded-full bg-[#FB914E] px-1.5 py-0.5 text-center text-[10px] font-semibold leading-none text-[#471F02] tabular-nums"
                                  >
                                    {formatBadge(badgeFor(child.href))}
                                  </span>
                                )}
                              </Link>
                            );
                          })}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              }

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  prefetch={item.stub ? false : undefined}
                  onClick={(e) => { if (item.stub) e.preventDefault(); }}
                  aria-disabled={item.stub || undefined}
                  aria-current={active && !item.stub ? "page" : undefined}
                  title={collapsed ? item.label : undefined}
                  className={cn(
                    "w-full flex items-center gap-2.5 border-l-[3px] text-[14px] transition-all duration-150 cursor-pointer",
                    collapsed ? "justify-center py-2.5 px-0" : "px-6 py-2.25",
                    active
                      ? "border-l-[#2563EB] font-medium"
                      : "border-l-transparent font-normal",
                    item.stub ? "opacity-50 cursor-not-allowed" : ""
                  )}
                  style={{
                    background: active ? "#1E293B" : "transparent",
                    color: active ? "#F1F5F9" : "#94A3B8",
                  }}
                  onMouseEnter={e => {
                    if (!active && !item.stub) {
                      e.currentTarget.style.background = "#1E293B";
                      e.currentTarget.style.color = "#F1F5F9";
                    }
                  }}
                  onMouseLeave={e => {
                    if (!active) {
                      e.currentTarget.style.background = "transparent";
                      e.currentTarget.style.color = "#94A3B8";
                    }
                  }}
                >
                  <span className="shrink-0">{item.icon}</span>
                  {!collapsed && (
                    <span className="flex-1 text-left flex items-center gap-2">
                      {item.label}
                      {item.stub && (
                        <span className="text-[9px] font-medium uppercase tracking-wide px-1 py-0.5 rounded" style={{ background: "#1E293B", color: "#475569" }}>
                          soon
                        </span>
                      )}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Task 545 — "Install the Hub" hint. Phones / touch only (the hook decides); never in the desktop rail. */}
      {!collapsed && installHint.mode !== "none" && (
        <div className="flex shrink-0 items-center gap-1 border-t border-[#1E293B] px-3 py-2">
          {installHint.mode === "android" ? (
            <button
              type="button"
              onClick={() => void installHint.install()}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-[13px] font-medium text-[#CBD5E1] transition-colors hover:bg-[#1E293B] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B82F6] max-md:min-h-11"
            >
              <Download size={16} className="shrink-0 text-brand-orange" aria-hidden />
              <span className="truncate">Install app</span>
            </button>
          ) : (
            <p className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-2 text-[12px] leading-snug text-[#CBD5E1]">
              <Share size={16} className="shrink-0 text-brand-orange" aria-hidden />
              <span>Tap Share, then Add to Home Screen</span>
            </p>
          )}
          <button
            type="button"
            onClick={installHint.dismiss}
            aria-label="Dismiss install hint"
            title="Dismiss"
            className="flex shrink-0 cursor-pointer items-center justify-center rounded-md p-1.5 text-[#64748B] transition-colors hover:bg-[#1E293B] hover:text-[#94A3B8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3B82F6] max-md:size-11"
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}

      {/* User card */}
      <div
        className="border-t shrink-0 flex items-center gap-2.5"
        style={{
          borderColor: "#1E293B",
          padding: collapsed ? "16px 0" : "16px",
          justifyContent: collapsed ? "center" : "flex-start",
        }}
      >
        <div className="relative shrink-0">
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- external Supabase-auth-provider avatar URL, not a static/optimizable asset
            <img src={avatarUrl} alt={displayName ?? "User"} className="w-9 h-9 rounded-full object-cover" />
          ) : (
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center text-[13px] font-semibold text-white"
              style={{ background: "linear-gradient(135deg, #2563EB, #1D4ED8)" }}
            >
              {initials}
            </div>
          )}
          {selfStatus === "online" && (
            <span
              role="img"
              aria-label="Online"
              title="Online"
              className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-[#0F172A] bg-[#22C55E]"
            />
          )}
        </div>
        {!collapsed && (
          <div className="flex-1 min-w-0">
            <div className="text-[13px] font-medium text-[#F1F5F9] truncate">
              {displayName ?? "Unknown"}
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              {userRole && (
                <span
                  className="text-[11px] font-medium rounded px-1.5 py-px"
                  style={{ color: "#64748B", background: "#1E293B" }}
                >
                  {ROLE_LABEL[userRole] ?? userRole}
                </span>
              )}
              {selfStatus === "online" && (
                <span className="flex items-center gap-1 text-[10px] font-mono" style={{ color: "#22C55E" }}>
                  <Circle size={6} fill="#22C55E" stroke="none" />
                  Online
                </span>
              )}
            </div>
          </div>
        )}
        {!collapsed && (
          <Link
            href={V2_ROUTES.PROFILE}
            className="p-1.5 rounded-md shrink-0 text-[#64748B] transition-colors hover:text-[#94A3B8] focus-visible:outline-2 focus-visible:outline-[#007BFF]"
            title="My profile"
            aria-label="My profile"
          >
            <UserCog size={14} />
          </Link>
        )}
        {!collapsed && (
          <button
            onClick={() => signOut()}
            className="p-1.5 rounded-md cursor-pointer transition-colors shrink-0"
            style={{ color: "#64748B" }}
            onMouseEnter={e => (e.currentTarget.style.color = "#94A3B8")}
            onMouseLeave={e => (e.currentTarget.style.color = "#64748B")}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut size={14} />
          </button>
        )}
      </div>
    </aside>
  );
}
