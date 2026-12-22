// Clan3D bootstrap: chooses the data source (demo sample / GitHub project
// scan / .clan3d.json / live events), maps it to office config, and starts
// the genericised viewer engine (src/engine.js) with it. The engine boots
// once per page; opening another repo after boot reloads with the scan
// cached in sessionStorage, so the office is always built from real data.
import * as THREE from "three";
import { demoConfig, validateConfig } from "./config.js";
import { fetchRepoScan, fetchRepoConfig, fetchOwnerScan, LANG_COLORS, roomForPath } from "./github.js";
import { parseLocationRoute, parseSwapInput, swapUrlFor, bookmarkletCode,
  resolveRefSegments, resolveEntry, selectionForRoute, ENTRY_MARKER } from "./route.js";
import { demoOfficeConfig, scanToOfficeConfig, configToOfficeConfig, ownerToOfficeConfig, liveOfficeConfig, engineActivityFor, esc } from "./office-config.js";
import { applyEvent } from "./events.js";
import { markStaleAgents, STALE_DEFAULT_MS } from "./office-life.js";
import { nextFloorView, floorViewLabel } from "./scaling.js";
import { planRefresh, cacheKeysToClear, formatUpdated, refreshFeedback, REFRESH_MARKER, staleWarningState, staleSnoozeUntil } from "./refresh.js";

window.THREE = THREE;
const $ = (s) => document.querySelector(s);
let engineStarted = false;
let clanState = null;      // scan state (repo mode) for Files/Scan panels
let ownerState = null;     // owner view state for Repos panel
let eventState = null;     // reducer state for live events
let demoTimer = null, eventSource = null, socket = null;

// Domain-swap routing: this page may have been reached by swapping
// github.com for this host in any repo URL (deep paths included).
const { route: bootRoute, basePath } = parseLocationRoute(location);
const swapOrigin = location.origin;
const bmCode = bookmarkletCode(swapOrigin, basePath);
console.info(ENTRY_MARKER, REFRESH_MARKER); // direct-office entry + refresh button
// Last owner/repo the user opened; root reopens it directly.
const SELECTION_KEY = "clan3d.lastSelection";
let currentMode = null; // "demo" | "owner" | "repo" | "live" | "demo-workflow"
let currentRoute = bootRoute, currentLiveUrl = "", lastUpdatedAt = null, refreshing = false;
function markUpdated(at = Date.now()) {
  lastUpdatedAt = at;
  const el = $("#clanUpdated");
  if (el) el.textContent = formatUpdated(lastUpdatedAt);
  updateStaleBanner();
}
// Stale warning: snoozed for the session after a completed Refresh or
// a dismiss tap; only the small updated-time label remains. Storage
// failures must never break the office — snooze falls back to memory.
const STALE_SNOOZE_KEY = "clan3d.staleSnoozedUntil";
let staleSnoozedUntilMem = 0;
function staleSnoozedUntil() {
  try { return Math.max(staleSnoozedUntilMem,
    Number(sessionStorage.getItem(STALE_SNOOZE_KEY)) || 0); }
  catch { return staleSnoozedUntilMem; }
}
function snoozeStaleWarning() {
  staleSnoozedUntilMem = staleSnoozeUntil();
  try { sessionStorage.setItem(STALE_SNOOZE_KEY, String(staleSnoozedUntilMem)); } catch {}
  updateStaleBanner();
}
function updateStaleBanner() {
  const banner = $("#clanStaleBanner");
  if (!banner) return;
  const { show } = staleWarningState({ updatedAt: lastUpdatedAt,
    snoozedUntil: staleSnoozedUntil() });
  banner.hidden = !show;
  if (show) $("#clanStaleText").textContent =
    `Data may be stale · ${formatUpdated(lastUpdatedAt)} · tap Refresh`;
}
setInterval(() => { if (lastUpdatedAt) markUpdated(lastUpdatedAt); }, 30000);
function rememberSelection(sel) {
  try { localStorage.setItem(SELECTION_KEY, JSON.stringify(sel)); } catch {}
}
function storedSelection() {
  try { return localStorage.getItem(SELECTION_KEY); } catch { return null; }
}

async function bootOffice(officeCfg) {
  if (engineStarted) return;
  engineStarted = true;
  const { startOffice } = await import("./engine.js");
  startOffice(officeCfg);
  // Smart scaling: floor toggle appears only when the plan has 2+ floors
  const fb = $("#clanFloorBtn");
  const maxFloor = officeCfg.scaling?.floors || 1;
  if (fb && maxFloor > 1) {
    fb.hidden = false;
    let state = 1;
    const render = () => {
      fb.textContent = floorViewLabel(state, maxFloor) + " \u25be";
      fb.setAttribute("aria-pressed", state !== 1 ? "true" : "false");
      fb.title = "Switch floor view (now " + floorViewLabel(state, maxFloor) + ")";
      fb.classList.toggle("active", state !== 1);
    };
    render();
    window.Clan3DEngine?.setFloorView(state);
    fb.addEventListener("click", () => {
      state = nextFloorView(state, maxFloor);
      window.Clan3DEngine?.setFloorView(state);
      render();
    });
  }
}
function toast(msg) {
  const t = $("#toast");
  if (t) { t.textContent = msg; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 4200); }
}

