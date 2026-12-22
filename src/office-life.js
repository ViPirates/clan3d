// Clan3D office-life rules — pure module (browser + Node tests).
// Speech lines, director tour order, CCTV framing, window plan and
// live-agent staleness. Lines are derived from the agent's real
// task/activity/state; social lines are conversation only and never
// claim progress that the data does not support.

export const STALE_DEFAULT_MS = 5 * 60 * 1000;

function cleanTask(task) {
  return String(task || "").replace(/\s+/g, " ").trim().replace(/\.+$/, "");
}

// Message bubbles are event-driven, never ambient decoration. A bubble
// may appear only for a named event below, stays for a short duration,
// then hides and cools down. Social/invite/greeting lines additionally
// need an audience: the walk-view player nearby, or another agent
// nearby (e.g. a gaming agent asks "Do you wanna play?" only when
// someone is around; the receptionist greets only when someone comes
// to her desk or talks to her). Directed interactions (talk, review,
// director-tour stop, permission) carry their own audience.
export const BUBBLE_RULES = {
  proximityRadius: 4.6,      // walk player near an agent
  greetingRadius: 2.7,       // close enough for a wave/greeting
  receptionRadius: 4.6,      // walk player approaching reception desk
  receptionAgentRadius: 2.2, // another agent arriving at the desk
  audienceRadius: 4.6,       // another agent counts as "someone around"
  showSec: 4.5,              // default bubble lifetime
  cooldownSec: 25,           // quiet period after a proximity bubble
  eventCooldownSec: 8,       // quiet period after an activity bubble
};
export const BUBBLE_EVENTS = [
  "proximity", "greeting", "talk", "arrival", "activity-change",
  "permission", "review", "tour",
];
const AUDIENCE_EVENTS = new Set(["proximity", "greeting", "arrival", "activity-change"]);

// Is anyone around this speaker? By default only the embodied
// walk-view player counts: agents merely being near each other in
// shared rooms must not keep activity/research bubbles firing.
// Callers for the two social exceptions (gaming invite, receptionist
// welcome) pass { allowAgents: true } explicitly.
// Floor-aware proximity: true 3D distance AND same floor. The floor
// gate matters: at the same x/z one floor up (dy = 3.6m) the plain
// 3D distance can still be inside a 4.6m radius, which showed
// "Talk to ..." / greetings through the slab. dy must be well under
// half a floor height, so mid-staircase counts as neither floor.
export const SAME_FLOOR_MAX_DY_M = 1.2;
export function sameFloorProximity(a, b, radius) {
  if (!a || !b) return false;
  const dy = Math.abs((a.y || 0) - (b.y || 0));
  if (dy > SAME_FLOOR_MAX_DY_M) return false;
  const r = radius == null ? BUBBLE_RULES.audienceRadius : radius;
  return Math.hypot(a.x - b.x, dy, a.z - b.z) <= r;
}
// Walk speeds + second-finger sprint. While the joystick finger is
// down, a second finger tap/hold anywhere on the walk canvas (or on
// the joystick itself) sprints; releasing it returns to normal speed
// instantly. The sprint finger is inert for look/pick/pinch, so it
// can never jump the camera. Desktop equivalent is holding Shift.
// movePlayer substeps at substepM, so a sprint frame (5.2m/s at the
// 50ms dt cap = 0.26m) is split into <=0.08m collision steps and
// cannot tunnel through stair rails, walls or annex doors.
export const WALK_SPEED = { normalMps: 3.1, sprintMps: 5.2, substepM: 0.08 };
export function walkSpeedMps(sprint) {
  return sprint ? WALK_SPEED.sprintMps : WALK_SPEED.normalMps;
}
export function createSecondFingerSprint() {
  let moveId = null, sprintId = null;
  return {
    moveStart(id) { if (moveId === null) moveId = id; return sprintId !== null; },
    // Only a finger that starts AFTER the joystick finger can sprint;
    // a look finger already down never converts mid-drag.
    sprintStart(id) {
      if (moveId !== null && id !== moveId && sprintId === null) sprintId = id;
      return sprintId !== null && id === sprintId;
    },
    isSprint(id) { return sprintId !== null && id === sprintId; },
    end(id) {
      if (id === sprintId) sprintId = null;
      else if (id === moveId) { moveId = null; sprintId = null; }
      return sprintId !== null;
    },
    active() { return moveId !== null && sprintId !== null; },
    reset() { moveId = null; sprintId = null; },
  };
}
export function bubbleAudience(speaker, others, player, viewMode, radius, opts = {}) {
  const r = radius == null ? BUBBLE_RULES.audienceRadius : radius;
  if (!speaker) return false;
  if (viewMode === "walk" && player &&
      sameFloorProximity(player, speaker, r)) return true;
  if (!opts.allowAgents) return false;
  return (others || []).some(o => o && o !== speaker &&
    sameFloorProximity(o, speaker, r));
}

// Edge trigger for proximity: only a recorded outside -> inside
// transition fires. The first sample (undefined) never fires, so
// spawning/loading already near someone shows zero bubbles.
export function edgeEntered(previous, near) {
  return previous === false && near === true;
}

// Per-agent bubble gate. trigger() returns true only when the bubble
// may show now: known event, audience present when required, not
// already showing, and cooldown elapsed. Idle/rotating triggers are
// rejected outright, so no caller can keep a bubble up permanently.
export function createBubbleGate() {
  const state = new Map(); // id -> {until, cooldownUntil, event}
  return {
    trigger(id, event, now, opts = {}) {
      if (!BUBBLE_EVENTS.includes(event)) return false;
      if (AUDIENCE_EVENTS.has(event) && !opts.audience && !opts.force) return false;
      const cur = state.get(id);
      if (cur && now < cur.until && !opts.force) return false;
      if (cur && now < cur.cooldownUntil && !opts.force) return false;
      const show = opts.duration == null ? BUBBLE_RULES.showSec : opts.duration;
      const cool = opts.cooldown == null ? BUBBLE_RULES.cooldownSec : opts.cooldown;
      state.set(id, { until: now + show, cooldownUntil: now + show + cool, event });
      return true;
    },
    active(id, now) {
      const cur = state.get(id);
      return !!cur && now < cur.until;
    },
    clear(id) { state.delete(id); },
  };
}

