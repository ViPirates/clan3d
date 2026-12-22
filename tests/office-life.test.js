import test from "node:test";
import assert from "node:assert/strict";
import { speechLines, createBubbleGate, bubbleAudience, edgeEntered, BUBBLE_RULES, tourReply, tourStops, cctvFrame, frameIsPacked,
  WINDOW_PLAN, windowOverlapsScreen, staleInfo, markStaleAgents,
  withCctvUnitsHidden, followCamPose, clampFollowPos,
  MEETING_ROOM_PLAN, meetingWalkways, createDoorState,
  AGENT_HEIGHT_TOP, TOP_WALL_HEIGHT, TOP_DOOR_HEIGHT, OFFICE_PLAN,
  receptionArea, DOOR_CATALOGUE, officePlanIssues, LAYOUT, DOOR_GEOMETRY,
  doorSwingRect, FURNITURE_RECTS, PARKING_BAYS, layoutAuditIssues,
  COFFEE_SERVICE, coffeeServicePlan, createCoffeeScheduler, coffeeBrewState,
  coffeeServiceIssues, BUBBLE_EVENTS, cleanBubbleText, coffeeHandoverState,
  TOP_VIEW_PACKING, topViewPackingIssues, OWNER_BUBBLE_LAYOUT,
  ownerBubbleLayout, ownerBubbleRect, ownerBubbleIssues,
  bubbleFadeOpacity, bubbleSizeForMessage, wrapBubbleLines } from "../src/office-life.js";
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
  const life = readFileSync(new URL("../src/office-life.js", import.meta.url), "utf8");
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
  // Owner left-hand pot: east-side corner of cabin x[13,22] z[2,12]
  // (mirrored from the wrong west side) — same offsets; the
  // swapped pre-existing plant sits at the vacated west corner.
  const op = centre("ownerLeftPlant");
  assert.equal(+(22 - op.x).toFixed(2), POT_CORNER_OFFSET.x);
  assert.equal(+(12 - op.z).toFixed(2), POT_CORNER_OFFSET.z);
  const sp = centre("ownerSwapPlant");
  assert.equal(+(sp.x - 13).toFixed(2), POT_CORNER_OFFSET.x);
  assert.equal(+(12 - sp.z).toFixed(2), POT_CORNER_OFFSET.z);
  // Assistant desk shifted toward north wall (gap 1.0m -> 0.65m),
  // clear of owner desk, big screen, sofa and door (audit)
  const ad = centre("assistantDesk");
  assert.ok(ad.f.minZ - 2 < 0.7 && ad.f.minZ - 2 > 0.5, "desk fills wall gap");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.match(engine, /desk\(g, 3\.05, 3\.9, 0, 2\.6\)/);
  assert.match(engine, /g, 3\.05, 3\.07\)/); // seat moved with desk
  assert.match(engine, /laptop\(g, 4\.02, 0\.775, 3\.97/);
  assert.match(engine, /plant\(g, -3\.9, -4\.45, 0\.9\)/);
  assert.doesNotMatch(engine, /plant\(g, 3\.9, -4\.45, 0\.9\)/);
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
  const life = readFileSync(new URL("../src/office-life.js", import.meta.url), "utf8");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  for (const marker of ["startResearchRoutine", "planResearchVisit", "animatedDoor",
    "WINDOW_OPENINGS", "receptionGreetings", "createActivityScheduler",
    "withCctvUnitsHidden", "directorTour", "buildAnnexBuilding", "buildUpperFloor",
    "annexLobbyDoor", "roomDoor", "realWindow", "windowWallZ", "setFloorView",
    "sameFloorProximity", "createSecondFingerSprint", "syncSprintUI",
    "createBubbleGate", "eventBubble", "mergeStatic", "stairEyeY",
    "staircaseCctvFrame", "STAIR_SIDE_ROOMS", "STAIRCASE_WINDOW"])
    assert.ok(engine.includes(marker) || life.includes(marker) ||
      readFileSync(new URL("../src/scaling.js", import.meta.url), "utf8").includes(marker),
      `generic feature missing ${marker}`);
  // every mode feeds the same engine shape: owner/assistant/receptionist/
  // scaling/agents — so doors/windows/parking/CCTV/tour/seating/scheduler/
  // bubbles/flicker/crash fixes apply identically in all modes.
  for (const modeCfg of [demo, cfg, live, owner]) {
    assert.ok(modeCfg.owner?.name && modeCfg.assistant?.name && modeCfg.receptionist?.name);
    assert.ok(modeCfg.scaling && Array.isArray(modeCfg.agents) && modeCfg.agents.length);
  }
  assert.doesNotMatch(engine, /"both"\s*:/); // no Both-floors state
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

test("scaling: campus default 6/12/18/24, annex overflow, no overlap", async () => {
  const { planOffice, scalingAuditIssues, SCALING } = await import("../src/scaling.js");
  const p6 = planOffice({ roomsNeeded: 6, agents: 6 });
  assert.deepEqual([p6.strategy, p6.tier, p6.rooms, p6.floors, p6.lengthM, p6.buildings.length],
    ["campus", "default", 6, 1, 49.8, 1]);
  assert.equal(p6.playArea, null); assert.equal(p6.campus, null);
  const p8 = planOffice({ roomsNeeded: 7, agents: 7 }); // odd -> pair, overflow to annex
  assert.deepEqual([p8.rooms, p8.tier, p8.buildings.map(b => b.rooms)], [8, "campus", [6, 2]]);
  const p12 = planOffice({ roomsNeeded: 12, agents: 12 });
  assert.deepEqual([p12.tier, p12.floors, p12.buildings.map(b => b.rooms)],
    ["campus", 1, [6, 6]]);
  const p18 = planOffice({ roomsNeeded: 18, agents: 18 });
  assert.equal(p18.tier, "campus"); assert.equal(p18.floors, 1); assert.equal(p18.stairs, null);
  assert.deepEqual(p18.buildings.map(b => [b.id, b.rooms]), [["main", 6], ["annex-1", 12]]);
  const annex = p18.buildings[1];
  assert.equal(annex.agentRoomsOnly, true); assert.deepEqual(annex.coreRooms, []);
  assert.equal(annex.smallOffice.walkView, true); assert.equal(annex.smallOffice.topView, true);
  assert.ok(annex.doors >= annex.rooms + 1 && annex.windows >= annex.rooms * 2 && annex.cctv >= annex.rooms + 1);
  assert.ok(annex.rect.minX > p18.buildings[0].rect.maxX); // another building, courtyard gap
  assert.equal(p18.campus.paths.length, 1);
  assert.ok(p18.campus.walkRoute.at(-1).x > annex.rect.minX); // path reaches annex lobby
  assert.ok(p18.city.eastRoadX > annex.rect.maxX); // map grows beyond campus
  const p24 = planOffice({ roomsNeeded: 24, agents: 24 });
  assert.deepEqual(p24.buildings.map(b => b.rooms), [6, 12, 6]);
  assert.equal(p24.parkingBays, 25);
  const p36 = planOffice({ roomsNeeded: 36, agents: 36 }); // rendered cap 24
  assert.equal(p36.rooms, 24);
  for (const p of [p6, p8, p12, p18, p24, p36]) assert.deepEqual(scalingAuditIssues(p), []);
  assert.ok(p24.parkingBays > p6.parkingBays);
  assert.ok(p12.city.eastRoadX > p6.city.eastRoadX);
  assert.ok(p24.city.neighbourShiftM > p12.city.neighbourShiftM);
  assert.deepEqual(p6.coreRooms, p24.coreRooms); // fixed core, main only
});

test("scaling: floor strategy retained as config alternative 6/12/18/24", async () => {
  const { planOffice, scalingAuditIssues, SCALING } = await import("../src/scaling.js");
  const f6 = planOffice({ roomsNeeded: 6, strategy: "floor" });
  assert.deepEqual([f6.strategy, f6.tier, f6.floors, f6.lengthM], ["floor", "default", 1, 49.8]);
  const f12 = planOffice({ roomsNeeded: 12, strategy: "floor" });
  assert.deepEqual([f12.tier, f12.floors, f12.lengthM], ["two-floor", 2, 49.8]);
  const f18 = planOffice({ roomsNeeded: 18, strategy: "floor" });
  assert.equal(f18.tier, "two-floor"); assert.equal(f18.floors, 3); assert.equal(f18.campus, null);
  assert.ok(f18.lengthM <= SCALING.maxLengthM);
  assert.ok(f18.stairs.route.at(-1).y === SCALING.floorHeightM); // stairs reach floor 2
  assert.equal(f18.stairs.flights.length, 2); // floor 2->3 flight too
  const f24 = planOffice({ roomsNeeded: 24, strategy: "floor" });
  assert.deepEqual([f24.rooms, f24.floors, f24.roomsPerFloor], [24, 3, 10]);
  for (const p of [f6, f12, f18, f24]) assert.deepEqual(scalingAuditIssues(p), []);
  // invalid strategy falls back to campus default; config choice plumbing
  assert.equal(planOffice({ roomsNeeded: 18, strategy: "bogus" }).strategy, "campus");
  const { configToOfficeConfig, liveOfficeConfig } = await import("../src/office-config.js");
  const cfg = configToOfficeConfig({ company: "X", scaling: { strategy: "floor" },
    agents: [{ id: "a", name: "A", role: "r" }] }, null);
  assert.equal(cfg.scaling.strategy, "floor");
  assert.equal(liveOfficeConfig({ agents: {}, feed: [] }).scaling.strategy, "campus");
  assert.equal(liveOfficeConfig({ agents: {}, feed: [] },
    { scalingStrategy: "floor" }).scaling.strategy, "floor");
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
  for (const m of ["Play Area", "pool", "setFloorView", "Stairs", "buildUpperFloor", "buildAnnexBuilding", "Annex Building", "Campus Path"])
    assert.ok(engine.toLowerCase().includes(m.toLowerCase()), m);
  const docs = readFileSync(new URL("../docs/OFFICE-SCALING.md", import.meta.url), "utf8");
  assert.match(docs, /second floor/i); assert.match(docs, /play area/i); assert.match(docs, /campus/i); assert.match(docs, /annex/i);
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

test("bubbles: event-only gate, audience required, duration + cooldown, no idle/rotating", () => {
  const gate = createBubbleGate();
  // idle/ambient/rotating triggers never show a bubble
  assert.equal(gate.trigger("gamer", "idle", 0, { audience: true }), false);
  assert.equal(gate.trigger("gamer", "rotating", 0, { audience: true }), false);
  // gaming invite needs someone around
  assert.equal(gate.trigger("gamer", "proximity", 0, { audience: false }), false);
  assert.equal(gate.active("gamer", 0), false);
  assert.equal(gate.trigger("gamer", "proximity", 0, { audience: true }), true);
  assert.equal(gate.active("gamer", BUBBLE_RULES.showSec - 0.1), true);
  // no retrigger while showing, hides after duration, cooldown after that
  assert.equal(gate.trigger("gamer", "proximity", 1, { audience: true }), false);
  assert.equal(gate.active("gamer", BUBBLE_RULES.showSec + 0.1), false);
  assert.equal(gate.trigger("gamer", "proximity",
    BUBBLE_RULES.showSec + 1, { audience: true }), false);
  assert.equal(gate.trigger("gamer", "proximity",
    BUBBLE_RULES.showSec + BUBBLE_RULES.cooldownSec + 0.1,
    { audience: true }), true);
  // directed interactions carry their own audience
  assert.equal(gate.trigger("mia", "talk", 0, {}), true);
  assert.equal(gate.trigger("peer", "review", 0, {}), true);
  assert.equal(gate.trigger("stop", "tour", 0, {}), true);
  // receptionist greeting needs someone to come to her
  assert.equal(gate.trigger("mia2", "greeting", 0, { audience: false }), false);
  assert.equal(gate.trigger("mia2", "greeting", 0, { audience: true }), true);
});

test("bubbles: audience is walk player; agents only for social exceptions", () => {
  const speaker = { x: 0, z: 0 };
  // nobody around -> no invite/greeting
  assert.equal(bubbleAudience(speaker, [{ x: 20, z: 0 }], { x: 20, z: 0 }, "walk"), false);
  // walk player around the gaming agent -> audience
  assert.equal(bubbleAudience(speaker, [], { x: 2, z: 0 }, "walk"), true);
  // top view player is not embodied -> not an audience by itself
  assert.equal(bubbleAudience(speaker, [], { x: 2, z: 0 }, "top"), false);
  // agents merely near each other do NOT keep activity bubbles firing
  assert.equal(bubbleAudience(speaker, [{ x: 1, z: 1 }], null, "top"), false);
  assert.equal(bubbleAudience(speaker, [{ x: 1, z: 1 }], null, "walk"), false);
  // gaming invite / reception welcome explicitly allow agent audience
  assert.equal(bubbleAudience(speaker, [{ x: 1, z: 1 }], null, "top", null,
    { allowAgents: true }), true);
  // the speaker alone never counts as their own audience
  assert.equal(bubbleAudience(speaker, [speaker], null, "walk"), false);
});

test("bubbles: idle load zero — spawn proximity, coordinating, welcome, sprites", async () => {
  // first sample near someone never fires; only outside -> inside does
  assert.equal(edgeEntered(undefined, true), false);
  assert.equal(edgeEntered(true, true), false);
  assert.equal(edgeEntered(false, true), true);
  assert.equal(edgeEntered(false, false), false);
  // assistant proximity line carries no coordinating claim (talk only)
  const asst = speechLines({ id: "assistant", agentName: "Ava" }, "desk");
  assert.doesNotMatch(asst[0].text, /coordinating/i);
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  // no legacy greeting sprite, no ambient coordinating/welcome top bubbles
  assert.doesNotMatch(engine, /greetBubble = new THREE\.Sprite/);
  assert.doesNotMatch(engine, /bubble:'Coordinating agents'/);
  assert.doesNotMatch(engine, /bubble: 'Welcome!'/);
  // top/activity/arrival/task bubbles all route through the gate
  assert.match(engine, /function topEventBubble/);
  assert.match(engine, /topEventBubble\(newAn, 'arrival', 6\)/);
  assert.match(engine, /topEventBubble\(an, 'activity-change', 6\)/);
  assert.doesNotMatch(engine, /eventBubbleUntil =\s*\n?\s*performance\.now\(\) \/ 1000 \+ 6/);
  // welcome is reception-entry only, never tour start
  assert.doesNotMatch(engine, /tour opens with her greeting/);
  assert.match(engine, /edgeEntered\(receptionState\.playerWasNear, playerNear\)/);
  // permission bubble hidden while walking, expiry + cooldown at desk
  assert.match(engine, /permBubbleCooldownUntil/);
  assert.doesNotMatch(engine, /an\.permBubble\.visible = true;\n    an\.permBubble\.material\.opacity = 1;\n    var path/);
});

test("bubbles: owner label/speech offset smaller faded, paintings clear top/walk/CCTV", async () => {
  assert.deepEqual(ownerBubbleIssues(), []);
  const paint = OWNER_BUBBLE_LAYOUT.paintingRect;
  assert.deepEqual(paint, { minX: 15.33, maxX: 19.67, minY: 1.05, maxY: 3.18 });
  for (const kind of ["label", "speech", "permission", "top"]) {
    for (const blend of [0, 0.5, 1]) {
      const rect = ownerBubbleRect(kind, blend);
      const layout = ownerBubbleLayout(kind, blend);
      assert.ok(rect.maxX <= paint.minX - OWNER_BUBBLE_LAYOUT.clearanceM + 1e-9,
        `${kind}@${blend} right edge ${rect.maxX} covers paintings`);
      assert.ok(rect.minX >= 13, `${kind}@${blend} inside cabin`);
      assert.ok(layout.opacity < 1, `${kind}@${blend} translucent`);
    }
  }
  // smaller than the centred sprites that blocked the gallery
  assert.ok(OWNER_BUBBLE_LAYOUT.label.walk.w < 2.07);
  assert.ok(OWNER_BUBBLE_LAYOUT.speech.walk.w < 2.91);
  assert.ok(OWNER_BUBBLE_LAYOUT.speech.top.w < 6.38);
  assert.ok(OWNER_BUBBLE_LAYOUT.permission.walk.w < 6.27);
  // event-only, shorter owner windows, smooth fade, CCTV hidden
  assert.ok(OWNER_BUBBLE_LAYOUT.proximityShowSec < BUBBLE_RULES.showSec);
  assert.ok(OWNER_BUBBLE_LAYOUT.talkShowSec < BUBBLE_RULES.showSec);
  assert.equal(OWNER_BUBBLE_LAYOUT.cctvVisible, false);
  assert.equal(bubbleFadeOpacity(10, 13.2, 9.9, 0.94), 0);
  assert.ok(bubbleFadeOpacity(10, 13.2, 10.09, 0.94) < 0.94);
  assert.equal(bubbleFadeOpacity(10, 13.2, 11, 0.94), 0.94);
  assert.ok(bubbleFadeOpacity(10, 13.2, 13.0, 0.94) < 0.94);
  assert.equal(bubbleFadeOpacity(10, 13.2, 13.2, 0.94), 0);
  // owner greeting uses the short name, not name + title
  const ownerLine = speechLines({ id: "owner", agentName: "Alex",
    project: "Alex · Managing Director" }, "desk")[0].text;
  assert.match(ownerLine, /I'm Alex\./);
  assert.doesNotMatch(ownerLine, /Managing Director/);
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  for (const marker of ["OWNER_BUBBLE_LAYOUT.proximityShowSec",
      "OWNER_BUBBLE_LAYOUT.talkShowSec", "layoutOwnerBubbles(an)",
      "layoutPermissionBubble(an)", "bubbleFadeOpacity(an.lifeBubble.startedAt",
      "bubbleFadeOpacity(\n            an.permBubbleStartedAt",
      "ownerBubbleIssues()", "agentName:OWNER.name"])
    assert.ok(engine.includes(marker), `owner bubble wiring missing ${marker}`);
  // CCTV feed hides every label/bubble sprite, owner included
  assert.match(engine,
    /\[an\.label, an\.bubble, an\.permBubble, an\.greetBubble, an\.speechBubble\]/);
});

test("scaling full: overflow agents seated in annex/floor rooms, all modes", async () => {
  const { planOffice, routeToMainHall, routeFromMainHall, routeBetweenRooms,
    stairRoute, scalingAuditIssues } = await import("../src/scaling.js");
  const { liveOfficeConfig, configToOfficeConfig } = await import("../src/office-config.js");
  const { allocateWorkflow } = await import("../src/workflow.js");
  // live: 12 projects -> 12 rooms, overflow in annex (campus default)
  const agents = {};
  for (let p = 0; p < 12; p++)
    agents[`a${p}`] = { id: `a${p}`, name: `A${p}`, project: `proj-${p}`,
      status: "working", task: "work" };
  const live = liveOfficeConfig({ agents, feed: [] });
  assert.equal(live.agents.length, 12);
  assert.deepEqual(live.agents.map(a => a.roomSlot), [...Array(12).keys()]);
  assert.equal(live.scaling.tier, "campus");
  assert.equal(live.scaling.placements[11].buildingId, "annex-1");
  assert.equal(allocateWorkflow(agents).rooms.length, 12);
  // config: 12 agents, floor strategy -> upper-floor placements with y
  const cfg = configToOfficeConfig({ company: "X", scaling: { strategy: "floor" },
    agents: Array.from({ length: 12 }, (_, i) =>
      ({ id: `c${i}`, name: `C${i}`, role: "dev", task: "t" })) }, null);
  assert.equal(cfg.agents.length, 12);
  assert.equal(cfg.scaling.placements[6].floor, 2);
  assert.equal(cfg.scaling.placements[6].y, 3.6);
  // placements never overlap (either strategy, up to cap)
  for (const strategy of ["campus", "floor"])
    for (const n of [6, 8, 12, 18, 24])
      assert.deepEqual(scalingAuditIssues(planOffice({ roomsNeeded: n, strategy })), [],
        `${strategy} ${n}`);
  // annex route: room corridor -> annex lobby -> courtyard path -> main hall
  const campus = planOffice({ roomsNeeded: 12 });
  const annexRoom = campus.placements[11];
  const route = routeToMainHall(campus, annexRoom);
  assert.ok(route.some(p => p.z === 13.8), "courtyard path leg");
  assert.ok(route.some(p => p.x === -25.5), "main entrance leg");
  assert.deepEqual(route.at(-1), { x: -14, z: 0, y: 0 });
  assert.deepEqual(routeFromMainHall(campus, annexRoom).at(-1), annexRoom.corridor);
  const cross = routeBetweenRooms(campus, campus.placements[0], annexRoom);
  assert.ok(cross.some(p => p.z === 13.8), "main<->annex route uses path");
  // floor route: stairs down flight by flight, y monotonic on flight
  const floor = planOffice({ roomsNeeded: 18, strategy: "floor" });
  const top = floor.placements[17];
  assert.equal(top.floor, 3);
  const down = routeToMainHall(floor, top);
  assert.equal(down.at(-1).y, 0);
  const flight = stairRoute(2);
  for (let i = 1; i < flight.length; i++)
    assert.ok(flight[i].y >= flight[i - 1].y, "stair y rises");
  assert.equal(flight.at(-1).y, 3.6);
  // director tour stops carry building/floor placement
  const stops = tourStops(
    campus.placements.map((p, i) => ({ id: `s${i}`, project: `p${i}`, roomSlot: i, deskIndex: 0 })),
    campus.placements);
  assert.equal(stops.length, 12);
  assert.ok(stops.some(s => s.buildingId === "annex-1"));
  // CCTV frame is floor-height aware (packed room on upper floor)
  const frame = cctvFrame("project", { cx: -18, side: -1, y: 3.6 });
  assert.equal(frame.pos.y, 6.45); assert.equal(frame.look.y, 4.45);
  // engine: full builders, animated doors, y movement, dynamic growth
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  for (const m of ["buildAnnexBuilding", "buildUpperFloor", "ensurePlacement",
    "routeBetweenRooms", "emptyRoomSlots", "EAST_SHIFT", "player.y",
    "annex-entrance-l", "Stairs \\u2191 Floor"])
    assert.ok(engine.includes(m), m);
  assert.doesNotMatch(engine, /secondFloor|floor2Group|campusAnnexes/);
});

test("floor switch cycles 1 -> 2 -> 1, no both-floors option", async () => {
  const { floorViewStates, nextFloorView, floorViewLabel, floorVisible } =
    await import("../src/scaling.js");
  assert.deepEqual(floorViewStates(2), [1, 2]);
  assert.deepEqual(floorViewStates(3), [1, 2, 3]);
  assert.equal(nextFloorView(1, 2), 2);
  assert.equal(nextFloorView(2, 2), 1);
  assert.equal(nextFloorView(3, 3), 1);
  assert.equal(nextFloorView("both", 2), 1); // legacy state -> Floor 1
  assert.equal(floorViewLabel(1, 2), "Floor 1");
  assert.equal(floorViewLabel(2, 2), "Floor 2");
  assert.equal(floorViewLabel("both", 2), "Floor 1");
  // building layers: selected + packed below visible, above hidden
  assert.equal(floorVisible(1, 2), false);
  assert.equal(floorVisible(2, 1), true);
  assert.equal(floorVisible(2, 2), true);
  assert.equal(floorVisible(2, 3), false);
  const { readFileSync } = await import("node:fs");
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(main, /nextFloorView\(state, maxFloor\)/);
  assert.match(main, /aria-pressed/);
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.match(engine, /pl\.floor === state/);
  assert.match(engine, /one-finger drag PANS the map/);
  assert.match(engine, /clampTopTarget/);
});

test("city layout after annex shift: roads/plots/path/parking no overlap, pan reaches annex", async () => {
  const { planOffice, cityPlanFor, cityAuditIssues } = await import("../src/scaling.js");
  for (const strategy of ["campus", "floor"])
    for (const n of [6, 12, 18, 24]) {
      const plan = planOffice({ roomsNeeded: n, strategy });
      assert.deepEqual(cityAuditIssues(plan), [], `${strategy} ${n}`);
      const city = cityPlanFor(plan);
      assert.ok(city.panBounds.maxX >= city.campusMaxX + 10);
      assert.ok(city.fitBounds.maxX >= city.campusMaxX);
      // east road sits beyond the last building with footpath between
      assert.ok(city.eastRoadX - 1.2 >= city.campusMaxX);
    }
  const campus = cityPlanFor(planOffice({ roomsNeeded: 12 }));
  assert.ok(campus.extraTowers.length >= 2, "neighbours across annex street");
  assert.ok(campus.roads.find(r => r.n === "south").x2 > campus.eastRoadX);
});

test("packed floor view: top-open selected floor, covered packed floors below, no flicker blocks", async () => {
  const { planOffice, floorLayerPlan, renderStabilityIssues, RENDER_STABILITY,
    cityPlanFor, cityAuditIssues } = await import("../src/scaling.js");
  // Floor 2: top open, floor 1 covered with packed full-height walls
  assert.deepEqual(floorLayerPlan(2, 2), [
    { floor: 1, visible: true, topOpen: false, covered: true, packedWalls: true, wallScale: "full" },
    { floor: 2, visible: true, topOpen: true, covered: false, packedWalls: false, wallScale: "top" },
  ]);
  // Floor 1: open, upper hidden. Floor 3: only floor 3 open, 1-2 packed.
  assert.equal(floorLayerPlan(1, 2)[0].topOpen, true);
  assert.equal(floorLayerPlan(1, 2)[1].visible, false);
  const top = floorLayerPlan(3, 3);
  assert.deepEqual(top.map(l => l.topOpen), [false, false, true]);
  assert.deepEqual(top.map(l => l.packedWalls), [true, true, false]);
  assert.ok(top.every(l => l.visible));
  // z-separation + stability caps, both strategies, all tiers
  for (const strategy of ["campus", "floor"])
    for (const n of [6, 12, 18, 24]) {
      const plan = planOffice({ roomsNeeded: n, strategy });
      assert.deepEqual(renderStabilityIssues(plan), [], `${strategy} ${n}`);
      assert.deepEqual(cityAuditIssues(plan), [], `${strategy} ${n}`);
      assert.deepEqual(cityPlanFor(plan).unfinishedBlocks, []);
    }
  assert.ok(RENDER_STABILITY.maxPixelRatio <= 2);
  assert.ok(RENDER_STABILITY.minSurfaceGapM >= 0.03);
  assert.equal(RENDER_STABILITY.unfinishedBlocks, 0);
  // engine wiring: neighbours never top-scaled, no silhouette blocks,
  // floor-aware collector, packed slab, glass depthWrite, DPR cap
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.match(engine, /userData\.neighbour = true/);
  assert.match(engine, /o\.userData\.topKeep \|\| o\.userData\.neighbour/);
  assert.doesNotMatch(engine, /distant city silhouette|silhouette ring \+ soft/);
  assert.doesNotMatch(engine, /opacity: 0\.55 \}\),\s*\n?\s*CITY_PLAN\.campusMaxX/);
  assert.match(engine, /floorLayerPlan\(floorView/);
  assert.match(engine, /packed roof cover over the meeting wing/);
  assert.match(engine, /RENDER_STABILITY\.fixedPixelRatio/);
  assert.match(engine, /webglcontextlost/);
  assert.doesNotMatch(engine, /devicePixelRatio \|\| 1, 3\)/);
  // every transparent glass material must not write depth (sorting flicker)
  for (const m of engine.matchAll(/transparent: true, opacity: 0\.(?:28|32|45|55)[^}]*\}/g))
    assert.match(m[0], /depthWrite: false/, m[0]);
});

