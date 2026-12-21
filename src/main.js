// Clan3D app wiring: modes (demo / GitHub repo / config / live events), HUD, panels.
import { ClanScene } from "./scene.js";
import { demoConfig, validateConfig } from "./config.js";
import { parseRepoInput, fetchRepoClan, fetchRepoConfig } from "./github.js";
import { applyEvent, totalCredits } from "./events.js";

const $ = (s) => document.querySelector(s);
const scene = new ClanScene($("#scene"), { onSelectAgent: showAgent });
let state = null;         // {company, owner, agents:[], feed:[], creditsTotal, mode}
let demoTimer = null, eventSource = null, socket = null;

$("#urlTrick").textContent = `${location.host}${location.pathname.replace(/\/$/, "")}/owner/repo`;

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 4200);
}
function setState(next, mode) {
  state = { feed: [], ...next, mode };
  state.creditsTotal = totalCredits(state.agents);
  const badge = $("#modeBadge");
  badge.textContent = mode === "demo" ? "DEMO" : mode === "live" ? "LIVE" : "REPO";
  badge.className = "badge" + (mode === "live" ? " live" : mode === "repo" ? " repo" : "");
  const counts = { working: 0, needs_permission: 0, quiet: 0, done: 0 };
  state.agents.forEach(a => { if (counts[a.status] !== undefined) counts[a.status]++; });
  $("#counts").textContent =
    `${state.company} · ${counts.working} working · ${counts.needs_permission} needs you · ${counts.quiet} quiet` +
    (state.creditsTotal != null ? ` · Credits ${(state.creditsTotal / 1e6).toFixed(2)}M` : "");
  scene.setState(state);
}
function dispatchEvent(event) {
  const byId = Object.fromEntries(state.agents.map(a => [a.id, a]));
  const { state: next, error } = applyEvent({ agents: byId, feed: state.feed }, event);
  if (error) { console.warn("Clan3D event rejected:", error, event); return; }
  setState({ ...state, agents: Object.values(next.agents), feed: next.feed }, state.mode);
}

// ---------- Demo mode: sample clan through the same event pipeline ----------
function startDemo() {
  stopLive(); clearInterval(demoTimer);
  const cfg = demoConfig();
  setState({ ...cfg, feed: [{ text: "Demo clan — sample data, not real agents", at: new Date().toISOString() }] }, "demo");
  $("#landing").hidden = true;
  const script = [
    ["atlas", "meeting", "Reviewing PR #42 with Echo"], ["echo", "working", "Applying review fixes"],
    ["nova", "working", "Writing the provider comparison"], ["sage", "working", "Deploy approved — shipping"],
    ["pixel", "canteen", "Coffee break"], ["bolt", "working", "Running the next test batch"],
    ["atlas", "research", "Investigating a flaky test"], ["nova", "meeting", "Sync with Sage on roadmap"],
    ["pixel", "working", "Back to the landing page"], ["echo", "rest", "Review queue clear"],
    ["sage", "needs_permission", "Approve the database migration?"], ["bolt", "canteen", "Lunch"],
  ];
  let i = 0;
  demoTimer = setInterval(() => {
    const [agentId, activity, task] = script[i++ % script.length];
    dispatchEvent({ type: "activity.changed", agentId, activity, task });
    dispatchEvent({ type: "credits.used", agentId, credits: 4000 + Math.floor(Math.random() * 9000) });
  }, 5200);
}

// ---------- GitHub repo mode ----------
async function openRepo(owner, repo) {
  stopLive(); clearInterval(demoTimer);
  const err = $("#landingError"); err.textContent = "";
  toast(`Loading ${owner}/${repo}…`);
  try {
    const token = localStorage.getItem("clan3d.githubToken") || "";
    const [clan, rawConfig] = await Promise.all([
      fetchRepoClan(owner, repo, token),
      fetchRepoConfig(owner, repo),
    ]);
    let merged = clan;
    if (rawConfig) {
      const v = validateConfig(rawConfig);
      if (v.ok) {
        merged = { ...clan, company: v.config.company, owner: v.config.owner,
                   workflow: v.config.workflow, agents: v.config.agents };
        toast("Loaded .clan3d.json from the repo");
      } else {
        toast(`.clan3d.json is invalid (${v.errors[0]}) — using auto mode`);
      }
    }
    if (!merged.agents.length) throw new Error("No contributors found for this repository yet.");
    setState(merged, "repo");
    $("#landing").hidden = true;
    history.replaceState(null, "", `?repo=${owner}/${repo}`);
  } catch (e) {
    err.textContent = e.message;
    $("#landing").hidden = false;
    toast(e.message);
  }
}

// ---------- Live event adapter (SSE / WebSocket) ----------
function stopLive() { eventSource?.close(); eventSource = null; socket?.close(); socket = null; }
function connectEvents(url) {
  stopLive();
  if (!url) return;
  try {
    if (/^wss?:\/\//.test(url)) {
      socket = new WebSocket(url);
      socket.onmessage = (m) => { try { dispatchEvent(JSON.parse(m.data)); } catch {} };
      socket.onopen = () => { setState(state, "live"); toast("Live events connected (WebSocket)"); };
      socket.onerror = () => toast("WebSocket connection failed — check the events URL");
    } else {
      eventSource = new EventSource(url);
      eventSource.onmessage = (m) => { try { dispatchEvent(JSON.parse(m.data)); } catch {} };
      eventSource.onopen = () => { setState(state, "live"); toast("Live events connected (SSE)"); };
      eventSource.onerror = () => toast("SSE connection interrupted — retrying automatically");
    }
  } catch { toast("Could not connect to that events URL"); }
}