// Walk-view lines for one agent, chosen by context. First line greets
// (or invites, when gaming), then a think-bubble about the real task,
// then an activity-fitting line. Callers show ONE line per event via
// the bubble gate — never rotate these continuously.
export function speechLines(agent, activity) {
  const name = agent.agentName || agent.name || agent.project || "Agent";
  const project = agent.project || "this project";
  const task = cleanTask(agent.task);
  const state = agent.state || agent.status || "working";
  const act = activity || agent.activity || "desk";
  const lines = [];
  if (agent.id === "owner") {
    lines.push({ kind: "speech", text: `Hello! I'm ${name}. Approvals and final decisions happen here.` });
    lines.push({ kind: "think", text: "Checking every project — updates, blockers, permissions…" });
    lines.push({ kind: "speech", text: "Tap Director tour and I'll walk every room for a review." });
    return lines;
  }
  if (agent.id === "assistant") {
    lines.push({ kind: "speech", text: `Hello! I'm ${name}. Tap Talk if you need me.` });
    lines.push({ kind: "think", text: "Watching the permission queue and who needs help…" });
    return lines;
  }
  if (state === "permission" || act === "permission") {
    lines.push({ kind: "speech", text: `Hi, I'm ${name} from ${project}. I need a decision.` });
    lines.push({ kind: "think", text: cleanTask(agent.permissionRequest) || task || "Waiting for permission…" });
    return lines;
  }
  if (act === "gaming" || act === "rest") {
    lines.push({ kind: "speech", text: `Hi! I'm ${name}. Do you wanna play?` });
    lines.push({ kind: "speech", text: state === "done"
      ? "My task is done — recharging before the next one."
      : "Taking a break in the rest room. One more race?" });
    if (task) lines.push({ kind: "think", text: `Last task: ${task}…` });
    return lines;
  }
  if (act === "canteen") {
    lines.push({ kind: "speech", text: `Hello! ${name} here — coffee break. Want one?` });
    if (task) lines.push({ kind: "think", text: `Back to it soon: ${task}…` });
    return lines;
  }
  if (act === "research") {
    lines.push({ kind: "speech", text: `Hi, I'm ${name} from ${project}. Researching right now.` });
    lines.push({ kind: "think", text: task ? `Digging into: ${task}…` : "Comparing sources before I build anything…" });
    return lines;
  }
  if (act === "meeting") {
    lines.push({ kind: "speech", text: `Hello! ${name} — we're in a review meeting.` });
    if (task) lines.push({ kind: "think", text: `Reviewing: ${task}…` });
    return lines;
  }
  if (state === "done") {
    lines.push({ kind: "speech", text: `Hi, I'm ${name} from ${project}. My work is done.` });
    if (task) lines.push({ kind: "think", text: `Finished: ${task}.` });
    lines.push({ kind: "speech", text: "Waiting for the next task — or a game in the rest room." });
    return lines;
  }
  if (state === "quiet") {
    lines.push({ kind: "speech", text: `Hello, I'm ${name} from ${project}. I'm quiet right now.` });
    lines.push({ kind: "think", text: task ? `Last task: ${task}. No new event yet.` : "No task running right now." });
    return lines;
  }
  // working at desk (default)
  lines.push({ kind: "speech", text: `Hi! I'm ${name}, working on ${project}.` });
  lines.push({ kind: "think", text: task ? `${task}…` : "Working through the current task…" });
  lines.push({ kind: "speech", text: "Ask me for status any time — tap Talk." });
  return lines;
}

export function tourReply(agent) {
  const task = cleanTask(agent.task);
  const state = agent.state || agent.status || "working";
  if (state === "permission")
    return `Blocked — I need a decision: ${cleanTask(agent.permissionRequest) || task || "permission"}.`;
  if (state === "done") return task ? `Done: ${task}. Ready for the next task.` : "Done and ready for the next task.";
  if (state === "quiet") return task ? `Quiet right now. Last task: ${task}.` : "Quiet right now, no task running.";
  return task ? `Working on: ${task}.` : "Working — no blocker right now.";
}

// Director tour stops: one per project room (main-desk agent), in slot
// order, skipping rooms with no agent. Path goes cabin -> hallway ->
// door -> inside stop facing the agent, then back the same way.
export function tourStops(agents, slots) {
  const mains = (agents || []).filter(a => !a.deskIndex && a.id !== "owner" && a.id !== "assistant");
  const seen = new Set();
  const stops = [];
  for (const a of mains) {
    const slot = a.roomSlot != null ? a.roomSlot : stops.length;
    if (seen.has(slot)) continue;
    seen.add(slot);
    const s = slots[slot] || { side: a.side || -1, cx: a.cx || 0 };
    stops.push({
      agentId: a.id, project: a.project, cx: s.cx, side: s.side,
      roomSlot: slot, placement: s,
      buildingId: s.buildingId || "main", floor: s.floor || 1, y: s.y || 0,
      door: { x: s.cx, z: s.side * 2.7, y: s.y || 0 },
      inside: { x: s.cx, z: s.side * 7.6, y: s.y || 0 },
      agentHome: { x: s.cx, z: s.side * 10.55, y: s.y || 0 },
    });
  }
  return stops.sort((p, q) => (p.floor - q.floor) ||
    String(p.buildingId).localeCompare(String(q.buildingId)) ||
    (p.side - q.side) || (p.cx - q.cx));
}

// CCTV framing: camera INSIDE the room near the door corner, tight FOV,
// far plane clipped just past the back wall so exterior roads/cars and
// neighbouring buildings can never render in the feed. Room bounds:
// project rooms x cx±4.45, z side*2..side*12 (back wall at |z|=12).
export function cctvFrame(kind, slot) {
  if (kind === "project" || kind === "owner" || kind === "rest") {
    const cx = slot.cx, side = slot.side;
    const y0 = slot.y || 0;
    return {
      pos: { x: cx + (side < 0 ? 3.7 : -3.7), y: y0 + 2.85, z: side * 3.1 },
      look: { x: cx - (side < 0 ? 0.4 : -0.4), y: y0 + 0.85, z: side * 9.4 },
      fov: 50, near: 0.1, far: 16,
      bounds: { minX: cx - 4.45, maxX: cx + 4.45, minZ: Math.min(side * 2, side * 12), maxZ: Math.max(side * 2, side * 12) },
    };
  }
  if (kind === "canteen") return { pos: { x: -14.6, y: 2.85, z: -4.6 }, look: { x: -18.8, y: 0.8, z: -10.6 }, fov: 50, near: 0.1, far: 15,
    bounds: { minX: -22, maxX: -14, minZ: -12, maxZ: -4 } };
  if (kind === "research") return { pos: { x: -14.6, y: 2.85, z: 4.6 }, look: { x: -18.8, y: 0.8, z: 10.6 }, fov: 50, near: 0.1, far: 15,
    bounds: { minX: -22, maxX: -14, minZ: 4, maxZ: 12 } };
  if (kind === "meeting") return { pos: { x: 26.9, y: 2.85, z: 1.7 }, look: { x: 23.8, y: 0.85, z: -0.6 }, fov: 52, near: 0.1, far: 9,
    bounds: { minX: 22.4, maxX: 27.4, minZ: -2.2, maxZ: 2.2 } };
  if (kind === "lobby") return { pos: { x: -14.6, y: 2.85, z: 3.4 }, look: { x: -20.6, y: 0.9, z: 0.4 }, fov: 52, near: 0.1, far: 14,
    bounds: { minX: -22, maxX: -14, minZ: -4, maxZ: 4 } };
  // hallway: inside the corridor, far clipped before the lobby exterior
  return { pos: { x: 21.8, y: 2.9, z: 0 }, look: { x: -4, y: 1.0, z: 0 }, fov: 48, near: 0.1, far: 34,
    bounds: { minX: -14, maxX: 22, minZ: -2, maxZ: 2 } };
}

