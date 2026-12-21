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