test("walk player climbs staircase to floor 2/3 and back down", async () => {
  const { STAIRWELL, stairCentreLane, stairGroundY } =
    await import("../src/scaling.js");
  const { readFileSync } = await import("node:fs");
  // free centre lane must fit the player with room to steer
  const lane = stairCentreLane();
  assert.ok(lane.width > 0.6, `stair centre lane ${lane.width}m`);
  assert.ok(lane.min < STAIRWELL.centerZ && STAIRWELL.centerZ < lane.max);
  // ramp: monotonic up, flat landing, null outside, stacked flight
  let prev = -1;
  for (let x = 11.7; x <= 18.8; x += 0.1) {
    const y = stairGroundY(x, STAIRWELL.centerZ, prev < 0 ? 0 : prev, 3);
    assert.ok(y >= prev, `y monotonic at x=${x.toFixed(1)}`);
    prev = y;
  }
  assert.equal(prev, 3.6);
  assert.equal(stairGroundY(18.5, STAIRWELL.centerZ, 3.6, 3), 3.6); // landing flat
  assert.equal(stairGroundY(14.7, 0, 0, 3), null);                  // corridor
  assert.equal(stairGroundY(12.1, STAIRWELL.centerZ, 3.6, 3), 3.6); // flight 2 entry
  assert.equal(stairGroundY(17.62, STAIRWELL.centerZ, 5.4, 3), 7.2); // mid-flight 2
  // Simulate axis-separated walk movement (joystick/WASD path) against
  // the real collider layout: corridor walls, thin south rail, guard.
  const R = STAIRWELL.playerRadiusM, H = 3.6;
  const colliders = [];
  for (const y of [0, H, 2 * H]) { // north corridor wall, door gap at 17.5
    colliders.push({ minX: -14, maxX: 16.65, minZ: -2.09, maxZ: -1.91, y });
    colliders.push({ minX: 18.35, maxX: 22, minZ: -2.09, maxZ: -1.91, y });
    colliders.push({ minX: 12.91, maxX: 13.09, minZ: -12, maxZ: -2, y }); // partition
  }
  for (const baseY of [0, H]) {
    colliders.push({ minX: 12.1, maxX: 17.1, minZ: -0.52, maxZ: -0.44, y: baseY }); // rail
    colliders.push({ minX: 13.1, maxX: 16.9, minZ: -0.49, maxZ: -0.41, y: baseY + H }); // guard
  }
  const player = { x: 11.0, z: 0, y: 0 };
  const ground = (x, z) => stairGroundY(x, z, player.y, 3) ??
    Math.round(player.y / H) * H;
  const collides = (x, z, y) => colliders.some(c =>
    Math.abs(c.y - y) <= 1.8 && x > c.minX - R && x < c.maxX + R &&
    z > c.minZ - R && z < c.maxZ + R);
  const move = (dx, dz) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.05));
    for (let i = 0; i < steps; i++) {
      const sx = dx / steps, sz = dz / steps;
      if (!collides(player.x + sx, player.z, ground(player.x + sx, player.z))) player.x += sx;
      if (!collides(player.x, player.z + sz, ground(player.x, player.z + sz))) player.z += sz;
      player.y = ground(player.x, player.z);
    }
  };
  const go = (tx, tz) => { move(tx - player.x, 0); move(0, tz - player.z); };
  // floor 1 corridor -> enter flight west end -> climb east -> landing
  go(11.7, STAIRWELL.centerZ); go(17.9, STAIRWELL.centerZ);
  assert.ok(player.x > 17.6 && player.y === H, `reached floor2 landing ${JSON.stringify(player)}`);
  go(17.9, 0); go(0, 0); // exit landing, walk floor-2 corridor/rooms side
  assert.equal(player.y, H); assert.ok(player.x < 0.1);
  // climb flight 2 via its west entry -> floor 3
  go(11.7, 0); go(11.7, STAIRWELL.centerZ); go(17.9, STAIRWELL.centerZ);
  assert.equal(player.y, 2 * H, `reached floor3 ${JSON.stringify(player)}`);
  // back down flight 2, east along floor 2, down flight 1
  go(11.7, STAIRWELL.centerZ); go(11.7, 0);
  assert.equal(player.y, H);
  go(17.9, 0); go(17.9, STAIRWELL.centerZ); go(11.0, STAIRWELL.centerZ); go(11.0, 0);
  assert.equal(player.y, 0, `back on floor1 ${JSON.stringify(player)}`);
  // engine wiring: ground-aware collision, thin colliders, wide flight
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.match(engine, /stairGroundY\(x, z, player\.y/);
  assert.match(engine, /addCollider\(14\.6, STAIRWELL\.southRailZ, 5\.0, 0\.08, baseY\)/);
  assert.doesNotMatch(engine, /addCollider\(15\.1, -0\.95, 6\.6, 0\.25/);
});

