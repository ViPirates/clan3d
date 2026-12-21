import test from "node:test";
import assert from "node:assert/strict";
import { speechLines, tourReply, tourStops, cctvFrame, frameIsPacked,
  WINDOW_PLAN, windowOverlapsScreen, staleInfo, markStaleAgents,
  withCctvUnitsHidden, followCamPose, clampFollowPos,
  MEETING_ROOM_PLAN, meetingWalkways, createDoorState,
  AGENT_HEIGHT_TOP, TOP_WALL_HEIGHT, TOP_DOOR_HEIGHT, OFFICE_PLAN,
  receptionArea, DOOR_CATALOGUE, officePlanIssues, LAYOUT, DOOR_GEOMETRY,
  doorSwingRect, FURNITURE_RECTS, PARKING_BAYS, layoutAuditIssues } from "../src/office-life.js";
import { SEAT_CATALOGUE, WAITING_SPOTS } from "../src/seats.js";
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

test("cctv: camera units hidden during feed render, restored after (even on error)", () => {
  const units = [{ visible: true }, { visible: true }, { visible: false }];
  let during = null;
  const out = withCctvUnitsHidden(units, () => {
    during = units.map(u => u.visible);
    return "frame";
  });
  assert.equal(out, "frame");
  assert.deepEqual(during, [false, false, false]); // no body/dot/label in feed
  assert.deepEqual(units.map(u => u.visible), [true, true, false]); // restored
  assert.throws(() => withCctvUnitsHidden(units, () => { throw new Error("gl"); }));
  assert.deepEqual(units.map(u => u.visible), [true, true, false]);
});

test("follow cam: behind/above director while walking, frames conversation at stop", () => {
  const director = { x: 0, z: 0 };
  // facing +z (yaw 0): camera behind at -z, above eye level, looking ahead
  const walk = followCamPose(director, 0, { phase: "walking" });
  assert.ok(walk.pos.z < -2.5, JSON.stringify(walk));
  assert.ok(walk.pos.y > 2.2 && walk.pos.y <= 3.1);
  assert.ok(walk.look.z > 0);
  // facing -z (yaw PI, north room stop): camera on +z side, look = midpoint
  const stop = followCamPose({ x: -9.5, z: -7.6 }, Math.PI,
    { phase: "reply", agent: { x: -9.5, z: -10.55 } });
  assert.ok(stop.pos.z > -7.6, JSON.stringify(stop));
  assert.equal(stop.look.x, -9.5);
  assert.ok(Math.abs(stop.look.z - -9.075) < 0.001);
  assert.equal(stop.atStop, true);
  // drag-look yaw offset orbits the camera around the director
  const orbited = followCamPose(director, 0, { phase: "walking", yawOffset: Math.PI / 2 });
  assert.ok(Math.abs(orbited.pos.x - walk.pos.x) > 2, JSON.stringify(orbited));
});

test("follow cam: collision pull-back never leaves camera inside a wall", () => {
  const director = { x: 0, z: 0 };
  const wall = (x, z) => z < -2; // wall behind director
  const desired = { x: 0.5, y: 2.6, z: -3.3 };
  const clamped = clampFollowPos(director, desired, wall);
  assert.equal(wall(clamped.x, clamped.z), false);
  assert.ok(clamped.pulled > 0);
  const free = clampFollowPos(director, { x: 1, y: 2.6, z: 1 }, wall);
  assert.equal(free.pulled, 0);
  // boxed in everywhere: falls back above the director's head
  const boxed = clampFollowPos(director, desired, () => true);
  assert.deepEqual([boxed.x, boxed.z], [0, 0]);
  assert.ok(boxed.y >= 2.9);
});