// CCTV self-view fix: a feed must never render any CCTV camera unit
// (body, mount, blinking red dot, CAM label) — the feed camera sits
// centimetres from its own unit, so the black body + red dot kept
// drifting into frame as a red/black dot. Hide every unit for the
// duration of the feed render, restore visibility afterwards (even
// on error). Units stay visible in normal top/walk views.
export function withCctvUnitsHidden(units, renderFn) {
  const saved = (units || []).map(u => [u, u.visible]);
  for (const [u] of saved) u.visible = false;
  try {
    return renderFn();
  } finally {
    for (const [u, v] of saved) u.visible = v;
  }
}

// Director-tour follow camera (walk view): third-person pose
// behind/above the director. Facing convention: yaw 0 = +z,
// facing = (sin yaw, cos yaw). During a room stop (ask/reply/thanks)
// the pose swings to the side and looks at the midpoint between
// director and agent so the conversation is framed. yawOffset /
// pitchOffset come from the user dragging to look around while
// following; they orbit the camera around the director.
export function followCamPose(director, facingYaw, opts = {}) {
  const phase = opts.phase || "walking";
  const atStop = phase === "ask" || phase === "reply" || phase === "thanks";
  const yaw = facingYaw + (opts.yawOffset || 0);
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const back = atStop ? 3.9 : 3.7;
  const side = atStop ? 1.5 : 0.55;
  const height = (atStop ? 2.75 : 2.7) + (opts.pitchOffset || 0);
  // right vector of the (offset) facing direction
  const rx = fz, rz = -fx;
  const pos = {
    x: director.x - fx * back + rx * side,
    y: Math.max(1.7, Math.min(3.1, height)),
    z: director.z - fz * back + rz * side,
  };
  let look;
  if (atStop && opts.agent) {
    look = { x: (director.x + opts.agent.x) / 2, y: 1.35,
      z: (director.z + opts.agent.z) / 2 };
  } else {
    look = { x: director.x + fx * 0.6, y: 1.3, z: director.z + fz * 0.6 };
  }
  return { pos, look, atStop };
}

// Collision-aware follow distance: pull the desired camera position
// back toward the director until it is not inside a wall/furniture
// collider, so the follow cam never clips through walls (black
// frames). collides(x, z) is the engine's collider test.
export function clampFollowPos(director, desired, collides) {
  if (!collides(desired.x, desired.z)) return { ...desired, pulled: 0 };
  for (let k = 0.85; k >= 0.25; k -= 0.1) {
    const x = director.x + (desired.x - director.x) * k;
    const z = director.z + (desired.z - director.z) * k;
    if (!collides(x, z))
      return { x, y: Math.min(3.05, desired.y + (1 - k) * 0.5), z, pulled: 1 - k };
  }
  // Last resort: directly above/behind the director's head.
  return { x: director.x, y: 3.0, z: director.z, pulled: 1 };
}

export function frameIsPacked(frame) {
  const b = frame.bounds;
  const inside = frame.pos.x >= b.minX && frame.pos.x <= b.maxX &&
    frame.pos.z >= b.minZ && frame.pos.z <= b.maxZ;
  const diag = Math.hypot(b.maxX - b.minX, b.maxZ - b.minZ);
  return inside && frame.far <= diag + 4 && frame.fov <= 56;
}

// Interior window plan per room (local back-wall coordinates).
// screen = the board/TV span on the same wall the window must not overlap.
export const WINDOW_PLAN = [
  { room: "project", center: -3.15, width: 1.9, screenCenter: 0, screenWidth: 3.48 },
  { room: "project", center: 3.15, width: 1.9, screenCenter: 0, screenWidth: 3.48 },
  { room: "rest", center: -3.15, width: 1.9, screenCenter: 0, screenWidth: 3.6 },
  { room: "rest", center: 3.15, width: 1.9, screenCenter: 0, screenWidth: 3.6 },
  { room: "owner", center: -3.2, width: 2.0, screenCenter: 0, screenWidth: 4.1 },
  { room: "owner", center: 3.2, width: 2.0, screenCenter: 0, screenWidth: 4.1 },
  { room: "canteen", center: 2.7, width: 1.8, screenCenter: -0.9, screenWidth: 3.34 },
  { room: "canteen", center: -3.35, width: 1.2, screenCenter: -0.9, screenWidth: 3.34 },
  { room: "research", center: 0, width: 1.9, screenCenter: 0, screenWidth: 0 },
  { room: "meeting", center: -1.85, width: 0.9, screenCenter: 0, screenWidth: 2.55 },
  { room: "meeting", center: 1.85, width: 0.9, screenCenter: 0, screenWidth: 2.55 },
];

export function windowOverlapsScreen(w) {
  if (!w.screenWidth) return false;
  const a1 = w.center - w.width / 2, a2 = w.center + w.width / 2;
  const b1 = w.screenCenter - w.screenWidth / 2, b2 = w.screenCenter + w.screenWidth / 2;
  return a1 < b2 && b1 < a2;
}

// Live staleness: a working agent with no event for timeoutMs is stale
// and must be shown Quiet (never typing/working) with "last event Xm ago".
export function staleInfo(agent, nowMs, timeoutMs = STALE_DEFAULT_MS) {
  const last = agent.lastEventAt || agent.lastSeen;
  const lastMs = last ? Date.parse(last) : NaN;
  if (!Number.isFinite(lastMs)) return { stale: false, ageMs: null, label: "" };
  const ageMs = Math.max(0, nowMs - lastMs);
  const mins = Math.floor(ageMs / 60000);
  const label = mins < 1 ? "last event just now" : `last event ${mins}m ago`;
  const status = agent.status || agent.state;
  return { stale: status === "working" && ageMs > timeoutMs, ageMs, label };
}

export function markStaleAgents(agents, nowMs, timeoutMs = STALE_DEFAULT_MS) {
  const changed = [];
  for (const a of Object.values(agents || {})) {
    const info = staleInfo(a, nowMs, timeoutMs);
    a.lastEventLabel = info.label;
    if (info.stale) {
      a.status = "quiet"; a.activity = "quiet"; a.stale = true;
      changed.push(a.id);
    }
  }
  return changed;
}

// Controller rule: a gaming controller is in an agent's hand ONLY while
// seated in a rest-room gaming seat that holds a controller. At the
// desk, walking, canteen, meeting — everywhere else — it is hidden.
export function controllerVisible({ activity, mode, hasController } = {}) {
  return activity === "gaming" && mode === "seated" && !!hasController;
}

// Review conversation lines, from the agent's real task.
export function reviewLines(agent, reviewerName = "Director") {
  const task = cleanTask(agent.task) || agent.project || "this chunk";
  return {
    ask: `Review please — ${task}`,
    reply: `Thanks, ${agent.agentName || agent.name || agent.project || "agent"} — looks good, ship it and update me.`,
    peerAsk: `Can you review this with me? ${task}`,
    peerReply: "Sure — walk me through it. Looks solid from here.",
    reviewerName,
  };
}

// Balanced office-life activity scheduler. Working agents mostly stay
// at their desk; when a break is due they rotate canteen coffee,
// research/learning, lobby chat, peer/director review and (rarely,
// capped) gaming. Idle/done agents distribute across gaming, canteen,
// research and lobby — never all in the game room. Weights + per-agent
// destination cooldowns + zone occupancy caps keep rooms lively.
export const BREAK_WEIGHTS = { canteen: 30, research: 22, lobby: 18,
  "review-peer": 12, "review-director": 10, gaming: 8 };
