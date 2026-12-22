// Maps Clan3D data sources (demo sample, GitHub project scan, .clan3d.json,
// live events) into the office-engine config. The engine itself is the
// genericised Live Agent Viewer code (src/engine.js): every name, room, agent,
// task and credit it renders comes from this config — nothing personal is
// baked into the engine.
import { allocateWorkflow } from "./workflow.js";
import { planOffice } from "./scaling.js";
const PALETTE = [
  ["#0e7c86", 0x0e7c86], ["#b45309", 0xb45309], ["#65a30d", 0x65a30d],
  ["#15803d", 0x15803d], ["#c2410c", 0xc2410c], ["#1d4ed8", 0x1d4ed8],
];
const LOOKS = [
  { shirt: 0x14532d, skin: 0xc98d64, hair: 0x1c1917, hairStyle: "cap", headphones: true },
  { shirt: 0x7c2d12, skin: 0xa9714b, hair: 0x292524, hairStyle: "bun", headphones: false },
  { shirt: 0x3f6212, skin: 0xd9a066, hair: 0x292524, hairStyle: "flat", headphones: false },
  { shirt: 0x1e3a5f, skin: 0xe0ac84, hair: 0x44403c, hairStyle: "cap", headphones: true },
  { shirt: 0x581c87, skin: 0x8d5a3b, hair: 0x0c0a09, hairStyle: "flat", headphones: false },
  { shirt: 0x0f3d4a, skin: 0xd9a066, hair: 0x1c1917, hairStyle: "bun", headphones: true },
];
const KIND_THEME = { frontend: "design", design: "design", backend: "checklist", qa: "checklist",
  devops: "checklist", docs: "video", data: "arcade", mobile: "game", core: "code", tools: "code", generic: "code" };

export const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmtBytes = (b) => b >= 1e6 ? (b / 1e6).toFixed(1) + " MB" : b >= 1e3 ? (b / 1e3).toFixed(1) + " KB" : (b || 0) + " B";

function unit(i, fields) {
  const [accent, accentHex] = PALETTE[i % PALETTE.length];
  return {
    id: fields.id || `unit-${i}`, project: fields.project, sub: fields.sub || "",
    agentName: fields.agentName || "", accent: fields.accent || accent,
    accentHex: fields.accentHex ?? accentHex,
    state: fields.state || "working", bubble: fields.bubble || "",
    task: fields.task || "", startMin: fields.startMin || 0, last: fields.last || "—",
    credits: fields.credits ?? null, creditsIn: fields.creditsIn ?? null,
    creditsOut: fields.creditsOut ?? null,
    github: fields.github || "", boardTitle: fields.boardTitle || "Project",
    boardLines: fields.boardLines || [], theme: fields.theme || "code",
    greeting: fields.greeting || "", activity: fields.activity || "desk",
    permissionRequest: fields.permissionRequest || "",
    roomSlot: fields.roomSlot ?? null, deskIndex: fields.deskIndex || 0,
    label: fields.label || "",
    ...LOOKS[i % LOOKS.length],
  };
}
function baseOffice(fields) {
  const agents = fields.agents.slice(0, 72); // 24 rooms x 3 desks
  const working = agents.filter(a => a.state === "working").length;
  const quiet = agents.filter(a => a.state === "quiet").length;
  const creditsTotal = agents.some(a => a.credits != null)
    ? agents.reduce((s, a) => s + (a.credits || 0), 0) : null;
  return {
    company: fields.company, badge: fields.badge, dataLabel: fields.dataLabel,
    camTimeLabel: fields.camTimeLabel || fields.dataLabel,
    creditsAsOf: fields.creditsAsOf || "", creditsTotal,
    showCredits: creditsTotal != null,
    owner: fields.owner, assistant: fields.assistant,
    receptionist: fields.receptionist || { name: "Mia" },
    agents, feed: fields.feed || [],
    statusLine: fields.statusLine || `${agents.length} agents · ${working} working · ${quiet} quiet`,
    activityNote: fields.activityNote || "",
    meetingLines: fields.meetingLines || [],
    mode: fields.mode, allocation: fields.allocation || null,
    scaling: planOffice({ roomsNeeded: fields.roomsNeeded ?? agents.length,
      agents: agents.length, strategy: fields.scalingStrategy }),
    demoTour: !!fields.demoTour,
  };
}

