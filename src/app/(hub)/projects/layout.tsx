import { cookies } from "next/headers";
import { PANEL_COOKIE, panelStateFromCookie } from "./_nav-panel/_panel-cookie";

// Task 535 — carries the nav panel's collapsed choice (cookie) as `data-projects-panel` so the
// panel and every loading skeleton under /projects render the same width on the server.
// `contents`: the wrapper has no box of its own, so it can't affect any /projects page's layout;
// it only exists for the `group/projects` selector. The collapse toggle updates the attribute in
// place (setPanelCollapsed() in _nav-panel/_panel-cookie.ts), and layouts persist across navigation, so it stays in sync.
export default async function ProjectsLayout({ children }: { children: React.ReactNode }) {
  const state = panelStateFromCookie((await cookies()).get(PANEL_COOKIE)?.value);
  return (
    <div data-projects-panel={state} className="group/projects contents">
      {children}
    </div>
  );
}
