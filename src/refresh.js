// Refresh planning (pure, unit-tested): what the HUD Refresh button
// really does in each mode. It never fakes freshness — GitHub modes
// clear the session scan cache and rescan, live mode reconnects and
// waits for a fresh server snapshot, demo restarts demo state.
export const REFRESH_MARKER = "clan3d-refresh-v8";
export const CACHE_PREFIXES = ["clan3d.scan.", "clan3d.owner."];

export function planRefresh({ mode, route = null, liveUrl = "" } = {}) {
  switch (mode) {
    case "repo":
      return { action: "rescan", clearCache: true,
        label: route?.owner && route?.repo
          ? `Refreshing ${route.owner}/${route.repo} — rescanning GitHub (cache bypassed)…`
          : "Refreshing — rescanning GitHub (cache bypassed)…" };
    case "owner":
      return { action: "rescan", clearCache: true,
        label: route?.owner
          ? `Refreshing ${route.owner} — reloading repos from GitHub (cache bypassed)…`
          : "Refreshing — reloading repos from GitHub (cache bypassed)…" };
    case "live":
      return liveUrl
        ? { action: "reconnect", clearCache: false,
            label: "Refreshing — reconnecting to the event server for a fresh snapshot…" }
        : { action: "none", clearCache: false,
            label: "No live events URL is set — add one in Settings to refresh live agents." };
    case "demo-workflow":
      return { action: "restart-demo", clearCache: false, demo: "workflow",
        label: "Refreshing — restarting the simulated workflow demo…" };
    case "demo":
    default:
      return { action: "restart-demo", clearCache: false, demo: "1",
        label: "Refreshing — restarting the demo clan…" };
  }
}

// Session-cache keys a GitHub refresh must drop so the rescan really
// hits the API instead of serving the 10-minute cached scan.
export function cacheKeysToClear(keys = []) {
  return keys.filter(k => CACHE_PREFIXES.some(p => String(k).startsWith(p)));
}

export function formatUpdated(at, now = Date.now()) {
  if (!at) return "Not updated yet";
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const ageMin = Math.floor((now - at) / 60000);
  if (ageMin < 1) return `Updated ${time} · just now`;
  if (ageMin === 1) return `Updated ${time} · 1 min ago`;
  if (ageMin < 60) return `Updated ${time} · ${ageMin} min ago`;
  return `Updated ${time}`;
}

export function refreshFeedback({ mode, ok, requestsUsed = null,
  rateRemaining = null, agents = null, error = "" } = {}) {
  if (!ok) return `Refresh failed${error ? `: ${error}` : ""} — showing previous data.`;
  if (mode === "repo" || mode === "owner")
    return `Refreshed from GitHub · ${requestsUsed ?? "—"} API requests` +
      (rateRemaining != null ? ` · rate remaining ${rateRemaining}` : "");
  if (mode === "live")
    return `Live snapshot refreshed · ${agents ?? 0} agent${agents === 1 ? "" : "s"} connected`;
  return "Demo restarted (simulated data)";
}
