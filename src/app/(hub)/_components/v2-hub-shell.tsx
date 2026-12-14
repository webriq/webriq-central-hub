"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import V2HubSidebar from "./v2-hub-sidebar";
import V2HubHeader from "./v2-hub-header";
import OpsChat from "./ops-chat";
import PushPermissionPrompt from "@/components/hub/push-permission-prompt";
import { tierForRole } from "@/lib/hr/roles";
import { WhosOutStrip } from "./whos-out-strip";
import { TimerProvider } from "./timer-context";
import { PresenceProvider } from "@/components/presence/presence-provider";

interface V2HubShellProps {
  userId?: string | null;
  userRole: string | null;
  departmentName: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  hasDirectReports?: boolean;
  isTestUser?: boolean;
  children: React.ReactNode;
}

export default function V2HubShell({ userId, userRole, departmentName, displayName, avatarUrl, hasDirectReports, isTestUser, children }: V2HubShellProps) {
  const [opsChatOpen, setOpsChatOpen] = useState(false);
  // Task 512 — phone nav drawer (below md). Not persisted: it starts closed on every load.
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const hamburgerRef = useRef<HTMLButtonElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const pathname = usePathname();
  const [chatTrigger, setChatTrigger] = useState<{ message: string; ts: number } | null>(null);

  // Task 513 — opening the chat (button, header input or ⌘K) closes the phone nav drawer so the two never
  // overlap. Plain state change: focus is left to the chat, not sent back to the hamburger.
  const openChat  = useCallback(() => { setMobileNavOpen(false); setOpsChatOpen(true); }, []);
  const chatButtonRef = useRef<HTMLButtonElement>(null);
  // Close / Esc: hand focus back to the header's Ops Chat button (the chat's usual opener), if it is rendered.
  const closeChat = useCallback(() => {
    setOpsChatOpen(false);
    chatButtonRef.current?.focus();
  }, []);

  // Esc closes the open chat. (The phone drawer is already closed whenever the chat is open.)
  useEffect(() => {
    if (!opsChatOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") closeChat();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [opsChatOpen, closeChat]);

  const openChatWithMessage = useCallback((message: string) => {
    setChatTrigger({ message, ts: Date.now() });
    setMobileNavOpen(false);
    setOpsChatOpen(true);
  }, []);

  const openNav = useCallback(() => setMobileNavOpen(true), []);
  // Esc / backdrop / close control: hand focus back to the hamburger that opened the drawer.
  const closeNav = useCallback(() => {
    setMobileNavOpen(false);
    hamburgerRef.current?.focus();
  }, []);

  // Navigating closes the drawer (no focus restore: the new page owns focus).
  useEffect(() => { setMobileNavOpen(false); }, [pathname]);

  // Drawer open: move focus inside it, and let Esc close it. The page itself does not scroll
  // (the shell is h-screen with an inner scroller) and the backdrop covers it, so no scroll lock is needed.
  useEffect(() => {
    if (!mobileNavOpen) return;
    // After paint, so the drawer is visible and no longer inert when focus is requested.
    const raf = requestAnimationFrame(() => asideRef.current?.querySelector<HTMLElement>("button, a[href]")?.focus());
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") closeNav();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileNavOpen, closeNav]);

  // ⌘K shortcut
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setMobileNavOpen(false);
        setOpsChatOpen(o => !o);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const shell = (
    <div className="flex h-screen overflow-hidden bg-slate-50">
      <PushPermissionPrompt />
      {/* Sidebar */}
      <V2HubSidebar
        id="hub-sidebar"
        asideRef={asideRef}
        mobileOpen={mobileNavOpen}
        onCloseMobile={closeNav}
        userRole={userRole} departmentName={departmentName} displayName={displayName} avatarUrl={avatarUrl} hasDirectReports={hasDirectReports} isTestUser={isTestUser}
      />
      {mobileNavOpen && (
        <button type="button" aria-label="Close menu" tabIndex={-1} onClick={closeNav} className="fixed inset-0 z-40 bg-slate-900/50 md:hidden" />
      )}

      {/* Main content column */}
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <V2HubHeader
          navOpen={mobileNavOpen}
          onOpenNav={openNav}
          hamburgerRef={hamburgerRef}
          chatButtonRef={chatButtonRef}
          chatOpen={opsChatOpen}
          onOpenChat={openChat}
          onOpenWithMessage={openChatWithMessage}
        />
        {/* Task 660 — admins + PMs: who is out today */}
        {userRole && ["manager", "pm"].includes(tierForRole(userRole) ?? "") && <WhosOutStrip />}
        {/* Row below header: scrollable page + OpsChat panel */}
        <div className="flex flex-1 overflow-hidden min-h-0">
          <main className="flex-1 overflow-y-auto scrollbar-light">
            {children}
          </main>
          {/* OpsChat is below the header — shares the same row as main */}
          <OpsChat open={opsChatOpen} onClose={closeChat} trigger={chatTrigger} displayName={displayName} />
        </div>
      </div>
    </div>
  );

  // Task 209 introduced timer + break tracking as developer-only. Task 293 opened it to every
  // role — TimerProvider now always mounts (and always polls active_timers) hub-wide. TimerProvider
  // keeps wrapping the whole shell since V2HubHeader (rendered inside `shell`, several levels
  // deep) needs useTimer() for the header-docked timer widget (task 300).
  return (
    <PresenceProvider userId={userId ?? null} isTestUser={isTestUser === true}>
      <TimerProvider>
        {shell}
      </TimerProvider>
    </PresenceProvider>
  );
}
