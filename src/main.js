// Clan3D bootstrap: chooses the data source (demo sample / GitHub project
// scan / .clan3d.json / live events), maps it to office config, and starts
// the genericised viewer engine (src/engine.js) with it. The engine boots
// once per page; opening another repo after boot reloads with the scan
// cached in sessionStorage, so the office is always built from real data.
import * as THREE from "three";
import { demoConfig, validateConfig } from "./config.js";
import { parseRepoInput, fetchRepoScan, fetchRepoConfig, LANG_COLORS, roomForPath } from "./github.js";
import { demoOfficeConfig, scanToOfficeConfig, configToOfficeConfig, engineActivityFor, esc } from "./office-config.js";
import { applyEvent } from "./events.js";

window.THREE = THREE;
const $ = (s) => document.querySelector(s);
let engineStarted = false;
let clanState = null;      // scan state (repo mode) for Files/Scan panels
let eventState = null;     // reducer state for live events
let demoTimer = null, eventSource = null, socket = null;

$("#urlTrick").textContent = `${location.host}${location.pathname.replace(/\/$/, "")}/owner/repo`;

async function bootOffice(officeCfg) {
  if (engineStarted) return;
  engineStarted = true;
  const { startOffice } = await import("./engine.js");
  startOffice(officeCfg);
}
function toast(msg) {
  const t = $("#toast");
  if (t) { t.textContent = msg; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 4200); }
}