// ---------- Demo sample clan (labelled DEMO everywhere) ----------
export function demoOfficeConfig() {
  const sample = [
    ["Frontend", "src/components · sample", "Nova", "working", "Landing page polish", "Polishing the landing page and component library (demo task).", 1240000, "design"],
    ["Backend", "src/api · sample", "Atlas", "working", "Checkout flow", "Building the checkout API and payment webhooks (demo task).", 3410000, "checklist"],
    ["QA Lab", "tests · sample", "Bolt", "quiet", "Quiet · demo", "Test suite finished; waiting for the next build (demo).", 720000, "checklist"],
    ["Research", "docs · sample", "Echo", "working", "Provider comparison", "Comparing agent provider APIs and pricing (demo task).", 860000, "video"],
    ["DevOps", ".github · sample", "Sage", "permission", "Deploy approval", "Approve the production deploy? (demo request)", 540000, "checklist"],
    ["Design Studio", "assets · sample", "Pixel", "working", "Brand refresh", "Refreshing icons and the marketing site hero (demo task).", 1975000, "design"],
  ];
  return baseOffice({
    mode: "demo", demoTour: true, company: "Demo Clan HQ", badge: "DEMO · SAMPLE CLAN · NOT REAL AGENTS",
    dataLabel: "Demo sample data", camTimeLabel: "DEMO",
    creditsAsOf: "demo sample",
    owner: { name: "Alex", title: "Founder" }, assistant: { name: "June" },
    activityNote: "Demo mode: sample clan with sample credits. Open a GitHub repo to scan a real project into this office.",
    meetingLines: ["Demo meeting room.", "Agents meet here for reviews."],
    feed: ["Demo clan — sample data", "Nova is polishing the landing page", "Atlas is building checkout", "Sage needs deploy approval (demo)"],
    agents: sample.map(([project, sub, agentName, state, bubble, task, credits, theme], i) => unit(i, {
      id: agentName.toLowerCase(), project, sub, agentName, state, bubble, task, credits,
      creditsIn: Math.round(credits * 0.97), creditsOut: credits - Math.round(credits * 0.97),
      startMin: [14, 32, 9, 21, 6, 47][i], last: state === "quiet" ? "18 min ago" : "Just now",
      theme, activity: state === "quiet" ? "gaming" : project === "Research" ? "research" : "desk",
      permissionRequest: state === "permission" ? task : "",
      github: "<b>GitHub:</b> demo mode — open a repo to see real PRs, CI and files here.",
      boardTitle: "Demo board",
      boardLines: [[sub, "#374151"], [bubble, "#15803d"], ["Sample data only", "#6b7280"]],
      greeting: `Hello! I'm ${agentName} (demo). ${task}`,
    })),
  });
}