test("meeting room: enlarged enclosed plan, walkways >= 0.88m every side", () => {
  const w = meetingWalkways();
  assert.ok(Math.abs(w.width - 4.8) < 0.01, `width ${w.width}`);
  assert.ok(Math.abs(w.depth - 4.22) < 0.01, `depth ${w.depth}`);
  for (const side of ["south", "north", "west", "east"])
    assert.ok(w[side] >= 0.88, `${side} walkway ${w[side]}`);
  // six seats inside the room, clear of the table footprint
  const { interior: r, table: t } = MEETING_ROOM_PLAN;
  assert.equal(MEETING_ROOM_PLAN.seats.length, 6);
  for (const seat of MEETING_ROOM_PLAN.seats) {
    assert.ok(seat.x > r.minX && seat.x < r.maxX && seat.z > r.minZ && seat.z < r.maxZ);
    assert.ok(Math.abs(seat.z - t.cz) > t.d / 2, "seat not inside table");
  }
  // door in west glass partition, swing arc clears table/chairs:
  // hinge (22.4, 0.5), radius 1.0 -> arc reaches x 23.4, table starts 23.49
  const d = MEETING_ROOM_PLAN.door;
  assert.equal(d.width, 1.0);
  assert.ok(d.cx + d.width < t.cx - t.w / 2, "door arc clears table west end");
});

test("door: opens on approach, holds, soft-closes after exit", () => {
  const door = createDoorState({ openAngle: -1.75 });
  assert.equal(door.state, "closed");
  let r;
  for (let i = 0; i < 30; i++) r = door.step(1 / 60, true); // agent approaches
  assert.ok(r.angle < -1.2, `opening angle ${r.angle}`);
  for (let i = 0; i < 60; i++) r = door.step(1 / 60, true);
  assert.equal(r.state, "open");
  assert.equal(r.angle, -1.75);
  // agent leaves: hold, then closing with soft-close easing, then closed
  const states = new Set();
  for (let i = 0; i < 60 * 6; i++) { r = door.step(1 / 60, false); states.add(r.state); }
  assert.ok(states.has("closing"));
  assert.equal(r.state, "closed");
  assert.equal(r.angle, 0);
  // re-approach mid-close reopens (never slams on someone)
  const door2 = createDoorState({ openAngle: 1.75 });
  for (let i = 0; i < 90; i++) door2.step(1 / 60, true);
  for (let i = 0; i < 90; i++) door2.step(1 / 60, false);
  const mid = door2.angle;
  for (let i = 0; i < 30; i++) door2.step(1 / 60, true);
  assert.ok(door2.angle > mid, "reopens on approach");
});

test("layout: reception restored, meeting east wing, zero overlaps", () => {
  assert.equal(OFFICE_PLAN.lengthBefore, 44.4);
  assert.equal(OFFICE_PLAN.lengthAfter, 49.8);
  const r = receptionArea();
  assert.ok(r.meeting > 20 && r.meeting < 20.6, `meeting ${r.meeting}`);
  assert.equal(r.reception, 64, "original 8x8m reception band, fully open");
  assert.ok(OFFICE_PLAN.meetingWing.minX >= 22, "meeting east of hallway");
  assert.deepEqual(officePlanIssues(), []);
});

test("top view: wall and door height = agent height + a bit", () => {
  assert.ok(TOP_WALL_HEIGHT > AGENT_HEIGHT_TOP);
  assert.ok(TOP_WALL_HEIGHT - AGENT_HEIGHT_TOP <= 0.25, "only a bit above head");
  assert.equal(TOP_DOOR_HEIGHT, TOP_WALL_HEIGHT);
});

test("doors: every room + lobby + entrance in catalogue, all animate", () => {
  assert.equal(DOOR_CATALOGUE.length, 15);
  assert.equal(DOOR_CATALOGUE.filter((d) => d.kind === "room").length, 8);
  assert.equal(DOOR_CATALOGUE.filter((d) => d.kind === "entrance").length, 2);
  assert.equal(DOOR_CATALOGUE.filter((d) => d.kind === "lobby").length, 2);
  for (const d of DOOR_CATALOGUE) {
    const door = createDoorState({ openAngle: 1.6 });
    for (let i = 0; i < 90; i++) door.step(1 / 60, true);
    assert.equal(door.state, "open", d.name);
    for (let i = 0; i < 60 * 6; i++) door.step(1 / 60, false);
    assert.equal(door.state, "closed", d.name);
  }
});