// ---------- Demo ----------
function startDemo() {
  clanState = null;
  $("#clanFilesBtn").hidden = true; $("#clanScanBtn").hidden = true;
  bootOffice(demoOfficeConfig()).then(() => {
    const script = [
      ["atlas", "meeting", "Reviewing PR #42 with Echo (demo)"], ["echo", "desk", "Applying review fixes (demo)"],
      ["nova", "desk", "Writing the provider comparison (demo)"], ["pixel", "canteen", "Coffee break (demo)"],
      ["bolt", "desk", "Running the next test batch (demo)"], ["atlas", "research", "Investigating a flaky test (demo)"],
      ["pixel", "desk", "Back to the landing page (demo)"], ["echo", "gaming", "Review queue clear (demo)"],
      ["bolt", "canteen", "Lunch (demo)"], ["nova", "meeting", "Sync with Sage on roadmap (demo)"],
    ];
    let i = 0;
    clearInterval(demoTimer);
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
function showScan(owner, repo) {
  $("#landing").hidden = true;
  const ov = $("#scanOverlay"); ov.hidden = false;
  $("#scanTitle").textContent = `Scanning ${owner}/${repo}…`;
  $("#scanSteps").innerHTML = SCAN_STEPS.map(([id, label]) => `<li data-step="${id}">${label}</li>`).join("");
  $("#scanMeta").textContent = "";
}
function scanProgress(p) {
  const order = SCAN_STEPS.map(s => s[0]);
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
async function openRepo(owner, repo) {
  if (engineStarted) {
    // Engine already built for another office: scan is cached on reload boot.
    location.search = `?repo=${owner}/${repo}`;
    return;
  }
  clearInterval(demoTimer);
  showScan(owner, repo);
  try {
    const token = localStorage.getItem("clan3d.githubToken") || "";
    const [clan, rawConfig] = await Promise.all([
      fetchRepoScan(owner, repo, token, scanProgress),
      fetchRepoConfig(owner, repo),
    ]);
    clanState = clan;
    let officeCfg = scanToOfficeConfig(clan);
    if (rawConfig) {
      const v = validateConfig(rawConfig);
      if (v.ok) officeCfg = configToOfficeConfig(v.config, clan);
      else toast(`.clan3d.json is invalid (${v.errors[0]}) — using project scan`);
    }
    $("#scanOverlay").hidden = true;
    $("#clanFilesBtn").hidden = false; $("#clanScanBtn").hidden = false;
    history.replaceState(null, "", `?repo=${owner}/${repo}`);
    await bootOffice(officeCfg);
    const s = clan.scan.summary;
    toast(`Scanned ${s.files} files · ${s.folders} folders · ${s.languages} languages` +
      (clan.scan.fromCache ? " (session cache)" : ` · ${clan.scan.requestsUsed} API requests`));
  } catch (e) {
    $("#scanOverlay").hidden = true;
    $("#landing").hidden = false;
    $("#landingError").textContent = e.message;
  }
}

// ---------- Panels: Files explorer / Scan summary / Settings ----------
const panel = $("#clanPanel"), panelTitle = $("#clanPanelTitle"), panelBody = $("#clanPanelBody");
function openPanel(title, html) { panelTitle.textContent = title; panelBody.innerHTML = html; panel.hidden = false; }
$("#clanPanelClose").onclick = () => { panel.hidden = true; };
const fmtBytes = (b) => b >= 1e6 ? (b / 1e6).toFixed(1) + " MB" : b >= 1e3 ? (b / 1e3).toFixed(1) + " KB" : (b || 0) + " B";

function showFiles() {
  if (!clanState) return;
  const scan = clanState.scan;
  openPanel(`Files — ${scan.repo.fullName}`, `
    <p>${scan.summary.files} files scanned · ${scan.summary.folders} folders · ${fmtBytes(scan.summary.totalBytes)}
    ${scan.summary.truncated ? "<br><strong>Tree truncated by GitHub — list is partial.</strong>" : ""}
    ${scan.filesCapped ? "<br>Showing first 5,000 files." : ""}</p>
    <input id="fileSearch" type="search" placeholder="Search files…" aria-label="Search files">
    <div id="fileList"></div>`);
  const list = $("#fileList");
  const render = (q) => {
    const files = scan.files.filter(f => !q || f.path.toLowerCase().includes(q)).slice(0, 200);
    list.innerHTML = files.map(f => `
      <div class="fileRow" data-path="${esc(f.path)}">
        <span class="langDot" style="background:${LANG_COLORS[f.lang] || LANG_COLORS.Other}"></span>
        <span>${esc(f.path)}</span><small>${fmtBytes(f.size)}</small>
      </div>`).join("") || "<p>No files match.</p>";
    list.querySelectorAll(".fileRow").forEach(row => row.onclick = () => showFileDetail(row.dataset.path));
  };
  render("");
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
      href="https://github.com/${esc(scan.repo.fullName)}/blob/${esc(scan.repo.defaultBranch)}/${path.split("/").map(encodeURIComponent).join("/")}">
      Open on GitHub ↗</a></p>
    <button id="backFiles" class="primary" style="width:100%">Back to files</button>`);
  $("#backFiles").onclick = showFiles;
}
function showScanSummary() {
  if (!clanState) return;
  const s = clanState.scan;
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
    <div class="kv"><span>Branches</span><strong>${s.branches.length} (${esc(s.repo.defaultBranch)})</strong></div>
    <div class="kv"><span>Licence</span><strong>${esc(s.repo.licence || "—")}</strong></div>
    <div class="kv"><span>API requests</span><strong>${s.fromCache ? "0 (cache)" : s.requestsUsed} · remaining ${s.rateRemaining ?? "—"}</strong></div>
    <h3>Rooms from folders</h3>${rooms}${extra}
    <h3>Languages</h3>${langs || "<p>—</p>"}
    <h3>Manifests</h3>${manifests || "<p>None found.</p>"}
    <h3>Workflows</h3><p>${s.workflows.length ? s.workflows.map(esc).join("<br>") : "No GitHub Actions workflows."}</p>`);
}
function showSettings() {
  openPanel("Settings", `
    <h3>GitHub token (optional)</h3>
    <p>Raises the GitHub API limit (60 → 5,000/hr) and unlocks private repos. Stored only in this
       browser's localStorage, sent only to api.github.com. Use a fine-grained read-only token.</p>
    <input id="tokenInput" type="password" placeholder="github_pat_…" value="${esc(localStorage.getItem("clan3d.githubToken") || "")}">
    <h3>Live events URL</h3>
    <p>SSE or WebSocket endpoint streaming Clan3D events (docs/EVENTS.md). Try the reference server in <code>server/</code>.</p>
    <input id="eventsInput" type="text" placeholder="http://localhost:8787/events" value="${esc(localStorage.getItem("clan3d.eventsUrl") || "")}">
    <button id="saveSettings" class="primary" style="width:100%">Save &amp; connect</button>`);
  $("#saveSettings").onclick = () => {
    localStorage.setItem("clan3d.githubToken", $("#tokenInput").value.trim());
    const url = $("#eventsInput").value.trim();
    localStorage.setItem("clan3d.eventsUrl", url);
    panel.hidden = true;
    if (url) connectEvents(url); else toast("Settings saved");
  };
}

// ---------- Live event adapter ----------
function stopLive() { eventSource?.close(); eventSource = null; socket?.close(); socket = null; }
function dispatchEvent(event) {
  if (!eventState) {
    const agents = {};
    (window.Clan3DEngine?.agents || []).forEach(a => { agents[a.id] = { id: a.id, name: a.agentName || a.project, credits: a.credits }; });
    eventState = { agents, feed: [] };
  }
  const { state: next, error } = applyEvent(eventState, event);
  if (error) { console.warn("Clan3D event rejected:", error, event); return; }
  eventState = next;
  const a = next.agents[event.agentId];
  if (!a || event.type === "feed.message") return;
  window.Clan3DEngine?.applyAgentUpdate(event.agentId, {
    task: a.task, state: a.status,
    activity: engineActivityFor(a.activity),
    credits: event.type === "credits.used" ? event.credits : null,
    permissionRequest: a.activity === "needs_permission" ? a.task : "",
  });
}
function connectEvents(url) {
  stopLive();
  if (!url) return;
  try {
    if (/^wss?:\/\//.test(url)) {
      socket = new WebSocket(url);
      socket.onmessage = (m) => { try { dispatchEvent(JSON.parse(m.data)); } catch {} };
      socket.onopen = () => toast("Live events connected (WebSocket)");
      socket.onerror = () => toast("WebSocket connection failed — check the events URL");
    } else {
      eventSource = new EventSource(url);
      eventSource.onmessage = (m) => { try { dispatchEvent(JSON.parse(m.data)); } catch {} };
      eventSource.onopen = () => toast("Live events connected (SSE)");
      eventSource.onerror = () => toast("SSE connection interrupted — retrying automatically");
    }
  } catch { toast("Could not connect to that events URL"); }
}

// ---------- Wiring + boot ----------
$("#repoForm").onsubmit = (e) => {
  e.preventDefault();
  const p = parseRepoInput($("#repoInput").value);
  if (p) openRepo(p.owner, p.repo);
  else $("#landingError").textContent = "Enter owner/repo or a full GitHub repository URL.";
};
$("#demoBtn").onclick = () => { $("#landing").hidden = true; if (!engineStarted) startDemo(); };
$("#clanFilesBtn").onclick = showFiles;
$("#clanScanBtn").onclick = showScanSummary;
$("#clanSettingsBtn").onclick = showSettings;
$("#clanOpenBtn").onclick = () => { $("#landing").hidden = false; };

const params = new URLSearchParams(location.search);
const pathRepo = location.pathname.match(/\/([\w.-]+)\/([\w.-]+)\/?$/);
const bootRepo = parseRepoInput(params.get("repo") || "") ||
  (pathRepo && !["clan3d", "index.html"].includes(pathRepo[2]) ? { owner: pathRepo[1], repo: pathRepo[2] } : null);
if (bootRepo) {
  $("#landing").hidden = true;
  openRepo(bootRepo.owner, bootRepo.repo);
} else {
  startDemo();   // demo office behind the landing card
}
const eventsUrl = params.get("events") || localStorage.getItem("clan3d.eventsUrl");
if (eventsUrl) setTimeout(() => connectEvents(eventsUrl), 1500);
