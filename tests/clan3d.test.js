import { test } from "node:test";
import assert from "node:assert/strict";
import { validateConfig, demoConfig } from "../src/config.js";
import { parseRepoInput, workflowStatus, mapGitHubToClan } from "../src/github.js";
import { validateEvent, applyEvent, totalCredits } from "../src/events.js";

test("config: valid config normalises with defaults", () => {
  const v = validateConfig({ agents: [{ id: "a", name: "A" }] });
  assert.equal(v.ok, true);
  assert.equal(v.config.company, "My Clan");
  assert.match(v.config.agents[0].color, /^#[0-9a-f]{6}$/);
  assert.equal(v.config.agents[0].activity, "working");
});
test("config: rejects missing/duplicate ids and bad activity", () => {
  assert.equal(validateConfig({ agents: [{ name: "A" }] }).ok, false);
  assert.equal(validateConfig({ agents: [{ id: "a", name: "A" }, { id: "a", name: "B" }] }).ok, false);
  assert.equal(validateConfig({ agents: [{ id: "a", name: "A", activity: "sleeping" }] }).ok, false);
  assert.equal(validateConfig({ agents: [] }).ok, false);
  assert.equal(validateConfig(null).ok, false);
});
test("config: assistant/receptionist/scaling survive normalisation (generic sync)", () => {
  const v = validateConfig({ assistant: { name: "June" }, receptionist: { name: "Rae" },
    scaling: { strategy: "floor" }, agents: [{ id: "a", name: "A" }] });
  assert.equal(v.ok, true);
  assert.equal(v.config.assistant.name, "June");
  assert.equal(v.config.receptionist.name, "Rae");
  assert.equal(v.config.scaling.strategy, "floor");
  assert.equal(validateConfig({ scaling: { strategy: "tower" },
    agents: [{ id: "a", name: "A" }] }).ok, false);
});
test("config: demo clan is valid and labelled demo provider", () => {
  const d = demoConfig();
  assert.equal(d.agents.length, 6);
  assert.ok(d.agents.every(a => a.provider === "demo"));
});

test("github: parseRepoInput handles plain, URL and .git forms", () => {
  assert.deepEqual(parseRepoInput("facebook/react"), { owner: "facebook", repo: "react" });
  assert.deepEqual(parseRepoInput("https://github.com/facebook/react"), { owner: "facebook", repo: "react" });
  assert.deepEqual(parseRepoInput("https://github.com/facebook/react.git"), { owner: "facebook", repo: "react" });
  assert.equal(parseRepoInput("not a repo"), null);
  assert.equal(parseRepoInput(""), null);
});
test("github: workflowStatus maps run states", () => {
  assert.equal(workflowStatus({ status: "in_progress" }), "working");
  assert.equal(workflowStatus({ status: "completed", conclusion: "failure" }), "needs_permission");
  assert.equal(workflowStatus({ status: "completed", conclusion: "success" }), "done");
  assert.equal(workflowStatus(null), "quiet");
});
test("github: mapGitHubToClan builds agents, tasks and feed", () => {
  const clan = mapGitHubToClan({
    repo: { full_name: "acme/widgets", owner: { login: "acme" }, html_url: "https://github.com/acme/widgets", description: "Widgets", stargazers_count: 42 },
    contributors: [{ login: "ada", contributions: 120 }, { login: "grace", contributions: 80 }],
    pulls: [{ number: 7, title: "Add caching" }],
    issues: [{ number: 3, title: "Slow startup" }, { number: 7, title: "dup", pull_request: {} }],
    runs: [{ name: "CI", status: "in_progress", actor: { login: "ada" }, updated_at: "2026-01-01T00:00:00Z" }],
    commits: [{ author: { login: "grace" }, commit: { message: "Fix typo\n\nbody", author: { date: "2026-01-01T01:00:00Z" } } }],
  });
  assert.equal(clan.company, "acme/widgets");
  assert.equal(clan.agents.length, 2);
  assert.equal(clan.agents[0].status, "working");
  assert.match(clan.agents[0].task, /CI/);
  assert.equal(clan.agents[1].activity, "research"); // issue task
  assert.ok(clan.feed.some(f => f.text.includes("Fix typo")));
  assert.ok(clan.agents.every(a => a.credits === null)); // never invented
});

test("events: validation rejects bad types/activities", () => {
  assert.equal(validateEvent({ type: "nope", agentId: "a" }).ok, false);
  assert.equal(validateEvent({ type: "activity.changed", agentId: "a", activity: "sleeping" }).ok, false);
  assert.equal(validateEvent({ type: "credits.used", agentId: "a", credits: -5 }).ok, false);
  assert.equal(validateEvent({ type: "agent.done", agentId: "a" }).ok, true);
});
test("events: reducer applies activity, credits, done and feed", () => {
  let s = { agents: {}, feed: [] };
  s = applyEvent(s, { type: "agent.started", agentId: "nova", name: "Nova", task: "Research" }).state;
  assert.equal(s.agents.nova.status, "working");
  s = applyEvent(s, { type: "activity.changed", agentId: "nova", activity: "needs_permission", task: "Approve deploy?" }).state;
  assert.equal(s.agents.nova.status, "needs_permission");
  s = applyEvent(s, { type: "credits.used", agentId: "nova", credits: 1500 }).state;
  s = applyEvent(s, { type: "credits.used", agentId: "nova", credits: 500 }).state;
  assert.equal(s.agents.nova.credits, 2000);
  s = applyEvent(s, { type: "agent.done", agentId: "nova" }).state;
  assert.equal(s.agents.nova.activity, "rest");
  assert.ok(s.feed.length >= 3);
  assert.equal(totalCredits(s.agents), 2000);
  assert.equal(totalCredits({}), null);
});
test("events: unknown agent is created from first event", () => {
  const { state } = applyEvent({ agents: {}, feed: [] },
    { type: "activity.changed", agentId: "x1", name: "Xena", activity: "meeting", task: "Standup" });
  assert.equal(state.agents.x1.name, "Xena");
  assert.equal(state.agents.x1.activity, "meeting");
});

// ---------- Project scan (github.js) ----------
import { analyseTree, deriveRooms, roomForPath, languagePercents, parseReadme,
  parseManifest, findManifests, assignRooms, mapScanToClan, SCAN_MARKER } from "../src/github.js";
import { demoOfficeConfig, scanToOfficeConfig, configToOfficeConfig, engineActivityFor } from "../src/office-config.js";
import { readFileSync } from "node:fs";

const blob = (path, size = 1000) => ({ path, type: "blob", size });
const tree = (path) => ({ path, type: "tree" });

test("scan: JS monorepo tree -> rooms from folders", () => {
  const entries = [tree("src"), tree("src/components"), tree("src/api"), tree("tests"), tree("docs"), tree(".github"), tree(".github/workflows"),
    blob("package.json", 900), blob("README.md", 4000),
    ...Array.from({ length: 20 }, (_, i) => blob(`src/components/C${i}.tsx`, 2000)),
    ...Array.from({ length: 12 }, (_, i) => blob(`src/api/r${i}.ts`, 1500)),
    ...Array.from({ length: 8 }, (_, i) => blob(`tests/t${i}.test.ts`, 800)),
    blob("docs/guide.md"), blob("docs/api.md"), blob(".github/workflows/ci.yml", 600)];
  const a = analyseTree(entries);
  assert.equal(a.fileCount, 45);
  assert.equal(a.workflows.length, 1);
  const { rooms } = deriveRooms(a);
  const labels = rooms.map(r => r.label);
  assert.ok(labels.includes("Frontend"), labels.join(","));
  assert.ok(labels.includes("Backend"), labels.join(","));
  assert.ok(labels.includes("QA Lab"), labels.join(","));
  assert.ok(rooms.length <= 6);
  assert.equal(roomForPath("src/api/r1.ts", rooms).label, "Backend");
  assert.deepEqual(findManifests(a), ["package.json"]);
});

test("scan: Python project manifests + languages", () => {
  const a = analyseTree([blob("pyproject.toml"), blob("requirements.txt"), blob("app/main.py"), blob("app/util.py"), blob("tests/test_app.py")]);
  const py = parseManifest("pyproject.toml", '[project]\nname = "widget"\ndependencies = ["fastapi>=0.1", "uvicorn"]\n');
  assert.equal(py.name, "widget"); assert.equal(py.depCount, 2);
  const req = parseManifest("requirements.txt", "requests==2.0\n# comment\nflask>=3\n");
  assert.deepEqual(req.dependencies, ["requests", "flask"]);
  const langs = languagePercents({ Python: 9000, HTML: 1000 });
  assert.equal(langs[0].name, "Python"); assert.equal(langs[0].pct, 90);
});

test("scan: .NET project manifest + package.json scripts/deps", () => {
  const cs = parseManifest("src/Api/Api.csproj",
    '<Project><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup>' +
    '<ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13" /></ItemGroup></Project>');
  assert.equal(cs.name, "Api"); assert.deepEqual(cs.dependencies, ["Newtonsoft.Json"]);
  assert.ok(cs.notes.includes("net8.0"));
  const pkg = parseManifest("package.json", JSON.stringify({
    name: "acme", version: "1.2.0", scripts: { dev: "vite", test: "vitest" },
    dependencies: { react: "18" }, devDependencies: { vite: "5" }, workspaces: ["packages/*"] }));
  assert.equal(pkg.depCount, 2); assert.deepEqual(pkg.scripts, ["dev", "test"]);
  assert.ok(pkg.notes.some(n => n.includes("monorepo")));
});

test("scan: docs-only repo + truncated tree honesty", () => {
  const a = analyseTree([blob("README.md", 5000), blob("docs/a.md"), blob("docs/b.md")], true);
  assert.equal(a.truncated, true);
  const { rooms } = deriveRooms(a);
  assert.equal(rooms[0].label, "Research / Library");
  const clan = mapScanToClan({
    repo: { name: "notes", full_name: "acme/notes", owner: { login: "acme" }, default_branch: "main" },
    analysis: a, languages: languagePercents({ Markdown: 7000 }), readme: parseReadme("# Notes\n\nHello world docs."),
    manifests: [], contributors: [{ login: "ada", contributions: 5 }], pulls: [], issues: [],
    runs: [], commits: [], branches: [{ name: "main" }], release: null, commitFilesByLogin: {},
  });
  assert.equal(clan.scan.marker, SCAN_MARKER);
  assert.equal(clan.scan.summary.truncated, true);
  assert.equal(clan.agents[0].credits, null); // never invented
});

test("scan: contributor placement by commit paths, inferred labelled", () => {
  const a = analyseTree([...Array.from({ length: 5 }, (_, i) => blob(`src/components/C${i}.tsx`)),
    ...Array.from({ length: 5 }, (_, i) => blob(`src/api/r${i}.ts`))]);
  const { rooms } = deriveRooms(a);
  const placed = assignRooms([{ login: "ada" }, { login: "grace" }],
    { ada: ["src/api/r1.ts", "src/api/r2.ts", "src/components/C1.tsx"] }, rooms, [{ name: "TypeScript" }]);
  assert.equal(placed[0].roomLabel, "Backend");
  assert.equal(placed[0].inferred, false);
  assert.equal(placed[1].inferred, true);
  assert.match(placed[1].basis, /inferred/);
});

test("scan: README parsing strips badges, finds title/intro/headings", () => {
  const r = parseReadme("# Widget\n\n[![CI](badge.svg)](ci)\n\nA fine widget toolkit.\n\n## Install\n\n## Usage\n");
  assert.equal(r.title, "Widget");
  assert.equal(r.intro, "A fine widget toolkit.");
  assert.deepEqual(r.headings, ["Install", "Usage"]);
});

// ---------- Office config mapping ----------
test("office: demo config is labelled demo with sample credits", () => {
  const cfg = demoOfficeConfig();
  assert.equal(cfg.agents.length, 6);
  assert.match(cfg.badge, /DEMO/);
  assert.ok(cfg.creditsTotal > 0);
  assert.ok(cfg.agents.every(a => a.greeting && a.boardLines.length));
});

test("office: scan config builds rooms/agents/boards, no invented credits", () => {
  const entries = [blob("package.json"), blob("README.md"),
    ...Array.from({ length: 10 }, (_, i) => blob(`src/components/C${i}.tsx`)),
    ...Array.from({ length: 6 }, (_, i) => blob(`src/api/r${i}.ts`))];
  const clan = mapScanToClan({
    repo: { name: "widgets", full_name: "acme/widgets", owner: { login: "acme" },
      description: "Widgets", stargazers_count: 7, forks_count: 2, default_branch: "main",
      license: { spdx_id: "MIT" }, topics: ["ui"] },
    analysis: analyseTree(entries), languages: languagePercents({ TypeScript: 8000, CSS: 2000 }),
    readme: parseReadme("# Widgets\n\nWidget toolkit."),
    manifests: [parseManifest("package.json", '{"name":"widgets","dependencies":{"react":"18"}}')],
    contributors: [{ login: "ada", contributions: 40 }, { login: "grace", contributions: 12 }],
    pulls: [{ number: 3, title: "Add cache", user: { login: "ada" } }], issues: [],
    runs: [{ name: "CI", status: "completed", conclusion: "success", actor: { login: "ada" } }],
    commits: [{ author: { login: "ada" }, commit: { message: "Add cache", author: { date: "2026-01-01T00:00:00Z" } } }],
    branches: [{ name: "main" }], release: null,
    commitFilesByLogin: { ada: ["src/components/C1.tsx"] },
  });
  const cfg = scanToOfficeConfig(clan);
  assert.equal(cfg.company, "widgets HQ");
  assert.equal(cfg.owner.name, "acme");
  assert.equal(cfg.agents.length, 6); // rooms + board units fill the office
  assert.equal(cfg.agents[0].project, "Frontend");
  assert.equal(cfg.agents[0].agentName, "ada");
  assert.equal(cfg.creditsTotal, null);
  assert.equal(cfg.showCredits, false);
  assert.ok(cfg.agents.every(a => a.boardLines.length && a.greeting));
});

test("office: .clan3d.json overrides identity/agents, scan boards retained", () => {
  const cfg = configToOfficeConfig(
    { company: "Acme Agents", owner: { name: "Alex", title: "Founder" },
      agents: [{ id: "nova", name: "Nova", role: "Researcher", activity: "research", task: "APIs", credits: 100 }] },
    null);
  assert.equal(cfg.company, "Acme Agents");
  assert.equal(cfg.owner.name, "Alex");
  assert.equal(cfg.agents[0].activity, "research");
  assert.equal(cfg.creditsTotal, 100);
  assert.equal(engineActivityFor("needs_permission"), "permission");
  assert.equal(engineActivityFor("rest"), "gaming");
});

test("engine: no personal data baked into the genericised viewer code", () => {
  const banned = [/tenvara/i, /voidgarden/i, /fire worm/i, /orbital/i, /vi portfolio/i,
    /vipirates/i, /managing director/i, /3:04/, /21 dec/i, /40761066/, /7406260/,
    /\bVi\b/, /\bMuse\b/, /romantic/i, /passcode/i,
    /privateCheck/, /\bAria\b/, /Vi HQ/i, /gold bell/i, /make-?out/i];
  for (const file of ["../src/engine.js", "../index.html", "../src/office-config.js",
    "../src/config.js", "../src/main.js", "../src/office-life.js", "../src/scaling.js",
    "../src/github.js", "../src/workflow.js", "../src/events.js", "../src/seats.js"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const re of banned) assert.ok(!re.test(text), `${file} contains ${re}`);
  }
});

// ---------- Domain-swap routing (route.js) ----------
import { parseGitHubPath, parseLocationRoute, parseSwapInput, detectBasePath,
  resolveRefSegments, swapUrlFor, routeToQuery, bookmarkletCode } from "../src/route.js";

test("swap: plain repo path, trailing slash and .git", () => {
  assert.deepEqual(parseGitHubPath("/facebook/react"),
    { owner: "facebook", repo: "react", view: "office", number: null,
      refSegments: [], branch: null, filePath: null, folderPath: null, tag: null, runId: null });
  assert.equal(parseGitHubPath("/facebook/react/").repo, "react");
  assert.equal(parseGitHubPath("/facebook/react.git").repo, "react");
  assert.equal(parseGitHubPath("/facebook/react?tab=readme#top").repo, "react");
});

test("swap: tree/blob deep paths keep branch + path", () => {
  const tree = parseGitHubPath("/facebook/react/tree/main/packages/react/src");
  assert.equal(tree.view, "tree"); assert.equal(tree.branch, "main");
  assert.equal(tree.folderPath, "packages/react/src");
  assert.deepEqual(tree.refSegments, ["main", "packages", "react", "src"]);
  const blob = parseGitHubPath("/facebook/react/blob/main/README.md");
  assert.equal(blob.view, "blob"); assert.equal(blob.filePath, "README.md");
  const enc = parseGitHubPath("/acme/widgets/blob/main/docs/my%20file.md");
  assert.equal(enc.filePath, "docs/my file.md");
  assert.equal(parseGitHubPath("/acme/widgets/tree").view, "office");
});

test("swap: issues/pull/actions/releases/commits views", () => {
  assert.deepEqual([parseGitHubPath("/a/b/issues").view, parseGitHubPath("/a/b/issues").number], ["issues", null]);
  assert.equal(parseGitHubPath("/a/b/issues/123").number, 123);
  assert.equal(parseGitHubPath("/a/b/pull/45").view, "pull");
  assert.equal(parseGitHubPath("/a/b/pull/45").number, 45);
  assert.equal(parseGitHubPath("/a/b/pulls").view, "pull");
  assert.equal(parseGitHubPath("/a/b/actions").view, "actions");
  assert.equal(parseGitHubPath("/a/b/actions/runs/98765").runId, "98765");
  assert.equal(parseGitHubPath("/a/b/releases").view, "releases");
  assert.equal(parseGitHubPath("/a/b/releases/tag/v1.2.3").tag, "v1.2.3");
  assert.equal(parseGitHubPath("/a/b/commits/feature/x").branch, "feature/x");
  // Unknown sub-paths still open the office (any repo URL swaps).
  assert.equal(parseGitHubPath("/a/b/settings").view, "office");
  assert.equal(parseGitHubPath("/a/b/graphs/contributors").view, "office");
});

test("swap: invalid paths are rejected", () => {
  for (const p of ["/", "/settings/profile", "/explore/trending",
    "/src/main.js", "/docs/SCAN.md", "/-bad/repo", "/owner/..", "/owner/.",
    "/owner name/repo", ""]) {
    assert.equal(parseGitHubPath(p), null, p);
  }
});

test("swap: slashy branch names resolve against real branches", () => {
  assert.deepEqual(resolveRefSegments(["feature", "foo", "src", "a.js"], ["main", "feature/foo"]),
    { branch: "feature/foo", path: "src/a.js" });
  assert.deepEqual(resolveRefSegments(["main", "README.md"], ["main", "feature/foo"]),
    { branch: "main", path: "README.md" });
  assert.deepEqual(resolveRefSegments(["nope", "x.js"], ["main"]),
    { branch: null, path: "nope/x.js" });
  assert.deepEqual(resolveRefSegments([], ["main"]), { branch: null, path: "" });
});

test("swap: base path — Pages subpath vs domain root", () => {
  assert.equal(detectBasePath("vipirates.github.io", "/clan3d/facebook/react"), "/clan3d/");
  assert.equal(detectBasePath("vipirates.github.io", "/clan3d/"), "/clan3d/");
  assert.equal(detectBasePath("clan3d.example.com", "/facebook/react"), "/");
  assert.equal(detectBasePath("clan3d.pages.dev", "/facebook/react"), "/");
  assert.equal(detectBasePath("localhost", "/facebook/react"), "/");
  const pages = parseLocationRoute({ hostname: "vipirates.github.io",
    pathname: "/clan3d/facebook/react/blob/main/README.md", search: "" });
  assert.equal(pages.basePath, "/clan3d/");
  assert.equal(pages.route.owner, "facebook");
  assert.equal(pages.route.filePath, "README.md");
  const root = parseLocationRoute({ hostname: "clan3d.example.com",
    pathname: "/facebook/react/issues/9", search: "?utm=x" });
  assert.equal(root.basePath, "/");
  assert.equal(root.route.view, "issues"); assert.equal(root.route.number, 9);
  const landing = parseLocationRoute({ hostname: "vipirates.github.io",
    pathname: "/clan3d/", search: "" });
  assert.equal(landing.route, null);
});

test("swap: 404 query fallback round-trips the route", () => {
  const route = parseGitHubPath("/facebook/react/blob/feature/x/src/a.js");
  const q = routeToQuery(route);
  const back = parseLocationRoute({ hostname: "clan3d.example.com", pathname: "/", search: q });
  assert.equal(back.route.owner, "facebook");
  assert.equal(back.route.view, "blob");
  assert.deepEqual(back.route.refSegments, ["feature", "x", "src", "a.js"]);
  const issues = parseLocationRoute({ hostname: "h", pathname: "/",
    search: routeToQuery(parseGitHubPath("/a/b/issues/7")) });
  assert.equal(issues.route.number, 7);
});

test("swap: pasted inputs — URLs, ssh, plain, deep", () => {
  assert.equal(parseSwapInput("https://github.com/facebook/react").repo, "react");
  assert.equal(parseSwapInput("github.com/facebook/react/tree/main/packages").folderPath, "packages");
  assert.equal(parseSwapInput("https://github.com/facebook/react.git").repo, "react");
  assert.equal(parseSwapInput("git@github.com:facebook/react.git").owner, "facebook");
  assert.equal(parseSwapInput("facebook/react").view, "office");
  assert.equal(parseSwapInput("facebook/react/blob/main/README.md").filePath, "README.md");
  assert.equal(parseSwapInput("https://vipirates.github.io/clan3d/facebook/react").owner, "facebook");
  assert.equal(parseSwapInput("not a repo"), null);
  assert.equal(parseSwapInput(""), null);
  assert.equal(parseSwapInput(null), null);
});

test("swap: swapUrlFor + bookmarklet build the swapped URL", () => {
  const route = parseGitHubPath("/facebook/react/blob/main/README.md");
  assert.equal(swapUrlFor("https://clan3d.example.com", "/", route),
    "https://clan3d.example.com/facebook/react/blob/main/README.md");
  assert.equal(swapUrlFor("https://vipirates.github.io", "/clan3d/",
      parseGitHubPath("/facebook/react/issues/3")),
    "https://vipirates.github.io/clan3d/facebook/react/issues/3");
  const bm = bookmarkletCode("https://vipirates.github.io", "/clan3d/");
  assert.ok(bm.startsWith("javascript:"));
  assert.ok(bm.includes("https://vipirates.github.io/clan3d"));
  assert.ok(bm.includes("location.pathname"));
  const bmRoot = bookmarkletCode("https://clan3d.example.com", "/");
  assert.ok(bmRoot.includes("'https://clan3d.example.com'+location.pathname"));
});

// ---------- Owner view (/owner) ----------
import { mapOwnerToClan, selectRoomRepos, repoActivity, relativeTime,
  eventFeedLine } from "../src/github.js";
import { ownerToOfficeConfig } from "../src/office-config.js";

test("owner: single-segment path is owner view, reserved words are not", () => {
  const r = parseGitHubPath("/ViPirates");
  assert.equal(r.view, "owner"); assert.equal(r.owner, "ViPirates"); assert.equal(r.repo, null);
  assert.equal(parseGitHubPath("/ViPirates/").view, "owner");
  assert.equal(parseGitHubPath("/facebook").view, "owner");
  for (const p of ["/demo", "/settings", "/login", "/explore", "/src", "/docs", "/-bad"]) {
    assert.equal(parseGitHubPath(p), null, p);
  }
  // Owner vs repo disambiguation.
  assert.equal(parseGitHubPath("/ViPirates/clan3d").view, "office");
  assert.equal(parseGitHubPath("/ViPirates/clan3d").repo, "clan3d");
});

test("owner: ?owner=, profile URL paste, bare username", () => {
  const q = parseLocationRoute({ hostname: "vipirates.github.io",
    pathname: "/clan3d/", search: "?owner=ViPirates" });
  assert.equal(q.route.view, "owner"); assert.equal(q.route.owner, "ViPirates");
  const pages = parseLocationRoute({ hostname: "vipirates.github.io",
    pathname: "/clan3d/ViPirates", search: "" });
  assert.equal(pages.basePath, "/clan3d/"); assert.equal(pages.route.view, "owner");
  const root = parseLocationRoute({ hostname: "clan3d.example.com",
    pathname: "/ViPirates", search: "" });
  assert.equal(root.route.view, "owner");
  assert.equal(parseSwapInput("https://github.com/ViPirates").view, "owner");
  assert.equal(parseSwapInput("github.com/ViPirates").owner, "ViPirates");
  assert.equal(parseSwapInput("ViPirates").view, "owner");
  assert.equal(parseSwapInput("https://vipirates.github.io/clan3d/ViPirates").view, "owner");
  assert.equal(parseSwapInput("demo"), null);
  assert.equal(swapUrlFor("https://vipirates.github.io", "/clan3d/",
    parseGitHubPath("/ViPirates")), "https://vipirates.github.io/clan3d/ViPirates");
  assert.equal(routeToQuery(parseGitHubPath("/ViPirates")), "?owner=ViPirates");
});

const NOW = new Date("2026-12-21T12:00:00Z").getTime();
const repoFixture = (name, pushed, extra = {}) => ({
  name, full_name: `acme/${name}`, description: `${name} project`, language: "TypeScript",
  stargazers_count: 10, forks_count: 2, open_issues_count: 3, size: 2048,
  pushed_at: pushed, created_at: "2025-01-01T00:00:00Z",
  license: { spdx_id: "MIT" }, topics: ["agents"], fork: false, archived: false,
  private: false, default_branch: "main", html_url: `https://github.com/acme/${name}`,
  ...extra,
});

test("owner: rooms = 24 most recent, forks/archived deprioritised not hidden", () => {
  const repos = [
    repoFixture("fresh-fork", "2026-12-21T00:00:00Z", { fork: true }),
    repoFixture("old-archived", "2026-12-20T00:00:00Z", { archived: true }),
    ...Array.from({ length: 7 }, (_, i) =>
      repoFixture(`repo${i}`, `2026-12-${19 - i}T00:00:00Z`)),
  ];
  const rooms = selectRoomRepos(repos);
  assert.equal(rooms.length, 9); // under the 24-room cap: every repo gets a room
  assert.equal(rooms[0].name, "repo0");
  assert.deepEqual(rooms.slice(-2).map(r => r.name).sort(),
    ["fresh-fork", "old-archived"]); // deprioritised to the end, never hidden
  const many = selectRoomRepos(Array.from({ length: 30 }, (_, i) =>
    repoFixture(`r${i}`, `2026-12-${String(28 - (i % 28)).padStart(2, "0")}T00:00:00Z`)));
  assert.equal(many.length, 24);
  const clan = mapOwnerToClan({
    profile: { login: "acme", name: "Acme", type: "Organization", public_repos: 9, followers: 5 },
    repos, events: [], now: NOW,
  });
  assert.equal(clan.repos.length, 9); // nothing hidden
  assert.equal(clan.roomRepos.length, 9);
  assert.equal(clan.repos.find(r => r.name === "fresh-fork").inOffice, true);
  assert.equal(clan.repos.find(r => r.name === "repo0").inOffice, true);
});

test("owner: activity state from push recency, archived = done", () => {
  assert.equal(repoActivity(repoFixture("a", "2026-12-20T00:00:00Z"), NOW).state, "working");
  assert.equal(repoActivity(repoFixture("a", "2026-06-01T00:00:00Z"), NOW).state, "quiet");
  const arch = repoActivity(repoFixture("a", "2026-12-20T00:00:00Z", { archived: true }), NOW);
  assert.equal(arch.state, "done"); assert.equal(arch.activity, "rest");
  assert.equal(relativeTime("2026-12-21T11:59:30Z", NOW), "just now");
  assert.equal(relativeTime("2026-12-19T12:00:00Z", NOW), "2 days ago");
  assert.equal(relativeTime("2025-12-21T12:00:00Z", NOW), "1 yr ago");
});

test("owner: events feed + office config, credits never invented", () => {
  assert.match(eventFeedLine({ type: "PushEvent", repo: { name: "acme/widgets" },
    payload: { size: 3, ref: "refs/heads/main" } }), /Pushed 3/);
  assert.match(eventFeedLine({ type: "PullRequestEvent", repo: { name: "acme/widgets" },
    payload: { action: "opened", pull_request: { number: 7, title: "Add cache" } } }), /PR #7/);
  const clan = mapOwnerToClan({
    profile: { login: "acme", name: "Acme Inc", type: "Organization",
      company: "Acme", bio: "We build agents", public_repos: 2, followers: 42 },
    repos: [repoFixture("widgets", "2026-12-21T00:00:00Z"),
            repoFixture("gadgets", "2026-01-01T00:00:00Z", { language: "Python" })],
    events: [{ type: "PushEvent", repo: { name: "acme/widgets" },
      payload: { size: 2, ref: "refs/heads/main" }, created_at: "2026-12-21T01:00:00Z" }],
    now: NOW, requestsUsed: 4, rateRemaining: 55,
  });
  const cfg = ownerToOfficeConfig(clan, "/clan3d");
  assert.equal(cfg.company, "Acme Inc HQ");
  assert.equal(cfg.owner.name, "Acme Inc");
  assert.equal(cfg.agents[0].project, "widgets");
  assert.equal(cfg.agents[0].state, "working");
  assert.equal(cfg.agents[1].state, "quiet");
  assert.match(cfg.agents[0].github, /Open full office/);
  assert.match(cfg.agents[0].github, /\/clan3d\/acme\/widgets/);
  assert.equal(cfg.creditsTotal, null);
  assert.equal(cfg.showCredits, false);
  assert.ok(cfg.feed.some(f => f.includes("Pushed 2")));
  assert.match(cfg.badge, /OWNER VIEW/);
});

// ---------- Direct entry: no landing form ----------
import { resolveEntry, parseStoredSelection, selectionForRoute } from "../src/route.js";

test("entry: root with nothing stored opens demo office directly", () => {
  const root = parseLocationRoute({ hostname: "vipirates.github.io",
    pathname: "/clan3d/", search: "" });
  assert.equal(root.route, null);
  assert.deepEqual(resolveEntry({ route: root.route, stored: null }),
    { kind: "demo", route: null });
  assert.equal(resolveEntry({ route: null, stored: "" }).kind, "demo");
  assert.equal(resolveEntry({ route: null, stored: "not json" }).kind, "demo");
  assert.equal(resolveEntry({ route: null, stored: '{"demo":true}' }).kind, "demo");
});

test("entry: root reopens last selected owner/repo office", () => {
  const stored = JSON.stringify(selectionForRoute(parseGitHubPath("/ViPirates")));
  const e = resolveEntry({ route: null, stored });
  assert.equal(e.kind, "route");
  assert.equal(e.route.view, "owner"); assert.equal(e.route.owner, "ViPirates");
  const repoStored = JSON.stringify(selectionForRoute(
    parseGitHubPath("/facebook/react/blob/main/README.md")));
  const r = resolveEntry({ route: null, stored: repoStored });
  assert.equal(r.route.repo, "react"); assert.equal(r.route.view, "blob");
  assert.equal(r.route.filePath, "README.md");
});

test("entry: URL route always wins over stored selection and demo", () => {
  const stored = JSON.stringify({ owner: "someone", repo: "else", view: "office" });
  for (const [pathname, search, view] of [
    ["/clan3d/ViPirates", "", "owner"],
    ["/clan3d/facebook/react", "", "office"],
    ["/clan3d/facebook/react/blob/main/README.md", "", "blob"],
    ["/clan3d/", "?owner=ViPirates", "owner"],
    ["/clan3d/", "?repo=facebook/react", "office"],
  ]) {
    const { route } = parseLocationRoute(
      { hostname: "vipirates.github.io", pathname, search });
    const e = resolveEntry({ route, stored });
    assert.equal(e.kind, "route", pathname + search);
    assert.equal(e.route.view, view, pathname + search);
  }
  assert.equal(resolveEntry({ route: null, stored, forceDemo: true }).kind, "demo");
});

test("entry: stored selection is validated, bad data falls back to demo", () => {
  assert.equal(parseStoredSelection(null), null);
  assert.equal(parseStoredSelection({ owner: "-bad", repo: "x" }), null);
  assert.equal(parseStoredSelection({ owner: "settings", repo: "x" }), null);
  assert.equal(parseStoredSelection({ owner: "acme", repo: ".." }), null);
  assert.deepEqual(parseStoredSelection({ demo: true }), { demo: true });
  const cleaned = parseStoredSelection(
    { owner: "acme", repo: "widgets.git", view: "bogus", refSegments: "no" });
  assert.equal(cleaned.repo, "widgets"); assert.equal(cleaned.view, "office");
  assert.deepEqual(cleaned.refSegments, []);
});

test("entry: index has no landing form gate, HUD search/help/demo instead", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(!html.includes('id="landing"'), "landing section removed");
  assert.ok(!html.includes("repoForm"), "repo form removed");
  assert.ok(!html.includes("Scan &amp; open office"), "scan-gate button removed");
  for (const id of ["clanSearchBtn", "clanDemoBtn", "clanHelpBtn", "scanOverlay"])
    assert.ok(html.includes(`id="${id}"`), id);
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.ok(main.includes("resolveEntry"), "boot uses entry resolver");
  assert.ok(main.includes("clan3d.lastSelection"), "selection remembered");
  assert.ok(!main.includes('$("#landing")'), "no landing toggling");
});
