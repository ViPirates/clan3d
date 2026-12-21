import test from "node:test";
import assert from "node:assert/strict";
import { speechLines, tourReply, tourStops, cctvFrame, frameIsPacked,
  WINDOW_PLAN, windowOverlapsScreen, staleInfo, markStaleAgents } from "../src/office-life.js";
import { applyEvent } from "../src/events.js";

const SLOTS = [{ side: -1, cx: -9.5 }, { side: -1, cx: -0.5 }, { side: -1, cx: 8.5 },
  { side: -1, cx: 17.5 }, { side: 1, cx: -9.5 }, { side: 1, cx: -0.5 }];

test("speech: working agent greets then thinks about its real task", () => {
  const lines = speechLines({ agentName: "Bolt", project: "shop-api", state: "working",
    task: "Fixing the hero mouth depth" }, "desk");
  assert.match(lines[0].text, /Hi! I'm Bolt, working on shop-api/);
  assert.equal(lines[1].kind, "think");
  assert.match(lines[1].text, /Fixing the hero mouth depth/);
});

test("speech: gaming invites to play, quiet is honest, permission shows request", () => {
  assert.match(speechLines({ agentName: "A", project: "p", state: "done", task: "x" }, "gaming")[0].text,
    /Do you wanna play\?/);
  assert.match(speechLines({ agentName: "A", project: "p", state: "quiet", task: "old" }, "desk")[0].text,
    /quiet right now/);
  const perm = speechLines({ agentName: "A", project: "p", state: "permission",
    permissionRequest: "Allow deploy?" }, "permission");
  assert.match(perm[1].text, /Allow deploy/);
  assert.match(speechLines({ agentName: "A", project: "p", state: "working", task: "t" }, "canteen")[0].text,
    /coffee break/);
  assert.match(speechLines({ agentName: "A", project: "p", state: "working", task: "t" }, "research")[1].text,
    /Digging into: t/);
});

test("tour: one stop per project room in order, reply uses real task/status", () => {
  const agents = [
    { id: "a", project: "one", roomSlot: 1, deskIndex: 0 },
    { id: "b", project: "two", roomSlot: 0, deskIndex: 0 },
    { id: "c", project: "one", roomSlot: 1, deskIndex: 1 },
    { id: "owner", project: "Owner", roomSlot: 5, deskIndex: 0 },
  ];
  const stops = tourStops(agents, SLOTS);
  assert.deepEqual(stops.map(s => s.project), ["two", "one"]);
  assert.equal(stops[0].door.z, -2.7);
  assert.match(tourReply({ state: "working", task: "Fix checkout" }), /Working on: Fix checkout/);
  assert.match(tourReply({ state: "done", task: "Ship it" }), /Done: Ship it/);
  assert.match(tourReply({ state: "quiet", task: "Old" }), /Quiet right now/);
});

test("cctv: every feed is packed inside its room with clipped far plane", () => {
  for (const slot of SLOTS) assert.ok(frameIsPacked(cctvFrame("project", slot)));
  assert.ok(frameIsPacked(cctvFrame("owner", { cx: 17.5, side: 1 })));
  assert.ok(frameIsPacked(cctvFrame("rest", { cx: 8.5, side: 1 })));
  for (const kind of ["canteen", "research", "meeting", "lobby", "hallway"])
    assert.ok(frameIsPacked(cctvFrame(kind)), kind);
  // far plane must not reach the road (south road z>=16, rooms end |z|=12)
  assert.ok(cctvFrame("project", SLOTS[0]).far < 20);
});

test("windows: every room has windows, none overlaps its board/TV", () => {
  const rooms = new Set(WINDOW_PLAN.map(w => w.room));
  for (const r of ["project", "rest", "owner", "canteen", "research", "meeting"])
    assert.ok(rooms.has(r), r);
  for (const w of WINDOW_PLAN) assert.equal(windowOverlapsScreen(w), false, JSON.stringify(w));
});

test("staleness: working agent silent past timeout goes quiet with label", () => {
  const now = Date.parse("2026-12-21T19:48:00Z");
  const agents = {
    fresh: { id: "fresh", status: "working", activity: "working", lastEventAt: "2026-12-21T19:47:00Z" },
    stale: { id: "stale", status: "working", activity: "working", lastEventAt: "2026-12-21T19:30:00Z" },
    done: { id: "done", status: "done", activity: "rest", lastEventAt: "2026-12-21T18:00:00Z" },
  };
  assert.equal(staleInfo(agents.stale, now).stale, true);
  assert.equal(staleInfo(agents.stale, now).label, "last event 18m ago");
  assert.deepEqual(markStaleAgents(agents, now), ["stale"]);
  assert.equal(agents.stale.status, "quiet");
  assert.equal(agents.fresh.status, "working");
  assert.equal(agents.done.status, "done");
  // configurable timeout
  assert.equal(staleInfo({ status: "working", lastEventAt: "2026-12-21T19:40:00Z" }, now, 60 * 60000).stale, false);
});

test("events: reducer stamps lastEventAt for staleness checks", () => {
  const { state } = applyEvent({ agents: {}, feed: [] },
    { type: "agent.started", agentId: "x", project: "p", timestamp: "2026-12-21T19:48:00Z" });
  assert.equal(state.agents.x.lastEventAt, "2026-12-21T19:48:00Z");
  assert.equal(state.agents.x.lastSeen, "2026-12-21T19:48:00Z");
});

import { controllerVisible, reviewLines, createActivityScheduler } from "../src/office-life.js";
import { createSeatAllocator } from "../src/seats.js";

test("controller: only in hand while seated in a gaming seat", () => {
  assert.equal(controllerVisible({ activity: "gaming", mode: "seated", hasController: true }), true);
  for (const mode of ["standing", "walking", "sitting", "waiting"])
    assert.equal(controllerVisible({ activity: "gaming", mode, hasController: true }), false, mode);
  for (const activity of ["desk", "canteen", "research", "meeting", "rest", "permission"])
    assert.equal(controllerVisible({ activity, mode: "seated", hasController: true }), false, activity);
  assert.equal(controllerVisible({ activity: "gaming", mode: "seated", hasController: false }), false);
});

test("review lines ask with the real task", () => {
  const r = reviewLines({ agentName: "Bolt", project: "shop-api", task: "Fixing checkout retries" });
  assert.match(r.ask, /Review please — Fixing checkout retries/);
  assert.match(r.reply, /Bolt/);
});

test("scheduler: idle agents distribute, never all in the game room", () => {
  let seed = 42; const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const sched = createActivityScheduler(rng);
  const alloc = createSeatAllocator();
  const counts = {};
  // 12 idle/done agents placed one by one through scheduler + allocator
  for (let i = 0; i < 12; i++) {
    const occ = {};
    for (const o of alloc.occupancy()) occ[o.zone] = (occ[o.zone] || 0) + 1;
    const dest = sched.pickIdle({ id: "idle" + i, state: "done" }, occ);
    const res = alloc.reserve("idle" + i, dest);
    const zone = res && res.kind === "seat" ? res.zone : "waiting";
    counts[zone] = (counts[zone] || 0) + 1;
  }
  assert.ok(counts.gaming <= 4, `gaming capped, got ${JSON.stringify(counts)}`);
  assert.ok((counts.canteen || 0) >= 1 && (counts.research || 0) >= 1, JSON.stringify(counts));
  assert.ok(Object.keys(counts).length >= 3, JSON.stringify(counts));
});

test("scheduler: working breaks rotate canteen/research/lobby/review, gaming rare+capped", () => {
  let seed = 7; const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const sched = createActivityScheduler(rng);
  const counts = {};
  for (let i = 0; i < 600; i++) {
    const dest = sched.pickBreak({ id: "w" + (i % 6), state: "working" }, { gaming: i % 3 });
    counts[dest] = (counts[dest] || 0) + 1;
  }
  for (const d of ["canteen", "research", "lobby", "review-peer", "review-director"])
    assert.ok(counts[d] > 20, `${d}: ${JSON.stringify(counts)}`);
  assert.ok(counts.gaming < counts.canteen / 2, JSON.stringify(counts));
  // gaming cap for working agents: occupancy 2 -> never gaming
  const s2 = createActivityScheduler(() => 0.99);
  for (let i = 0; i < 50; i++)
    assert.notEqual(s2.pickBreak({ id: "x", state: "working" }, { gaming: 2 }), "gaming");
});
