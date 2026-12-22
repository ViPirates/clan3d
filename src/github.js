// Clan3D GitHub PROJECT SCAN: reads a repo's actual files/structure and derives
// the 3D office from it (rooms = folders/modules, boards = languages/deps/CI,
// desks = contributors placed by where their commits touched files).
// Pure mapping functions are unit-tested; fetch helpers run in the browser.
// A token, if supplied, stays in localStorage and is only sent to api.github.com.
import { parseSwapInput, resolveRefSegments } from "./route.js";

const PALETTE = ["#f59e0b","#38bdf8","#a78bfa","#34d399","#fb7185","#facc15","#60a5fa","#f472b6"];
export const SCAN_MARKER = "clan3d-project-scan-v2";

// Back-compat: { owner, repo } for any pasted form, deep URLs included.
// Full route detail (branch/file/view) comes from route.js parseSwapInput.
export function parseRepoInput(input) {
  const r = parseSwapInput(input);
  return r ? { owner: r.owner, repo: r.repo } : null;
}

export function workflowStatus(run) {
  if (!run) return "quiet";
  if (run.status === "in_progress" || run.status === "queued" || run.status === "waiting") return "working";
  if (run.conclusion === "failure" || run.conclusion === "timed_out" || run.conclusion === "action_required") return "needs_permission";
  if (run.conclusion === "success") return "done";
  return "quiet";
}

// ---------------- Tree analysis ----------------
const EXT_LANG = {
  js:"JavaScript",mjs:"JavaScript",cjs:"JavaScript",jsx:"JavaScript",ts:"TypeScript",tsx:"TypeScript",
  py:"Python",rb:"Ruby",go:"Go",rs:"Rust",java:"Java",kt:"Kotlin",swift:"Swift",cs:"C#",fs:"F#",
  php:"PHP",c:"C",h:"C",cpp:"C++",cc:"C++",hpp:"C++",html:"HTML",css:"CSS",scss:"CSS",vue:"Vue",
  svelte:"Svelte",md:"Markdown",json:"JSON",yml:"YAML",yaml:"YAML",toml:"TOML",xml:"XML",
  sh:"Shell",sql:"SQL",dart:"Dart",lua:"Lua",r:"R",ex:"Elixir",erl:"Erlang",hs:"Haskell",
  png:"Image",jpg:"Image",jpeg:"Image",gif:"Image",svg:"Image",webp:"Image",ico:"Image",
};
export const LANG_COLORS = {
  JavaScript:"#f1e05a",TypeScript:"#3178c6",Python:"#3572A5",Ruby:"#701516",Go:"#00ADD8",
  Rust:"#dea584",Java:"#b07219",Kotlin:"#A97BFF",Swift:"#F05138","C#":"#178600","F#":"#b845fc",
  PHP:"#4F5D95",C:"#555555","C++":"#f34b7d",HTML:"#e34c26",CSS:"#563d7c",Vue:"#41b883",
  Svelte:"#ff3e00",Markdown:"#083fa1",JSON:"#cbcb41",YAML:"#cb171e",TOML:"#9c4221",XML:"#0060ac",
  Shell:"#89e051",SQL:"#e38c00",Dart:"#00B4AB",Image:"#a78bfa",Other:"#94a3b8",
};
export function extOf(path) {
  const base = path.split("/").pop() || "";
  const i = base.lastIndexOf(".");
  return i > 0 ? base.slice(i + 1).toLowerCase() : "";
}
export function langOf(path) { return EXT_LANG[extOf(path)] || "Other"; }

export function analyseTree(entries, truncated = false) {
  const files = [], folders = new Map();
  let totalBytes = 0;
  for (const e of entries || []) {
    if (!e || !e.path) continue;
    if (e.type === "tree") {
      if (!folders.has(e.path)) folders.set(e.path, { path: e.path, files: 0, bytes: 0 });
      continue;
    }
    if (e.type !== "blob") continue;
    const size = e.size || 0;
    files.push({ path: e.path, size, lang: langOf(e.path) });
    totalBytes += size;
    const parts = e.path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      const f = folders.get(dir) || { path: dir, files: 0, bytes: 0 };
      f.files++; f.bytes += size; folders.set(dir, f);
    }
  }
  const folderList = [...folders.values()].sort((a, b) => b.files - a.files || b.bytes - a.bytes);
  const topFolders = folderList.filter(f => !f.path.includes("/"));
  const rootFiles = files.filter(f => !f.path.includes("/"));
  const byExt = {};
  for (const f of files) { const x = extOf(f.path) || "(none)"; byExt[x] = (byExt[x] || 0) + 1; }
  return {
    files, folders: folderList, topFolders, rootFiles, totalBytes,
    fileCount: files.length, folderCount: folderList.length,
    truncated: !!truncated, byExt,
    workflows: files.filter(f => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.path)).map(f => f.path),
    docsFiles: files.filter(f => /(^|\/)docs?\//i.test(f.path) || /\.mdx?$/i.test(f.path)).length,
  };
}