// ---------- Demo ----------
function startDemo() {
  currentMode = "demo";
  clanState = null; ownerState = null;
  $("#clanFilesBtn").hidden = true; $("#clanScanBtn").hidden = true;
  $("#clanReposBtn").hidden = true; $("#clanOwnerBtn").hidden = true;
  bootOffice(demoOfficeConfig()).then(() => {
    markUpdated();
    const script = [
      ["atlas", "meeting", "Reviewing PR #42 with Echo (demo)"], ["echo", "desk", "Applying review fixes (demo)"],
      ["nova", "desk", "Writing the provider comparison (demo)"], ["pixel", "canteen", "Coffee break (demo)"],
      ["bolt", "desk", "Running the next test batch (demo)"], ["atlas", "research", "Investigating a flaky test (demo)"],
      ["pixel", "desk", "Back to the landing page (demo)"], ["echo", "gaming", "Review queue clear (demo)"],
      ["bolt", "canteen", "Lunch (demo)"], ["nova", "meeting", "Sync with Sage on roadmap (demo)"],
    ];
    let i = 0;
    clearInterval(demoTimer);
    // Rest rush (demo): four agents head to rest together — each reserves
    // its own seat beside the others, nobody overlaps.
    setTimeout(() => {
      ["atlas", "echo", "nova", "pixel"].forEach(id =>
        window.Clan3DEngine?.applyAgentUpdate(id, { activity: "gaming", label: "Rest rush (demo)" }));
      toast("Demo rest rush — four agents, four reserved seats, no overlap");
      setTimeout(() => ["atlas", "echo", "nova", "pixel"].forEach(id =>
        window.Clan3DEngine?.applyAgentUpdate(id, { activity: "desk", label: "Back to desk (demo)" })), 16000);
    }, 24000);
    demoTimer = setInterval(() => {
      const [id, activity, task] = script[i++ % script.length];
      window.Clan3DEngine?.applyAgentUpdate(id, { activity, task, credits: 4000 + Math.floor(Math.random() * 9000) });
    }, 6500);
  });
}

// ---------- GitHub project scan ----------
const SCAN_STEPS = [
  ["repo", "Repository"], ["tree", "Every file (tree)"], ["languages", "Languages"],
  ["manifests", "README + manifests"], ["people", "Contributors by commit paths"], ["done", "Office built"],
];
const OWNER_STEPS = [
  ["repo", "Profile"], ["tree", "All public repos"],
  ["people", "Recent public activity"], ["done", "Office built"],
];
let activeSteps = SCAN_STEPS;
function showScan(owner, repo) {
  const ov = $("#scanOverlay"); ov.hidden = false;
  activeSteps = repo ? SCAN_STEPS : OWNER_STEPS;
  $("#scanTitle").textContent = repo ? `Scanning ${owner}/${repo}…`
    : `Loading ${owner}'s repos…`;
  $("#scanSteps").innerHTML = activeSteps.map(([id, label]) => `<li data-step="${id}">${label}</li>`).join("");
  $("#scanMeta").textContent = "";
}
function scanProgress(p) {
  const order = activeSteps.map(s => s[0]);
  const idx = order.indexOf(p.step);
  document.querySelectorAll("#scanSteps li").forEach((li, i) => {
    li.classList.toggle("done", i < idx || p.step === "done" || p.step === "cache");
    if (i === idx && p.label) li.textContent = p.label;
  });
  $("#scanMeta").textContent =
    `GitHub API requests used: ${p.requests ?? "—"}` +
    (p.rateRemaining != null ? ` · rate remaining: ${p.rateRemaining}` : "") +
    " · README/manifests via raw (no API quota)";
}
async function openRepo(route) {
  const { owner, repo } = route;
  if (engineStarted) {
    // Engine already built for another office: reload at the swapped URL
    // (scan is cached, so the office rebuilds fast from real data).
    location.href = swapUrlFor(swapOrigin, basePath, route);
    return;
  }
  clearInterval(demoTimer);
  showScan(owner, repo);
  try {
    const token = localStorage.getItem("clan3d.githubToken") || "";
    const [clan, rawConfig] = await Promise.all([
      fetchRepoScan(owner, repo, token, scanProgress,
        { branch: route.branch, refSegments: route.refSegments }),
      fetchRepoConfig(owner, repo, route.branch),
    ]);
    clanState = clan;
    currentMode = "repo"; currentRoute = route; markUpdated();
    rememberSelection(selectionForRoute(route));
    let officeCfg = scanToOfficeConfig(clan);
    if (rawConfig) {
      const v = validateConfig(rawConfig);
      if (v.ok) officeCfg = configToOfficeConfig(v.config, clan);
      else toast(`.clan3d.json is invalid (${v.errors[0]}) — using project scan`);
    }
    $("#scanOverlay").hidden = true;
    $("#clanFilesBtn").hidden = false; $("#clanScanBtn").hidden = false;
    $("#clanReposBtn").hidden = true;
    const ownerBtn = $("#clanOwnerBtn");
    ownerBtn.hidden = false;
    ownerBtn.textContent = `← ${owner}`;
    ownerBtn.title = `All ${owner} repos (owner office)`;
    ownerBtn.onclick = () => {
      location.href = swapUrlFor(swapOrigin, basePath, { owner, repo: null, view: "owner" });
    };
    // Show the clean swapped URL in the address bar, whatever form
    // (path, 404 query redirect, pasted URL) brought us here.
    const events = new URLSearchParams(location.search).get("events");
    history.replaceState(null, "", swapUrlFor("", basePath, route) +
      (events ? `?events=${encodeURIComponent(events)}` : ""));
    await bootOffice(officeCfg);
    const s = clan.scan.summary;
    toast(`Scanned ${s.files} files · ${s.folders} folders · ${s.languages} languages` +
      (clan.scan.branch && clan.scan.branch !== clan.scan.repo.defaultBranch
        ? ` · branch ${clan.scan.branch}` : "") +
      (clan.scan.fromCache ? " (session cache)" : ` · ${clan.scan.requestsUsed} API requests`));
    if (sessionStorage.getItem("clan3d.justRefreshed")) {
      sessionStorage.removeItem("clan3d.justRefreshed");
      snoozeStaleWarning();
      toast(refreshFeedback({ mode: "repo", ok: true,
        requestsUsed: clan.scan.requestsUsed, rateRemaining: clan.scan.rateRemaining }));
    }
    if (clan.scan.branchFallback)
      toast(`Branch from the URL was not found — scanned ${clan.scan.branch} instead`);
    focusRoute(route, clan);
  } catch (e) {
    $("#scanOverlay").hidden = true;
    showEntryError(e.message, route);
  }
}