test("receptionist: warm rotating greetings, time-aware", async () => {
  const { receptionGreetings, RECEPTIONIST } = await import("../src/office-life.js");
  const evening = receptionGreetings("Demo Clan HQ", "Alex", "Founder", 19);
  assert.match(evening[0], /Welcome to Demo Clan HQ! How may I help you\?/);
  assert.match(evening[1], /Good evening!/);
  assert.ok(evening.some((l) => /cabin/.test(l)));
  assert.ok(evening.some((l) => /Meeting room/.test(l)));
  const morning = receptionGreetings("Demo Clan HQ", "Alex", "Founder", 9);
  assert.match(morning[1], /Good morning!/);
  assert.ok(RECEPTIONIST.x < RECEPTIONIST.deskX, "seated behind desk");
});

test("windows: real openings, inside/outside aligned, no overlaps", async () => {
  const { WINDOW_OPENINGS, windowAlignmentIssues } = await import("../src/office-life.js");
  assert.equal(WINDOW_OPENINGS.length, 24);
  assert.deepEqual(windowAlignmentIssues(), []);
  for (const o of WINDOW_OPENINGS) {
    assert.ok(o.w >= 1.2 && o.h >= 1.7, `${o.wall}@${o.at} size`);
    assert.ok(o.y - o.h / 2 >= 0.8, "sill above desk height band");
  }
});

test("layout: main corridor + meeting doors are exactly centred", () => {
  const c = LAYOUT.corridorDoor;
  assert.equal((c.opening[0] + c.opening[1]) / 2, 0); // opening z[-2,2]
  assert.equal((c.leaves[0] + c.leaves[1]) / 2, c.centreZ);
  assert.equal(c.centreZ, 0); // hallway + entrance axis
  const m = LAYOUT.meetingDoor;
  assert.equal((m.wall[0] + m.wall[1]) / 2, m.centreZ);
  assert.equal(MEETING_ROOM_PLAN.door.z, 0);
  const cat = Object.fromEntries(DOOR_CATALOGUE.map((d) => [d.name, d]));
  assert.equal((cat["lobby-a"].z + cat["lobby-b"].z) / 2, 0);
  assert.equal(cat.meeting.z, 0);
});

test("layout: canteen door on right of wall, sofas shifted clear", () => {
  assert.equal(LAYOUT.canteenDoor.cx, -15.55);
  assert.ok(LAYOUT.canteenDoor.cx > -18, "east/right of canteen centre");
  assert.equal(DOOR_CATALOGUE.find((d) => d.name === "canteen").cx, -15.55);
  const north = FURNITURE_RECTS.find((f) => f.name === "northSofa");
  const south = FURNITURE_RECTS.find((f) => f.name === "southSofa");
  assert.ok(north.maxX < LAYOUT.canteenDoor.gap[0] - 0.5, "north sofa left of canteen door");
  assert.ok(south.minX > LAYOUT.researchDoor.gap[1] + 0.3, "south sofa clear of research door");
  // canteen table 3 + its seats shifted left with the furniture
  const t3 = SEAT_CATALOGUE.filter((x) => x.id.startsWith("canteen-t3"));
  assert.ok(t3.every((x) => x.x < -18));
  const lobby = SEAT_CATALOGUE.filter((x) => x.zone === "lobby");
  assert.ok(Math.min(...lobby.map((x) => x.x)) > LAYOUT.researchDoor.gap[1]);
});

