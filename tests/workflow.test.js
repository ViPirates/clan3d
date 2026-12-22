import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSeatAllocator, SEAT_CATALOGUE, WAITING_SPOTS, MIN_SEAT_SPACING, minPairwiseDistance } from "../src/seats.js";
import { allocateWorkflow } from "../src/workflow.js";
import { applyEvent, validateEvent } from "../src/events.js";
import { liveOfficeConfig } from "../src/office-config.js";
import { mapHookToEvent, projectFromCwd } from "../adapters/claude-code/clan3d-hook.mjs";
import { mergeHooks, removeHooks, installTo, HOOK_EVENTS } from "../adapters/claude-code/install.mjs";

// ---------- Seats: beside each other, never overlapping ----------
test("seats: catalogue seats are pairwise spaced within reach of each other", () => {
  assert.ok(minPairwiseDistance(SEAT_CATALOGUE) >= MIN_SEAT_SPACING,
    `min spacing ${minPairwiseDistance(SEAT_CATALOGUE)}`);
  assert.ok(minPairwiseDistance(WAITING_SPOTS) >= 1.0);
  const gaming = SEAT_CATALOGUE.filter(s => s.zone === "gaming");
  assert.equal(gaming.length, 8); // 3 sofa + 2 beanbags + 3 second sofa
  assert.equal(gaming.filter(s => s.controller).length, 3); // max controllers
});

test("seats: rest rush fills sofa beside each other, then beanbags, then second sofa", () => {
  const alloc = createSeatAllocator();
  const got = [];
  for (let i = 0; i < 8; i++) got.push(alloc.reserve(`a${i}`, "gaming"));
  assert.deepEqual(got.map(g => g.seat.id), [
    "gaming-sofa-1", "gaming-sofa-2", "gaming-sofa-3",
    "gaming-bean-1", "gaming-bean-2",
    "rest-sofa2-1", "rest-sofa2-2", "rest-sofa2-3"]);
  assert.ok(got.every(g => g.zone === "gaming" && !g.overflowed));
  const occ = alloc.occupancy();
  assert.equal(new Set(occ.map(o => o.seatId)).size, 8); // no double-booking
  assert.ok(minPairwiseDistance(occ) >= MIN_SEAT_SPACING);
  // sofa neighbours sit beside each other
  const sofa = occ.filter(o => o.seatId.startsWith("gaming-sofa")).sort((x, y) => x.x - y.x);
  assert.ok(Math.abs((sofa[1].x - sofa[0].x) - 0.96) < 0.01);
});

test("seats: overflow order rest -> canteen -> research -> lobby -> waiting queue", () => {
  const alloc = createSeatAllocator();
  const zones = [];
  for (let i = 0; i < 29; i++) {
    const r = alloc.reserve(`a${i}`, "gaming");
    zones.push(r.kind === "seat" ? r.zone : r.kind);
  }
  const count = (z) => zones.filter(x => x === z).length;
  assert.equal(count("gaming"), 8);
  assert.equal(count("canteen"), 6);
  assert.equal(count("research"), 6);
  assert.equal(count("lobby"), 3);
  assert.equal(count("waiting"), 6);
  // overflow order is exactly the documented chain
  assert.deepEqual([...new Set(zones)], ["gaming", "canteen", "research", "lobby", "waiting"]);
  assert.ok(minPairwiseDistance(alloc.occupancy()) >= MIN_SEAT_SPACING);
  // beyond waiting spots: null (agent stays at desk, never overlaps)
  assert.equal(alloc.reserve("one-too-many", "gaming"), null);
});

test("seats: release promotes the waiting queue FIFO into the freed seat", () => {
  const alloc = createSeatAllocator();
  const total = 23; // gaming chain: 8+6+6+3 seats
  for (let i = 0; i < total + 2; i++) alloc.reserve(`a${i}`, "gaming");
  assert.deepEqual(alloc.waiting(), [`a${total}`, `a${total + 1}`]);
  const { promotions } = alloc.release("a0"); // frees gaming-sofa-1
  assert.equal(promotions.length, 1);
  assert.equal(promotions[0].agentId, `a${total}`);
  assert.equal(promotions[0].seat.id, "gaming-sofa-1");
  assert.deepEqual(alloc.waiting(), [`a${total + 1}`]);
});