// ---------- Owner view: /owner -> all repos, one office ----------
async function openOwner(route) {
  if (engineStarted) {
    location.href = swapUrlFor(swapOrigin, basePath, route);
    return;
  }
  clearInterval(demoTimer);
  showScan(route.owner, null);
  try {
    const token = localStorage.getItem("clan3d.githubToken") || "";
    const clan = await fetchOwnerScan(route.owner, token, scanProgress);
    ownerState = clan;
    currentMode = "owner"; currentRoute = route; markUpdated();
    rememberSelection(selectionForRoute(route));
    $("#scanOverlay").hidden = true;
    $("#clanReposBtn").hidden = false;
    $("#clanFilesBtn").hidden = true; $("#clanScanBtn").hidden = true;
    $("#clanOwnerBtn").hidden = true;
    const events = new URLSearchParams(location.search).get("events");
    history.replaceState(null, "", swapUrlFor("", basePath, route) +
      (events ? `?events=${encodeURIComponent(events)}` : ""));
    await bootOffice(ownerToOfficeConfig(clan, basePath.replace(/\/$/, "")));
    toast(`${clan.profile.login}: ${clan.listedRepos} repos listed · ` +
      `${clan.roomRepos.length} rooms (most recently active)` +
      (clan.fromCache ? " · session cache" : ` · ${clan.requestsUsed} API requests`) +
      (clan.includesPrivate ? " · private included" : ""));
    if (sessionStorage.getItem("clan3d.justRefreshed")) {
      sessionStorage.removeItem("clan3d.justRefreshed");
      snoozeStaleWarning();
      toast(refreshFeedback({ mode: "owner", ok: true,
        requestsUsed: clan.requestsUsed, rateRemaining: clan.rateRemaining }));
    }
    if (clan.totalRepos > clan.listedRepos)
      toast(`Showing ${clan.listedRepos} of ${clan.totalRepos} repos (most recently pushed first)`);
  } catch (e) {
    $("#scanOverlay").hidden = true;
    showEntryError(e.message, route);
  }
}
function openRoute(route) {
  if (route.view === "owner" || !route.repo) openOwner(route);
  else openRepo(route);
}
function showRepos() {
  if (!ownerState) return;
  const p = ownerState.profile;
  openPanel(`Repos — ${p.login}`, `
    <p>${esc(p.name)}${p.bio ? " · " + esc(p.bio) : ""}<br>
    ${ownerState.listedRepos} repos listed · ${ownerState.roomRepos.length} rendered as rooms
    (most recently active; forks/archived deprioritised, never hidden)
    ${ownerState.includesPrivate ? "<br>Private repos included via your token."
      : "<br>Public repos only — your own token in Settings adds private repos."}
    <br>API requests: ${ownerState.fromCache ? "0 (cache)" : ownerState.requestsUsed ?? "—"}
    · rate remaining ${ownerState.rateRemaining ?? "—"}</p>
    <input id="repoSearch" type="search" placeholder="Search repos…" aria-label="Search repos">
    <div id="repoList"></div>`);
  const list = $("#repoList");
  const render = (q) => {
    const repos = ownerState.repos.filter(r =>
      !q || r.name.toLowerCase().includes(q) || (r.language || "").toLowerCase().includes(q));
    list.innerHTML = repos.map(r => `
      <div class="fileRow" data-repo="${esc(r.name)}">
        <span class="langDot" style="background:${LANG_COLORS[r.language] || LANG_COLORS.Other}"></span>
        <span><strong>${esc(r.name)}</strong>${r.inOffice ? " · room" : ""}
          ${r.fork ? " · fork" : ""}${r.archived ? " · archived" : ""}${r.private ? " · private" : ""}
          <br><small>${esc(r.language || "—")} · ★ ${r.stars} · pushed ${esc(r.lastPush)}</small></span>
        <small>Open office →</small>
      </div>`).join("") || "<p>No repos match.</p>";
    list.querySelectorAll(".fileRow").forEach(row => row.onclick = () => {
      location.href = swapUrlFor(swapOrigin, basePath,
        { owner: p.login, repo: row.dataset.repo, view: "office" });
    });
  };
  render("");
  $("#repoSearch").oninput = (e) => render(e.target.value.trim().toLowerCase());
}