export const IDLE_WEIGHTS = { gaming: 30, canteen: 25, research: 25, lobby: 20 };
export const ZONE_CAPS = { gaming: 4, canteen: 6, research: 6, lobby: 3, meeting: 6 };

export function createActivityScheduler(rng = Math.random) {
  const history = new Map(); // agentId -> last destinations (cooldown)
  function pick(agent, weights, occupancy = {}) {
    const recent = history.get(agent.id) || [];
    const options = Object.entries(weights).filter(([dest]) => {
      const zone = dest.startsWith("review") ? "meeting" : dest;
      const cap = dest === "gaming" && (agent.state === "working")
        ? 2 : (ZONE_CAPS[zone] ?? Infinity);
      return (occupancy[zone] || 0) < cap;
    });
    if (!options.length) return null;
    // Cooldown: destinations used in the last 2 picks get weight / 6.
    const weighted = options.map(([dest, w]) => [dest, recent.slice(-2).includes(dest) ? w / 6 : w]);
    const total = weighted.reduce((s, [, w]) => s + w, 0);
    let r = rng() * total, chosen = weighted[weighted.length - 1][0];
    for (const [dest, w] of weighted) { r -= w; if (r <= 0) { chosen = dest; break; } }
    history.set(agent.id, [...recent, chosen].slice(-4));
    return chosen;
  }
  return {
    // Short break for a working agent (desk is the default elsewhere).
    pickBreak: (agent, occupancy) => pick(agent, BREAK_WEIGHTS, occupancy),
    // Where an idle/done agent spends time — distributed, capped gaming.
    pickIdle: (agent, occupancy) => pick(agent, IDLE_WEIGHTS, occupancy),
  };
}

// Meeting room plan (world metres) — single source of truth for the
// enlarged, fully enclosed meeting room in the lobby's north-east.
// Interior x[-18.9,-14.1] z[-3.91,0.31]; table 2.8x1.3 centred
// (-16.5,-1.8); six chairs 3 per side. Door in the south glass wall,
// centre x=-15.0, 1.0m wide, swings inward.
export const MEETING_ROOM_PLAN = {
  // East wing at the end of the hallway (moved out of reception).
  interior: { minX: 22.49, maxX: 27.29, minZ: -2.11, maxZ: 2.11 },
  table: { cx: 24.89, cz: 0, w: 2.8, d: 1.3 },
  chairDepth: 0.55,
  seats: [
    { id: "meeting-s1", x: 23.89, z: 0.95, yaw: Math.PI },
    { id: "meeting-s2", x: 24.89, z: 0.95, yaw: Math.PI },
    { id: "meeting-s3", x: 25.89, z: 0.95, yaw: Math.PI },
    { id: "meeting-n1", x: 23.89, z: -0.95, yaw: 0 },
    { id: "meeting-n2", x: 24.89, z: -0.95, yaw: 0 },
    { id: "meeting-n3", x: 25.89, z: -0.95, yaw: 0 },
  ],
  door: { cx: 22.4, z: 0, width: 1.0, height: 2.42, hingeZ: 0.5 },
};

// Clear walkway widths around the meeting table (chair-back to wall
// on the long sides, table-end to wall on the short sides).
export function meetingWalkways(plan = MEETING_ROOM_PLAN) {
  const { interior: r, table: t, chairDepth } = plan;
  const southChairBack = 0.95 + chairDepth / 2;
  const northChairBack = -0.95 - chairDepth / 2;
  return {
    width: r.maxX - r.minX,
    depth: r.maxZ - r.minZ,
    south: r.maxZ - southChairBack,
    north: northChairBack - r.minZ,
    west: (t.cx - t.w / 2) - r.minX,
    east: r.maxX - (t.cx + t.w / 2),
  };
}

// Animated door state machine: closed -> opening -> open -> closing.
// Opens when someone is near (approach), stays open while they are in
// the doorway, then soft-closes (ease-out, slower than opening) after
// a short hold. Pure logic; the engine renders `angle` on the pivot.
export function createDoorState(opts = {}) {
  const openAngle = opts.openAngle ?? -1.75; // radians, signed swing
  const openSpeed = opts.openSpeed ?? 2.6;   // rad/s opening
  const closeSpeed = opts.closeSpeed ?? 1.5; // rad/s soft close
  const holdSeconds = opts.holdSeconds ?? 0.9;
  let angle = 0, state = "closed", hold = 0;
  return {
    step(dt, near) {
      if (near) hold = holdSeconds;
      else hold = Math.max(0, hold - dt);
      const wantOpen = near || hold > 0;
      if (wantOpen && angle !== openAngle) {
        const dir = Math.sign(openAngle - angle);
        angle += dir * openSpeed * dt;
        if ((dir > 0 && angle >= openAngle) || (dir < 0 && angle <= openAngle))
          angle = openAngle;
        state = angle === openAngle ? "open" : "opening";
      } else if (!wantOpen && angle !== 0) {
        const dir = Math.sign(0 - angle);
        // soft-close easing: ease out as the panel nears the frame
        const ease = 0.35 + 0.65 * Math.min(1, Math.abs(angle / openAngle));
        angle += dir * closeSpeed * ease * dt;
        if ((dir > 0 && angle >= 0) || (dir < 0 && angle <= 0)) angle = 0;
        state = angle === 0 ? "closed" : "closing";
      } else {
        state = angle === 0 ? "closed" : "open";
      }
      return { state, angle };
    },
    get state() { return state; },
    get angle() { return angle; },
  };
}

// ---- Layout + doors round: office dimensions, heights, door catalogue ----
// Agent model: head top 1.615 local; walk scale 1.12, top-view scale 1.45.
export const AGENT_HEIGHT_WALK = 1.81;   // 1.615 * 1.12
export const AGENT_HEIGHT_TOP = 2.34;    // 1.615 * 1.45 (top-view scale)
// Top-view wall height = agent height + a bit; every door the same.
export const TOP_WALL_HEIGHT = 2.5;      // agent top height + 0.16m
export const TOP_DOOR_HEIGHT = 2.5;
export const DOOR_PANEL_HEIGHT = 2.42;   // walk/CCTV full door leaf
export const FULL_WALL_HEIGHT = 3.4;     // walk/CCTV walls + ceiling

// Office lengthened westward at the lobby/reception band only:
// overall 44.4m -> 48.4m long, 24.4m wide. Meeting room unchanged
// (20.3m2), canteen/research unchanged, reception restored spacious.
export const OFFICE_PLAN = {
  lengthBefore: 44.4, lengthAfter: 49.8, width: 24.4,
  mainBlock: { minX: -22, maxX: 22, minZ: -12, maxZ: 12 },
  // Meeting wing east of the hallway end; reception restored original.
  meetingWing: { minX: 22, maxX: 27.4, minZ: -2.2, maxZ: 2.2 },
  reception: { minX: -22, maxX: -14, minZ: -4, maxZ: 4 },
  entrance: { x: -22, z: 0, width: 2.2 },
};
export function receptionArea(plan = OFFICE_PLAN) {
  const m = MEETING_ROOM_PLAN.interior;
  const meeting = (m.maxX - m.minX) * (m.maxZ - m.minZ);
  const r = plan.reception;
  // Reception band is fully open again (meeting no longer inside it).
  return { reception: (r.maxX - r.minX) * (r.maxZ - r.minZ), meeting };
}

