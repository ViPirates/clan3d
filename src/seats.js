// Clan3D seat allocation — every shared seat is a distinct reserved slot.
// Pure module (browser + Node tests). Coordinates are world metres in the
// engine's office layout (src/engine.js); yaw is the facing direction
// (0 = +z, PI = -z, PI/2 = +x, -PI/2 = -x).
//
// Rule: agents sit BESIDE each other, never overlapping. An agent
// reserves a seat before walking to it. If the preferred zone is full the
// agent overflows to the next zone in the preference chain, and if every
// zone is full it waits standing at a marked waiting spot (queue) — it
// never shares or stacks on another agent's seat.

export const MIN_SEAT_SPACING = 0.75; // metres between seated agents

function seat(id, zone, x, z, yaw, extra = {}) {
  return { id, zone, x, z, yaw, ...extra };
}

// Rest room (lounge centre x=8.5): 3-seat gaming sofa facing the TV,
// two beanbags flanking, second 3-seat sofa behind. Only the first sofa
// holds controllers (3 controllers exist: 2 docked + 1 on the table);
// beanbag/second-sofa agents watch.
export const SEAT_CATALOGUE = [
  // gaming sofa, cushions beside each other (0.96m apart)
  seat("gaming-sofa-1", "gaming", 7.54, 8.03, 0, { controller: true }),
  seat("gaming-sofa-2", "gaming", 8.5, 8.03, 0, { controller: true }),
  seat("gaming-sofa-3", "gaming", 9.46, 8.03, 0, { controller: true }),
  // beanbags angled toward the TV (watching, no controller)
  seat("gaming-bean-1", "gaming", 5.85, 9.1, Math.atan2(2.65, 2.7)),
  seat("gaming-bean-2", "gaming", 11.15, 9.1, Math.atan2(-2.65, 2.7)),
  // second sofa behind the first, facing the TV (watching)
  seat("rest-sofa2-1", "gaming", 7.67, 5.93, 0),
  seat("rest-sofa2-2", "gaming", 8.5, 5.93, 0),
  seat("rest-sofa2-3", "gaming", 9.33, 5.93, 0),
  // canteen: three round tables, two chairs each facing the table
  seat("canteen-t1-w", "canteen", -21.25, -7.9, Math.PI / 2),
  seat("canteen-t1-e", "canteen", -19.35, -7.9, -Math.PI / 2),
  seat("canteen-t2-w", "canteen", -18.45, -6.7, Math.PI / 2),
  seat("canteen-t2-e", "canteen", -16.55, -6.7, -Math.PI / 2),
  // table 3 shifted left (west) with the canteen door now on the right
  seat("canteen-t3-w", "canteen", -20.55, -9.7, Math.PI / 2),
  seat("canteen-t3-e", "canteen", -18.65, -9.7, -Math.PI / 2),
  // research / learning room: shared table, three chairs per side
  seat("research-n1", "research", -16.8, 8.85, Math.PI),
  seat("research-n2", "research", -18, 8.85, Math.PI),
  seat("research-n3", "research", -19.2, 8.85, Math.PI),
  seat("research-s1", "research", -16.8, 6.55, 0),
  seat("research-s2", "research", -18, 6.55, 0),
  seat("research-s3", "research", -19.2, 6.55, 0),
  // meeting room (enlarged, enclosed): three chairs per side of the
  // 2.8x1.3 table centred (24.89,0) in east meeting wing; anchors = exact chair spots
  seat("meeting-s1", "meeting", 23.89, 0.95, Math.PI),
  seat("meeting-s2", "meeting", 24.89, 0.95, Math.PI),
  seat("meeting-s3", "meeting", 25.89, 0.95, Math.PI),
  seat("meeting-n1", "meeting", 23.89, -0.95, 0),
  seat("meeting-n2", "meeting", 24.89, -0.95, 0),
  seat("meeting-n3", "meeting", 25.89, -0.95, 0),
  // lobby waiting sofa (3 cushions), shifted east/narrowed so it
  // never covers the research-room door gap x[-18.85,-17.15]
  seat("lobby-sofa-1", "lobby", -16.3, 3.27, Math.PI),
  seat("lobby-sofa-2", "lobby", -15.5, 3.27, Math.PI),
  seat("lobby-sofa-3", "lobby", -14.7, 3.27, Math.PI),
  // owner-cabin beverage counter: ONE reserved brew spot east of the
  // coffee machine, so assistant/receptionist coffee service can
  // never double-book the counter or overlap at it
  seat("coffee-brew", "coffee", 14.35, 7.55, -Math.PI / 2),
];

// Standing waiting spots (queue) — used only when every seat zone in the
// preference chain is full. Spaced 1.1m apart along the rest-room door /
// lobby wall so waiting agents never overlap either.
export const WAITING_SPOTS = [
  { id: "wait-1", x: 4.6, z: 3.4, yaw: 0 },
  { id: "wait-2", x: 5.7, z: 3.4, yaw: 0 },
  { id: "wait-3", x: 6.8, z: 3.4, yaw: 0 },
  { id: "wait-4", x: 10.2, z: 3.4, yaw: 0 },
  { id: "wait-5", x: 11.3, z: 3.4, yaw: 0 },
  { id: "wait-6", x: 12.4, z: 3.4, yaw: 0 },
];

