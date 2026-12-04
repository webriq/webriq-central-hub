// Task 535 — the Projects nav panel's collapsed (rail) choice lives in a cookie, so the server renders
// the right width on a hard reload and the loading skeletons match. projects/layout.tsx reads it into
// `data-projects-panel` on a `group/projects` wrapper; the panel and its skeletons switch width with
// `group-data-[projects-panel=collapsed]/projects:` classes. Plain module: the layout (server) reads
// the constants, the collapse buttons (client) call setPanelCollapsed().
export const PANEL_COOKIE = "hub_projects_panel";
export const PANEL_ATTR = "data-projects-panel";

export function panelStateFromCookie(value: string | undefined): "collapsed" | "open" {
  return value === "collapsed" ? "collapsed" : "open";
}

/** Client only: rewrite the cookie and the wrapper attribute in place — no React state, no re-render. */
export function setPanelCollapsed(collapsed: boolean) {
  const value = collapsed ? "collapsed" : "open";
  document.cookie = `${PANEL_COOKIE}=${value}; path=/; max-age=31536000; samesite=lax`;
  document.querySelector(`[${PANEL_ATTR}]`)?.setAttribute(PANEL_ATTR, value);
}