test("seats: changing activity releases the old seat; canteen/research/meeting allocate", () => {
  const alloc = createSeatAllocator();
  alloc.reserve("x", "gaming");
  const r = alloc.reserve("x", "canteen");
  assert.equal(r.zone, "canteen");
  assert.equal(alloc.freeCount("gaming"), 8);
  assert.equal(alloc.seatOf("x").zone, "canteen");
  for (let i = 0; i < 6; i++) assert.equal(alloc.reserve(`m${i}`, "meeting").zone, "meeting");
  const overflow = alloc.reserve("m6", "meeting");
  assert.equal(overflow.zone, "research"); // meeting full -> research
  assert.equal(overflow.overflowed, true);
});

// ---------- Multi-project workflow allocation ----------
test("workflow: one room per project, desks per agent, subagent beside parent", () => {
  const alloc = allocateWorkflow({
    a: { id: "a", name: "Claude", project: "shop-api", status: "working" },
    sub: { id: "sub", name: "Subagent", project: "shop-api", parentId: "a", status: "working" },
    b: { id: "b", name: "Claude", project: "mobile-app", status: "working" },
    c: { id: "c", name: "Claude", project: "shop-api", status: "quiet" },
  });
  assert.equal(alloc.rooms.length, 2);
  const shop = alloc.rooms.find(r => r.project === "shop-api");
  assert.deepEqual(shop.desks.map(d => [d.agent.id, d.deskIndex]),
    [["a", 0], ["sub", 1], ["c", 2]]); // subagent beside parent
  assert.equal(alloc.renderedAgents, 4);
});

test("workflow: caps are honest — extra projects/agents listed, permission queue complete", () => {
  const agents = {};
  for (let p = 0; p < 8; p++)
    for (let i = 0; i < 5; i++)
      agents[`p${p}a${i}`] = { id: `p${p}a${i}`, name: `A${p}-${i}`, project: `proj-${p}`,
        status: i === 0 ? "needs_permission" : "working", permissionRequest: `Allow thing ${p}?` };
  const alloc = allocateWorkflow(agents);
  assert.equal(alloc.rooms.length, 8); // 24-room cap: all 8 projects seated
  assert.equal(alloc.overflowProjects.length, 0);
  assert.equal(alloc.overflowAgents.length, 16); // 8 rooms x 2 over desk cap
  assert.equal(alloc.permissionQueue.length, 8); // every waiting agent listed
  assert.equal(alloc.renderedAgents, 24);
  // beyond 24 projects: extras listed, never dropped
  const big = {};
  for (let p = 0; p < 30; p++)
    big[`b${p}`] = { id: `b${p}`, name: `B${p}`, project: `big-${p}`, status: "working" };
  const allocBig = allocateWorkflow(big);
  assert.equal(allocBig.rooms.length, 24);
  assert.equal(allocBig.overflowProjects.length, 6);
  assert.equal(allocBig.renderedAgents, 24);
});

test("workflow: live office config maps rooms/desks, credits never invented", () => {
  let state = { agents: {}, feed: [] };
  for (const e of [
    { type: "agent.started", agentId: "c1", name: "Claude", project: "shop-api", task: "Fix checkout" },
    { type: "agent.started", agentId: "c2", name: "Claude", project: "mobile-app", task: "Sync" },
    { type: "permission.requested", agentId: "c2", permissionRequest: "Allow Bash: deploy?" },
  ]) state = applyEvent(state, e).state;
  const cfg = liveOfficeConfig(state);
  assert.equal(cfg.agents.length, 2);
  assert.deepEqual(cfg.agents.map(a => [a.project, a.roomSlot, a.deskIndex]),
    [["shop-api", 0, 0], ["mobile-app", 1, 0]]);
  assert.ok(cfg.agents.every(a => a.credits === null));
  assert.equal(cfg.showCredits, false);
  assert.match(cfg.badge, /LIVE WORKFLOW · 2 PROJECTS · 2 AGENTS/);
  assert.match(cfg.agents[1].github, /Permission queue \(1\)/);
  const empty = liveOfficeConfig({ agents: {}, feed: [] });
  assert.equal(empty.agents.length, 0);
  assert.match(empty.badge, /WAITING FOR AGENTS/);
});

test("events: project/parent/tool/offline/permission fields reduce correctly", () => {
  let state = { agents: {}, feed: [] };
  state = applyEvent(state, { type: "agent.started", agentId: "s1", project: "api", parentId: "p1", name: "Sub" }).state;
  assert.equal(state.agents.s1.project, "api");
  assert.equal(state.agents.s1.parentId, "p1");
  state = applyEvent(state, { type: "agent.offline", agentId: "s1" }).state;
  assert.equal(state.agents.s1.status, "offline");
  assert.equal(validateEvent({ type: "agent.started", agentId: "x", project: 5 }).ok, false);
});