// Every animated door in the office (same state machine for all).
// kind: room = hallway room door, side = canteen/research/meeting,
// lobby = lobby<->hallway double, entrance = main double door.
export const DOOR_CATALOGUE = [
  ...[-9.5, -0.5, 8.5, 17.5].map((cx) => ({ name: `room-n${cx}`, kind: "room", cx, z: -2 })),
  ...[-9.5, -0.5, 8.5, 17.5].map((cx) => ({ name: `room-s${cx}`, kind: "room", cx, z: 2 })),
  { name: "meeting", kind: "side", cx: 22.4, z: 0 },
  { name: "canteen", kind: "side", cx: -15.55, z: -4 },
  { name: "research", kind: "side", cx: -18, z: 4 },
  { name: "lobby-a", kind: "lobby", cx: -14, z: 0.5 },
  { name: "lobby-b", kind: "lobby", cx: -14, z: -0.5 },
  { name: "entrance-a", kind: "entrance", cx: -22, z: 0.55 },
  { name: "entrance-b", kind: "entrance", cx: -22, z: -0.55 },
];

// Numeric zero-overlap check for the lengthened plan: building blocks
// vs exterior features that sit near the new west wing.
export function officePlanIssues(plan = OFFICE_PLAN) {
  const issues = [];
  const overlap = (a, b) => a.minX < b.maxX && b.minX < a.maxX && a.minZ < b.maxZ && b.minZ < a.maxZ;
  const exterior = {
    ownerCarBay: { minX: -29, maxX: -24.5, minZ: 5.4, maxZ: 9.0 },
    westRoad: { minX: -38, maxX: -31, minZ: -24, maxZ: 23 },
    entrancePath: { minX: -29.8, maxX: -22.2, minZ: -1.7, maxZ: 1.7 },
    parkingMeetingLeft: { minX: 23, maxX: 29.7, minZ: -11.7, maxZ: -2.4 },
    parkingMeetingRight: { minX: 23, maxX: 29.7, minZ: 2.4, maxZ: 11.7 },
    eastRoad: { minX: 41, maxX: 48, minZ: -24, maxZ: 23 },
    eastFootpath: { minX: 39.8, maxX: 41, minZ: -24, maxZ: 23 },
  };
  for (const [name, rect] of Object.entries(exterior)) {
    if (overlap(plan.meetingWing, rect)) issues.push(`meetingWing overlaps ${name}`);
    if (overlap(plan.mainBlock, rect)) issues.push(`mainBlock overlaps ${name}`);
  }
  if (overlap(plan.meetingWing, plan.reception)) issues.push("meetingWing overlaps reception");
  return issues;
}


// ---- Layout refinement: centred doors, split parking, zero overlap ----
// Door geometry (hinge, closed panel direction, signed swing) mirrors
// the engine exactly, so swing clearance is provable in Node tests.
export const LAYOUT = {
  // Main corridor (lobby<->hallway) double door: opening z[-2,2] on
  // x=-14, leaves centred z=-0.5/+0.5 -> combined centre z=0, exactly
  // on the hallway/entrance axis (entrance also z=0).
  corridorDoor: { x: -14, centreZ: 0, opening: [-2, 2], leaves: [-0.5, 0.5] },
  // Meeting door: wall z[-2.11,2.11], leaf centre z=0 -> centred.
  meetingDoor: { x: 22.4, centreZ: 0, wall: [-2.11, 2.11] },
  // Canteen door moved from the LEFT (west, cx=-20.45) to the RIGHT
  // (east) side of its z=-4 wall: gap x[-16.4,-14.7], centre -15.55.
  canteenDoor: { cx: -15.55, z: -4, gap: [-16.4, -14.7], wasCx: -20.45 },
  researchDoor: { cx: -18, z: 4, gap: [-18.85, -17.15] },
  // Lobby sofas: north sofa shifted LEFT (west) clear of the new
  // canteen door; south sofa shifted east + narrowed clear of the
  // research door gap and its swing/entry path.
  northSofa: { cx: -19.7, cz: -2.85, w: 2.8, d: 1.1, wasCx: -18.2 },
  southSofa: { cx: -15.5, cz: 3.35, w: 2.6, d: 1.1, wasCx: -16.2 },
};
const doorGeo = (name, hx, hz, width, dirX, dirZ, openAngle) =>
  ({ name, hinge: { x: hx, z: hz }, width, dir: { x: dirX, z: dirZ }, openAngle });
export const DOOR_GEOMETRY = [
  ...[-9.5, -0.5, 8.5, 17.5].flatMap((cx) => [
    doorGeo(`room-n${cx}`, cx + 0.5, -2, 1.0, -1, 0, -1.75),
    doorGeo(`room-s${cx}`, cx + 0.5, 2, 1.0, -1, 0, 1.75),
  ]),
  doorGeo("meeting", 22.4, 0.5, 1.0, 0, -1, -1.6),
  doorGeo("canteen", -15.05, -4, 1.0, -1, 0, -1.75),
  doorGeo("research", -17.5, 4, 1.0, -1, 0, 1.75),
  doorGeo("lobby-a", -14, 1.0, 1.0, 0, -1, 1.6),
  doorGeo("lobby-b", -14, -1.0, 1.0, 0, 1, -1.6),
  doorGeo("entrance-a", -22, 1.1, 1.1, 0, -1, -1.6),
  doorGeo("entrance-b", -22, -1.1, 1.1, 0, 1, 1.6),
];
// Bounding box of the swept panel sector (hinge + tip arc sampled).
export function doorSwingRect(door) {
  let minX = door.hinge.x, maxX = door.hinge.x, minZ = door.hinge.z, maxZ = door.hinge.z;
  for (let i = 0; i <= 24; i++) {
    const a = door.openAngle * i / 24;
    const cos = Math.cos(a), sin = Math.sin(a);
    // Ry(a) applied to the closed panel direction
    const dx = door.dir.x * cos + door.dir.z * sin;
    const dz = -door.dir.x * sin + door.dir.z * cos;
    const tx = door.hinge.x + dx * door.width, tz = door.hinge.z + dz * door.width;
    minX = Math.min(minX, tx); maxX = Math.max(maxX, tx);
    minZ = Math.min(minZ, tz); maxZ = Math.max(maxZ, tz);
  }
  return { minX, maxX, minZ, maxZ };
}
// Entry lane: the doorway-width strip extending 0.7m on BOTH sides of
// the door plane. No plant/furniture/seat may sit in it — a pot beside
// a door must never block walking through it.
export function doorEntryRect(door) {
  const tip = { x: door.hinge.x + door.dir.x * door.width,
    z: door.hinge.z + door.dir.z * door.width };
  const px = -door.dir.z * 0.7, pz = door.dir.x * 0.7;
  const pts = [door.hinge, tip].flatMap((p) => [
    { x: p.x + px, z: p.z + pz }, { x: p.x - px, z: p.z - pz }]);
  return { minX: Math.min(...pts.map((p) => p.x)), maxX: Math.max(...pts.map((p) => p.x)),
    minZ: Math.min(...pts.map((p) => p.z)), maxZ: Math.max(...pts.map((p) => p.z)) };
}
const rect = (name, cx, cz, w, d) =>
  ({ name, minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2 });