// ---------- GitHub project scan -> office ----------
export function scanToOfficeConfig(clan) {
  const scan = clan.scan;
  const rooms = (clan.rooms || []).slice(0, 24); const roomsNeeded = (clan.rooms || []).length;
  const agentsByRoom = {};
  for (const a of clan.agents) if (a.room && !agentsByRoom[a.room]) agentsByRoom[a.room] = a;
  const usedAgents = new Set();
  const units = rooms.map((room, i) => {
    const a = agentsByRoom[room.id] || clan.agents.find(x => !usedAgents.has(x.id));
    if (a) usedAgents.add(a.id);
    const state = a ? (a.status === "needs_permission" ? "permission" : a.status) : "quiet";
    return unit(i, {
      id: a?.id || room.id, project: room.label,
      sub: `${a ? a.name + ' · ' : ''}${room.path}/ · ${room.fileCount} files`,
      agentName: a?.name || "Unassigned", state,
      bubble: a ? a.task.slice(0, 42) : `${room.fileCount} files`,
      task: a ? a.task : `No contributor assigned yet. Largest files: ${(room.topFiles || []).join(", ")}`,
      last: "at scan time", credits: null, theme: KIND_THEME[room.kind] || "code",
      activity: state === "quiet" ? "gaming" : room.kind === "docs" ? "research" : "desk",
      permissionRequest: state === "permission" ? a.task : "",
      github: `<b>GitHub:</b> ${esc(scan.repo.fullName)}<br>` +
        `${scan.summary.files} files scanned · ${scan.summary.folders} folders<br>` +
        `Open PRs: ${scan.pulls.length} · Open issues: ${scan.issues.length}<br>` +
        (a ? `In this room: <b>${esc(a.name)}</b>${a.roomInferred ? " (inferred)" : ""} — ${esc(a.roomBasis)}` : "No contributor in this room yet."),
      boardTitle: `${room.path}/`,
      boardLines: [
        [`${room.fileCount} files · ${fmtBytes(room.bytes)}`, "#374151"],
        ...(room.topFiles || []).slice(0, 3).map(f => [f, "#15803d"]),
      ],
      greeting: a ? `Hello! I'm ${a.name}, working in ${room.label} (${room.path}/). ${a.task}`
        : `Hello! This is the ${room.label} room — ${room.fileCount} files in ${room.path}/.`,
    });
  });
  // Fill remaining office slots with real project boards so small repos still
  // get a full office built from their own data.
  const boardUnits = [
    ["Languages", scan.languages.map(l => [`${l.name} — ${l.pct}%`, "#374151"])],
    ["Dependencies", scan.manifests.flatMap(m => [[`${m.path}${m.name ? " · " + m.name : ""}`, "#374151"],
      ...(m.depCount ? [[`${m.depCount} dependencies`, "#15803d"]] : []),
      ...(m.scripts?.length ? [[`scripts: ${m.scripts.slice(0, 5).join(", ")}`, "#15803d"]] : [])])],
    ["Workflows / CI", [...scan.workflows.map(w => [w, "#374151"]),
      ...scan.runs.slice(0, 3).map(r => [`${r.name}: ${r.status === "completed" ? r.conclusion : r.status}`,
        r.conclusion === "success" ? "#15803d" : r.conclusion === "failure" ? "#b91c1c" : "#374151"])]],
    ["README", [[scan.readme.title || scan.repo.name, "#374151"],
      ...(scan.readme.headings || []).slice(0, 3).map(h => [h, "#15803d"])]],
    ["Contributors", clan.agents.map(a => [`${a.name} — ${a.contributions ?? "?"} contributions`, "#374151"])],
    ["Repository", [[scan.repo.fullName, "#374151"],
      [`★ ${scan.repo.stars ?? "—"} · forks ${scan.repo.forks ?? "—"}`, "#15803d"],
      [`${scan.branches.length} branches · ${scan.repo.licence || "no licence"}`, "#15803d"]]],
  ];
  for (const [label, lines] of boardUnits) {
    if (units.length >= 6) break;
    const a = clan.agents.find(x => !usedAgents.has(x.id));
    if (a) usedAgents.add(a.id);
    const i = units.length;
    units.push(unit(i, {
      id: a?.id || `board-${i}`, project: label, sub: `${scan.repo.name} · project board`,
      agentName: a?.name || "Unassigned", state: a ? (a.status === "needs_permission" ? "permission" : a.status) : "quiet",
      bubble: lines[0]?.[0]?.slice(0, 42) || label,
      task: a ? a.task : lines.map(l => l[0]).join(" · "),
      last: "at scan time", theme: "checklist",
      activity: a?.status === "quiet" ? "gaming" : "desk",
      github: `<b>GitHub:</b> ${esc(scan.repo.fullName)}<br>${scan.summary.files} files scanned.`,
      boardTitle: label, boardLines: lines.slice(0, 4),
      greeting: `Hello! This room shows ${label} for ${scan.repo.fullName}, scanned from the repo itself.`,
    }));
  }
  const when = new Date().toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return baseOffice({
    mode: "repo", roomsNeeded, company: `${scan.repo.name} HQ`,
    badge: `PROJECT SCAN · ${scan.summary.files} FILES · ${scan.summary.folders} FOLDERS`,
    dataLabel: `Scanned ${when}`, camTimeLabel: when,
    owner: { name: clan.owner.name, title: "Repository owner" },
    assistant: { name: "Clan Assistant" },
    activityNote: scan.summary.truncated
      ? "GitHub truncated this repo's file tree — counts are partial. Rooms come from the folders that were returned."
      : "Rooms are built from this repo's folders. Contributors sit where their recent commits touched files (inferred placements are labelled).",
    meetingLines: [
      `${scan.pulls.length} open pull requests · ${scan.issues.length} open issues.`,
      scan.runs[0] ? `Latest CI: ${scan.runs[0].name} — ${scan.runs[0].status === "completed" ? scan.runs[0].conclusion : scan.runs[0].status}.` : "No CI runs found.",
    ],
    feed: (clan.feed || []).map(f => f.text),
    agents: units,
  });
}