export function languagePercents(languages) {
  const entries = Object.entries(languages || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  if (!total) return [];
  return entries.map(([name, bytes]) => ({
    name, bytes, pct: Math.round(bytes / total * 1000) / 10,
    color: LANG_COLORS[name] || LANG_COLORS.Other,
  }));
}

// ---------------- README + manifests (light, safe parsing — no eval) ----------------
export function parseReadme(md) {
  if (!md || typeof md !== "string") return { title: "", intro: "", headings: [] };
  const lines = md.split(/\r?\n/);
  let title = "", intro = "";
  const headings = [];
  for (const raw of lines) {
    const line = raw.trim();
    const h = line.match(/^(#{1,3})\s+(.+)/);
    if (h) {
      const text = h[2].replace(/[#*`[\]()!]/g, "").trim();
      if (h[1] === "#" && !title) title = text;
      else if (text && headings.length < 12) headings.push(text);
      continue;
    }
    if (!intro && line && !line.startsWith("!") && !line.startsWith("[!") &&
        !line.startsWith("<") && !line.startsWith("|") && !line.startsWith("---") &&
        !/^\[.*\]\(.*\)$/.test(line)) {
      intro = line.replace(/[*`_>]/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").trim().slice(0, 280);
    }
  }
  return { title, intro, headings };
}

const MANIFEST_NAMES = [
  "package.json","pyproject.toml","setup.py","requirements.txt","Cargo.toml","go.mod",
  "pom.xml","build.gradle","build.gradle.kts","Gemfile","composer.json",
  "Dockerfile","docker-compose.yml","docker-compose.yaml","pubspec.yaml","mix.exs",
];
export function findManifests(analysis) {
  const found = [];
  for (const f of analysis.files) {
    const base = f.path.split("/").pop();
    const depth = f.path.split("/").length;
    if (MANIFEST_NAMES.includes(base) || /\.(csproj|sln|fsproj)$/.test(base)) {
      found.push({ path: f.path, depth });
    }
  }
  // Shallowest first (root manifests describe the project), cap fetches for budget.
  return found.sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path)).slice(0, 6).map(m => m.path);
}

export function parseManifest(path, content) {
  const base = path.split("/").pop();
  const out = { path, kind: base, name: "", scripts: [], dependencies: [], depCount: 0, notes: [] };
  if (typeof content !== "string") return out;
  const text = content.slice(0, 200000);
  try {
    if (base === "package.json" || base === "composer.json") {
      const j = JSON.parse(text);
      out.name = j.name || "";
      out.scripts = Object.keys(j.scripts || {});
      const deps = { ...(j.dependencies || {}), ...(j.devDependencies || {}), ...(j.require || {}) };
      out.dependencies = Object.keys(deps); out.depCount = out.dependencies.length;
      if (j.workspaces) out.notes.push("workspaces (monorepo)");
      if (j.version) out.notes.push(`v${j.version}`);
    } else if (base === "requirements.txt") {
      out.dependencies = text.split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith("#"))
        .map(l => l.split(/[<>=!~[; ]/)[0]);
      out.depCount = out.dependencies.length;
    } else if (base === "pyproject.toml" || base === "Cargo.toml") {
      out.name = (text.match(/^\s*name\s*=\s*"([^"]+)"/m) || [])[1] || "";
      const depBlock = text.match(/dependencies\s*=\s*\[([\s\S]*?)\]/);
      if (depBlock) out.dependencies = [...depBlock[1].matchAll(/"([A-Za-z0-9_.-]+)/g)].map(m => m[1]);
      const cargoDeps = text.match(/\[dependencies\]([\s\S]*?)(\n\[|$)/);
      if (cargoDeps) out.dependencies = [...cargoDeps[1].matchAll(/^([\w-]+)\s*=/gm)].map(m => m[1]);
      out.depCount = out.dependencies.length;
    } else if (base === "go.mod") {
      out.name = (text.match(/^module\s+(\S+)/m) || [])[1] || "";
      out.dependencies = [...text.matchAll(/^\s*(?:require\s+)?([\w./-]+)\s+v[\d.]+/gm)].map(m => m[1]);
      out.depCount = out.dependencies.length;
    } else if (base === "pom.xml") {
      out.name = (text.match(/<artifactId>([^<]+)<\/artifactId>/) || [])[1] || "";
      out.dependencies = [...text.matchAll(/<dependency>[\s\S]*?<artifactId>([^<]+)<\/artifactId>/g)].map(m => m[1]);
      out.depCount = out.dependencies.length;
    } else if (base.startsWith("build.gradle")) {
      out.dependencies = [...text.matchAll(/(?:implementation|api|compileOnly|testImplementation)\s*\(?\s*['"]([^'"]+)['"]/g)].map(m => m[1]);
      out.depCount = out.dependencies.length;
    } else if (/\.(csproj|fsproj)$/.test(base)) {
      out.name = base.replace(/\.(csproj|fsproj)$/, "");
      out.dependencies = [...text.matchAll(/PackageReference\s+Include="([^"]+)"/g)].map(m => m[1]);
      out.depCount = out.dependencies.length;
      const tf = (text.match(/<TargetFramework>([^<]+)</) || [])[1];
      if (tf) out.notes.push(tf);
    } else if (base.endsWith(".sln")) {
      out.name = base.replace(/\.sln$/, "");
      out.notes.push(`${(text.match(/^Project\(/gm) || []).length} projects in solution`);
    } else if (base === "Gemfile") {
      out.dependencies = [...text.matchAll(/^\s*gem\s+['"]([^'"]+)['"]/gm)].map(m => m[1]);
      out.depCount = out.dependencies.length;
    } else if (base === "Dockerfile") {
      const from = (text.match(/^FROM\s+(\S+)/m) || [])[1];
      if (from) out.notes.push(`base ${from}`);
      const cmd = (text.match(/^(?:CMD|ENTRYPOINT)\s+(.+)$/m) || [])[1];
      if (cmd) out.scripts = [cmd.slice(0, 60)];
    } else if (base.startsWith("docker-compose")) {
      const svc = text.match(/^services:\s*\n((?:[ ]{2}[\w-]+:.*\n?)+)/m);
      if (svc) out.notes.push(`services: ${[...svc[1].matchAll(/^[ ]{2}([\w-]+):/gm)].map(m => m[1]).join(", ")}`);
    } else if (base === "setup.py") {
      out.name = (text.match(/name\s*=\s*['"]([^'"]+)['"]/) || [])[1] || "";
    } else if (base === "pubspec.yaml") {
      out.name = (text.match(/^name:\s*(\S+)/m) || [])[1] || "";
    } else if (base === "mix.exs") {
      out.name = (text.match(/app:\s*:(\w+)/) || [])[1] || "";
    }
  } catch { out.notes.push("could not parse"); }
  out.dependencies = out.dependencies.slice(0, 40);
  return out;
}

// ---------------- Rooms derived from folders ----------------
const ROOM_RULES = [
  [/^(src\/)?(components|pages|views|ui|frontend|client|web|app|public|styles?)$/i, "Frontend", "frontend"],
  [/^(src\/)?(api|server|backend|services?|controllers?|routes?|handlers?)$/i, "Backend", "backend"],
  [/^(tests?|__tests__|spec|e2e|testing)$/i, "QA Lab", "qa"],
  [/^(docs?|documentation|wiki|examples?|samples?)$/i, "Research / Library", "docs"],
  [/^(\.github|ci|deploy|infra|infrastructure|terraform|k8s|kubernetes|helm|docker)$/i, "DevOps", "devops"],
  [/^(android|ios|mobile|flutter|react-native)$/i, "Mobile", "mobile"],
  [/^(design|assets|images|media|static|resources)$/i, "Design Studio", "design"],
  [/^(data|ml|ai|models?|notebooks?|datasets?)$/i, "Data Room", "data"],
  [/^(packages|libs?|modules?|core|common|shared|utils?)$/i, "Core Library", "core"],
  [/^(scripts?|tools?|bin|cli)$/i, "Tools", "tools"],
  [/^(db|database|migrations?|prisma|sql)$/i, "Database", "data"],
  [/^(security|auth)$/i, "Security", "backend"],
];
export function roomKindFor(folderPath) {
  const seg = folderPath.split("/").pop();
  for (const [re, label, kind] of ROOM_RULES) {
    if (re.test(folderPath) || re.test(seg)) return { label, kind };
  }
  return null;
}
const ROOM_COLORS = { frontend:"#0ea5e9", backend:"#22c55e", qa:"#f59e0b", docs:"#a78bfa",
  devops:"#fb7185", mobile:"#34d399", design:"#f472b6", data:"#facc15", core:"#60a5fa",
  tools:"#94a3b8", generic:"#38bdf8" };

export function deriveRooms(analysis, cap = 24) {
  // Candidate folders: top-level, plus meaningful second-level under src/packages/apps.
  const candidates = analysis.folders.filter(f => {
    const depth = f.path.split("/").length;
    if (depth === 1) return true;
    if (depth === 2 && /^(src|packages|apps|libs?|modules?)$/.test(f.path.split("/")[0])) return true;
    return false;
  }).filter(f => f.files > 0);
  // Prefer recognised kinds, then size. Avoid a parent + its child both becoming rooms.
  const scored = candidates.map(f => ({ ...f, known: roomKindFor(f.path) }))
    .sort((a, b) => (b.known ? 1 : 0) - (a.known ? 1 : 0) || b.files - a.files || b.bytes - a.bytes);
  const picked = [], usedLabels = new Set();
  for (const c of scored) {
    if (picked.length >= cap) break;
    if (picked.some(p => c.path.startsWith(p.path + "/") || p.path.startsWith(c.path + "/"))) continue;
    const known = c.known;
    let label = known ? known.label : c.path.split("/").pop().replace(/[-_]/g, " ")
      .replace(/\b\w/g, ch => ch.toUpperCase());
    if (usedLabels.has(label)) label = `${label} (${c.path})`;
    usedLabels.add(label);
    const kind = known ? known.kind : "generic";
    picked.push({
      id: `room-${picked.length}`, label, kind, path: c.path,
      fileCount: c.files, bytes: c.bytes, color: ROOM_COLORS[kind] || ROOM_COLORS.generic,
      topFiles: analysis.files.filter(f => f.path.startsWith(c.path + "/"))
        .sort((a, b) => b.size - a.size).slice(0, 5).map(f => f.path),
    });
  }
  // Workflows always deserve a DevOps presence on the board even if .github lost the cap.
  const pickedPaths = new Set(picked.map(p => p.path));
  const extraFolders = analysis.topFolders.filter(f => !pickedPaths.has(f.path) &&
    !picked.some(p => p.path.startsWith(f.path + "/")))
    .map(f => ({ path: f.path, files: f.files, bytes: f.bytes }));
  return { rooms: picked, extraFolders };
}

export function roomForPath(path, rooms) {
  let best = null;
  for (const r of rooms || []) {
    if (path === r.path || path.startsWith(r.path + "/")) {
      if (!best || r.path.length > best.path.length) best = r;
    }
  }
  return best;
}

// ---------------- Contributor placement ----------------
export function assignRooms(contributors, commitFilesByLogin, rooms, languages) {
  const topLang = languages?.[0]?.name || "";
  return (contributors || []).map((c, i) => {
    const touched = commitFilesByLogin?.[c.login] || [];
    const counts = {};
    for (const p of touched) {
      const room = roomForPath(p, rooms);
      if (room) counts[room.id] = (counts[room.id] || 0) + 1;
    }
    const bestId = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (bestId) {
      const room = rooms.find(r => r.id === bestId);
      return { login: c.login, roomId: bestId, roomLabel: room.label, inferred: false,
        basis: `recent commits touched ${room.path}/` };
    }
    // No commit-file evidence: spread across rooms, clearly labelled inferred.
    const room = rooms.length ? rooms[i % rooms.length] : null;
    return { login: c.login, roomId: room?.id || null, roomLabel: room?.label || "Open floor",
      inferred: true, basis: topLang ? `inferred — no recent commit files; project is mainly ${topLang}` : "inferred — no recent commit files" };
  });
}

// ---------------- Scan -> clan state ----------------
export function mapScanToClan(scan) {
  const { repo, analysis, languages, readme, manifests, contributors, pulls, issues,
    runs, commits, branches, release, commitFilesByLogin } = scan;
  const { rooms, extraFolders } = deriveRooms(analysis);
  const assignments = assignRooms(contributors.slice(0, 8), commitFilesByLogin, rooms, languages);
  const tasks = [
    ...pulls.map(p => ({ title: `PR #${p.number}: ${p.title}`, kind: "meeting", login: p.user?.login })),
    ...issues.filter(i => !i.pull_request).map(i => ({ title: `Issue #${i.number}: ${i.title}`, kind: "research", login: i.user?.login })),
  ];
  const latestRunByActor = {};
  for (const run of runs) { const a = run.actor?.login; if (a && !latestRunByActor[a]) latestRunByActor[a] = run; }
  const latestCommitByLogin = {};
  for (const c of commits) {
    const login = c.author?.login;
    if (login && !latestCommitByLogin[login]) latestCommitByLogin[login] = c;
  }
  const agents = contributors.slice(0, 8).map((c, i) => {
    const run = latestRunByActor[c.login];
    const myTask = tasks.find(t => t.login === c.login) || tasks[i];
    const myCommit = latestCommitByLogin[c.login];
    const status = run ? workflowStatus(run) : (myTask || myCommit ? "working" : "quiet");
    const assign = assignments[i];
    const touched = (commitFilesByLogin?.[c.login] || [])[0] || "";
    return {
      id: c.login, name: c.login,
      role: i === 0 ? "Lead contributor" : "Contributor",
      room: assign.roomId || "desk", roomLabel: assign.roomLabel,
      roomInferred: assign.inferred, roomBasis: assign.basis,
      provider: "GitHub", color: PALETTE[i % PALETTE.length], status,
      activity: status === "needs_permission" ? "needs_permission"
        : status === "done" ? "rest" : status === "quiet" ? "quiet"
        : myTask?.kind === "research" ? "research" : "working",
      task: run && run.status === "in_progress" ? `CI: ${run.name || "workflow"} running`
        : myTask?.title
        || (myCommit ? `Last commit: ${(myCommit.commit?.message || "").split("\n")[0]}` : `${c.contributions ?? 0} contributions`),
      currentFile: touched,
      credits: null, avatar: c.avatar_url || "", url: c.html_url || "",
      contributions: c.contributions ?? null,
    };
  });
  const feed = [
    ...runs.slice(0, 6).map(r => ({ text: `Workflow "${r.name}" ${r.status === "completed" ? r.conclusion : r.status} (${r.actor?.login || "?"})`, at: r.updated_at || r.created_at })),
    ...commits.slice(0, 8).map(c => ({ text: `${c.author?.login || c.commit?.author?.name || "?"}: ${(c.commit?.message || "").split("\n")[0]}`, at: c.commit?.author?.date })),
  ].filter(f => f.text).sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0)).slice(0, 20);

  return {
    company: repo?.name || "GitHub Clan",
    fullName: repo?.full_name || "",
    owner: { name: repo?.owner?.login || "Owner", title: "Repository owner" },
    workflow: ["Issues", "Build", "Review", "Merge"],
    agents, feed, rooms, extraFolders,
    repoUrl: repo?.html_url || "",
    description: repo?.description || readme?.intro || "",
    stars: repo?.stargazers_count ?? null,
    scan: {
      marker: SCAN_MARKER,
      branch: scan.branch || repo?.default_branch || "",
      branchFallback: !!scan.branchFallback,
      summary: {
        files: analysis.fileCount, folders: analysis.folderCount,
        languages: languages.length, truncated: analysis.truncated,
        totalBytes: analysis.totalBytes,
      },
      repo: {
        name: repo?.name, fullName: repo?.full_name, description: repo?.description || "",
        topics: repo?.topics || [], homepage: repo?.homepage || "",
        stars: repo?.stargazers_count ?? null, forks: repo?.forks_count ?? null,
        openIssues: repo?.open_issues_count ?? null, defaultBranch: repo?.default_branch || "",
        licence: repo?.license?.spdx_id || repo?.license?.name || "",
        createdAt: repo?.created_at || "", pushedAt: repo?.pushed_at || "",
        url: repo?.html_url || "",
      },
      languages, readme, manifests,
      branches: (branches || []).map(b => b.name),
      release: release ? { tag: release.tag_name, name: release.name || release.tag_name, at: release.published_at } : null,
      workflows: analysis.workflows,
      runs: runs.slice(0, 8).map(r => ({ name: r.name, status: r.status, conclusion: r.conclusion, actor: r.actor?.login || "", at: r.updated_at })),
      pulls: pulls.slice(0, 10).map(p => ({ number: p.number, title: p.title, login: p.user?.login || "" })),
      issues: issues.filter(i => !i.pull_request).slice(0, 10).map(i => ({ number: i.number, title: i.title, login: i.user?.login || "" })),
      commits: commits.slice(0, 10).map(c => ({ login: c.author?.login || "", message: (c.commit?.message || "").split("\n")[0], at: c.commit?.author?.date || "" })),
      topFolders: analysis.topFolders.slice(0, 12),
      rootFiles: analysis.rootFiles.map(f => f.path),
      files: analysis.files.slice(0, 5000),
      filesCapped: analysis.files.length > 5000,
      requestsUsed: scan.requestsUsed ?? null,
      rateRemaining: scan.rateRemaining ?? null,
      fromCache: !!scan.fromCache,
    },
  };
}

// Legacy mapping kept for compatibility/tests.
export function mapGitHubToClan({ repo, contributors = [], pulls = [], issues = [], runs = [], commits = [] }) {
  const scan = {
    repo, contributors, pulls, issues, runs, commits,
    analysis: analyseTree([]), languages: [], readme: parseReadme(""),
    manifests: [], branches: [], release: null, commitFilesByLogin: {},
  };
  const clan = mapScanToClan(scan);
  clan.company = repo?.full_name || "GitHub Clan";
  return clan;
}

// ---------------- Fetching (economical + cached + progress) ----------------
function makeClient(token, progress) {
  const client = { requests: 0, rateRemaining: null, rateLimit: null };
  client.gh = async (path, { optional = false } = {}) => {
    const headers = { Accept: "application/vnd.github+json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    client.requests++;
    const res = await fetch(`https://api.github.com${path}`, { headers });
    const rem = res.headers.get("x-ratelimit-remaining");
    if (rem != null) client.rateRemaining = +rem;
    const lim = res.headers.get("x-ratelimit-limit");
    if (lim != null) client.rateLimit = +lim;
    progress?.({ requests: client.requests, rateRemaining: client.rateRemaining });
    if (res.status === 403 || res.status === 429) {
      if (optional) return null;
      const reset = res.headers.get("x-ratelimit-reset");
      throw new Error(`GitHub API rate limit reached${reset ? ` — resets ${new Date(+reset * 1000).toLocaleTimeString()}` : ""}. Add a GitHub token in Settings to raise the limit.`);
    }
    if (res.status === 404) {
      if (optional) return null;
      throw new Error("Repository not found. It may be private — add a GitHub token in Settings, or check the owner/name.");
    }
    if (!res.ok) { if (optional) return null; throw new Error(`GitHub API error ${res.status}.`); }
    return res.json();
  };
  client.raw = async (owner, repo, branch, path) => {
    // raw.githubusercontent.com — does not consume core API quota.
    try {
      const res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${path.split("/").map(encodeURIComponent).join("/")}`);
      if (!res.ok) return null;
      return (await res.text()).slice(0, 300000);
    } catch { return null; }
  };
  return client;
}

const CACHE_TTL = 10 * 60 * 1000;
function cacheGet(key) {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const { at, value } = JSON.parse(raw);
    return Date.now() - at < CACHE_TTL ? value : null;
  } catch { return null; }
}
function cacheSet(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), value })); } catch {}
}

// opts: { branch, refSegments } from a swapped deep URL
// (/owner/repo/tree/<branch>/<path>). refSegments are resolved against the
// repo's real branch list so slashy branch names (feature/foo) scan right.
export async function fetchRepoScan(owner, repo, token, onProgress, opts = {}) {
  const wantedRef = opts.refSegments?.length ? opts.refSegments.join("/") : (opts.branch || "");
  const cacheKey = `clan3d.scan.${owner}/${repo}@${wantedRef}`.toLowerCase();
  if (!token) {
    const cached = cacheGet(cacheKey);
    if (cached) {
      onProgress?.({ step: "cache", label: "Loaded scan from session cache (0 API requests)", requests: 0 });
      return mapScanToClan({ ...cached, requestsUsed: 0, fromCache: true });
    }
  }
  const client = makeClient(token, onProgress);
  const step = (id, label) => onProgress?.({ step: id, label, requests: client.requests, rateRemaining: client.rateRemaining });
  const base = `/repos/${owner}/${repo}`;

  step("repo", `Reading ${owner}/${repo}…`);
  const repoInfo = await client.gh(base);
  const defaultBranch = repoInfo.default_branch || "main";
  let branch = defaultBranch, branchFallback = false, branches = null;
  if (wantedRef) {
    branches = await client.gh(`${base}/branches?per_page=100`, { optional: true });
    const names = (branches || []).map(b => b.name);
    const resolved = opts.refSegments?.length
      ? resolveRefSegments(opts.refSegments, names).branch
      : (names.includes(opts.branch) ? opts.branch : null);
    if (resolved) branch = resolved;
    else if (opts.branch && opts.branch !== defaultBranch && !opts.refSegments?.length) {
      // Explicit branch not in first 100: try it anyway, tree fetch decides.
      branch = opts.branch;
    } else if (wantedRef !== defaultBranch) branchFallback = true;
  }

  step("tree", branch === defaultBranch ? "Scanning every file…"
    : `Scanning every file on branch ${branch}…`);
  let treeRes = await client.gh(`${base}/git/trees/${encodeURIComponent(branch)}?recursive=1`, { optional: true });
  if (!treeRes?.tree && branch !== defaultBranch) {
    branchFallback = true; branch = defaultBranch;
    treeRes = await client.gh(`${base}/git/trees/${encodeURIComponent(branch)}?recursive=1`, { optional: true });
  }
  const analysis = analyseTree(treeRes?.tree || [], treeRes?.truncated);

  step("languages", `Found ${analysis.fileCount} files in ${analysis.folderCount} folders — reading languages…`);
  const [langRaw, contributors, pulls, issues, runsRes, commits, branches2, release] = await Promise.all([
    client.gh(`${base}/languages`, { optional: true }),
    client.gh(`${base}/contributors?per_page=8`, { optional: true }),
    client.gh(`${base}/pulls?state=open&per_page=10`, { optional: true }),
    client.gh(`${base}/issues?state=open&per_page=10`, { optional: true }),
    client.gh(`${base}/actions/runs?per_page=10`, { optional: true }),
    client.gh(`${base}/commits?per_page=10${branch !== defaultBranch ? `&sha=${encodeURIComponent(branch)}` : ""}`, { optional: true }),
    branches ? Promise.resolve(branches) : client.gh(`${base}/branches?per_page=30`, { optional: true }),
    client.gh(`${base}/releases/latest`, { optional: true }),
  ]);
  branches = branches2;
  const languages = languagePercents(langRaw || {});

  step("manifests", "Reading README and project manifests…");
  const readmePath = analysis.files.find(f => /^readme(\.md|\.markdown|\.txt)?$/i.test(f.path))?.path;
  const manifestPaths = findManifests(analysis);
  const [readmeText, ...manifestTexts] = await Promise.all([
    readmePath ? client.raw(owner, repo, branch, readmePath) : Promise.resolve(null),
    ...manifestPaths.map(p => client.raw(owner, repo, branch, p)),
  ]);
  const manifests = manifestPaths.map((p, i) => parseManifest(p, manifestTexts[i] || ""))
    .filter(m => m.name || m.depCount || m.scripts.length || m.notes.length);

  step("people", "Placing contributors by where their commits touched files…");
  const commitFilesByLogin = {};
  const detailCommits = (commits || []).slice(0, 4);
  const details = await Promise.all(detailCommits.map(c =>
    client.gh(`${base}/commits/${c.sha}`, { optional: true })));
  details.forEach((d, i) => {
    const login = detailCommits[i]?.author?.login;
    if (!login || !d?.files) return;
    commitFilesByLogin[login] = [...(commitFilesByLogin[login] || []), ...d.files.map(f => f.filename)];
  });

  const scan = {
    repo: repoInfo, analysis, languages, readme: parseReadme(readmeText || ""),
    manifests, contributors: contributors || [], pulls: pulls || [], issues: issues || [],
    runs: runsRes?.workflow_runs || [], commits: commits || [], branches: branches || [],
    release: release || null, commitFilesByLogin, branch, branchFallback,
    requestsUsed: client.requests, rateRemaining: client.rateRemaining,
  };
  step("done", `Scanned ${analysis.fileCount} files · ${analysis.folderCount} folders · ${languages.length} languages`);
  if (!token) {
    const { requestsUsed, rateRemaining, ...cacheable } = scan;
    cacheSet(cacheKey, cacheable);
  }
  return mapScanToClan(scan);
}

export async function fetchRepoClan(owner, repo, token) {
  return fetchRepoScan(owner, repo, token);
}

// ---------------- Owner view: /owner -> all repos, one office ----------------
export function relativeTime(iso, now = Date.now()) {
  const t = new Date(iso || 0).getTime();
  if (!t) return "unknown";
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60); if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h} hr ago`;
  const d = Math.floor(h / 24); if (d < 30) return `${d} day${d === 1 ? "" : "s"} ago`;
  const mo = Math.floor(d / 30); if (mo < 12) return `${mo} mo ago`;
  const y = Math.floor(mo / 12); return `${y} yr${y === 1 ? "" : "s"} ago`;
}

// Honest activity state from last push recency (labelled as such in UI).
export function repoActivity(repo, now = Date.now()) {
  if (repo?.archived) return { state: "done", activity: "rest", basis: "archived" };
  const days = (now - new Date(repo?.pushed_at || 0).getTime()) / 86400000;
  if (days <= 30) return { state: "working", activity: "desk", basis: `pushed ${relativeTime(repo.pushed_at, now)}` };
  return { state: "quiet", activity: "gaming", basis: `last push ${relativeTime(repo.pushed_at, now)}` };
}

// Rooms = most recently active repos, forks/archived deprioritised
// (never hidden — every repo stays in the Repos panel list).
export function selectRoomRepos(repos, cap = 24) {
  const byPush = (a, b) => new Date(b.pushed_at || 0) - new Date(a.pushed_at || 0);
  const primary = repos.filter(r => !r.fork && !r.archived).sort(byPush);
  const rest = repos.filter(r => r.fork || r.archived).sort(byPush);
  return [...primary, ...rest].slice(0, cap);
}

export function eventFeedLine(e) {
  const repo = e?.repo?.name || "";
  const p = e?.payload || {};
  switch (e?.type) {
    case "PushEvent": return `Pushed ${p.size ?? p.commits?.length ?? ""} commit(s) to ${repo} (${(p.ref || "").replace("refs/heads/", "")})`;
    case "PullRequestEvent": return `${p.action || "updated"} PR #${p.pull_request?.number ?? "?"} in ${repo}: ${p.pull_request?.title || ""}`;
    case "IssuesEvent": return `${p.action || "updated"} issue #${p.issue?.number ?? "?"} in ${repo}: ${p.issue?.title || ""}`;
    case "IssueCommentEvent": return `Commented on #${p.issue?.number ?? "?"} in ${repo}`;
    case "CreateEvent": return `Created ${p.ref_type || "ref"} ${p.ref || ""} in ${repo}`.trim();
    case "DeleteEvent": return `Deleted ${p.ref_type || "ref"} ${p.ref || ""} in ${repo}`.trim();
    case "ReleaseEvent": return `Released ${p.release?.tag_name || ""} in ${repo}`;
    case "WatchEvent": return `Starred ${repo}`;
    case "ForkEvent": return `Forked ${repo}`;
    case "PublicEvent": return `Made ${repo} public`;
    case "MemberEvent": return `Member ${p.action || "changed"} in ${repo}`;
    default: return e?.type ? `${e.type.replace(/Event$/, "")} in ${repo}` : "";
  }
}

export function mapOwnerToClan({ profile, repos = [], events = [], now = Date.now(),
  requestsUsed = null, rateRemaining = null, fromCache = false, includesPrivate = false }) {
  const sorted = [...repos].sort((a, b) =>
    new Date(b.pushed_at || 0) - new Date(a.pushed_at || 0));
  const roomRepos = selectRoomRepos(sorted);
  const roomNames = new Set(roomRepos.map(r => r.full_name));
  const norm = (r) => ({
    name: r.name, fullName: r.full_name, description: r.description || "",
    language: r.language || "", stars: r.stargazers_count ?? 0,
    forks: r.forks_count ?? 0, openIssues: r.open_issues_count ?? 0,
    sizeKB: r.size ?? 0, pushedAt: r.pushed_at || "", createdAt: r.created_at || "",
    licence: r.license?.spdx_id || r.license?.name || "", topics: r.topics || [],
    fork: !!r.fork, archived: !!r.archived, private: !!r.private,
    defaultBranch: r.default_branch || "", url: r.html_url || "",
    homepage: r.homepage || "", inOffice: roomNames.has(r.full_name),
    ...repoActivity(r, now),
    lastPush: relativeTime(r.pushed_at, now),
  });
  const allRepos = sorted.map(norm);
  const byFull = Object.fromEntries(allRepos.map(r => [r.fullName, r]));
  return {
    mode: "owner",
    profile: {
      login: profile?.login || "", name: profile?.name || profile?.login || "",
      type: profile?.type || "User", bio: profile?.bio || "",
      company: profile?.company || "", avatar: profile?.avatar_url || "",
      followers: profile?.followers ?? null, following: profile?.following ?? null,
      publicRepos: profile?.public_repos ?? allRepos.length,
      url: profile?.html_url || "", createdAt: profile?.created_at || "",
    },
    repos: allRepos,
    roomRepos: roomRepos.map(r => byFull[r.full_name]),
    totalRepos: profile?.public_repos ?? allRepos.length,
    listedRepos: allRepos.length,
    includesPrivate,
    feed: (events || []).map(e => ({ text: eventFeedLine(e), at: e.created_at }))
      .filter(f => f.text).slice(0, 20),
    requestsUsed, rateRemaining, fromCache,
  };
}

// ~4 API requests anonymous: profile + repos (1-2 pages) + public events.
// With a token belonging to the owner, private repos are included (+2).
export async function fetchOwnerScan(owner, token, onProgress) {
  const cacheKey = `clan3d.owner.${owner}`.toLowerCase();
  if (!token) {
    const cached = cacheGet(cacheKey);
    if (cached) {
      onProgress?.({ step: "cache", label: "Loaded owner from session cache (0 API requests)", requests: 0 });
      return mapOwnerToClan({ ...cached, requestsUsed: 0, fromCache: true });
    }
  }
  const client = makeClient(token, onProgress);
  const step = (id, label) => onProgress?.({ step: id, label, requests: client.requests, rateRemaining: client.rateRemaining });
  step("repo", `Reading ${owner} on GitHub…`);
  let profile;
  try {
    profile = await client.gh(`/users/${encodeURIComponent(owner)}`);
  } catch (e) {
    if (/not found/i.test(e.message))
      throw new Error(`GitHub user or organisation "${owner}" not found. Check the name, or open owner/repo for a single project.`);
    throw e;
  }
  step("tree", `Listing ${profile.public_repos ?? ""} public repos…`);
  let repos = await client.gh(
    `/users/${encodeURIComponent(owner)}/repos?per_page=100&sort=pushed`, { optional: true }) || [];
  if (repos.length === 100 && (profile.public_repos ?? 0) > 100) {
    const page2 = await client.gh(
      `/users/${encodeURIComponent(owner)}/repos?per_page=100&sort=pushed&page=2`, { optional: true });
    if (page2?.length) repos = [...repos, ...page2];
  }
  let includesPrivate = false;
  if (token) {
    const me = await client.gh(`/user`, { optional: true });
    if (me?.login?.toLowerCase() === owner.toLowerCase()) {
      const mine = await client.gh(
        `/user/repos?per_page=100&sort=pushed&affiliation=owner`, { optional: true });
      if (mine?.length) { repos = mine; includesPrivate = mine.some(r => r.private); }
    }
  }
  step("people", "Reading recent public activity…");
  const events = await client.gh(
    `/users/${encodeURIComponent(owner)}/events/public?per_page=30`, { optional: true }) || [];
  step("done", `${repos.length} repos · office rooms from the most recently active`);
  const data = { profile, repos, events, includesPrivate };
  if (!token) cacheSet(cacheKey, data);
  return mapOwnerToClan({ ...data, requestsUsed: client.requests, rateRemaining: client.rateRemaining });
}

export async function fetchRepoConfig(owner, repo, branch) {
  try {
    const ref = branch ? branch.split("/").map(encodeURIComponent).join("/") : "HEAD";
    const res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${ref}/.clan3d.json`);
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}