test("flicker deep audit: coplanar layers, monotonic quality, shadow/depth", async () => {
  const { nearCoplanarPairs, flickerAuditIssues, RENDER_STABILITY, SURFACE_LAYERS } =
    await import("../src/scaling.js");
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  // every near-coplanar overlapping pair resolved by polygonOffset
  const pairs = nearCoplanarPairs();
  assert.ok(pairs.length >= 15, `audit lists pairs: ${pairs.length}`);
  assert.ok(pairs.every(p => p.resolvedByOffset), JSON.stringify(pairs));
  assert.deepEqual(flickerAuditIssues(), []);
  // known exact-coplanar offenders are in the catalogue
  for (const n of ["roadH", "roadV", "footpathH", "footpathV", "wingFloor", "wingSlab"])
    assert.ok(SURFACE_LAYERS.some(l => l.n === n), n);
  // adaptive quality never steps back up; ratio stable across modes
  assert.equal(RENDER_STABILITY.adaptiveStepUp, false);
  assert.equal(RENDER_STABILITY.walkPixelRatio, RENDER_STABILITY.maxPixelRatio);
  assert.doesNotMatch(engine, /currentRatio \+ 0\.25/);
  assert.doesNotMatch(engine, /step back up on recovery/);
  // shadow: tight frustum, 1024, tuned bias, every 2nd frame
  assert.equal(RENDER_STABILITY.shadowMapPx, 1024);
  assert.ok(RENDER_STABILITY.shadowNormalBias >= 0.04);
  assert.match(engine, /shadowMap\.autoUpdate = false/);
  assert.match(engine, /shadowMap\.needsUpdate = true/);
  assert.doesNotMatch(engine, /shadow\.camera\.right = 190/);
  // camera depth range sane both modes
  assert.ok(RENDER_STABILITY.walkFarM / RENDER_STABILITY.walkNearM <= 2000);
  assert.doesNotMatch(engine, /camera\.far = 420/);
  // resize guard + debounce; transparent order; dynamic textures
  assert.match(engine, /lastResizeW/);
  assert.match(engine, /applyTransparentOrder\(\)/);
  assert.match(engine, /generateMipmaps = false/);
  assert.match(engine, /LinearMipmapLinearFilter/);
  // wing floor/ceiling no longer overlap main floor/ceiling
  assert.match(engine, /wingFloor = plane\(scene, 5\.6, 4\.6,[^;]*25\.0, 0\.02/);
  assert.doesNotMatch(engine, /24\.7, 0\.021/);
  // offset materials actually used for city layers
  for (const f of ["offsetMat(0xb9b2a2, 2)", "offsetMat(0xb9b2a2, 1)",
                   "offsetMat(0xf3f4f6, -4)", "offsetMat(0xd8cfc0, -1)"])
    assert.ok(engine.includes(f), f);
});

test("annex proper doors, floor-aware talk, second-floor windows", async () => {
  const { sameFloorProximity, bubbleAudience } =
    await import("../src/office-life.js");
  const { planOffice } = await import("../src/scaling.js");
  // same x/z one floor up: NO talk/greet/bubble through the slab
  const ground = { x: -19.75, z: 2.6, y: 0 };       // reception desk
  const upstairs = { x: -19.75, z: 2.6, y: 3.6 };   // same spot, floor 2
  assert.equal(sameFloorProximity(upstairs, ground, 4.6), false);
  assert.equal(sameFloorProximity(ground, ground, 4.6), true);
  assert.equal(sameFloorProximity({ ...ground, y: 1.8 }, ground, 4.6), false,
    "mid-staircase is neither floor");
  assert.equal(bubbleAudience(ground, [], upstairs, "walk"), false);
  assert.equal(bubbleAudience(ground, [upstairs], null, "walk", null,
    { allowAgents: true }), false);
  assert.equal(bubbleAudience(ground, [], { x: -18, z: 2.6, y: 0 }, "walk"), true);
  // annex plan counts entrance pair + lobby pair + room doors
  const campus = planOffice({ roomsNeeded: 12 });
  const annex = campus.buildings.find(b => b.kind === "annex");
  assert.equal(annex.doors, annex.rooms + 4);
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  // annex: lobby-corridor double door, framed entrance, proper room doors
  for (const m of ["annex-lobby-a", "annex-lobby-b", "annex-entrance-l",
    "annex-entrance-r", "annex-room-"])
    assert.ok(engine.includes(m), m);
  assert.match(engine, /function roomDoor[\s\S]{0,600}animatedDoor\(label, pl\.cx \+ 0\.5/);
  assert.doesNotMatch(engine, /animatedDoor\(label, pl\.cx \+ 0\.85/);
  // every proximity path is floor-aware (talk, greet, reception, speech, doors)
  assert.ok((engine.match(/sameFloorProximity/g) || []).length >= 8);
  assert.doesNotMatch(engine, /Math\.hypot\(player\.x - wp\.x, player\.z - wp\.z\)/);
  assert.doesNotMatch(engine, /Math\.hypot\(player\.x - RECEPTIONIST/);
  // second-floor windows: every upper slot, framed both faces, no
  // undefined-y topWindow crash, glass depthWrite off via scaleGlassM
  assert.match(engine, /\[-18, -9\.5, -0\.5, 8\.5, 17\.5\]\.forEach/);
  assert.doesNotMatch(engine, /topWindow = Math\.round\(y \//);
  // main-floor glass scales once with its window group (topKeep);
  // topWindow double-scaled it and left an empty strip above windows
  assert.match(engine, /glass\.userData\.topKeep = true; glass\.renderOrder = 4/);
  assert.doesNotMatch(engine, /glass\.userData\.topWindow = 1/);
  assert.match(engine, /0\.34, mat\(TRIM/); // frame spans wall thickness
  // no both-floors state anywhere in the switch path
  const scaling = readFileSync(new URL("../src/scaling.js", import.meta.url), "utf8");
  assert.doesNotMatch(scaling, /"both"\]/);
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.doesNotMatch(main, /state === "both"/);
});

test("second-finger sprint: hold boosts, release normal, no look/pinch", async () => {
  const { WALK_SPEED, walkSpeedMps, createSecondFingerSprint } =
    await import("../src/office-life.js");
  assert.equal(walkSpeedMps(false), 3.1);
  assert.equal(walkSpeedMps(true), 5.2);
  assert.ok(WALK_SPEED.sprintMps > WALK_SPEED.normalMps * 1.5);
  const s = createSecondFingerSprint();
  // second finger alone (no joystick) never sprints
  assert.equal(s.sprintStart(2), false); assert.equal(s.active(), false);
  // joystick finger down, then second finger tap/hold -> sprint
  s.moveStart(1); assert.equal(s.active(), false);
  assert.equal(s.sprintStart(2), true); assert.equal(s.active(), true);
  assert.equal(s.isSprint(2), true); assert.equal(s.isSprint(1), false);
  // third finger cannot replace the sprint finger
  assert.equal(s.sprintStart(3), false); assert.equal(s.isSprint(2), true);
  s.end(3); assert.equal(s.active(), true);
  // release second finger -> normal speed, joystick keeps walking
  s.end(2); assert.equal(s.active(), false);
  // sprint again, then joystick lifts first -> sprint clears too
  assert.equal(s.sprintStart(4), true); s.end(1);
  assert.equal(s.active(), false); assert.equal(s.isSprint(4), false);
  // a look finger already down never converts: sprint needs move first
  const t = createSecondFingerSprint();
  assert.equal(t.sprintStart(9), false); t.moveStart(8);
  assert.equal(t.active(), false);
  assert.equal(t.sprintStart(10), true); t.reset();
  assert.equal(t.active(), false);
  // sprint frame cannot tunnel: dt capped 50ms -> 0.26m, substeps
  // of <=0.08m against axis-separated collision (stair rail/annex
  // door/wall all thicker than one substep with player radius)
  const frame = WALK_SPEED.sprintMps * 0.05;
  const steps = Math.max(1, Math.ceil(frame / WALK_SPEED.substepM));
  assert.ok(frame / steps <= WALK_SPEED.substepM);
  assert.ok(steps >= 4);
  // engine wiring: sprint finger inert, pinch top-only, Shift desktop
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.match(engine, /sprintTouch\.sprintStart\(e\.pointerId\)/);
  assert.match(engine, /if \(rec\.sprint \|\| rec\.inert\) return;/);
  assert.match(engine, /!rec\.sprint && !rec\.inert/);
  assert.match(engine, /viewMode === 'top' && pointerCount\(\) === 2/);
  assert.match(engine, /sprintTouch\.active\(\) \|\| !!keys\['shift'\]/);
  assert.match(engine, /walkSpeedMps\(sprinting\) \* dt/);
  assert.match(engine, /WALK_SPEED\.substepM/);
  assert.match(engine, /Hold 2nd finger or Shift to sprint/);
  const css = readFileSync(new URL("../src/engine.css", import.meta.url), "utf8");
  assert.match(css, /#joystick\.sprint/);
});

test("flicker round 3: fixed quality, fixed depth, no stacked uploads", async () => {
  const { RENDER_STABILITY, flickerAuditIssues } = await import("../src/scaling.js");
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  const r = RENDER_STABILITY;
  // NO adaptive quality at all; ratio fixed whole session, set once
  assert.equal(r.adaptiveQuality, false);
  assert.equal(r.fixedPixelRatio, r.maxPixelRatio);
  assert.equal(r.minPixelRatio, r.fixedPixelRatio);
  assert.equal((engine.match(/setPixelRatio/g) || []).length, 1,
    "setPixelRatio exactly once (init)");
  assert.doesNotMatch(engine, /slowWindows|lastRatioStep|frameAccum/);
  // fixed camera depth per mode; near/far never derived from zoom dist
  assert.ok(r.topFarM / r.topNearM <= 2000);
  assert.doesNotMatch(engine, /topCam\.dist \+ 220|topCam\.dist \* 0\.05/);
  assert.match(engine, /camera\.near = RENDER_STABILITY\.topNearM/);
  // fog finishes inside walk far plane; log depth rejected
  assert.ok(r.fogFarM <= r.walkFarM);
  assert.equal(r.logarithmicDepthBuffer, false);
  assert.match(engine, /logarithmicDepthBuffer: RENDER_STABILITY\.logarithmicDepthBuffer/);
  assert.match(engine, /alpha: false, stencil: false/);
  assert.match(engine, /WEBGL_lose_context/);
  // CCTV readback: slower, smaller, gated in walk, never stacked
  assert.ok(r.cctvTileSec >= 2 && r.cctvTileWalkSec >= 4);
  assert.ok(r.cctvTargetW <= 256 && r.cctvTargetH <= 160);
  assert.match(engine, /cctvWanted/);
  assert.match(engine, /!didCctvWork && !degraded && gameTimer/);
  assert.match(engine, /!didCctvWork && !degraded && !isSoftwareGL && screenTimer/);
  // dynamic texture uploads shrunk
  assert.match(engine, /bigScreenCanvas\.width = 1024/);
  assert.match(engine, /gameCanvas\.width = 768/);
  assert.match(engine, /scrCanvas\.width = Math\.round\(512 \* scrScale\)/);
  // shadow sampling cheaper; merged buckets frustum-culled
  assert.equal(r.shadowType, "PCF");
  assert.match(engine, /THREE\.PCFShadowMap/);
  assert.doesNotMatch(engine, /PCFSoftShadowMap/);
  assert.doesNotMatch(engine, /mesh\.frustumCulled = false/);
  assert.deepEqual(flickerAuditIssues(), []);
});

test("crash/memory: budget, merge actually runs, staged opening", async () => {
  const { RENDER_STABILITY, MEMORY_BUDGET, memoryBudgetIssues,
    memoryEstimate, canvasTexScale, textureLoadScale } =
    await import("../src/scaling.js");
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.deepEqual(memoryBudgetIssues(), []);
  assert.ok(RENDER_STABILITY.fixedPixelRatio <= 1.5);
  assert.ok(RENDER_STABILITY.shadowMapPx <= 1024);
  assert.ok(RENDER_STABILITY.shadowUpdateEveryFrames >= 2);
  // no canvas texture may exceed the pixel cap (bookshelf was 1024x2048)
  for (const [w, h] of [[512, 1024], [1024, 560], [1100, 520], [900, 620]])
    assert.ok(w * canvasTexScale(w, h) * h * canvasTexScale(w, h) <=
      MEMORY_BUDGET.maxCanvasTexPixels + 1, `${w}x${h}`);
  // bigger offices shrink textures automatically
  assert.equal(textureLoadScale(6, 6), 1);
  assert.ok(textureLoadScale(24, 72) <= 0.5);
  const def = memoryEstimate({ rooms: 6, agents: 6 });
  const max = memoryEstimate({ rooms: 24, agents: 72 });
  assert.ok(def.staticMB < 64, `default static ${def.staticMB}`);
  assert.ok(max.totalMB < 128, `max total ${max.totalMB}`);
  // merge eligibility: emissive-BLACK plain materials must merge
  // (Lambert defaults emissiveIntensity=1; old test rejected all)
  assert.match(engine, /emissive\.getHex\(\) !== 0/);
  assert.doesNotMatch(engine, /!\(o\.material\.emissiveIntensity > 0\.05\)/);
  assert.match(engine, /mergeCellM/);
  assert.match(engine, /visRoots\[o\.uuid\]/);
  assert.match(engine, /geos\.forEach\(function \(g\) \{ g\.dispose\(\); \}\)/);
  // shared identical textures built once
  assert.match(engine, /sharedTex\('laptop-kb'/);
  assert.match(engine, /sharedTex\('books'/);
  assert.match(engine, /sharedTex\('monitor\|'/);
  // staged opening: far city/cars reveal over frames, shadow and
  // CCTV deferred past the opening spike
  assert.match(engine, /startupReveal/);
  assert.match(engine, /updateStartupReveal\(frameCount\)/);
  assert.match(engine, /frameCount >= 24/);
  assert.match(engine, /camTileTimer = -6/);
  // crash guard: degraded mode sheds shadow/CCTV/uploads, context
  // restore reload cannot loop
  assert.match(engine, /degraded = true/);
  assert.match(engine, /camRT\.dispose\(\)/);
  assert.match(engine, /clan3d-ctx-reload/);
  assert.match(engine, /memoryState: function/);
});

test("floor-2 stair-side room doors + staircase annex window", async () => {
  const { planOffice, STAIR_SIDE_ROOMS, STAIRCASE_WINDOW, STAIRWELL } =
    await import("../src/scaling.js");
  // both rooms nearest the landing: east pair, north + south
  assert.deepEqual(STAIR_SIDE_ROOMS,
    [{ side: -1, cx: 17.5 }, { side: 1, cx: 17.5 }]);
  for (const s of STAIR_SIDE_ROOMS)
    assert.ok(Math.abs(s.cx - STAIRWELL.topX) < 0.2,
      "stair-side room beside the landing");
  // window in the east staircase/landing wall, facing the annex
  assert.equal(STAIRCASE_WINDOW.wallX, 22);
  assert.equal(STAIRCASE_WINDOW.centerZ, 0);
  assert.equal(STAIRCASE_WINDOW.direction, "east-annex");
  assert.ok(STAIRCASE_WINDOW.widthM >= 1.2);
  assert.equal(STAIRCASE_WINDOW.sillM, 1.1);
  assert.equal(STAIRCASE_WINDOW.headerM, 2.8);
  // clear of the east room windows (cz +/-7) and inside corridor
  assert.ok(Math.abs(STAIRCASE_WINDOW.centerZ) +
    STAIRCASE_WINDOW.widthM / 2 < 2, "window inside corridor wall");
  // plan counts: stair pair doors even when unoccupied, no double
  // count when occupied, one staircase window per upper floor
  const f8 = planOffice({ roomsNeeded: 8, strategy: "floor" });
  assert.equal(f8.floors, 2);
  assert.equal(f8.buildings[0].doors, 15 + 2 + 2);
  assert.equal(f8.buildings[0].windows, 24 + 2 * 2 + 1);
  const f16 = planOffice({ roomsNeeded: 16, strategy: "floor" });
  assert.equal(f16.buildings[0].doors, 15 + 10); // stair pair occupied
  const f24 = planOffice({ roomsNeeded: 24, strategy: "floor" });
  assert.equal(f24.floors, 3);
  assert.equal(f24.buildings[0].doors, 15 + 18 + 2); // floor-3 pair unoccupied
  assert.equal(f24.buildings[0].windows, 24 + 18 * 2 + 2);
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  // engine: door gaps + animated proper doors for unoccupied pair
  assert.match(engine, /STAIR_SIDE_ROOMS\.filter\(function \(s\) \{ return s\.side === side; \}\)/);
  assert.match(engine, /centers\.push\(s\.cx\)/);
  assert.match(engine, /'floor' \+ floor \+ '-stair-room-'/);
  assert.match(engine, /roomDoor\(\{ cx: s\.cx, side: s\.side, y: Y \}/);
  // engine: staircase window through the real see-through wall
  // builder (packed frame, glass depthWrite off, floor-tagged)
  assert.match(engine, /windowWallZ\(g, -12, 12, STAIRCASE_WINDOW\.wallX, Y,/);
  assert.match(engine, /\{ cz: STAIRCASE_WINDOW\.centerZ, w: STAIRCASE_WINDOW\.widthM \}/);
});

test("staircase cam height: walk eye follows steps, CCTV frames flight", async () => {
  const { STAIRWELL, stairEyeY, staircaseCctvFrame, WALK_EYE_HEIGHT_M, planOffice } =
    await import("../src/scaling.js");
  const H = 3.6;
  // eye rises monotonically with the flight, flat on landing/floors,
  // never stuck at the middle height
  let prev = -1, eye = 0;
  for (let x = 11.7; x <= 18.8; x += 0.1) {
    eye = stairEyeY(x, STAIRWELL.centerZ, prev < 0 ? 0 : prev - WALK_EYE_HEIGHT_M, 3);
    assert.ok(eye >= prev, `eye monotonic at x=${x.toFixed(1)}`);
    prev = eye;
  }
  assert.equal(prev, H + WALK_EYE_HEIGHT_M); // landing eye
  const mid = stairEyeY(14.86, STAIRWELL.centerZ, H / 2, 3);
  assert.ok(Math.abs(mid - (H / 2 + WALK_EYE_HEIGHT_M)) < 0.05, "mid-flight eye at mid height only there");
  assert.equal(stairEyeY(0, 0, 0, 3), WALK_EYE_HEIGHT_M);       // floor 1
  assert.equal(stairEyeY(0, 0, H, 3), H + WALK_EYE_HEIGHT_M);   // floor 2
  // descending: eye falls monotonically back down
  prev = Infinity;
  for (let x = 18.8; x >= 11.7; x -= 0.1) {
    eye = stairEyeY(x, STAIRWELL.centerZ,
      prev === Infinity ? H : prev - WALK_EYE_HEIGHT_M, 3);
    assert.ok(eye <= prev, `eye descending at x=${x.toFixed(1)}`);
    prev = eye;
  }
  assert.equal(prev, WALK_EYE_HEIGHT_M);
  // staircase CCTV: above landing at upper ceiling height, entry /
  // mid / landing all inside the vertical FOV and far plane
  for (const floor of [2, 3]) {
    const f = staircaseCctvFrame(floor);
    const Y = (floor - 1) * H;
    assert.equal(f.pos.y, Y + 2.85);
    assert.ok(f.pos.x > STAIRWELL.landingMaxX, "cam past landing, looking down flight");
    const axis = Math.atan2(f.pos.y - f.look.y,
      Math.hypot(f.pos.x - f.look.x, f.pos.z - f.look.z));
    for (const [name, pt] of Object.entries(f.covers)) {
      const ang = Math.atan2(f.pos.y - pt.y,
        Math.hypot(f.pos.x - pt.x, f.pos.z - pt.z));
      assert.ok(Math.abs(ang - axis) < (f.fov / 2) * Math.PI / 180,
        `floor ${floor} ${name} in frame`);
      assert.ok(Math.hypot(f.pos.x - pt.x, f.pos.y - pt.y, f.pos.z - pt.z) < f.far,
        `floor ${floor} ${name} inside far plane`);
    }
    assert.equal(f.covers.landing.y, Y);
    assert.equal(f.covers.entry.y, Y - H);
  }
  // plan counts corridor + staircase cam per upper floor
  assert.equal(planOffice({ roomsNeeded: 8, strategy: "floor" }).buildings[0].cctv,
    13 + 2 + 2);
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.match(engine, /player\.y = playerGroundY\(player\.x, player\.z\);\s*\n\s*var eyeY = stairEyeY/);
  assert.match(engine, /camera\.position\.set\(player\.x, eyeY, player\.z\)/);
  assert.doesNotMatch(engine, /\(player\.y \|\| 0\) \+ 1\.62/);
  assert.match(engine, /staircaseCctvFrame\(cf\)/);
  assert.match(engine, /'CAM \\u00b7 Staircase Floor ' \+ floor/);
});

test("owner cabin: spacious lounge, massage chair, operable windows, zero overlap", async () => {
  const { OWNER_CABIN, ownerCabinIssues, createWindowToggle,
    OWNER_WINDOW_OPEN_ANGLE, WINDOW_OPENINGS, windowAlignmentIssues } =
    await import("../src/office-life.js");
  const { readFileSync } = await import("node:fs");
  // cabin keeps its fixed-core footprint; interior is zoned spacious
  assert.deepEqual(OWNER_CABIN.bounds, { minX: 13, maxX: 22, minZ: 2, maxZ: 12 });
  assert.ok(OWNER_CABIN.walkway.maxX - OWNER_CABIN.walkway.minX >= 2.8,
    "wide clear centre walkway door -> permission desk");
  assert.deepEqual(ownerCabinIssues(), []);
  assert.deepEqual(layoutAuditIssues([...SEAT_CATALOGUE, ...WAITING_SPOTS]), []);
  for (const name of ["ownerSofa", "ownerCoffeeTable", "ownerMassageChair",
      "ownerSideTable", "ownerFloorLamp", "ownerSofaSideTable",
      "ownerCoffeeCounter", "ownerGuestChairW",
      "ownerGuestChairE", "ownerShelf", "ownerTvConsole", "assistantDesk"]) {
    const f = FURNITURE_RECTS.find((r) => r.name === name);
    assert.ok(f, `${name} in audited plan`);
    assert.ok(f.minX >= 13 && f.maxX <= 22 && f.minZ >= 2 && f.maxZ <= 12,
      `${name} inside cabin`);
  }
  // coffee table in front of sofa, massage chair facing big screen
  const get = (n) => FURNITURE_RECTS.find((r) => r.name === n);
  assert.ok(get("ownerCoffeeTable").minX - get("ownerSofa").maxX >= 0.4);
  assert.ok(get("ownerTvConsole").minX - get("ownerMassageChair").maxX >= 0.7);
  // sofa side table beside the sofa's south end, coffee machine
  // counter immediately beside that side table on the west wall;
  // clear of walkway, CCTV corner and outward window swing
  const sofaSide = get("ownerSofaSideTable");
  assert.ok(Math.abs(sofaSide.minZ - OWNER_CABIN.sofaSideTable.minZ) < 1e-9);
  assert.ok(sofaSide.minZ - get("ownerSofa").maxZ >= 0.03 &&
    sofaSide.minZ - get("ownerSofa").maxZ <= 0.2, "side table beside sofa");
  const counter = get("ownerCoffeeCounter");
  assert.ok(Math.abs(counter.minZ - OWNER_CABIN.coffeeCounter.minZ) < 1e-9 &&
    Math.abs(counter.maxZ - OWNER_CABIN.coffeeCounter.maxZ) < 1e-9);
  assert.ok(counter.minZ - sofaSide.maxZ >= 0.02 &&
    counter.minZ - sofaSide.maxZ <= 0.2, "coffee beside sofa side table");
  assert.ok(OWNER_CABIN.walkway.minX - counter.maxX >= 2.0, "walkway clear");
  assert.ok(counter.maxZ < OWNER_CABIN.windowSwingW.minZ, "window swing clear");
  assert.ok(counter.minZ > OWNER_CABIN.cctvCorner.maxZ, "CCTV corner clear");
  // bookshelf shifted a little toward the south window, still clear
  // of the corner plant and the outward window swing
  const shelf = get("ownerShelf");
  assert.ok(Math.abs(shelf.minZ - OWNER_CABIN.bookshelf.minZ) < 1e-9 &&
    Math.abs(shelf.maxZ - OWNER_CABIN.bookshelf.maxZ) < 1e-9);
  assert.ok(shelf.maxZ > 11.1, "bookshelf moved toward window");
  assert.ok(shelf.maxZ <= get("ownerLeftPlant").minZ, "clear of corner plant");
  assert.ok(shelf.maxZ < OWNER_CABIN.windowSwingE.minZ, "window swing clear");
  // exactly the two owner south windows are operable casements, still
  // matched real openings (alignment audit unchanged)
  const ops = WINDOW_OPENINGS.filter((w) => w.operable);
  assert.deepEqual(ops.map((w) => w.name), ["owner-window-w", "owner-window-e"]);
  assert.ok(ops.every((w) => w.wall === "south" && w.w === 2.0));
  assert.deepEqual(windowAlignmentIssues(), []);
  // toggle state machine: eased open/close, no snap, instant option
  const t = createWindowToggle();
  assert.equal(t.state, "closed"); assert.equal(t.angle, 0);
  assert.equal(t.toggle(), true); assert.equal(t.state, "opening");
  let prev = 0;
  for (let i = 0; i < 300; i++) { const a = t.step(0.05);
    assert.ok(a >= prev && a <= OWNER_WINDOW_OPEN_ANGLE); prev = a; }
  assert.equal(t.state, "open"); assert.equal(t.angle, OWNER_WINDOW_OPEN_ANGLE);
  assert.equal(t.toggle(), false);
  for (let i = 0; i < 300; i++) t.step(0.05);
  assert.equal(t.state, "closed"); assert.equal(t.angle, 0);
  t.toggle(); assert.equal(t.step(0.016, true), OWNER_WINDOW_OPEN_ANGLE);
  // engine wiring: casement sashes, tap pick, per-frame update, lounge
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  assert.match(engine, /o\.operable/);
  assert.match(engine, /pivot\.userData\.dynamic = true/);
  assert.match(engine, /windowHitTargets\.push\(sGlass\)/);
  assert.match(engine, /toggleOwnerWindow\(hits\[0\]\.object\.userData\.windowName\)/);
  assert.match(engine, /updateWindows\(animDt\)/);
  assert.match(engine, /sash\.pivot\.rotation\.y = sash\.sgn \* angle/);
  assert.match(engine, /massageChair\(\)/);
  assert.match(engine, /coffeeTable\(\)/);
  assert.match(engine, /coffeeMachineCounter\(\)/);
  assert.match(engine, /sofaSideTable\(\)/);
  assert.match(engine, /localCollider\(cx, 1, 4\.12, -0\.02, 0\.6, 0\.42\)/);
  assert.match(engine, /localCollider\(cx, 1, 4\.12, -1\.02, 0\.66, 1\.5\)/);
  assert.match(engine, /shelf\(g, -4\.2, -3\.32, Math\.PI \/ 2, 0xb8860b\)/);
  assert.match(engine, /sofaSideTable: OWNER_CABIN\.sofaSideTable/);
  assert.match(engine, /coffeeCounter: OWNER_CABIN\.coffeeCounter/);
  assert.match(engine, /bookshelf: OWNER_CABIN\.bookshelf/);
  assert.match(engine, /localCollider\(cx, 1, -2\.2, 1\.5, 1\.5, 0\.95\)/);
  assert.match(engine, /ownerCabinState/);
  // Wide-plank wood flooring: wide/long staggered planks, walnut
  // border, one shared capped texture, layered offsets, clear rugs
  const fl = OWNER_CABIN.flooring;
  assert.equal(fl.style, "premium-wide-plank-wood");
  assert.ok(fl.plankWidthM >= 0.35, "wide planks");
  assert.ok(fl.plankLengthM >= 2.0, "long planks, spacious run");
  assert.equal(fl.texturePlanks * fl.repeatX, fl.planksAcross);
  assert.ok(Math.abs(fl.planksAcross * fl.plankWidthM -
    (fl.rect.maxX - fl.rect.minX)) <= 0.01, "planks fill cabin width");
  assert.ok(fl.texturePx * fl.texturePx <= 262144, "texture capped");
  assert.ok(fl.y > fl.baseFloorY && fl.y < fl.loungeRugTopY,
    "wood between base floor and rugs");
  assert.ok(fl.polygonOffset < -1 &&
    fl.borderPolygonOffset < fl.polygonOffset &&
    fl.pinstripePolygonOffset < fl.borderPolygonOffset, "layered offsets");
  assert.ok(fl.pinstripeInsetM > fl.borderInsetM + fl.borderWidthM,
    "pinstripe inside walnut border");
  assert.match(engine, /widePlankWoodFloor\(\)/);
  assert.match(engine, /sharedTex\('ownerWidePlankWood', fl\.texturePx, fl\.texturePx/);
  assert.match(engine, /woodTex\.repeat\.set\(fl\.repeatX, fl\.repeatZ\)/);
  assert.match(engine, /offsetMat\(0x4a2f1b, fl\.borderPolygonOffset\)/);
  assert.match(engine, /offsetMat\(0xb8860b, fl\.pinstripePolygonOffset\)/);
  assert.match(engine, /flooring: OWNER_CABIN\.flooring/);
  // Full-wall real masterpieces behind the director chair: covers
  // the solid bay between operable windows from just below ceiling down
  // exactly to the window sill, one capped local atlas, documented
  // public-domain/CC0 sources plus original cubist panel (no actual
  // Picasso), clear sign/CCTV/big screen/assistant.
  const wp = OWNER_CABIN.wallPaintings;
  assert.equal(wp.wall, "south");
  assert.equal(wp.centre.x, wp.chair.x);
  assert.ok(wp.centre.z > wp.chair.z, "paintings on wall behind chair");
  assert.equal(wp.panels.length, 5);
  const sorted = [...wp.panels].sort((a, b) => a.x - b.x);
  assert.ok(Math.abs(sorted[0].x - sorted[0].w / 2 - 15.33) < 1e-9);
  assert.ok(Math.abs(sorted[4].x + sorted[4].w / 2 - 19.67) < 1e-9);
  assert.ok(sorted[0].x - sorted[0].w / 2 > 15.3 &&
    sorted[4].x + sorted[4].w / 2 < 19.7,
    "clear of both operable window openings");
  assert.equal(wp.topY, 3.18, "frame top lowered clear of ceiling");
  assert.equal(wp.ceilingY, 3.32);
  assert.equal(wp.totalHeightM, 2.13);
  assert.ok(Math.abs(wp.pictureLight.topY -
    (wp.topY + wp.pictureLight.offsetY + wp.pictureLight.radiusM)) < 1e-9);
  assert.ok(wp.pictureLight.ceilingClearanceM >= 0.06,
    "complete frame and picture light below ceiling, not cut");
  assert.equal(wp.bottomY, wp.windowSillY);
  assert.equal(wp.windowSillY, 1.05, "window bottom edge/sill");
  for (const panel of sorted) {
    assert.ok(Math.abs(panel.y - panel.h / 2 - wp.windowSillY) < 1e-9,
      "painting bottom at window sill");
    assert.ok(Math.abs(panel.y + panel.h / 2 - wp.topY) < 1e-9,
      "complete painting top just below ceiling");
  }
  assert.deepEqual(sorted.map((panel) => panel.name),
    ["west", "mona-lisa", "centre", "east", "cubist-ascent"]);
  assert.equal(sorted[2].x, wp.chair.x);
  assert.ok(sorted.every((panel, i) => i === 2 || sorted[2].w > panel.w),
    "large focal centre painting");
  for (let i = 1; i < sorted.length; i++)
    assert.ok(Math.abs((sorted[i].x - sorted[i].w / 2) -
      (sorted[i - 1].x + sorted[i - 1].w / 2) - wp.gapM) < 1e-9,
      "even gallery panel gaps, no overlap");
  assert.deepEqual(wp.texturePx, [682, 384]);
  assert.ok(wp.texturePx[0] * wp.texturePx[1] <= 262144,
    "painting atlas capped");
  assert.equal(wp.asset, "src/director-masterpieces.js");
  assert.deepEqual(wp.artworks.map((a) => a.title), [
    "The Great Wave off Kanagawa", "Mona Lisa",
    "Wanderer above the Sea of Fog", "The Starry Night",
    "Ascent in Facets"]);
  assert.ok(wp.artworks.every((a) =>
    /public domain|CC0|original artwork/i.test(a.licence)));
  assert.ok(wp.artworks.every((a) => !/Picasso/i.test(a.artist) ||
    /not Picasso/i.test(a.licence)), "no actual Picasso artwork");
  const { readFileSync: readArt, statSync } = await import("node:fs");
  const { DIRECTOR_MASTERPIECES_DATA_URI } = await import(
    "../src/director-masterpieces.js");
  assert.ok(DIRECTOR_MASTERPIECES_DATA_URI.startsWith(
    "data:image/jpeg;base64,"));
  const atlas = Buffer.from(
    DIRECTOR_MASTERPIECES_DATA_URI.split(",")[1], "base64");
  assert.equal(atlas[0], 0xff); assert.equal(atlas[1], 0xd8);
  assert.ok(atlas.length < 200000, "atlas embedded small");
  assert.ok(statSync(new URL("../src/director-masterpieces.js",
    import.meta.url)).size < 200000, "atlas module small");
  const artworkDoc = readArt(new URL("../docs/ARTWORK.md",
    import.meta.url), "utf8");
  for (const marker of ["Wanderer above the Sea of Fog",
      "The Great Wave off Kanagawa", "Mona Lisa", "Leonardo da Vinci",
      "The Starry Night", "Ascent in Facets", "not a copy",
      "Picasso died in 1973", "life plus 70", "Picasso Administration",
      "CC0 1.0", "public-domain", "commons.wikimedia.org"])
    assert.ok(artworkDoc.includes(marker), `artwork doc missing ${marker}`);
  assert.ok(wp.canvasZ < wp.frameBackZ &&
    wp.frameBackZ < wp.accentPanelFrontZ, "no coplanar painting layers");
  assert.ok(wp.permissionsPlaque.y + wp.permissionsPlaque.h / 2 <
    wp.windowSillY - 0.08, "plaque below paintings");
  assert.match(engine, /directorWallPaintings\(\)/);
  assert.match(engine, /ownerDirectorMasterpieces/);
  assert.match(engine, /DIRECTOR_MASTERPIECES_DATA_URI/);
  assert.match(engine, /uv\.setX\(vi, panel\.u\[0\]/);
  assert.match(engine, /wp\.pictureLight\.offsetY/);
  assert.match(engine, /wp\.pictureLight\.radiusM/);
  assert.match(engine, /wallPaintings: OWNER_CABIN\.wallPaintings/);
  assert.match(engine, /Permissions \\u00b7 Approvals at this desk/);
});

test("owner cabin generic in every mode, private scene never ships", async () => {
  const { demoOfficeConfig, scanToOfficeConfig, configToOfficeConfig,
    ownerToOfficeConfig, liveOfficeConfig } =
    await import("../src/office-config.js");
  const { readFileSync, readdirSync } = await import("node:fs");
  // every mode feeds the same engine shape (owner/assistant/
  // receptionist/scaling/agents), so the cabin lounge, massage chair,
  // coffee machine, operable windows and wood flooring — built
  // once in the shared engine from config names only — appear for
  // demo, GitHub owner, GitHub repo scan, .clan3d.json and live.
  const modes = {
    demo: demoOfficeConfig(),
    config: configToOfficeConfig({ company: "Acme",
      owner: { name: "Alex", title: "Founder" },
      assistant: { name: "June" }, receptionist: { name: "Zoya" },
      agents: [{ id: "n", name: "Nova", role: "Dev", activity: "desk" }] }, null),
    live: liveOfficeConfig({ agents: {}, feed: [] }),
    owner: ownerToOfficeConfig({ profile: { login: "acme", name: "Acme",
      type: "Organization", followers: 1 }, repos: [], listedRepos: 0,
      includesPrivate: false, feed: [], roomRepos: [] }, "/clan3d"),
    scan: scanToOfficeConfig({ owner: { name: "acme" }, feed: [],
      scan: { repo: { fullName: "acme/widgets", name: "widgets",
          stars: 1, forks: 0, licence: "MIT" },
        summary: { files: 3, folders: 1, truncated: false },
        languages: [], manifests: [], workflows: [], runs: [],
        readme: { title: "Widgets", headings: [] },
        pulls: [], issues: [], branches: [{ name: "main" }] },
      rooms: [], agents: [] }),
  };
  for (const [mode, cfg] of Object.entries(modes)) {
    for (const key of ["owner", "assistant", "receptionist", "scaling", "agents"])
      assert.ok(cfg[key] != null, `${mode} missing ${key}`);
    assert.ok(cfg.owner.name && cfg.assistant.name && cfg.receptionist.name,
      `${mode} cabin names config-driven`);
  }
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  for (const marker of ["widePlankWoodFloor()", "massageChair()",
      "coffeeMachineCounter()", "coffeeTable()", "toggleOwnerWindow",
      "directorWallPaintings()", "OWNER_CABIN.wallPaintings",
      "OWNER_CABIN.flooring"])
    assert.ok(engine.includes(marker), `cabin feature missing ${marker}`);
  // private personal scene stays out of the generic product entirely
  const roots = ["../src/", "../docs/", "../examples/", "../sdk/",
    "../server/", "../adapters/"];
  const banned = /\b(aria|muse|romantic|kiss|passcode|privatecheck)\b/i;
  for (const root of roots) {
    const dir = new URL(root, import.meta.url);
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(new URL(e.name + "/", d))
        : [new URL(e.name, d)]);
    for (const file of walk(dir)) {
      if (!/\.(js|mjs|py|md|json|html|css)$/.test(file.pathname)) continue;
      const text = readFileSync(file, "utf8")
        .replace(/aria-[a-z]+/gi, "").replace(/arial/gi, "");
      assert.ok(!banned.test(text), `private content in ${file.pathname}`);
    }
  }
});

test("coffee service: assistant/receptionist plan walks counter, brews, serves desk/sofa, returns", () => {
  for (const actorId of COFFEE_SERVICE.actors) {
    for (const ownerAt of ["desk", "sofa"]) {
      const plan = coffeeServicePlan({ actorId, actorName: "June",
        ownerName: "Alex", ownerAt });
      assert.deepEqual(plan.phases, ["walk-to-counter", "brew",
        "carry-to-owner", "handover", "owner-drink", "return", "sit"]);
      // walk ends at the reserved brew spot facing the machine (west)
      const last = plan.toCounter[plan.toCounter.length - 1];
      assert.deepEqual(last, { x: COFFEE_SERVICE.brewSpot.x, z: COFFEE_SERVICE.brewSpot.z });
      assert.equal(plan.brewSpot.yaw, -Math.PI / 2);
      assert.ok(plan.brewSec >= 4 && plan.serveSec >= 1.5);
      // carry ends close enough for a real hand-to-hand handover:
      // server extends, owner accepts/drinks, only then cup set down
      assert.ok(Math.hypot(plan.serveSpot.x - plan.handoverCup.x,
        plan.serveSpot.z - plan.handoverCup.z) <= 1.05, "server reach");
      assert.ok(Math.hypot(plan.ownerSeat.x - plan.handoverCup.x,
        plan.ownerSeat.z - plan.handoverCup.z) <= 1.35, "owner reach");
      assert.ok(plan.handoverSec >= 1.5 && plan.drinkSec >= 2);
      const serveLast = plan.toServe[plan.toServe.length - 1];
      assert.equal(serveLast.x, plan.serveSpot.x);
      assert.equal(serveLast.z, plan.serveSpot.z);
      if (ownerAt === "desk") assert.deepEqual(plan.serveCup, { x: 17.05, y: 0.86, z: 9.35 });
      else assert.deepEqual(plan.serveCup, { x: 15.15, y: 0.62, z: 5.5 });
      // return ends exactly at the actor's own seat
      const homeLast = plan.toHome[plan.toHome.length - 1];
      assert.equal(homeLast.x, plan.home.x);
      assert.equal(homeLast.z, plan.home.z);
      // generic config names in every bubble, no personal names,
      // and clean plain text only (no literal unicode escapes)
      for (const line of Object.values(plan.bubbles)) {
        assert.ok(!/\b(aria|muse|vi)\b/i.test(line), line);
        assert.ok(!/\\u|u\/26|[\u2013\u2014\u2026\u2615]/u.test(line), line);
        assert.equal(line, cleanBubbleText(line));
      }
      assert.match(plan.bubbles.serve, /Alex/);
    }
  }
  // receptionist route goes through the hallway + cabin door
  const rec = coffeeServicePlan({ actorId: "reception", ownerName: "Alex" });
  assert.ok(rec.toCounter.some(p => p.x === -14.8 && p.z === 0), "lobby door");
  assert.ok(rec.toCounter.some(p => p.x === 17.5 && p.z === 0), "hallway");
  assert.ok(rec.toCounter.some(p => p.x === 17.5 && p.z === 2.8), "cabin door");
  assert.deepEqual(rec.home, { x: -20.55, z: 2.6, yaw: Math.PI / 2 });
  // spots + paths clear of cabin furniture, no overlap
  assert.deepEqual(coffeeServiceIssues(), []);
});

test("coffee service: brew animation states cup fill, steam and status light", () => {
  assert.equal(coffeeBrewState(0).status, "idle");
  assert.equal(coffeeBrewState(0.1).status, "heating");
  const mid = coffeeBrewState(0.5);
  assert.equal(mid.status, "brewing");
  assert.ok(mid.fill > 0 && mid.fill < 1 && mid.steam > 0.5);
  assert.equal(mid.light, "amber");
  const done = coffeeBrewState(1);
  assert.deepEqual([done.status, done.fill, done.light], ["ready", 1, "green"]);
  assert.ok(done.steam > 0, "served cup still steams");
});

test("coffee bubble text: literal unicode escapes never render", () => {
  // Regression: a double-escaped coffee symbol showed as u/26...
  assert.equal(cleanBubbleText("\\u2615 Coffee \\u2014 fresh\\u2026"),
    "Coffee - fresh...");
  assert.equal(cleanBubbleText("\\u{1F4AD} Brewing\\u2026"), "Brewing...");
  assert.equal(cleanBubbleText("\u2615 Here you go \u2014 enjoy"),
    "Here you go - enjoy");
  assert.ok(!/\\u|u\/26/.test(cleanBubbleText("\\u2615\\u2014\\u2026")));
});

test("coffee handover: holder flips at meeting point, owner drinks", () => {
  assert.deepEqual(coffeeHandoverState(0).cupHolder, "server");
  const extend = coffeeHandoverState(0.3);
  assert.equal(extend.phase, "extend");
  assert.ok(extend.serverReach > 0.8 && extend.ownerReach > 0.8);
  assert.equal(extend.cupHolder, "server");
  const transfer = coffeeHandoverState(0.45);
  assert.equal(transfer.phase, "transfer");
  assert.equal(transfer.cupHolder, "owner");
  const drink = coffeeHandoverState(0.7);
  assert.equal(drink.phase, "drink");
  assert.ok(drink.drinkLift > 0.8 && drink.headTilt < 0);
  assert.equal(coffeeHandoverState(1).phase, "place");
});

test("coffee service: scheduler caps — one at a time, cooldown, alternation, conflicts", () => {
  const ctx = { busy: false, ownerPresent: true, tourActive: false,
    permissionActive: false, previewActive: false,
    assistantAvailable: true, receptionAvailable: true };
  const sch = createCoffeeScheduler({ firstDelaySec: 75, intervalSec: 240,
    cooldownSec: 90, tapMinGapSec: 20 });
  assert.equal(sch.tick(10, ctx), null, "not due yet");
  assert.equal(sch.tick(75, ctx), "assistant", "scheduled first service");
  assert.equal(sch.tick(80, ctx), null, "one at a time");
  assert.equal(sch.tap(80, ctx), null, "tap cannot double-book");
  assert.equal(sch.finish(85), true);
  assert.equal(sch.tick(150, ctx), null, "cooldown + interval");
  assert.equal(sch.tap(90, ctx), null, "tap minimum gap");
  assert.equal(sch.tap(145, ctx), "reception", "tap alternates actor");
  sch.finish(190);
  // conflicts block every trigger
  for (const bad of [{ tourActive: true }, { permissionActive: true },
      { previewActive: true }, { ownerPresent: false }, { busy: true }])
    assert.equal(sch.tap(400, { ...ctx, ...bad }), null, JSON.stringify(bad));
  // unavailable actor falls back to the other one
  assert.equal(sch.tap(400, { ...ctx, assistantAvailable: false }), "reception");
  sch.finish(450);
  assert.equal(sch.state().served, 3);
  assert.equal(sch.state().maxConcurrent, 1);
});

test("coffee service: reserved brew seat prevents overlap; bubble is event-only", () => {
  const alloc = createSeatAllocator(SEAT_CATALOGUE, WAITING_SPOTS);
  const first = alloc.reserve("assistant", "coffee");
  assert.equal(first.kind, "seat");
  assert.equal(first.seat.id, "coffee-brew");
  assert.equal(alloc.freeCount("coffee"), 0);
  alloc.release("assistant");
  assert.equal(alloc.freeCount("coffee"), 1);
  assert.ok(BUBBLE_EVENTS.includes("coffee"));
  const gate = createBubbleGate();
  assert.equal(gate.trigger("assistant", "coffee", 100, { force: true }), true);
  assert.equal(gate.trigger("assistant", "idle", 200, { force: true }), false);
});

test("coffee service: engine wiring tap/schedule/activity, cup/steam/status, guards", async () => {
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  for (const marker of ["coffeeServicePlan", "createCoffeeScheduler",
      "coffeeBrewState", "startCoffeeService('tap')", "coffeeMachine",
      "updateCoffeeService(animDt, t)", "coffeeActivityDue = true",
      "seatAlloc.reserve(actorId, 'coffee')", "updateCoffeeSteam",
      "an.coffeePose = 'brew'", "an.coffeePose = 'carry'",
      "'handover' : 'serve'", "an.coffeePose = 'handover'",
      "ownerH.coffeePose = 'accept'", "coffeeHandoverState",
      "cleanBubbleText(text)", "eventBubble(an, plan.bubbles.serve",
      "parentTransform", "coffeeState", "ASSISTANT.name", "RECEPTIONIST_CFG.name"])
    assert.ok(engine.includes(marker), `coffee wiring missing ${marker}`);
  // receptionist/assistant behaviour guards while away making coffee
  assert.ok(engine.includes("if (an.coffeeService) { /* away making coffee"));
  assert.ok(engine.includes("if (!an || an.coffeeService) return; /* coffee service owns"));
  // no private/personal content in the coffee action
  const life = readFileSync(new URL("../src/office-life.js", import.meta.url), "utf8");
  const coffeeSection = life.slice(life.indexOf("Coffee service for the owner"));
  assert.ok(!/\b(aria|muse|romantic|kiss|passcode)\b/i.test(coffeeSection));
});

test("bubbles: height and size are based on the message", async () => {
  const short = bubbleSizeForMessage("Hi!", { kind: "speech" });
  const mid = bubbleSizeForMessage("Checking the build now", { kind: "speech" });
  const long = bubbleSizeForMessage(
    "Reviewing the full pull request and checking every changed file before approval",
    { kind: "speech" });
  assert.ok(short.w < mid.w && short.h <= mid.h, "short message gets a small bubble");
  assert.ok(long.lines > mid.lines && long.h > mid.h, "long message wraps taller");
  assert.ok(long.w <= 3.05 && long.h <= 1.27, "speech bubble stays within caps");
  assert.ok(long.lineTexts.every((l) => l.length <= long.charsPerLine));
  const think = bubbleSizeForMessage("Thinking about the next step here", { kind: "think" });
  assert.ok(think.w > short.w && think.lines >= 1);
  const labelShort = bubbleSizeForMessage("Mia", { kind: "label" });
  const labelLong = bubbleSizeForMessage("Managing Director", { kind: "label" });
  assert.ok(labelShort.w < labelLong.w && labelLong.w <= 2.35);
  const topShort = bubbleSizeForMessage("Done", { kind: "top" });
  const topLong = bubbleSizeForMessage(
    "Scanning every repository file and building the complete office layout",
    { kind: "top" });
  assert.ok(topShort.w < topLong.w && topLong.h > topShort.h && topLong.w <= 4.8);
  const permShort = bubbleSizeForMessage("Run tests?", { kind: "permission" });
  const permLong = bubbleSizeForMessage(
    "Allow editing the production configuration and restarting every service now?",
    { kind: "permission" });
  assert.ok(permLong.h > permShort.h && permLong.w <= 2.6 && permShort.lines >= 2);
  const capped = bubbleSizeForMessage("word ".repeat(80), { kind: "speech" });
  assert.ok(capped.truncated && capped.lines <= 4 && capped.lineTexts.at(-1).endsWith("..."));
  assert.deepEqual(wrapBubbleLines("one two three", 7, 4).lines, ["one two", "three"]);
  const { readFileSync } = await import("node:fs");
  const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");
  for (const marker of ["bubbleSizeForMessage(text", "messageSprite(a.bubble",
      "messageSprite(text, an.agent.accent, 'activity')",
      "bubbleSizeForMessage(permText", "bubbleSizeForMessage(a.label"])
    assert.ok(engine.includes(marker), `message-sized bubble wiring missing ${marker}`);
  assert.doesNotMatch(engine, /speechBubble\.scale\.set\(top \? 4\.4/);
});