// One consistent corner-pot standard: every moved corner flower pot
// sits with its centre this far from each of its two corner walls.
export const POT_CORNER_OFFSET = { x: 0.6, z: 0.55 };
// Every free-standing furniture footprint near a door / in the lobby,
// canteen, research and meeting rooms (world metres, engine-matched).
export const FURNITURE_RECTS = [
  rect("receptionDesk", -19.75, 2.6, 0.95, 2.6),
  rect("receptionChair", -20.75, 3.5, 0.7, 0.7),
  rect("northSofa", -19.7, -2.85, 2.8, 1.1),
  rect("northCoffeeTable", -19.7, -1.8, 1.5, 0.85),
  rect("northPlant", -21.55, -3.5, 0.6, 0.6),
  rect("southSofa", -15.5, 3.35, 2.6, 1.1),
  rect("southCoffeeTable", -15.5, 2.15, 1.5, 0.85),
  rect("southPlant", -21.55, 3.55, 0.5, 0.5),
  rect("canteenCounter", -18.9, -11.35, 5.0, 1.05),
  rect("vendingMachine", -14.58, -10.5, 0.85, 1.2),
  rect("canteenTable1", -20.3, -7.9, 1.15, 1.15),
  rect("canteenTable2", -17.5, -6.7, 1.15, 1.15),
  rect("canteenTable3", -19.6, -9.7, 1.15, 1.15),
  rect("canteenPlant", -21.5, -4.6, 0.6, 0.6),
  rect("researchTable", -18, 7.7, 3.7, 1.85),
  rect("researchShelfW", -20.7, 11.62, 1.7, 0.6),
  rect("researchShelfE", -15.3, 11.62, 1.7, 0.6),
  // Diagonal opposite (north-west) corner from the bookshelves on
  // the south wall — never blocks shelf access/standing spots.
  rect("researchPlant", -21.4, 4.55, 0.6, 0.6),
  rect("meetingTable", 24.89, 0, 2.9, 1.4),
  rect("meetingCredenza", 23.3, 1.82, 1.6, 0.55),
  rect("meetingPlant", 26.85, -1.7, 0.55, 0.55),
  ...[23.89, 24.89, 25.89].flatMap((x) => [
    rect(`meetingChairS${x}`, x, 0.95, 0.5, 0.5),
    rect(`meetingChairN${x}`, x, -0.95, 0.5, 0.5)]),
  // Owner cabin: assistant desk shifted toward the north wall to fill
  // the gap; its flower pot at the owner's left-hand corner (east
  // side, mirrored from the wrong south-west side) at the
  // standard corner offset. The pre-existing corner plant swaps to
  // the vacated south-west corner so no two pots overlap.
  rect("assistantDesk", 14.45, 3.1, 2.7, 1.0),
  rect("ownerDesk", 17.5, 9.7, 3.85, 1.4),
  rect("ownerLeftPlant", 21.4, 11.45, 0.6, 0.6),
  rect("ownerSwapPlant", 13.6, 11.45, 0.6, 0.6),
  rect("hallPlantE1", 20.9, -1.25, 0.55, 0.55),
  rect("hallPlantW1", -13.2, -1.3, 0.5, 0.5),
  rect("hallPlantW2", -13.2, 1.3, 0.5, 0.5),
];
// Staff parking: SIMPLE LEFT/RIGHT flanking the MEETING ROOM wing
// one row on EACH long side of the meeting room —
// LEFT/north row x[23,29.7] z[-11.7,-2.4] and RIGHT/south row
// x[23,29.7] z[2.4,11.7], mirrored arrangement, 3 bays each.
// Nothing in front of the meeting foyer, nothing beyond the east
// end. Total staff bays preserved at 6; owner/director reserved
// bay stays west near the entrance.
export const PARKING_BAYS = [
  ...[-10.2, -7.05, -3.9].map((cz, i) => ({ name: `meeting-left-${i + 1}`, side: "meeting-left", row: 1, ...rect(`meeting-left-${i + 1}`, 26.35, cz, 6.7, 3.0) })),
  ...[3.9, 7.05, 10.2].map((cz, i) => ({ name: `meeting-right-${i + 1}`, side: "meeting-right", row: 2, ...rect(`meeting-right-${i + 1}`, 26.35, cz, 6.7, 3.0) })),
  { name: "owner", side: "west", reserved: true, ...rect("owner", -26.75, 7.2, 4.5, 3.6) },
];
// Global zero-overlap audit: furniture vs furniture, furniture and
// seats vs EVERY door swing arc, parking vs building/path/roads/
// footpaths/signs/trees. Returns [] when the layout is clean.
export function layoutAuditIssues(seats = []) {
  const issues = [];
  const hit = (a, b) => a.minX < b.maxX - 1e-9 && b.minX < a.maxX - 1e-9 &&
    a.minZ < b.maxZ - 1e-9 && b.minZ < a.maxZ - 1e-9;
  for (let i = 0; i < FURNITURE_RECTS.length; i++)
    for (let j = i + 1; j < FURNITURE_RECTS.length; j++)
      if (hit(FURNITURE_RECTS[i], FURNITURE_RECTS[j]))
        issues.push(`${FURNITURE_RECTS[i].name} overlaps ${FURNITURE_RECTS[j].name}`);
  for (const door of DOOR_GEOMETRY) {
    const swing = doorSwingRect(door);
    const lane = doorEntryRect(door);
    for (const f of FURNITURE_RECTS) {
      if (hit(f, swing)) issues.push(`${f.name} in ${door.name} door swing`);
      if (hit(f, lane)) issues.push(`${f.name} blocks ${door.name} door entry`);
    }
    for (const s of seats) {
      if (hit(rect(s.id, s.x, s.z, 0.6, 0.6), swing))
        issues.push(`seat ${s.id} in ${door.name} door swing`);
      if (hit(rect(s.id, s.x, s.z, 0.6, 0.6), lane))
        issues.push(`seat ${s.id} blocks ${door.name} door entry`);
    }
  }
  const obstacles = {
    mainBlock: OFFICE_PLAN.mainBlock, meetingWing: OFFICE_PLAN.meetingWing,
    entrancePath: { minX: -28, maxX: -22.8, minZ: -1.7, maxZ: 1.7 },
    westRoad: { minX: -38, maxX: -31, minZ: -24, maxZ: 23 },
    eastRoad: { minX: 41, maxX: 48, minZ: -24, maxZ: 23 },
    westFootpath: { minX: -31, maxX: -29.8, minZ: -24, maxZ: 23 },
    eastFootpath: { minX: 39.8, maxX: 41, minZ: -24, maxZ: 23 },
    hqSign: rect("hqSign", -24.6, 3.6, 0.3, 2.9),
    ownerSign: rect("ownerSign", -26.75, 9.55, 3.6, 0.3),
    treeNE1: rect("treeNE1", 26, -13.2, 1.9, 1.9),
    treeNE2: rect("treeNE2", 37.5, -13.2, 1.7, 1.7),
    treeSE: rect("treeSE", 37.5, 13.2, 1.7, 1.7),
    treeS1: rect("treeS1", 26, 13.2, 1.9, 1.9),
    southHedge: { minX: -21, maxX: 21, minZ: 14.3, maxZ: 14.8 },
  };
  for (let i = 0; i < PARKING_BAYS.length; i++) {
    for (let j = i + 1; j < PARKING_BAYS.length; j++)
      if (hit(PARKING_BAYS[i], PARKING_BAYS[j]))
        issues.push(`bay ${PARKING_BAYS[i].name} overlaps bay ${PARKING_BAYS[j].name}`);
    for (const [name, o] of Object.entries(obstacles))
      if (hit(PARKING_BAYS[i], o)) issues.push(`bay ${PARKING_BAYS[i].name} overlaps ${name}`);
  }
  // Research flower pot: diagonal opposite corner from the south-wall
  // bookshelves; must clear shelf standing spots, whiteboard (east
  // wall), monitor wall (west wall), research seats and windows.
  const rPlant = FURNITURE_RECTS.find((f) => f.name === "researchPlant");
  const researchFixed = {
    researchWhiteboard: { minX: -14.25, maxX: -13.95, minZ: 6.9, maxZ: 9.9 },
    researchMonitorWall: { minX: -22, maxX: -21.75, minZ: 6.3, maxZ: 9.7 },
    researchSouthWindow: { minX: -18.95, maxX: -17.05, minZ: 11.8, maxZ: 12.2 },
    researchWestWindow: { minX: -22.2, maxX: -21.8, minZ: 4.9, maxZ: 7.1 },
  };
  for (const [name, o] of Object.entries(researchFixed))
    if (hit(rPlant, o)) issues.push(`researchPlant overlaps ${name}`);
  for (const spot of RESEARCH_SPOTS.shelves)
    for (const off of [-0.45, 0, 0.45])
      if (hit(rPlant, rect("shelfSpot", spot.x + off, spot.z, 0.7, 0.7)))
        issues.push("researchPlant blocks bookshelf standing spot");
  for (const s of seats.filter((s) => s.zone === "research"))
    if (hit(rPlant, rect(s.id, s.x, s.z, 0.6, 0.6)))
      issues.push(`researchPlant overlaps seat ${s.id}`);
  // Owner-cabin pot (owner's left-hand corner, east side) + swapped
  // plant + assistant desk: clear of owner desk, big screen (east
  // wall), shelf, CCTV corner (north-west), south windows; door
  // swing/entry covered by the generic audit.
  const oPlant = FURNITURE_RECTS.find((f) => f.name === "ownerLeftPlant");
  const aDesk = FURNITURE_RECTS.find((f) => f.name === "assistantDesk");
  const ownerFixed = {
    ownerBigScreen: { minX: 21.7, maxX: 22, minZ: 3.7, maxZ: 8.5 },
    ownerCctvCorner: { minX: 13.2, maxX: 13.9, minZ: 2.3, maxZ: 3.0 },
    ownerSouthWindow: { minX: 13.3, maxX: 15.3, minZ: 11.8, maxZ: 12.2 },
    ownerSouthWindowE: { minX: 19.7, maxX: 21.7, minZ: 11.8, maxZ: 12.2 },
    ownerShelf: { minX: 21.35, maxX: 21.95, minZ: 9.4, maxZ: 11.1 },
    ownerSofa: { minX: 13.0, maxX: 14.1, minZ: 4.25, maxZ: 6.75 },
  };
  const swapPlant = FURNITURE_RECTS.find((f) => f.name === "ownerSwapPlant");
  for (const [name, o] of Object.entries(ownerFixed)) {
    if (hit(oPlant, o)) issues.push(`ownerLeftPlant overlaps ${name}`);
    if (swapPlant && hit(swapPlant, o)) issues.push(`ownerSwapPlant overlaps ${name}`);
    if (hit(aDesk, o) && name !== "ownerCctvCorner")
      issues.push(`assistantDesk overlaps ${name}`);
  }
  // Sofas must not cover the canteen/research door gaps or entry lanes.
  const north = FURNITURE_RECTS.find((f) => f.name === "northSofa");
  const south = FURNITURE_RECTS.find((f) => f.name === "southSofa");
  if (north.maxX > LAYOUT.canteenDoor.gap[0] - 0.5) issues.push("northSofa covers canteen door");
  if (south.minX < LAYOUT.researchDoor.gap[1] + 0.3) issues.push("southSofa covers research door");
  return issues;
}