// Deep swapped link (/blob/…, /issues/…, /actions…): after the office
// loads, open the matching panel focused on exactly what was linked.
function focusRoute(route, clan) {
  const scan = clan.scan;
  let { filePath, folderPath } = route;
  if (route.refSegments?.length && (route.view === "blob" || route.view === "tree")) {
    const resolved = resolveRefSegments(route.refSegments, scan.branches);
    if (route.view === "blob") filePath = resolved.path || filePath;
    else folderPath = resolved.path || folderPath;
  }
  if (route.view === "blob" && filePath) {
    const room = roomForPath(filePath, clan.rooms);
    showFiles({ focus: filePath });
    toast(room ? `${filePath} lives in the ${room.label} room` : `${filePath} — open floor / boards`);
  } else if (route.view === "tree" && folderPath) {
    const room = roomForPath(folderPath, clan.rooms);
    showFiles({ prefix: folderPath });
    toast(room ? `${folderPath}/ is in the ${room.label} room` : `Showing files under ${folderPath}/`);
  } else if (route.view === "issues" || route.view === "pull") {
    showIssuesPulls(route);
  } else if (route.view === "actions") {
    showScanSummary({ runId: route.runId });
  } else if (route.view === "releases") {
    showScanSummary({ tag: route.tag });
  } else if (route.view === "branches" || route.view === "commits" ||
             route.view === "wiki" || route.view === "discussions") {
    showScanSummary({});
    toast(`${route.view[0].toUpperCase() + route.view.slice(1)} — full detail on GitHub, office shows the project`);
  }
}
function showIssuesPulls(route) {
  const scan = clanState.scan;
  const isIssues = route.view === "issues";
  const items = isIssues ? scan.issues : scan.pulls;
  const kind = isIssues ? "issues" : "pull";
  const rows = items.map(i => `
    <div class="kv${route.number === i.number ? " focused" : ""}">
      <span>#${i.number} ${esc(i.title)}</span>
      <strong><a target="_blank" rel="noopener"
        href="https://github.com/${esc(scan.repo.fullName)}/${kind}/${i.number}">@${esc(i.login)} ↗</a></strong>
    </div>`).join("");
  const missing = route.number && !items.some(i => i.number === route.number)
    ? `<p>#${route.number} is not among the ${items.length} open ${isIssues ? "issues" : "PRs"} scanned —
       <a target="_blank" rel="noopener"
         href="https://github.com/${esc(scan.repo.fullName)}/${kind}/${route.number}">open it on GitHub ↗</a></p>` : "";
  openPanel(`${isIssues ? "Issues" : "Pull requests"} — ${scan.repo.fullName}`,
    missing + (rows || `<p>No open ${isIssues ? "issues" : "pull requests"}.</p>`));
}

// ---------- Panels: Files explorer / Scan summary / Settings ----------
const panel = $("#clanPanel"), panelTitle = $("#clanPanelTitle"), panelBody = $("#clanPanelBody");
function openPanel(title, html) { panelTitle.textContent = title; panelBody.innerHTML = html; panel.hidden = false; }
$("#clanPanelClose").onclick = () => { panel.hidden = true; };
const fmtBytes = (b) => b >= 1e6 ? (b / 1e6).toFixed(1) + " MB" : b >= 1e3 ? (b / 1e3).toFixed(1) + " KB" : (b || 0) + " B";