// ---------- Panels ----------
const panel = $("#panel"), panelTitle = $("#panelTitle"), panelBody = $("#panelBody");
function openPanel(title, html) { panelTitle.textContent = title; panelBody.innerHTML = html; panel.hidden = false; }
$("#panelClose").onclick = () => { panel.hidden = true; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DOT = { working: "#22c55e", needs_permission: "#f59e0b", quiet: "#94a3b8", done: "#38bdf8" };

function showAgent(id) {
  const a = state.agents.find(x => x.id === id); if (!a) return;
  openPanel(a.name, `
    <div class="kv"><span>Role</span><strong>${esc(a.role)}</strong></div>
    <div class="kv"><span>Status</span><strong>${esc(a.status.replace("_", " "))}</strong></div>
    <div class="kv"><span>Activity</span><strong>${esc(a.activity.replace("_", " "))}</strong></div>
    ${a.provider ? `<div class="kv"><span>Provider</span><strong>${esc(a.provider)}</strong></div>` : ""}
    <div class="kv"><span>Credits used</span><strong>${a.credits != null ? a.credits.toLocaleString() : "—"}</strong></div>
    <h3>Current task</h3><p>${esc(a.task || "—")}</p>
    ${a.url ? `<p style="margin-top:10px"><a href="${esc(a.url)}" target="_blank" rel="noopener" style="color:#38bdf8">View on GitHub ↗</a></p>` : ""}`);
}
function showFeed() {
  const rows = state.agents.map(a => `
    <div class="agentRow" data-agent="${esc(a.id)}">
      <span class="dot" style="background:${DOT[a.status] || "#22c55e"}"></span>
      <div><strong>${esc(a.name)}</strong><small>${esc(a.activity.replace("_", " "))} — ${esc(a.task || a.role)}</small></div>
    </div>`).join("");
  const feed = (state.feed || []).map(f => `<li>${esc(f.text)}</li>`).join("") || "<li>No activity yet.</li>";
  const credits = state.agents.filter(a => a.credits != null)
    .sort((x, y) => y.credits - x.credits)
    .map(a => `<div class="kv"><span>${esc(a.name)}</span><strong>${a.credits.toLocaleString()}</strong></div>`).join("");
  openPanel(state.company, `
    ${state.description ? `<p>${esc(state.description)}</p>` : ""}
    <h3>Clan</h3>${rows}
    ${credits ? `<h3>Credits used</h3>${credits}<div class="kv"><span>Total</span><strong>${state.creditsTotal.toLocaleString()}</strong></div>` : ""}
    <h3>Activity</h3><ul>${feed}</ul>`);
  panelBody.querySelectorAll("[data-agent]").forEach(el => el.onclick = () => showAgent(el.dataset.agent));
}
function showSettings() {
  openPanel("Settings", `
    <h3>GitHub token (optional)</h3>
    <p>Raises the GitHub API limit and unlocks private repos. Stored only in this browser's
       localStorage and sent only to api.github.com. Use a fine-grained read-only token.</p>
    <input id="tokenInput" type="password" placeholder="github_pat_…" value="${esc(localStorage.getItem("clan3d.githubToken") || "")}">
    <h3>Live events URL</h3>
    <p>SSE or WebSocket endpoint streaming Clan3D events (see docs/EVENTS.md).
       Try the reference server in <code>server/</code>.</p>
    <input id="eventsInput" type="text" placeholder="http://localhost:8787/events" value="${esc(localStorage.getItem("clan3d.eventsUrl") || "")}">
    <button id="saveSettings" style="width:100%">Save &amp; connect</button>
    <h3>Open a repository</h3>
    <input id="settingsRepo" type="text" placeholder="owner/repo">
    <button id="openRepoBtn" class="ghost" style="width:100%">Open office</button>`);
  $("#saveSettings").onclick = () => {
    localStorage.setItem("clan3d.githubToken", $("#tokenInput").value.trim());
    const url = $("#eventsInput").value.trim();
    localStorage.setItem("clan3d.eventsUrl", url);
    panel.hidden = true;
    if (url) connectEvents(url); else toast("Settings saved");
  };
  $("#openRepoBtn").onclick = () => {
    const p = parseRepoInput($("#settingsRepo").value);
    if (p) { panel.hidden = true; openRepo(p.owner, p.repo); } else toast("Enter owner/repo or a GitHub URL");
  };
}

// ---------- Wiring ----------
$("#repoForm").onsubmit = (e) => {
  e.preventDefault();
  const p = parseRepoInput($("#repoInput").value);
  if (p) openRepo(p.owner, p.repo);
  else $("#landingError").textContent = "Enter owner/repo or a full GitHub repository URL.";
};
$("#demoBtn").onclick = startDemo;
$("#menuBtn").onclick = showFeed;
document.querySelectorAll("#controls button").forEach(b => b.onclick = () => {
  const act = b.dataset.act;
  if (act === "zoomIn") scene.zoomBy(0.78);
  else if (act === "zoomOut") scene.zoomBy(1.28);
  else if (act === "reset") scene.resetView();
  else if (act === "feed") showFeed();
  else if (act === "settings") showSettings();
});

// ---------- Boot: ?repo=, /owner/repo path, ?events=, else demo behind landing ----------
const params = new URLSearchParams(location.search);
const pathRepo = location.pathname.match(/\/([\w.-]+)\/([\w.-]+)\/?$/);
const bootRepo = parseRepoInput(params.get("repo") || "") ||
  (pathRepo && !["clan3d", "index.html"].includes(pathRepo[2]) ? { owner: pathRepo[1], repo: pathRepo[2] } : null);
startDemo();
if (bootRepo) { $("#landing").hidden = true; openRepo(bootRepo.owner, bootRepo.repo); }
const eventsUrl = params.get("events") || localStorage.getItem("clan3d.eventsUrl");
if (eventsUrl) connectEvents(eventsUrl);
