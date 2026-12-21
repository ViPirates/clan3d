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
    /\bVi\b/, /\bMuse\b/, /snapshot/i];
  for (const file of ["../src/engine.js", "../index.html", "../src/office-config.js"]) {
    const text = readFileSync(new URL(file, import.meta.url), "utf8");
    for (const re of banned) assert.ok(!re.test(text), `${file} contains ${re}`);
  }
});