// ---------- .clan3d.json -> office (scan boards retained when present) ----------
export function configToOfficeConfig(config, clan) {
  const scanCfg = clan ? scanToOfficeConfig(clan) : null;
  return baseOffice({
    scalingStrategy: config.scaling?.strategy || config.scalingStrategy,
    mode: "config", company: config.company || scanCfg?.company || "My Clan HQ",
    badge: clan ? "CONFIG + PROJECT SCAN" : "CONFIG · .clan3d.json",
    dataLabel: scanCfg?.dataLabel || "From .clan3d.json",
    camTimeLabel: scanCfg?.camTimeLabel || "CONFIG",
    creditsAsOf: "from config / live events",
    owner: config.owner || { name: "Owner", title: "Founder" },
    assistant: { name: config.assistant?.name || "Assistant" },
    receptionist: { name: config.receptionist?.name || "Mia" },
    activityNote: "Identity and agents come from this repo's .clan3d.json" +
      (clan ? "; rooms and boards still show the scanned project." : "."),
    meetingLines: scanCfg?.meetingLines || ["Agents meet here for reviews."],
    feed: scanCfg?.feed || [],
    roomsNeeded: config.agents.length,
    agents: config.agents.slice(0, 24).map((a, i) => {
      const roomUnit = scanCfg?.agents[i];
      const state = a.status === "needs_permission" || a.activity === "needs_permission" ? "permission"
        : a.status === "done" ? "done" : a.status === "quiet" || a.activity === "quiet" ? "quiet" : "working";
      return unit(i, {
        id: a.id, project: roomUnit?.project || a.name,
        sub: roomUnit?.sub || a.role, agentName: a.name, state,
        bubble: (a.task || a.role || "").slice(0, 42), task: a.task || a.role || "",
        credits: a.credits, theme: roomUnit?.theme || "code",
        activity: a.activity === "research" ? "research" : a.activity === "rest" ? "gaming" : "desk",
        permissionRequest: state === "permission" ? a.task : "",
        github: roomUnit?.github || `<b>Provider:</b> ${esc(a.provider || "—")}`,
        boardTitle: roomUnit?.boardTitle || a.role,
        boardLines: roomUnit?.boardLines || [[a.role, "#374151"], [a.provider || "", "#15803d"]],
        greeting: `Hello! I'm ${a.name}${a.role ? ", " + a.role : ""}. ${a.task || ""}`,
        accent: a.color, accentHex: parseInt((a.color || "#0e7c86").slice(1), 16),
      });
    }),
  });
}