// ---------- Claude Code hook mapping ----------
const hook = (extra) => ({ session_id: "sess-1234567890", cwd: "/home/u/shop-api", ...extra });

test("claude hook: session/prompt/tool mapping with project from cwd", () => {
  assert.equal(projectFromCwd("/home/u/shop-api/"), "shop-api");
  const start = mapHookToEvent(hook({ hook_event_name: "SessionStart" }));
  assert.equal(start.type, "agent.started");
  assert.equal(start.project, "shop-api");
  assert.equal(start.name, "Claude");
  const prompt = mapHookToEvent(hook({ hook_event_name: "UserPromptSubmit", prompt: "Fix the checkout bug" }));
  assert.equal(prompt.activity, "working");
  assert.match(prompt.task, /checkout/);
  const research = mapHookToEvent(hook({ hook_event_name: "PreToolUse", tool_name: "WebSearch", tool_input: { query: "webhook retries" } }));
  assert.equal(research.activity, "research");
  const build = mapHookToEvent(hook({ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: "src/a.ts" } }));
  assert.equal(build.activity, "working");
  assert.match(build.task, /Edit: src\/a\.ts/);
});

test("claude hook: permission, idle, subagent, stop, session end", () => {
  const perm = mapHookToEvent(hook({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "npm test" } }));
  assert.equal(perm.type, "permission.requested");
  assert.match(perm.permissionRequest, /Allow Bash: npm test/);
  const notif = mapHookToEvent(hook({ hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs permission" }));
  assert.equal(notif.type, "permission.requested");
  const idle = mapHookToEvent(hook({ hook_event_name: "Notification", notification_type: "idle_prompt", message: "Waiting" }));
  assert.equal(idle.type, "agent.quiet");
  const sub = mapHookToEvent(hook({ hook_event_name: "PreToolUse", tool_name: "Task", tool_use_id: "toolu_1",
    tool_input: { description: "write tests", prompt: "Write tests" } }));
  assert.equal(sub.parentId, mapHookToEvent(hook({ hook_event_name: "SessionStart" })).agentId);
  assert.equal(sub.project, "shop-api");
  assert.equal(mapHookToEvent(hook({ hook_event_name: "SubagentStop" })).type, "agent.done");
  assert.equal(mapHookToEvent(hook({ hook_event_name: "Stop" })).type, "agent.done");
  assert.equal(mapHookToEvent(hook({ hook_event_name: "SessionEnd" })).type, "agent.offline");
  assert.equal(mapHookToEvent(hook({ hook_event_name: "SomethingElse" })), null);
});

test("claude hook: CLAN3D_REDACT hides prompt and command text", () => {
  const env = { CLAN3D_REDACT: "1" };
  const prompt = mapHookToEvent(hook({ hook_event_name: "UserPromptSubmit", prompt: "secret plan" }), env);
  assert.ok(!prompt.task.includes("secret"));
  const perm = mapHookToEvent(hook({ hook_event_name: "PermissionRequest", tool_name: "Bash",
    tool_input: { command: "cat ~/.ssh/id_rsa" } }), env);
  assert.ok(!perm.permissionRequest.includes("id_rsa"));
  assert.equal(perm.permissionRequest, "Allow Bash?");
});

// ---------- Install merge (temp files only) ----------
test("claude install: merge is idempotent, preserves other settings, backs up", () => {
  const dir = mkdtempSync(join(tmpdir(), "clan3d-test-"));
  const path = join(dir, "settings.json");
  writeFileSync(path, JSON.stringify({ model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] } }));
  installTo(path, { hookPath: "/x/clan3d-hook.mjs" });
  installTo(path, { hookPath: "/x/clan3d-hook.mjs" }); // twice: no duplicates
  const settings = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(settings.model, "opus");
  for (const event of HOOK_EVENTS) {
    const clan = settings.hooks[event].flatMap(g => g.hooks).filter(h => h.command.includes("clan3d-hook"));
    assert.equal(clan.length, 1, event);
  }
  assert.ok(settings.hooks.Stop.flatMap(g => g.hooks).some(h => h.command === "echo mine"));
  assert.ok(existsSync(`${path}.clan3d-backup`));
  installTo(path, { uninstall: true });
  const after = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(after.model, "opus");
  assert.deepEqual(after.hooks.Stop[0].hooks[0].command, "echo mine");
  assert.equal(after.hooks.SessionStart, undefined);
});

test("claude install: merge/remove pure functions", () => {
  const merged = mergeHooks({}, 'node "/x/clan3d-hook.mjs"');
  assert.equal(Object.keys(merged.hooks).length, HOOK_EVENTS.length);
  assert.deepEqual(removeHooks(merged), {});
});