test("layout: staff parking simple LEFT/RIGHT of meeting room, mirrored", () => {
  const agent = PARKING_BAYS.filter((b) => !b.reserved);
  assert.equal(agent.length, 6); // total staff bays preserved
  const left = agent.filter((b) => b.row === 1);
  const right = agent.filter((b) => b.row === 2);
  assert.equal(left.length, 3);
  assert.equal(right.length, 3);
  // LEFT row: north long side of meeting wing (wing z[-2.2,2.2])
  for (const b of left) {
    assert.equal(b.side, "meeting-left");
    assert.ok(b.maxZ <= -2.2, b.name);
    assert.ok(b.minX >= 22 && b.maxX <= 30, b.name); // beside wing, not east end
  }
  // RIGHT row: south long side, exact mirror of left (z -> -z)
  for (const b of right) {
    assert.equal(b.side, "meeting-right");
    assert.ok(b.minZ >= 2.2, b.name);
    assert.ok(b.minX >= 22 && b.maxX <= 30, b.name);
  }
  const mirror = left.map((b) => [-b.maxZ, -b.minZ]).sort((a, b) => a[0] - b[0]);
  const rightZ = right.map((b) => [b.minZ, b.maxZ]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(rightZ, mirror);
  // Nothing in front of foyer (x<22,z near 0), nothing east of wing end
  assert.equal(agent.filter((b) => b.maxX < 22).length, 0);
  assert.equal(agent.filter((b) => b.minX > 29.7).length, 0);
  const owner = PARKING_BAYS.find((b) => b.reserved);
  assert.equal(owner.side, "west"); // nearest the entrance
  for (const b of PARKING_BAYS) {
    assert.ok(b.maxX - b.minX >= 4.5 && b.maxZ - b.minZ >= 2.99, b.name);
  }
});

test("layout: zero overlap — furniture, seats, all 15 door swings, parking", () => {
  assert.equal(DOOR_GEOMETRY.length, 15);
  for (const d of DOOR_GEOMETRY) {
    const r = doorSwingRect(d);
    assert.ok(r.maxX > r.minX && r.maxZ > r.minZ, d.name);
  }
  assert.deepEqual(layoutAuditIssues([...SEAT_CATALOGUE, ...WAITING_SPOTS]), []);
  assert.deepEqual(officePlanIssues(), []);
});

test("layout: right-side flower pot removed, no plant/furniture blocks any door entry", async () => {
  const { doorEntryRect } = await import("../src/office-life.js");
  const { readFileSync } = await import("node:fs");
  // The pot that blocked the meeting-room door approach is gone everywhere
  assert.equal(FURNITURE_RECTS.find((f) => f.name === "hallPlantE2"), undefined);
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.doesNotMatch(engine, /plant\(scene, 20\.9, 1\.25/);
  // Entry lanes exist for all 15 doors and the full audit (swing + entry) is clean
  assert.equal(DOOR_GEOMETRY.length, 15);
  for (const d of DOOR_GEOMETRY) {
    const lane = doorEntryRect(d);
    assert.ok(lane.maxX > lane.minX && lane.maxZ > lane.minZ, d.name);
  }
  const meetingLane = doorEntryRect(DOOR_GEOMETRY.find((d) => d.name === "meeting"));
  assert.ok(meetingLane.minX < 22.4 && meetingLane.maxX > 22.4); // spans door plane
  assert.deepEqual(layoutAuditIssues([...SEAT_CATALOGUE, ...WAITING_SPOTS]), []);
});

test("layout: research flower pot in diagonal opposite corner, clear of shelves", async () => {
  const { RESEARCH_SPOTS, RESEARCH_SHELVES } = await import("../src/office-life.js");
  const { readFileSync } = await import("node:fs");
  const plant = FURNITURE_RECTS.find((f) => f.name === "researchPlant");
  const cx = (plant.minX + plant.maxX) / 2, cz = (plant.minZ + plant.maxZ) / 2;
  // North-west corner of research room x[-22,-14] z[4,12]: diagonal
  // opposite the south-wall bookshelves, far from both shelf faces.
  assert.ok(cx < -21 && cz < 5, `plant corner ${cx},${cz}`);
  for (const s of RESEARCH_SHELVES)
    assert.ok(Math.hypot(cx - s.cx, cz - s.cz) > 7, "far from bookshelf");
  for (const spot of RESEARCH_SPOTS.shelves)
    assert.ok(Math.hypot(cx - spot.x, cz - spot.z) > 6, "clear of standing spot");
  // Clear of whiteboard (east wall), monitor wall (west, z>=6.3),
  // west window (z>=4.9) and research door entry (audit covers swing+lane)
  assert.ok(plant.maxX < -20, "clear of whiteboard side");
  assert.ok(plant.maxZ < 4.9, "clear of west window and monitor wall");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.match(engine, /plant\(g, 3\.4, 3\.45, 1\.05\); addCollider\(-21\.4, 4\.55/);
  assert.doesNotMatch(engine, /addCollider\(-14\.55, 4\.6/);
  assert.deepEqual(layoutAuditIssues([...SEAT_CATALOGUE, ...WAITING_SPOTS]), []);
});

test("layout: corner pots share one offset standard; assistant desk to wall", async () => {
  const { POT_CORNER_OFFSET } = await import("../src/office-life.js");
  const { readFileSync } = await import("node:fs");
  const centre = (n) => { const f = FURNITURE_RECTS.find((r) => r.name === n);
    return { x: (f.minX + f.maxX) / 2, z: (f.minZ + f.maxZ) / 2, f }; };
  // Research pot: NW corner of room x[-22,-14] z[4,12]
  const rp = centre("researchPlant");
  assert.equal(+(rp.x - (-22)).toFixed(2), POT_CORNER_OFFSET.x);
  assert.equal(+(rp.z - 4).toFixed(2), POT_CORNER_OFFSET.z);
  // Owner-left pot: SW corner of cabin x[13,22] z[2,12] — same offsets
  const op = centre("ownerLeftPlant");
  assert.equal(+(op.x - 13).toFixed(2), POT_CORNER_OFFSET.x);
  assert.equal(+(12 - op.z).toFixed(2), POT_CORNER_OFFSET.z);
  // Assistant desk shifted toward north wall (gap 1.0m -> 0.65m),
  // clear of owner desk, big screen, sofa and door (audit)
  const ad = centre("assistantDesk");
  assert.ok(ad.f.minZ - 2 < 0.7 && ad.f.minZ - 2 > 0.5, "desk fills wall gap");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.match(engine, /desk\(g, 3\.05, 3\.9, 0, 2\.6\)/);
  assert.match(engine, /g, 3\.05, 3\.07\)/); // seat moved with desk
  assert.match(engine, /laptop\(g, 4\.02, 0\.775, 3\.97/);
  assert.match(engine, /plant\(g, 3\.9, -4\.45, 0\.9\)/);
  assert.doesNotMatch(engine, /plant\(g, 4\.0, 4\.52/);
  assert.deepEqual(layoutAuditIssues([...SEAT_CATALOGUE, ...WAITING_SPOTS]), []);
});

test("layout: reception desk shifted back, entrance walkway clear and measured", async () => {
  const { RECEPTIONIST } = await import("../src/office-life.js");
  const desk = FURNITURE_RECTS.find((f) => f.name === "receptionDesk");
  // Desk moved back (east, away from entrance x=-22): foyer depth to
  // the desk's west edge is now >= 1.6m (was ~1.07m), proper entry room.
  assert.ok(desk.minX - (-22) >= 1.6, `foyer depth ${desk.minX + 22}`);
  // Entrance -> corridor path (z[-1.1,1.1] lane) stays clear of the desk
  assert.ok(desk.minZ > 1.1, "desk clear of entrance lane");
  const northSofa = FURNITURE_RECTS.find((f) => f.name === "northSofa");
  assert.ok(desk.minZ - northSofa.maxZ >= 3.4, "clear walking band entrance->corridor");
  // Receptionist seat/label moved with desk, still behind it, greeting
  // trigger (4.6m from desk) still covers the entrance.
  assert.equal(RECEPTIONIST.deskX, (desk.minX + desk.maxX) / 2);
  assert.ok(RECEPTIONIST.x < RECEPTIONIST.deskX, "seated behind desk");
  assert.ok(Math.hypot(-22 - RECEPTIONIST.deskX, 0 - RECEPTIONIST.deskZ) < 4.6,
    "entrance within greeting range");
  assert.deepEqual(layoutAuditIssues([...SEAT_CATALOGUE, ...WAITING_SPOTS]), []);
});

test("research: randomised visit plan — books 1-3, laptop, whiteboard", async () => {
  const { planResearchVisit, researchBubble, RESEARCH_SPOTS } =
    await import("../src/office-life.js");
  const seq = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
  const books3 = planResearchVisit(seq([0.1, 0.99, 0.1, 0.5]));
  assert.equal(books3.kind, "books"); assert.equal(books3.books, 3);
  assert.equal(books3.steps.filter(s => s === "put-back").length, 2);
  assert.equal(books3.steps.at(-1), "return-book"); // book always returned
  assert.ok(books3.steps.includes("read-stand") && books3.steps.includes("read-desk"));
  const books1 = planResearchVisit(seq([0.1, 0.0, 0.9, 0.5]));
  assert.equal(books1.books, 1);
  assert.equal(books1.steps.filter(s => s === "put-back").length, 0);
  assert.equal(planResearchVisit(seq([0.65])).kind, "laptop");
  assert.equal(planResearchVisit(seq([0.95])).kind, "whiteboard");
  // distribution over many visits: all three kinds occur, books dominant
  let seed = 42; const rng = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const kinds = { books: 0, laptop: 0, whiteboard: 0 };
  for (let i = 0; i < 600; i++) kinds[planResearchVisit(rng).kind]++;
  assert.ok(kinds.books > kinds.laptop && kinds.laptop > 0 && kinds.whiteboard > 0, JSON.stringify(kinds));
  assert.equal(RESEARCH_SPOTS.shelves.length, 2);
  assert.match(researchBubble("read-desk", "shop-api"), /shop-api/);
  assert.match(researchBubble("scan", "shop-api"), /Scanning/);
});

test("parity: research + receptionist + shared office features in every mode", async () => {
  const { demoOfficeConfig, scanToOfficeConfig, configToOfficeConfig,
    ownerToOfficeConfig, liveOfficeConfig, engineActivityFor } =
    await import("../src/office-config.js");
  const { readFileSync } = await import("node:fs");
  // demo: research agent present, receptionist default config name
  const demo = demoOfficeConfig();
  assert.ok(demo.agents.some(a => a.activity === "research"), "demo research");
  assert.equal(demo.receptionist.name, "Mia");
  // .clan3d.json: custom receptionist + research activity honoured
  const cfg = configToOfficeConfig({ company: "Acme", receptionist: { name: "Zoya" },
    owner: { name: "Alex", title: "Founder" },
    agents: [{ id: "n", name: "Nova", role: "Researcher", activity: "research", task: "APIs" }] }, null);
  assert.equal(cfg.receptionist.name, "Zoya");
  assert.equal(cfg.agents[0].activity, "research");
  // live events (any provider incl. Claude adapter + SDKs): research maps through
  assert.equal(engineActivityFor("research"), "research");
  let state = { agents: {}, feed: [] };
  state = applyEvent(state, { type: "agent.started", agentId: "a1", name: "A", project: "p", provider: "claude-code" }).state;
  state = applyEvent(state, { type: "activity.changed", agentId: "a1", activity: "research", task: "Reading docs" }).state;
  const live = liveOfficeConfig(state);
  assert.equal(live.agents[0].activity, "research");
  assert.equal(live.receptionist.name, "Mia");
  // owner view: same office/receptionist; working repo agents take
  // scheduler breaks (research included) via the shared engine
  const owner = ownerToOfficeConfig({ profile: { login: "acme", name: "Acme", type: "Organization", followers: 1 },
    repos: [], listedRepos: 0, includesPrivate: false, feed: [],
    roomRepos: [{ name: "widgets", fullName: "acme/widgets", language: "TypeScript", stars: 1, forks: 0,
      openIssues: 0, sizeKB: 10, lastPush: "today", basis: "recent push", licence: "MIT",
      topics: [], description: "Widgets", state: "working", activity: "desk" }] }, "/clan3d");
  assert.equal(owner.receptionist.name, "Mia");
  assert.equal(owner.agents[0].state, "working");
  // repo scan: docs room agent gets research activity (source mapping)
  const oc = readFileSync(new URL("../src/office-config.js", import.meta.url), "utf8");
  assert.match(oc, /room\.kind === "docs" \? "research"/);
  // shared engine features are mode-independent (single engine + config):
  // parking mirror, doors, windows, receptionist, scheduler, CCTV, tour,
  // research routine, stale snooze — all present once, used by every mode.
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  for (const marker of ["startResearchRoutine", "planResearchVisit", "animatedDoor",
    "WINDOW_OPENINGS", "receptionGreetings", "createActivityScheduler",
    "withCctvUnitsHidden", "directorTour"])
    assert.ok(engine.includes(marker), `engine missing ${marker}`);
  const life = readFileSync(new URL("../src/office-life.js", import.meta.url), "utf8");
  assert.match(life, /meeting-left/); assert.match(life, /meeting-right/); // parking mirror
  assert.doesNotMatch(engine, /plant\(scene, 20\.9, 1\.25/); // flower pot gone
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /snoozeStaleWarning/);
  // SDKs + Claude adapter can all send research activity
  for (const f of ["../sdk/clan3d.js", "../sdk/clan3d.py", "../adapters/claude-code/clan3d-hook.mjs"]) {
    const text = readFileSync(new URL(f, import.meta.url), "utf8");
    assert.match(text, /research/, f);
  }
});

test("scaling: tiers 6/12/18/24 rooms, pairs, length first, floor trigger", async () => {
  const { planOffice, scalingAuditIssues, SCALING } = await import("../src/scaling.js");
  const p6 = planOffice({ roomsNeeded: 6, agents: 6 });
  assert.deepEqual([p6.tier, p6.rooms, p6.floors, p6.lengthM], ["default", 6, 1, 49.8]);
  assert.equal(p6.playArea, null);
  const p8 = planOffice({ roomsNeeded: 7, agents: 7 }); // odd -> pair
  assert.deepEqual([p8.rooms, p8.lengthM], [8, 58.8]);
  const p12 = planOffice({ roomsNeeded: 12, agents: 12 });
  assert.deepEqual([p12.tier, p12.floors, p12.lengthM], ["extended", 1, SCALING.maxLengthM]);
  const p18 = planOffice({ roomsNeeded: 18, agents: 18 });
  assert.equal(p18.tier, "two-floor"); assert.equal(p18.floors, 2);
  assert.ok(p18.lengthM <= SCALING.maxLengthM);
  assert.ok(p18.stairs.route.at(-1).y === SCALING.floorHeightM); // stairs reach floor 2
  const p24 = planOffice({ roomsNeeded: 24, agents: 24 });
  assert.deepEqual([p24.rooms, p24.floors, p24.roomsPerFloor], [24, 2, 12]);
  for (const p of [p6, p8, p12, p18, p24]) assert.deepEqual(scalingAuditIssues(p), []);
  // parking + city scale with length, never overlap
  assert.ok(p24.parkingBays > p6.parkingBays);
  assert.ok(p12.city.eastRoadX > p6.city.eastRoadX);
  assert.deepEqual(p6.coreRooms, p24.coreRooms); // fixed core
});

test("scaling: empty room at default size becomes play area, converts back", async () => {
  const { planOffice } = await import("../src/scaling.js");
  const { demoOfficeConfig, liveOfficeConfig } = await import("../src/office-config.js");
  const p = planOffice({ roomsNeeded: 3, agents: 3 });
  assert.equal(p.tier, "default"); assert.equal(p.playArea.roomIndex, 3);
  assert.equal(planOffice({ roomsNeeded: 6, agents: 6 }).playArea, null); // converts back
  // every mode carries a scaling plan (config-driven, same algorithm)
  assert.equal(demoOfficeConfig().scaling.rooms, 6);
  let state = { agents: {}, feed: [] };
  state = applyEvent(state, { type: "agent.started", agentId: "a", name: "A", project: "p1" }).state;
  const live = liveOfficeConfig(state);
  assert.ok(live.scaling.playArea, "live small team gets play area");
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  for (const m of ["Play Area", "pool", "setFloorView", "Stairs", "floor2Group"])
    assert.ok(engine.toLowerCase().includes(m.toLowerCase()), m);
  const docs = readFileSync(new URL("../docs/OFFICE-SCALING.md", import.meta.url), "utf8");
  assert.match(docs, /second floor/i); assert.match(docs, /play area/i);
});

test("research books: agent faces shelf front, page flips over top, tall shelf", async () => {
  const { BOOKSHELF, BOOK_PAGE, RESEARCH_SHELVES, RESEARCH_SPOTS,
    researchShelfYaw, bookPageFlipAngle, bookPageBottomEdge,
    FULL_WALL_HEIGHT, WINDOW_OPENINGS } = await import("../src/office-life.js");
  const { readFileSync } = await import("node:fs");
  // (1) facing: forward = (sin yaw, cos yaw) must point at the shelf
  // face centre from every standing spot incl. sideways offsets.
  for (let i = 0; i < RESEARCH_SHELVES.length; i++) {
    const s = RESEARCH_SHELVES[i];
    for (const off of [-0.45, 0, 0.45]) {
      const spot = { x: s.cx + off, z: 10.75 };
      const yaw = researchShelfYaw(spot, i);
      const fwd = { x: Math.sin(yaw), z: Math.cos(yaw) };
      const to = { x: s.cx - spot.x, z: s.faceZ - spot.z };
      const len = Math.hypot(to.x, to.z);
      const dot = (fwd.x * to.x + fwd.z * to.z) / len;
      assert.ok(dot > 0.9999, `shelf ${i} off ${off} dot ${dot}`); // dead-on
      assert.ok(fwd.z > 0.8, "faces +z toward shelf, never away");
    }
    assert.equal(RESEARCH_SPOTS.shelves[i].yaw,
      researchShelfYaw(RESEARCH_SPOTS.shelves[i], i));
  }
  // engine holds that facing on standing arrival + uses shelfYaw
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.match(engine, /walk\(shelf, true, shelfYaw/);
  assert.match(engine, /an\.faceYawWorld = w\.dest\.seatYaw/);
  assert.match(engine, /turnAgentToward\(an, an\.faceYawWorld, dt\)/);
  assert.doesNotMatch(engine, /walk\(shelf, true, 0,/);
  // (2) page flip pivot is the TOP edge; bottom edge arcs up/over it
  assert.equal(BOOK_PAGE.flipAxis, "x");
  assert.equal(BOOK_PAGE.pivotY, BOOK_PAGE.height / 2);   // top, not bottom
  assert.equal(BOOK_PAGE.meshOffsetY, -BOOK_PAGE.height / 2);
  assert.equal(bookPageFlipAngle(0), 0);
  assert.ok(Math.abs(bookPageFlipAngle(1) - BOOK_PAGE.flipTo) < 1e-9);
  const start = bookPageBottomEdge(0);
  const mid = bookPageBottomEdge(bookPageFlipAngle(0.5));
  const end = bookPageBottomEdge(bookPageFlipAngle(1));
  assert.ok(Math.abs(start.y - (-BOOK_PAGE.height / 2)) < 1e-9 && start.z === 0);
  assert.ok(mid.y > start.y && mid.z < -0.2, "bottom edge lifts toward reader");
  assert.ok(end.y > BOOK_PAGE.pivotY, "page ends above the top pivot (flipped over top)");
  assert.match(engine, /page\.position\.set\(0\.115, BOOK_PAGE\.pivotY/);
  assert.match(engine, /an\.bookPage\.rotation\.x = turn < 0\.22 \? bookPageFlipAngle/);
  assert.doesNotMatch(engine, /bookPage\.rotation\.y = turn/);
  // (3) shelf height matched to raised walls, more rows, clear of window
  assert.equal(BOOKSHELF.height, 3.0);
  assert.ok(BOOKSHELF.height > 1.9 && BOOKSHELF.rows === 7);
  assert.ok(BOOKSHELF.height < FULL_WALL_HEIGHT);
  assert.ok(Math.abs(BOOKSHELF.ceilingGap - 0.4) < 1e-9);
  const win = WINDOW_OPENINGS.find(w => w.wall === "south" && w.at === -18);
  for (const s of RESEARCH_SHELVES) {
    const gap = Math.abs(s.cx - win.at) - (BOOKSHELF.width + win.w) / 2;
    assert.ok(gap > 0.5, `shelf/window gap ${gap}`); // no window overlap
    assert.ok(s.cz + BOOKSHELF.depth / 2 <= 12, "inside south wall");
  }
  assert.match(engine, /BOOKSHELF\.height \/ 2/);
  assert.match(engine, /lvl < BOOKSHELF\.rows/);
});