// ---------- Owner view (/owner) -> office, one room per repo ----------
export function ownerToOfficeConfig(clan, swapBase = "") {
  const p = clan.profile;
  const langCounts = {};
  for (const r of clan.repos) if (r.language) langCounts[r.language] = (langCounts[r.language] || 0) + 1;
  const topLangs = Object.entries(langCounts).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const totalStars = clan.repos.reduce((s, r) => s + (r.stars || 0), 0);
  const units = clan.roomRepos.map((r, i) => unit(i, {
    id: `repo-${r.name}`, project: r.name,
    sub: `${r.language || "Code"} · ★ ${r.stars}${r.fork ? " · fork" : ""}${r.archived ? " · archived" : ""}${r.private ? " · private" : ""}`,
    agentName: p.login, state: r.state,
    bubble: `Pushed ${r.lastPush}`,
    task: r.description || `${r.fullName} — no description on GitHub.`,
    last: r.lastPush, credits: null, theme: "code", activity: r.activity,
    github: `<b>GitHub:</b> ${esc(r.fullName)}<br>` +
      `${esc(r.description || "No description.")}<br>` +
      `★ ${r.stars} · forks ${r.forks} · open issues ${r.openIssues} · ${fmtBytes(r.sizeKB * 1024)}<br>` +
      `Last push ${esc(r.lastPush)} (${esc(r.basis)})${r.licence ? ` · ${esc(r.licence)}` : ""}` +
      `${r.topics.length ? `<br>Topics: ${r.topics.map(esc).join(", ")}` : ""}<br>` +
      `<a href="${esc(swapBase)}/${esc(p.login)}/${esc(r.name)}">Open full office →</a>`,
    boardTitle: r.name,
    boardLines: [
      [(r.description || r.fullName).slice(0, 46), "#374151"],
      [`${r.language || "—"} · ★ ${r.stars} · forks ${r.forks}`, "#15803d"],
      [`issues ${r.openIssues} · ${fmtBytes(r.sizeKB * 1024)} · pushed ${r.lastPush}`, "#374151"],
      ...(r.fork || r.archived || r.private
        ? [[`${r.fork ? "fork " : ""}${r.archived ? "archived " : ""}${r.private ? "private" : ""}`.trim(), "#b45309"]] : []),
    ],
    greeting: `Hello! This room is ${r.fullName}. ${r.description || ""} Last push ${r.lastPush}.`,
  }));
  const fillers = [
    ["All Repos", [[`${clan.listedRepos} repos listed`, "#374151"],
      [`${clan.roomRepos.length} rooms in this office`, "#15803d"],
      ["Repos panel lists every repo", "#374151"]]],
    ["Languages", topLangs.map(([l, n]) => [`${l} — ${n} repo${n === 1 ? "" : "s"}`, "#374151"])],
    ["Profile", [[p.name, "#374151"],
      [`${p.type}${p.company ? " · " + p.company : ""}`, "#15803d"],
      [`followers ${p.followers ?? "—"} · ★ ${totalStars} total`, "#374151"]]],
  ];
  for (const [label, lines] of fillers) {
    if (units.length >= 6) break;
    const i = units.length;
    units.push(unit(i, {
      id: `owner-board-${i}`, project: label, sub: `${p.login} · owner board`,
      agentName: p.login, state: "quiet", bubble: lines[0]?.[0]?.slice(0, 42) || label,
      task: lines.map(l => l[0]).join(" · "), last: "at load time",
      theme: "checklist", activity: "gaming",
      github: `<b>GitHub:</b> ${esc(p.login)} — ${clan.listedRepos} repos listed.`,
      boardTitle: label, boardLines: lines.slice(0, 4),
      greeting: `Hello! This room shows ${label} for ${p.login}.`,
    }));
  }
  if (!units.length) {
    units.push(unit(0, {
      id: "owner-empty", project: "No public repos", sub: p.login,
      agentName: p.login, state: "quiet", bubble: "No public repos",
      task: `${p.login} has no public repositories to build rooms from.`,
      last: "at load time", theme: "checklist", activity: "gaming",
      github: `<b>GitHub:</b> ${esc(p.login)}`, boardTitle: "Repos",
      boardLines: [["No public repos", "#374151"]],
      greeting: `Hello! ${p.login} has no public repos yet.`,
    }));
  }
  const when = new Date().toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return baseOffice({
    mode: "owner", roomsNeeded: clan.listedRepos, company: `${p.name} HQ`,
    badge: `OWNER VIEW · ${clan.listedRepos} REPOS · ${clan.roomRepos.length} ROOMS`,
    dataLabel: `Loaded ${when}`, camTimeLabel: when,
    owner: { name: p.name, title: p.company || (p.type === "Organization" ? "Organization" : "GitHub user") },
    assistant: { name: "Clan Assistant" },
    activityNote: "One room per repo (24 most recently active rendered across main + annex/floors; forks/archived deprioritised, never hidden — Repos panel lists all). " +
      "Working/quiet state comes from last-push recency. " +
      (clan.includesPrivate ? "Private repos included via your token."
        : "Public repos only — add your own GitHub token in Settings to include private repos."),
    meetingLines: [
      `${clan.listedRepos} repos · ★ ${totalStars} total stars.`,
      topLangs.length ? `Main languages: ${topLangs.map(([l]) => l).join(", ")}.` : "No language data.",
    ],
    feed: clan.feed.map(f => f.text),
    agents: units,
  });
}

// Live-event activity -> engine activity destination.
export function engineActivityFor(activity) {
  return { working: "desk", research: "research", meeting: "meeting",
    canteen: "canteen", rest: "gaming", done: "gaming",
    needs_permission: "permission", quiet: "gaming" }[activity] || "desk";
}