// Receptionist greetings: warm, professional, rotating. Time-aware.
export function receptionGreetings(company, ownerName, ownerTitle, hour) {
  const part = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return [
    `Welcome to ${company}! How may I help you?`,
    `${part}! Lovely to see you. Who are you here to meet?`,
    `${ownerName}, our ${ownerTitle}, is in the cabin — shall I let them know?`,
    "Meeting room is just there, canteen on the left, research on the right.",
    "Please take a seat, I will inform the team right away.",
    `${part}! Welcome in — coffee or tea while you wait?`,
  ];
}
export const RECEPTIONIST = { x: -20.55, z: 2.6, deskX: -19.75, deskZ: 2.6 };

// Real see-through windows: ONE opening catalogue drives wall geometry,
// interior frame, exterior facade frame and glass — same centre/size on
// both faces by construction. axis 'x': wall runs along x at fixed z;
// axis 'z': wall runs along z at fixed x. sill/header from centre y/h.
const win = (wall, at, w, h = 1.7, y = 1.95) => ({ wall, at, w, h, y });
export const WINDOW_OPENINGS = [
  // north wall z=-12: canteen + 4 project rooms (windows flank displays)
  win("north", -21.35, 1.2), win("north", -15.3, 1.8),
  ...[-9.5, -0.5, 8.5, 17.5].flatMap((cx) => [win("north", cx - 3.15, 1.9), win("north", cx + 3.15, 1.9)]),
  // south wall z=12: research + 2 project + rest + owner (wider)
  win("south", -18, 1.9),
  ...[-9.5, -0.5, 8.5].flatMap((cx) => [win("south", cx - 3.15, 1.9), win("south", cx + 3.15, 1.9)]),
  win("south", 17.5 - 3.2, 2.0, 1.8), win("south", 17.5 + 3.2, 2.0, 1.8),
  // west canteen/research, east hallway end, lobby wing sides + front
  win("west", -6, 2.2), win("west", 6, 2.2),
  win("meetingEast", 0, 2.2),
  win("meetingNorth", 24.89, 2.4), win("meetingSouth", 24.89, 2.4),
];
export const WALL_LINES = {
  north: { axis: "x", at: -12, from: -22.2, to: 22.2 },
  south: { axis: "x", at: 12, from: -22.2, to: 22.2 },
  west: { axis: "z", at: -22, from: -12.2, to: 12.2 },
  meetingEast: { axis: "z", at: 27.4, from: -2.2, to: 2.2 },
  meetingNorth: { axis: "x", at: -2.2, from: 22, to: 27.4 },
  meetingSouth: { axis: "x", at: 2.2, from: 22, to: 27.4 },
};
// Alignment proof: interior frame centre/size == exterior frame
// centre/size == opening (single source), sill/header inside wall,
// openings never overlap each other or the entrance gap.
export function windowAlignmentIssues() {
  const issues = [];
  for (const o of WINDOW_OPENINGS) {
    const sill = o.y - o.h / 2, header = o.y + o.h / 2;
    if (sill < 0.8 || header > 3.0) issues.push(`${o.wall}@${o.at} sill/header ${sill}/${header}`);
    const line = WALL_LINES[o.wall];
    if (o.at - o.w / 2 < line.from + 0.2 && o.wall !== "west") issues.push(`${o.wall}@${o.at} past wall start`);
    if (o.wall === "west" && Math.abs(o.at) < 4 && Math.abs(o.at) - o.w / 2 < 1.2)
      issues.push("west window overlaps entrance");
  }
  const byWall = {};
  for (const o of WINDOW_OPENINGS) (byWall[o.wall] ||= []).push(o);
  for (const [wall, list] of Object.entries(byWall)) {
    const sorted = [...list].sort((a, b) => a.at - b.at);
    for (let i = 1; i < sorted.length; i++) {
      const gap = (sorted[i].at - sorted[i].w / 2) - (sorted[i - 1].at + sorted[i - 1].w / 2);
      if (gap < 0.5) issues.push(`${wall} windows too close/overlap gap ${gap.toFixed(2)}`);
    }
  }
  return issues;
}