function showFiles(opts = {}) {
  if (!clanState) return;
  const scan = clanState.scan;
  const focusRoom = opts.focus ? roomForPath(opts.focus, clanState.rooms) : null;
  openPanel(`Files — ${scan.repo.fullName}`, `
    <p>${scan.summary.files} files scanned · ${scan.summary.folders} folders · ${fmtBytes(scan.summary.totalBytes)}
    ${scan.branch ? ` · branch <strong>${esc(scan.branch)}</strong>` : ""}
    ${scan.summary.truncated ? "<br><strong>Tree truncated by GitHub — list is partial.</strong>" : ""}
    ${scan.filesCapped ? "<br>Showing first 5,000 files." : ""}</p>
    ${opts.focus ? `<p>Linked file: <strong>${esc(opts.focus)}</strong> —
      ${focusRoom ? `office room: <strong>${esc(focusRoom.label)}</strong>` : "open floor / boards"}</p>` : ""}
    ${opts.prefix ? `<p>Linked folder: <strong>${esc(opts.prefix)}/</strong></p>` : ""}
    <input id="fileSearch" type="search" placeholder="Search files…" aria-label="Search files">
    <div id="fileList"></div>`);
  const list = $("#fileList");
  const render = (q) => {
    const files = scan.files.filter(f => !q || f.path.toLowerCase().includes(q)).slice(0, 200);
    list.innerHTML = files.map(f => `
      <div class="fileRow${opts.focus === f.path ? " focused" : ""}" data-path="${esc(f.path)}">
        <span class="langDot" style="background:${LANG_COLORS[f.lang] || LANG_COLORS.Other}"></span>
        <span>${esc(f.path)}</span><small>${fmtBytes(f.size)}</small>
      </div>`).join("") || "<p>No files match.</p>";
    list.querySelectorAll(".fileRow").forEach(row => row.onclick = () => showFileDetail(row.dataset.path));
    list.querySelector(".fileRow.focused")?.scrollIntoView({ block: "center" });
  };
  const initial = (opts.focus || opts.prefix || "").toLowerCase();
  $("#fileSearch").value = opts.focus || opts.prefix || "";
  render(initial);
  $("#fileSearch").oninput = (e) => render(e.target.value.trim().toLowerCase());
}
function showFileDetail(path) {
  const scan = clanState.scan;
  const f = scan.files.find(x => x.path === path);
  const room = roomForPath(path, clanState.rooms);
  openPanel(path.split("/").pop(), `
    <div class="kv"><span>Path</span><strong>${esc(path)}</strong></div>
    <div class="kv"><span>Size</span><strong>${fmtBytes(f?.size)}</strong></div>
    <div class="kv"><span>Language</span><strong>${esc(f?.lang || "Other")}</strong></div>
    <div class="kv"><span>Office room</span><strong>${room ? esc(room.label) : "Open floor / boards"}</strong></div>
    <p style="margin-top:10px"><a target="_blank" rel="noopener"
      href="https://github.com/${esc(scan.repo.fullName)}/blob/${esc(scan.branch || scan.repo.defaultBranch)}/${path.split("/").map(encodeURIComponent).join("/")}">
      Open on GitHub ↗</a></p>
    <button id="backFiles" class="primary" style="width:100%">Back to files</button>`);
  $("#backFiles").onclick = showFiles;
}
function showScanSummary(focus = {}) {
  if (!clanState) return;
  const s = clanState.scan;
  const runs = (s.runs || []).map(r => `
    <div class="kv"><span>${esc(r.name)} — ${esc(r.status === "completed" ? r.conclusion : r.status)}</span>
    <strong>@${esc(r.actor)}</strong></div>`).join("");
  const langs = s.languages.map(l => `<div class="kv"><span>${esc(l.name)}</span><strong>${l.pct}%</strong></div>`).join("");
  const manifests = s.manifests.map(m => `<div class="kv"><span>${esc(m.path)}</span><strong>${m.depCount} deps${m.scripts?.length ? " · " + m.scripts.length + " scripts" : ""}</strong></div>`).join("");
  const rooms = clanState.rooms.map(r => `<div class="kv"><span>${esc(r.label)}</span><strong>${esc(r.path)}/ · ${r.fileCount} files</strong></div>`).join("");
  const extra = clanState.extraFolders.length
    ? `<h3>More folders (not rooms)</h3>` + clanState.extraFolders.map(f =>
        `<div class="kv"><span>${esc(f.path)}/</span><strong>${f.files} files</strong></div>`).join("") : "";
  openPanel(`Project scan — ${s.repo.fullName}`, `
    <p>${esc(s.repo.description || s.readme.intro || "")}</p>
    <div class="kv"><span>Files / folders</span><strong>${s.summary.files} / ${s.summary.folders}${s.summary.truncated ? " (truncated)" : ""}</strong></div>
    <div class="kv"><span>Stars / forks</span><strong>${s.repo.stars ?? "—"} / ${s.repo.forks ?? "—"}</strong></div>
    <div class="kv"><span>Branches</span><strong>${s.branches.length} (default ${esc(s.repo.defaultBranch)})</strong></div>
    <div class="kv"><span>Scanned branch</span><strong>${esc(s.branch || s.repo.defaultBranch)}${s.branchFallback ? " (URL branch not found)" : ""}</strong></div>
    <div class="kv${focus.tag ? " focused" : ""}"><span>Latest release</span><strong>${s.release ? esc(s.release.tag) : "—"}${focus.tag && s.release?.tag !== focus.tag ? ` (linked: ${esc(focus.tag)})` : ""}</strong></div>
    <div class="kv"><span>Licence</span><strong>${esc(s.repo.licence || "—")}</strong></div>
    <div class="kv"><span>API requests</span><strong>${s.fromCache ? "0 (cache)" : s.requestsUsed} · remaining ${s.rateRemaining ?? "—"}</strong></div>
    <h3>Rooms from folders</h3>${rooms}${extra}
    <h3>Languages</h3>${langs || "<p>—</p>"}
    <h3>Manifests</h3>${manifests || "<p>None found.</p>"}
    <h3>Workflows</h3><p>${s.workflows.length ? s.workflows.map(esc).join("<br>") : "No GitHub Actions workflows."}</p>
    <h3>Recent Actions runs${focus.runId ? ` (linked run ${esc(focus.runId)})` : ""}</h3>${runs || "<p>No workflow runs.</p>"}`);
}
function showSettings() {
  openPanel("Settings", `
    <h3>GitHub token (optional)</h3>
    <p>Raises the GitHub API limit (60 → 5,000/hr) and unlocks private repos. Stored only in this
       browser's localStorage, sent only to api.github.com. Use a fine-grained read-only token.</p>
    <input id="tokenInput" type="password" placeholder="github_pat_…" value="${esc(localStorage.getItem("clan3d.githubToken") || "")}">
    <h3>Live agent workflow</h3>
    <p>Run your running agents (Claude Code, any provider) in this office:
       start the reference server (<code>node server/server.js</code>), install the
       Claude Code hooks (<code>node adapters/claude-code/install.mjs</code>), then
       open <code>?live=http://localhost:8787/events</code>. Rooms appear per
       project, subagents sit beside their parent, permission requests queue
       at the owner cabin. Full guide: <code>docs/AGENT-WORKFLOW.md</code>.</p>
    <input id="eventsInput" type="text" placeholder="http://localhost:8787/events" value="${esc(localStorage.getItem("clan3d.eventsUrl") || "")}">
    <button id="saveSettings" class="primary" style="width:100%">Save &amp; open live office</button>
    <button id="workflowDemoBtn" class="ghostBtn" style="width:100%">Preview Claude workflow (simulated demo)</button>`);
  $("#saveSettings").onclick = () => {
    localStorage.setItem("clan3d.githubToken", $("#tokenInput").value.trim());
    const url = $("#eventsInput").value.trim();
    localStorage.setItem("clan3d.eventsUrl", url);
    panel.hidden = true;
    if (url) location.href = `${location.origin}${basePath}?live=${encodeURIComponent(url)}`;
    else toast("Settings saved");
  };
  $("#workflowDemoBtn").onclick = () => {
    location.href = `${location.origin}${basePath}?demo=workflow`;
  };
}