// ---------- Live multi-project workflow -> office ----------
// One room per project, agents at separate desks in their project room,
// subagents beside their parent, permission queue on the owner board.
// Credits appear only when events supplied them — never invented.
export function liveOfficeConfig(state, opts = {}) {
  const alloc = allocateWorkflow(state?.agents || {});
  const demo = !!opts.demo;
  const units = [];
  for (const room of alloc.rooms) {
    room.desks.forEach(({ agent: a, deskIndex }, di) => {
      const stateName = a.status === "needs_permission" ? "permission"
        : a.status === "done" ? "done" : a.status === "quiet" ? "quiet" : "working";
      units.push(unit(room.roomSlot * 3 + di, {
        id: a.id, project: room.project, label: a.name || a.id,
        roomSlot: room.roomSlot, deskIndex,
        sub: `${a.name || a.id} · ${a.provider || a.role || "agent"}${a.parentId ? " · subagent" : ""}`,
        agentName: a.name || a.id, state: stateName,
        bubble: (a.task || a.status || "").slice(0, 42),
        task: a.task || `${a.name || a.id} in ${room.project}`,
        last: a.lastSeen ? new Date(a.lastSeen).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" }) : "just now",
        credits: typeof a.credits === "number" ? a.credits : null,
        theme: "code",
        activity: deskIndex === 0 && a.activity ? engineActivityFor(a.activity) : "desk",
        permissionRequest: stateName === "permission" ? (a.permissionRequest || a.task) : "",
        github: `<b>Project:</b> ${esc(room.project)}<br>` +
          `<b>Agent:</b> ${esc(a.name || a.id)} (${esc(a.provider || a.role || "agent")})` +
          `${a.parentId ? "<br>Subagent of " + esc(a.parentId) : ""}` +
          `${a.tool ? "<br>Tool: " + esc(a.tool) : ""}` +
          `<br>${room.totalAgents} agent(s) in this project` +
          (alloc.permissionQueue.length
            ? `<br><b>Permission queue (${alloc.permissionQueue.length}):</b><br>` +
              alloc.permissionQueue.map(q => `${esc(q.name)} (${esc(q.project)}): ${esc(q.request)}`).join("<br>")
            : "<br>No permission requests waiting."),
        boardTitle: room.project,
        boardLines: [
          [`${room.totalAgents} agent(s) · ${room.desks.length} at desks`, "#374151"],
          ...room.desks.map(d => [`${d.agent.name || d.agent.id} — ${d.agent.status}`, "#15803d"]),
          ...(alloc.overflowAgents.filter(o => o.project === room.project).length
            ? [[`+${alloc.overflowAgents.filter(o => o.project === room.project).length} more (listed, no desk)`, "#b45309"]] : []),
        ].slice(0, 4),
        greeting: `Hello! I'm ${a.name || a.id}, working on ${room.project}. ${a.task || ""}`,
      }));
    });
  }
  const overflowNote = [
    alloc.overflowProjects.length
      ? `${alloc.overflowProjects.length} more project(s) not rendered (24-room cap): ${alloc.overflowProjects.map(o => o.project).join(", ")}.` : "",
    alloc.overflowAgents.length
      ? `${alloc.overflowAgents.length} agent(s) listed without a desk (3-per-room cap): ${alloc.overflowAgents.map(o => o.name).join(", ")}.` : "",
  ].filter(Boolean).join(" ");
  const when = new Date().toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" });
  return baseOffice({
    scalingStrategy: opts.scalingStrategy,
    mode: demo ? "demo-workflow" : "live", roomsNeeded: alloc.rooms.length + alloc.overflowProjects.length,
    company: opts.company || "Agent HQ",
    badge: demo ? "DEMO · SIMULATED CLAUDE WORKFLOW · NOT REAL AGENTS"
      : alloc.totalAgents
        ? `LIVE WORKFLOW · ${alloc.totalProjects} PROJECTS · ${alloc.totalAgents} AGENTS`
        : "LIVE WORKFLOW · WAITING FOR AGENTS",
    dataLabel: demo ? "Simulated workflow (demo)" : `Live events · ${when}`,
    camTimeLabel: demo ? "DEMO" : when,
    creditsAsOf: "from live events only",
    owner: opts.owner || { name: "Owner", title: "Founder" },
    assistant: { name: "Clan Assistant" },
    activityNote: (demo
      ? "Simulated Claude-style workflow (demo): projects, subagents, permission queue and seat overflow. "
      : alloc.totalAgents
        ? "Live agents from your event server. Rooms = projects, desks = agents, subagents beside their parent. "
        : "Connected and waiting: start Claude Code (hooks installed) or send an event — rooms appear per project. ") +
      "Credits show only if your provider sends them (Claude Code hooks do not). " + overflowNote,
    meetingLines: [
      alloc.permissionQueue.length
        ? `${alloc.permissionQueue.length} permission request(s) waiting at the owner cabin.`
        : "No permission requests waiting.",
      `${alloc.renderedAgents} of ${alloc.totalAgents} agents rendered at desks.`,
    ],
    feed: (state?.feed || []).map(f => f.text),
    agents: units,
    allocation: alloc,
  });
}