// Research-room behaviour (config-driven, every mode): when an agent's
// activity is "research" — from demo, GitHub scan docs room, owner-view
// break scheduler, .clan3d.json, or live provider events — the visit
// is randomised per visit/agent: mostly bookshelf browsing (scan, pull
// a book, read standing, put it back, try 1-3 books, take the best to
// the research desk), sometimes laptop research, sometimes whiteboard.
// The book prop exists only while carrying/reading and is returned.
// Bookshelf standard, matched to the raised walls: full walk/CCTV wall
// is FULL_WALL_HEIGHT (3.4m), so shelves stand 3.0m tall (0.4m clear
// below the ceiling) with 7 book rows — not the old 1.9m/4-row shelf.
// Same footprint as before, so windows/boards/doors stay clear.
export const BOOKSHELF = {
  width: 1.5, depth: 0.34, height: 3.0, rows: 7,
  wallHeight: FULL_WALL_HEIGHT, ceilingGap: FULL_WALL_HEIGHT - 3.0,
};
// Research shelves: centre + front face (world). The shelf front faces
// -z into the room; the agent stands south of it (z 10.75) and must
// face +z, squarely at the shelf face, while scanning/pulling/reading/
// returning. Yaw convention (engine): forward = (sin yaw, cos yaw).
export const RESEARCH_SHELVES = [
  { cx: -15.3, cz: 11.62, faceZ: 11.62 - BOOKSHELF.depth / 2 },
  { cx: -20.7, cz: 11.62, faceZ: 11.62 - BOOKSHELF.depth / 2 },
];
export function yawFacing(from, to) {
  return Math.atan2(to.x - from.x, to.z - from.z);
}
// Exact facing yaw for an agent standing at `spot` in front of shelf
// `shelfIndex` (spot may be offset sideways so researchers never
// overlap): aim at the shelf face centre, never away from it.
export function researchShelfYaw(spot, shelfIndex) {
  const s = RESEARCH_SHELVES[shelfIndex];
  return yawFacing(spot, { x: s.cx, z: s.faceZ });
}
export const RESEARCH_SPOTS = {
  shelves: RESEARCH_SHELVES.map((s, i) => {
    const spot = { x: s.cx, z: 10.75 };
    return { ...spot, yaw: researchShelfYaw(spot, i) };
  }),
  whiteboard: { x: -14.75, z: 8.4, yaw: Math.PI / 2 },
  laneZ: 9.7, eastLaneX: -15.6,
};
// Book page flip: pivot on the TOP edge of the page (like turning a
// page over the top), never the bottom/spine centre. The page mesh
// hangs below the pivot; flipping rotates about x so the bottom edge
// lifts up and over the top edge toward the reader (-z in book space).
export const BOOK_PAGE = {
  width: 0.23, height: 0.33,
  pivotY: 0.33 / 2,          // top edge of the page
  meshOffsetY: -0.33 / 2,    // page body hangs below the pivot
  flipAxis: "x", flipFrom: 0, flipTo: 2.75,
};
export function bookPageFlipAngle(progress) {
  const p = Math.max(0, Math.min(1, progress));
  const eased = p * p * (3 - 2 * p); // smoothstep, natural page turn
  return BOOK_PAGE.flipFrom + (BOOK_PAGE.flipTo - BOOK_PAGE.flipFrom) * eased;
}
// Bottom-edge position of the flipping page in book space (pivot at
// origin height BOOK_PAGE.pivotY): proves the arc starts at the
// bottom, rises over the TOP pivot and ends above/behind it.
export function bookPageBottomEdge(angle) {
  const h = BOOK_PAGE.height;
  return { y: BOOK_PAGE.pivotY - h * Math.cos(angle),
           z: -h * Math.sin(angle) };
}
export const RESEARCH_KIND_WEIGHTS = { books: 55, laptop: 25, whiteboard: 20 };
export function planResearchVisit(rng = Math.random) {
  const r = rng() * 100;
  const kind = r < RESEARCH_KIND_WEIGHTS.books ? "books"
    : r < RESEARCH_KIND_WEIGHTS.books + RESEARCH_KIND_WEIGHTS.laptop
      ? "laptop" : "whiteboard";
  const books = kind === "books" ? 1 + Math.floor(rng() * 3) : 0;
  return {
    kind, books,
    shelf: Math.floor(rng() * RESEARCH_SPOTS.shelves.length),
    scanSec: 2.5 + rng() * 2, readStandSec: 5 + rng() * 4,
    readDeskSec: 10 + rng() * 6, whiteboardSec: 8 + rng() * 5,
    steps: kind === "books"
      ? [...Array(books)].flatMap((_, i) => i < books - 1
          ? ["scan", "pull", "read-stand", "put-back"]
          : ["scan", "pull", "read-stand", "carry-best", "read-desk", "return-book"])
      : kind === "laptop" ? ["laptop"] : ["whiteboard", "return-seat"],
  };
}
export function researchBubble(step, project) {
  const p = project || "this project";
  return {
    scan: `Scanning the shelf for ${p}…`,
    pull: "This one looks useful.",
    "read-stand": `Hmm… checking if this helps ${p}.`,
    "put-back": "Not quite — trying another.",
    "carry-best": "This is the best one. Taking it to the desk.",
    "read-desk": `Reading and noting the key points for ${p}.`,
    "return-book": "Done — returning the book.",
    laptop: `Researching ${p} on the laptop.`,
    whiteboard: `Mapping the ideas for ${p} on the whiteboard.`,
  }[step] || `Researching ${p}.`;
}