// ---------- Live event adapter ----------
function stopLive() { eventSource?.close(); eventSource = null; socket?.close(); socket = null; }
function ensureEventState() {
  if (!eventState) {
    const agents = {};
    (window.Clan3DEngine?.agents || []).forEach(a => {
      agents[a.id] = { id: a.id, name: a.agentName || a.project, project: a.project, credits: a.credits };
    });
    eventState = { agents, feed: [] };
  }
  return eventState;
}
let liveBootResolve = null;
function dispatchEvent(event) {
  if (event?.type === "snapshot") {
    eventState = { agents: {}, feed: event.feed || [] };
    (event.agents || []).forEach(a => { eventState.agents[a.id] = a; });
    if (liveBootResolve) { const r = liveBootResolve; liveBootResolve = null; r(); }
    else if (currentMode === "live" || currentMode === "demo-workflow") syncLiveAgents();
    return;
  }
  ensureEventState();
  const { state: next, error } = applyEvent(eventState, event);
  if (error) { console.warn("Clan3D event rejected:", error, event); return; }
  eventState = next;
  if (currentMode === "live" || currentMode === "demo-workflow") { syncLiveAgents(event); return; }
  const a = next.agents[event.agentId];
  if (!a || event.type === "feed.message") return;
  window.Clan3DEngine?.applyAgentUpdate(event.agentId, {
    task: a.task, state: a.status === "needs_permission" ? "permission" : a.status,
    activity: engineActivityFor(a.activity),
    credits: event.type === "credits.used" ? event.credits : null,
    permissionRequest: a.activity === "needs_permission" ? a.task : "",
    offline: event.type === "agent.offline",
    label: a.tool ? `${a.name} · ${a.tool}` : a.task?.slice(0, 42),
  });
}
// Live mode: allocation decides rooms/desks; new projects build rooms,
// new agents take team desks, overflow is listed in the activity note.
function syncLiveAgents(lastEvent) {
  const cfg = liveOfficeConfig(eventState, { demo: currentMode === "demo-workflow" });
  const engine = window.Clan3DEngine;
  if (!engine) return;
  const wanted = new Map(cfg.agents.map(u => [u.id, u]));
  const newlyAdded = new Set();
  for (const unit of cfg.agents) {
    if (!engine.agents.some(a => a.id === unit.id)) { engine.addAgent(unit); newlyAdded.add(unit.id); }
  }
  for (const a of [...engine.agents]) {
    if (!wanted.has(a.id) && eventState.agents[a.id]?.status === "offline")
      engine.applyAgentUpdate(a.id, { offline: true });
  }
  if (lastEvent?.agentId && wanted.has(lastEvent.agentId) && !newlyAdded.has(lastEvent.agentId)) {
    const a = eventState.agents[lastEvent.agentId];
    engine.applyAgentUpdate(lastEvent.agentId, {
      task: a.task,
      state: a.status === "needs_permission" ? "permission" : a.status,
      activity: engineActivityFor(a.activity),
      credits: lastEvent.type === "credits.used" ? lastEvent.credits : null,
      permissionRequest: a.permissionRequest || "",
      offline: lastEvent.type === "agent.offline",
      label: a.tool ? `${a.name} · ${a.tool}` : (a.task || a.name)?.slice(0, 42),
    });
  }
  const badge = document.getElementById("conceptBadge");
  if (badge) badge.textContent = cfg.badge;
  const statusEl = document.querySelector("#statusLine span:last-child");
  if (statusEl) statusEl.textContent = cfg.statusLine;
  const note = document.getElementById("activityNote");
  if (note) note.textContent = cfg.activityNote;
  const alloc = cfg.allocation;
  if (alloc?.permissionQueue.length)
    toast(`Permission queue: ${alloc.permissionQueue.length} waiting — ${alloc.permissionQueue[0].name}: ${alloc.permissionQueue[0].request}`);
}
// Heartbeat/staleness (live mode): a working agent silent past the
// timeout (?staleMin=, default 5) is marked Quiet with "last event Xm
// ago" — a stopped agent never keeps showing as working/typing.
let staleTimer = null;
function staleTimeoutMs() {
  const q = Number(new URLSearchParams(location.search).get("staleMin"));
  return q > 0 ? q * 60000 : STALE_DEFAULT_MS;
}
function sweepStaleAgents() {
  if (!eventState) return;
  const changed = markStaleAgents(eventState.agents, Date.now(), staleTimeoutMs());
  for (const id of changed) {
    const a = eventState.agents[id];
    if (Date.now() >= staleSnoozedUntil())
      toast(`${a.name || id} went quiet — ${a.lastEventLabel} (stale)`);
    if (currentMode === "live" || currentMode === "demo-workflow") syncLiveAgents();
    window.Clan3DEngine?.applyAgentUpdate(id, { state: "quiet", activity: "gaming",
      label: `Quiet · ${a.lastEventLabel}` });
  }
}
async function startLive(url) {
  currentMode = "live"; currentLiveUrl = url;
  clanState = null; ownerState = null;
  $("#clanFilesBtn").hidden = true; $("#clanScanBtn").hidden = true;
  $("#clanReposBtn").hidden = true; $("#clanOwnerBtn").hidden = true;
  eventState = { agents: {}, feed: [] };
  connectEvents(url);
  // Wait briefly for the server snapshot so rooms boot from real state;
  // agents arriving later are added dynamically either way.
  await Promise.race([
    new Promise(r => { liveBootResolve = r; }),
    new Promise(r => setTimeout(r, 2200)),
  ]);
  liveBootResolve = null;
  await bootOffice(liveOfficeConfig(eventState));
  markUpdated();
  sweepStaleAgents();
  clearInterval(staleTimer);
  staleTimer = setInterval(sweepStaleAgents, 30000);
  syncLiveAgents();
  toast(Object.keys(eventState.agents).length
    ? "Live workflow connected — rooms are your projects"
    : "Live workflow connected — waiting for agents (start Claude Code)");
}
// Simulated Claude-style workflow (labelled DEMO): same reducer,
// allocation, seats and permission queue as the real thing.
function startWorkflowDemo() {
  currentMode = "demo-workflow";
  clanState = null; ownerState = null;
  $("#clanFilesBtn").hidden = true; $("#clanScanBtn").hidden = true;
  $("#clanReposBtn").hidden = true; $("#clanOwnerBtn").hidden = true;
  eventState = { agents: {}, feed: [] };
  bootOffice(liveOfficeConfig(eventState, { demo: true })).then(() => {
    markUpdated();
    const ev = (type, agentId, extra = {}) =>
      dispatchEvent({ type, agentId, provider: "claude-code (demo)", ...extra });
    const script = [
      [400, () => ev("agent.started", "demo-claude-shop", { name: "Claude", project: "shop-api", task: "Fix checkout totals (demo)" })],
      [1600, () => ev("agent.started", "demo-claude-mobile", { name: "Claude", project: "mobile-app", task: "Build offline sync (demo)" })],
      [2800, () => ev("agent.started", "demo-claude-docs", { name: "Claude", project: "docs-site", task: "Rewrite setup guide (demo)" })],
      [4200, () => ev("activity.changed", "demo-claude-shop", { activity: "research", tool: "WebSearch", task: "WebSearch: payment webhook retries (demo)" })],
      [6500, () => ev("agent.started", "demo-sub-tests", { name: "Subagent · tests", project: "shop-api", parentId: "demo-claude-shop", task: "Write checkout tests (demo)" })],
      [9000, () => ev("activity.changed", "demo-claude-shop", { activity: "working", tool: "Edit", task: "Edit: src/checkout.ts (demo)" })],
      [11500, () => ev("permission.requested", "demo-claude-mobile", { task: "Allow Bash: npm run deploy? (demo)", permissionRequest: "Allow Bash: npm run deploy? (demo)" })],
      [14000, () => ev("permission.requested", "demo-claude-docs", { task: "Allow Write: docs/setup.md? (demo)", permissionRequest: "Allow Write: docs/setup.md? (demo)" })],
      [17500, () => ev("agent.done", "demo-sub-tests", { task: "Tests written (demo)" })],
      [19500, () => ev("agent.done", "demo-claude-shop", { task: "Checkout fixed (demo)" })],
      [21500, () => ev("agent.done", "demo-claude-docs", { task: "Guide rewritten (demo)" })],
      [23500, () => ev("agent.quiet", "demo-claude-mobile", {})],
    ];
    script.forEach(([ms, fn]) => setTimeout(fn, ms));
    toast("Simulated Claude workflow (demo) — projects, subagent, permission queue, rest seats");
  });
}
function connectEvents(url, onOpen) {
  stopLive();
  if (!url) return;
  try {
    if (/^wss?:\/\//.test(url)) {
      socket = new WebSocket(url);
      socket.onmessage = (m) => { try { dispatchEvent(JSON.parse(m.data)); } catch {} };
      socket.onopen = () => { toast("Live events connected (WebSocket)"); onOpen?.(); };
      socket.onerror = () => toast("WebSocket connection failed — check the events URL");
    } else {
      eventSource = new EventSource(url);
      eventSource.onmessage = (m) => { try { dispatchEvent(JSON.parse(m.data)); } catch {} };
      eventSource.onopen = () => { toast("Live events connected (SSE)"); onOpen?.(); };
      eventSource.onerror = () => toast("SSE connection interrupted — retrying automatically");
    }
  } catch { toast("Could not connect to that events URL"); }
}

