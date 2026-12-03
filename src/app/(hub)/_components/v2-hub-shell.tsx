"use client";

import { useState, useCallback, useEffect } from "react";
import V2HubSidebar from "./v2-hub-sidebar";
import V2HubHeader from "./v2-hub-header";
import OpsChat from "./ops-chat";
import PushPermissionPrompt from "@/components/hub/push-permission-prompt";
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
  const [chatTrigger, setChatTrigger] = useState<{ message: string; ts: number } | null>(null);

  const openChat  = useCallback(() => setOpsChatOpen(true),  []);
  const closeChat = useCallback(() => setOpsChatOpen(false), []);

  const openChatWithMessage = useCallback((message: string) => {
    setChatTrigger({ message, ts: Date.now() });
    setOpsChatOpen(true);
  }, []);

  // ⌘K shortcut
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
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
      <V2HubSidebar userRole={userRole} departmentName={departmentName} displayName={displayName} avatarUrl={avatarUrl} hasDirectReports={hasDirectReports} isTestUser={isTestUser} />

      {/* Main content column */}
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        <V2HubHeader
          chatOpen={opsChatOpen}
          onOpenChat={openChat}
          onOpenWithMessage={openChatWithMessage}
        />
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
