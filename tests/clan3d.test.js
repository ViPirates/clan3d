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