// ---------- HUD search / help / demo (no landing form) ----------
// Switching owner/repo is a compact panel inside the office. Examples and
// the bookmarklet live in Help — nothing blocks the office on entry.
function showSearch(prefill = "") {
  openPanel("Open owner or repo", `
    <form id="searchForm">
      <input id="searchInput" type="text" inputmode="url" autocomplete="off" spellcheck="false"
             placeholder="owner, owner/repo, or any GitHub URL"
             aria-label="GitHub owner or repository" value="${esc(prefill)}">
      <button type="submit" class="primary" style="width:100%">Open office</button>
    </form>
    <p id="searchError" class="error" role="alert"></p>
    <p class="hint">Profile URL → one office with all their repos.
       Repo URL (deep links too) → that project's office.</p>
    <button id="searchDemoBtn" class="ghostBtn" style="width:100%">Back to demo clan</button>`);
  $("#searchForm").onsubmit = (e) => {
    e.preventDefault();
    const route = parseSwapInput($("#searchInput").value);
    if (route) { panel.hidden = true; openRoute(route); }
    else $("#searchError").textContent =
      "Enter a username, owner/repo, or any GitHub URL — profile and deep links work too.";
  };
  $("#searchDemoBtn").onclick = goDemo;
  $("#searchInput").focus();
}
function showHelp() {
  const host = `${location.host}${basePath.replace(/\/$/, "")}`;
  openPanel("Clan3D help", `
    <p><strong>Direct office, no form.</strong> Clan3D scans every file of a
       GitHub project and builds the office from it: folders become rooms,
       contributors sit where their commits touched code.</p>
    <div class="swapBox">
      <p><strong>The domain swap</strong> — like <code>github.dev</code> or
         <code>gitdiagram.com</code>: change <code>github.com</code> to this
         host in any URL and the office opens directly. Deep links work:
         <code>/tree/&lt;branch&gt;/&lt;folder&gt;</code>,
         <code>/blob/&lt;branch&gt;/&lt;file&gt;</code>, <code>/issues</code>,
         <code>/pull</code>, <code>/actions</code>, <code>/releases</code>.</p>
      <p class="swapExample"><code>github.com/facebook/react</code> → <code>${esc(host)}/facebook/react</code></p>
      <p class="swapExample"><code>github.com/facebook</code> → <code>${esc(host)}/facebook</code></p>
      <p class="hint">Repo URL → that project's office. Profile URL → one
         office with <strong>all</strong> their repos, each repo a room.</p>
      <p class="hint">One-click swap: drag this bookmarklet to your bookmarks
         bar, then click it on any GitHub page —
         <a id="bookmarklet" href="${esc(bmCode)}" draggable="true">Open in Clan3D</a>
         <button id="copyBookmarklet" type="button" class="mini">Copy bookmarklet code</button></p>
    </div>
    <div class="swapBox">
      <p><strong>Live agent workflow</strong> — your running Claude Code /
         provider agents across projects, one room per project:
         <code>?live=http://localhost:8787/events</code> after starting
         <code>node server/server.js</code> and installing hooks
         (<code>node adapters/claude-code/install.mjs</code>).
         Guide: <code>docs/AGENT-WORKFLOW.md</code> in the repo.
         Simulated preview: <code>?demo=workflow</code>.</p>
    </div>
    <p class="hint">The root link reopens the last owner/repo you opened.
       Use <strong>Search</strong> to switch, <strong>Demo</strong> for the
       sample clan. Add a <code>.clan3d.json</code> to name your own agents,
       or push live events from any provider (Settings).</p>`);
  $("#copyBookmarklet").onclick = async () => {
    try { await navigator.clipboard.writeText(bmCode); toast("Bookmarklet code copied — save it as a bookmark URL"); }
    catch { prompt("Copy the bookmarklet code:", bmCode); }
  };
}
function goDemo() {
  rememberSelection({ demo: true });
  panel.hidden = true;
  if (currentMode === "demo" && engineStarted) { toast("Demo clan office"); return; }
  if (!engineStarted) { startDemo(); return; }
  location.href = swapOrigin + basePath + "?demo=1";
}
// Scan failed: office (demo) stays the destination, error is a panel over
// it with retry/search/demo — never a blocking landing form.
function showEntryError(message, route) {
  if (!engineStarted) startDemo();
  const label = route.repo ? `${route.owner}/${route.repo}` : route.owner;
  openPanel("Could not open that office", `
    <p class="error" role="alert">${esc(message)}</p>
    <p class="hint">Tried <strong>${esc(label)}</strong>. Check the name, or
       add a GitHub token in Settings for private repos / higher limits.</p>
    <button id="retryEntryBtn" class="primary" style="width:100%">Retry</button>
    <button id="errorSearchBtn" class="ghostBtn" style="width:100%">Search another owner or repo</button>
    <button id="errorDemoBtn" class="ghostBtn" style="width:100%">Stay in demo clan</button>`);
  $("#retryEntryBtn").onclick = () => {
    panel.hidden = true;
    location.href = swapUrlFor(swapOrigin, basePath, route);
  };
  $("#errorSearchBtn").onclick = () => showSearch(label);
  $("#errorDemoBtn").onclick = goDemo;
}