// Overflow preference chains per requested activity. Rest/gaming first,
// then canteen, then research/learning, then lobby, then waiting queue —
// exactly that order. Other activities overflow sensibly too.
export const OVERFLOW_CHAINS = {
  gaming: ["gaming", "play", "canteen", "research", "lobby"],
  play: ["play", "gaming", "canteen", "research", "lobby"],
  rest: ["gaming", "canteen", "research", "lobby"],
  canteen: ["canteen", "lobby", "research", "gaming"],
  research: ["research", "meeting", "lobby"],
  meeting: ["meeting", "research", "lobby"],
  lobby: ["lobby", "canteen", "research"],
};

export function createSeatAllocator(catalogue = SEAT_CATALOGUE, waitingSpots = WAITING_SPOTS) {
  const seats = catalogue.map(s => ({ ...s, reservedBy: null }));
  const spots = waitingSpots.map(s => ({ ...s, reservedBy: null }));
  const byAgent = new Map(); // agentId -> {kind:'seat'|'waiting', id, zone?, activity}
  const queue = [];          // agentIds waiting for a seat, FIFO

  function release(agentId) {
    const held = byAgent.get(agentId);
    if (!held) return null;
    const pool = held.kind === "seat" ? seats : spots;
    const slot = pool.find(s => s.id === held.id);
    if (slot && slot.reservedBy === agentId) slot.reservedBy = null;
    byAgent.delete(agentId);
    const qi = queue.indexOf(agentId);
    if (qi >= 0) queue.splice(qi, 1);
    return held;
  }

  // Reserve a seat for agentId wanting `activity`. Returns
  // {kind:'seat', seat, zone, overflowed} or {kind:'waiting', spot, queuePosition}
  // or null when even the waiting spots are full (caller keeps agent at desk).
  function reserve(agentId, activity) {
    release(agentId); // changing activity frees the old seat first
    const promotions = promoteQueue(); // queued agents get first claim (FIFO)
    const chain = OVERFLOW_CHAINS[activity] || [activity];
    for (const zone of chain) {
      const free = seats.find(s => s.zone === zone && !s.reservedBy);
      if (free) {
        free.reservedBy = agentId;
        const held = { kind: "seat", id: free.id, zone, activity };
        byAgent.set(agentId, held);
        return { kind: "seat", seat: free, zone, overflowed: zone !== chain[0], promotions };
      }
    }
    const spot = spots.find(s => !s.reservedBy);
    if (!spot) return null;
    spot.reservedBy = agentId;
    byAgent.set(agentId, { kind: "waiting", id: spot.id, activity });
    queue.push(agentId);
    return { kind: "waiting", spot, queuePosition: queue.length, promotions };
  }

  // After a seat is released, offer freed seats to queued agents (FIFO).
  // Returns [{agentId, seat, zone}] promotions the caller should walk over.
  function promoteQueue() {
    const promotions = [];
    for (const agentId of [...queue]) {
      const held = byAgent.get(agentId);
      if (!held || held.kind !== "waiting") continue;
      const chain = OVERFLOW_CHAINS[held.activity] || [held.activity];
      let placed = null;
      for (const zone of chain) {
        const free = seats.find(s => s.zone === zone && !s.reservedBy);
        if (free) { placed = { free, zone }; break; }
      }
      if (!placed) continue;
      release(agentId);
      placed.free.reservedBy = agentId;
      byAgent.set(agentId, { kind: "seat", id: placed.free.id, zone: placed.zone, activity: held.activity });
      promotions.push({ agentId, seat: placed.free, zone: placed.zone });
    }
    return promotions;
  }

  return {
    reserve,
    release: (agentId) => { const h = release(agentId); return { released: h, promotions: promoteQueue() }; },
    promoteQueue,
    heldBy: (agentId) => byAgent.get(agentId) || null,
    seatOf: (agentId) => {
      const h = byAgent.get(agentId);
      return h && h.kind === "seat" ? seats.find(s => s.id === h.id) : null;
    },
    occupancy: () => seats.filter(s => s.reservedBy)
      .map(s => ({ seatId: s.id, zone: s.zone, agentId: s.reservedBy, x: s.x, z: s.z })),
    waiting: () => [...queue],
    freeCount: (zone) => seats.filter(s => s.zone === zone && !s.reservedBy).length,
    capacity: (zone) => seats.filter(s => s.zone === zone).length,
    seats: () => seats.map(s => ({ ...s })),
  };
}

// Numeric proof helper: smallest pairwise distance between occupied seats.
export function minPairwiseDistance(points) {
  let min = Infinity;
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++)
      min = Math.min(min, Math.hypot(points[i].x - points[j].x, points[i].z - points[j].z));
  return min;
}