// ---------- Refresh button: real re-fetch per mode, never fake ----------
async function refreshOffice() {
  if (refreshing) return;
  const plan = planRefresh({ mode: currentMode, route: currentRoute, liveUrl: currentLiveUrl });
  const btn = $("#clanRefreshBtn");
  if (plan.action === "none") { toast(plan.label); return; }
  refreshing = true;
  const banner = $("#clanStaleBanner"); if (banner) banner.hidden = true;
  btn.disabled = true; btn.classList.add("spinning"); btn.setAttribute("aria-busy", "true");
  toast(plan.label);
  try {
    if (plan.action === "rescan") {
      // Drop the 10-minute session scan cache, then reload at the same
      // swapped URL: the office rebuilds from a fresh GitHub scan and
      // the scan overlay shows requests used / rate remaining.
      // Storage can throw (private mode / blocked cookies): a storage
      // failure must never abort the refresh or freeze the office —
      // the reload still happens, worst case the cached scan is reused.
      try {
        cacheKeysToClear(Object.keys(sessionStorage))
          .forEach(k => sessionStorage.removeItem(k));
        sessionStorage.setItem("clan3d.justRefreshed", String(Date.now()));
        sessionStorage.setItem(STALE_SNOOZE_KEY, String(staleSnoozeUntil()));
      } catch { /* refresh continues without cache clearing */ }
      await new Promise(r => setTimeout(r, 350)); // let the spin show
      location.reload();
      return;
    }
    if (plan.action === "restart-demo") {
      snoozeStaleWarning();
      await new Promise(r => setTimeout(r, 350));
      location.href = swapOrigin + basePath + "?demo=" + plan.demo;
      return;
    }
    if (plan.action === "reconnect") {
      let opened = false, snapshot = false;
      const wait = new Promise(r => { liveBootResolve = () => { snapshot = true; r(); }; });
      connectEvents(currentLiveUrl, () => { opened = true; });
      await Promise.race([wait, new Promise(r => setTimeout(r, 4500))]);
      liveBootResolve = null;
      if (!opened && !snapshot) throw new Error("event server did not respond");
      syncLiveAgents(); sweepStaleAgents(); markUpdated(); snoozeStaleWarning();
      toast(refreshFeedback({ mode: "live", ok: true,
        agents: Object.keys(eventState?.agents || {}).length }));
    }
  } catch (e) {
    toast(refreshFeedback({ mode: currentMode, ok: false, error: e.message }));
  } finally {
    updateStaleBanner(); // failure: warning returns only if still stale + not snoozed
    refreshing = false;
    btn.disabled = false; btn.classList.remove("spinning"); btn.setAttribute("aria-busy", "false");
  }
}

// ---------- Wiring + boot: straight into the office ----------
$("#clanFilesBtn").onclick = showFiles;
$("#clanReposBtn").onclick = showRepos;
$("#clanScanBtn").onclick = showScanSummary;
$("#clanSettingsBtn").onclick = showSettings;
$("#clanSearchBtn").onclick = () => showSearch();
$("#clanHelpBtn").onclick = showHelp;
$("#clanDemoBtn").onclick = goDemo;
$("#clanRefreshBtn").onclick = refreshOffice;
$("#clanStaleDismiss").onclick = snoozeStaleWarning;

const params = new URLSearchParams(location.search);
const liveUrl = params.get("live") || params.get("events");
if (params.get("demo") === "workflow") {
  startWorkflowDemo();
} else if (liveUrl) {
  localStorage.setItem("clan3d.eventsUrl", liveUrl);
  startLive(liveUrl);
} else {
const entry = resolveEntry({
  route: bootRoute,
  stored: storedSelection(),
  forceDemo: params.get("demo") === "1",
});
if (entry.kind === "route") {
  openRoute(entry.route);   // /owner, /owner/repo, deep paths, or last selection
} else {
  if (params.get("demo") === "1") {
    rememberSelection({ demo: true });
    history.replaceState(null, "", basePath);
  }
  startDemo();              // root with nothing stored: demo office, directly
}
const storedEvents = localStorage.getItem("clan3d.eventsUrl");
if (storedEvents && currentMode === "demo")
  setTimeout(() => connectEvents(storedEvents), 1500);
}
