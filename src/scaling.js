// Smart auto-resizing office — deterministic scaling standard.
// Default = current office (6 project rooms, 1 floor, 49.8m long).
// Overflow beyond the default 6 rooms uses ONE of two strategies
// (config choice, campus is default):
//  - "campus" (default): extra projects go to ANOTHER BUILDING nearby
//    — small annex offices with only agent rooms, same setup, walk +
//    3D/top view, animated doors, real windows, CCTV, parking, and a
//    courtyard walk path from the main entrance around to the annex.
//  - "floor" (alternative, retained): extra projects go to furnished
//    upper floors on the main building with a proper staircase that
//    agents and the walk player climb, floor cutaway toggle, CCTV.
// Rooms are added in even/pair increments for symmetry. An empty
// agent room at default size becomes a PLAY AREA until needed.
// Fixed core never moves: reception, canteen, research, rest,
// meeting, owner cabin, hallway (main building only; annexes are
// agent rooms + small lobby/corridor, no duplicated core).
export const SCALING = {
  defaultRooms: 6, roomsPerPair: 2, pairLengthM: 9,
  baseLengthM: 49.8, widthM: 24.4, maxRoomsPerFloor: 10,
  maxLengthM: 76.8, floorHeightM: 3.6, maxRenderedRooms: 24,
  minRoom: { w: 8.6, d: 9.6 }, minWalkwayM: 0.88, doorWidthM: 1.0,
  windowMin: { w: 1.2, h: 1.7, sill: 1.1 },
  defaultStrategy: "campus", strategies: ["campus", "floor"],
  annex: { maxRooms: 12, lobbyM: 4.8, courtyardGapM: 14, pathWidthM: 3 },
};
// The 6 main-building room slots exactly as rendered (north x4, south x2;
// south cx 8.5 = rest room, cx 17.5 = owner cabin).
export const MAIN_SLOTS = [
  { side: -1, cx: -9.5 }, { side: -1, cx: -0.5 }, { side: -1, cx: 8.5 },
  { side: -1, cx: 17.5 }, { side: 1, cx: -9.5 }, { side: 1, cx: -0.5 },
];
// Upper-floor room slots (10 per floor): west pair above canteen /
// research, then north/south pairs above the main rooms, rest room
// and owner cabin.
export const UPPER_SLOTS = [
  { side: -1, cx: -18 }, { side: 1, cx: -18 },
  { side: -1, cx: -9.5 }, { side: 1, cx: -9.5 },
  { side: -1, cx: -0.5 }, { side: 1, cx: -0.5 },
  { side: -1, cx: 8.5 }, { side: 1, cx: 8.5 },
  { side: -1, cx: 17.5 }, { side: 1, cx: 17.5 },
];
const MAIN_MIN_X = -22, MAIN_MAX_X = 27.4, HALF_W = SCALING.widthM / 2;
const CORE_ROOMS = ["reception", "canteen", "research", "rest", "meeting", "owner", "hallway"];

function annexLengthM(rooms) {
  return SCALING.annex.lobbyM + (rooms / 2) * SCALING.pairLengthM;
}
function placement(index, buildingId, floor, cx, side, y) {
  return {
    index, buildingId, floor, cx, side, y,
    door: { x: cx, z: side * 2.7, y },
    corridor: { x: cx, z: 0, y },
    inside: { x: cx, z: side * 7.6, y },
    rect: {
      minX: cx === -18 ? -22 : cx - 4.45, maxX: cx === -18 ? -14 : cx + 4.45,
      minZ: side < 0 ? -12 : 2, maxZ: side < 0 ? -2 : 12,
    },
  };
}

// Stairwell geometry shared by the rendered flight, agent routes and
// the walk player. The flight is 1.5m wide in the hallway north lane:
// with a 0.34m player radius the free centre lane is ~0.7m wide
// (the old 1.1m flight + fat side colliders left ~0.1m — unclimbable).
export const STAIRWELL = {
  centerZ: -1.2, widthM: 1.5, minZ: -1.95, maxZ: -0.45,
  entryX: 12.1, topX: 17.62, landingMaxX: 18.8,
  southRailZ: -0.48, guardZ: -0.45, guardMaxX: 16.9,
  playerRadiusM: 0.34,
};
// The two upper rooms nearest the stair landing (east pair). Both
// always get a proper animated door on every upper floor, even
// before an agent occupies the room — the rooms exist in the
// packed facade/partitions, so a missing door reads as a bug.
export const STAIR_SIDE_ROOMS = [
  { side: -1, cx: 17.5 }, { side: 1, cx: 17.5 },
];
// See-through window in the staircase/landing east wall, facing
// east toward the annex/courtyard side. Same sill/header/frame
// standard as every other real window (packed wall, no painted
// panel, glass depthWrite off in the engine).
export const STAIRCASE_WINDOW = {
  wallX: 22, centerZ: 0, widthM: 1.8, sillM: 1.1, headerM: 2.8,
  direction: "east-annex",
};
// Free interval for the player centre across the flight: north
// corridor wall collider (z=-2, thickness 0.18) to the thin south
// rail collider. Must stay comfortably positive or joystick/WASD
// climbing scrapes to a halt.
export function stairCentreLane() {
  const r = STAIRWELL.playerRadiusM;
  const min = -2 + 0.09 + r;                 // wall face + radius
  const max = STAIRWELL.southRailZ - 0.04 - r; // rail collider + radius
  return { min, max, width: max - min, centre: STAIRWELL.centerZ };
}
// Ground height on the staircase/landing, or null outside it. The
// flight serving the player's current height is chosen from
// currentY, so the same stacked flight climbs 1->2 and 2->3 and
// descends back. Landing (x >= topX) is flat at the upper floor.
export function stairGroundY(x, z, currentY = 0, floors = 2) {
  if (floors < 2) return null;
  if (z < STAIRWELL.minZ || z > STAIRWELL.maxZ) return null;
  if (x < STAIRWELL.entryX - 0.4 || x > STAIRWELL.landingMaxX) return null;
  const H = SCALING.floorHeightM;
  const frac = Math.max(0, Math.min(1,
    (x - STAIRWELL.entryX) / (STAIRWELL.topX - STAIRWELL.entryX)));
  const base = Math.max(0, Math.min((floors - 2) * H,
    Math.round(((currentY || 0) - frac * H) / H) * H));
  return base + frac * H;
}
// Walk-camera eye height follows the ACTUAL height under the player:
// on the flight it rises/falls with every step of the ramp, flat on
// the landing and on each floor — never stuck at a fixed middle
// height while climbing. Recomputed from position every frame.
export const WALK_EYE_HEIGHT_M = 1.62;
export function stairEyeY(x, z, currentY = 0, floors = 2) {
  const gy = stairGroundY(x, z, currentY, floors);
  const H = SCALING.floorHeightM;
  const ground = gy != null ? gy : Math.max(0,
    Math.min(Math.max(0, (floors - 1) * H),
      Math.round((currentY || 0) / H) * H));
  return ground + WALK_EYE_HEIGHT_M;
}
// Dedicated staircase CCTV, framed by stair height: mounted above
// the landing at upper-floor ceiling height, looking down the full
// flight so entry, mid-flight and landing are all in frame (the old
// corridor feed cut the flight at its middle height).
export function staircaseCctvFrame(floor = 2) {
  const H = SCALING.floorHeightM;
  const Y = (floor - 1) * H, baseY = Y - H;
  return {
    pos: { x: 20.7, y: Y + 2.85, z: 1.35 },
    look: { x: 13.2, y: baseY + 1.05, z: STAIRWELL.centerZ },
    fov: 55, near: 0.1, far: 16,
    bounds: { minX: STAIRWELL.entryX - 0.4, maxX: 21,
      minZ: -2, maxZ: 2 },
    covers: {
      entry: { x: STAIRWELL.entryX, y: baseY, z: STAIRWELL.centerZ },
      mid: { x: (STAIRWELL.entryX + STAIRWELL.topX) / 2,
        y: baseY + H / 2, z: STAIRWELL.centerZ },
      landing: { x: 18.05, y: Y, z: STAIRWELL.centerZ },
    },
  };
}

export function planOffice({ roomsNeeded = 6, agents = 0, strategy } = {}) {
  const strat = SCALING.strategies.includes(strategy) ? strategy : SCALING.defaultStrategy;
  const needed = Math.max(1, Math.ceil(roomsNeeded));
  // Pair increments, symmetry; rendered cap keeps the office usable.
  const even = Math.min(SCALING.maxRenderedRooms,
    Math.max(SCALING.defaultRooms, Math.ceil(needed / 2) * 2));
  const occupied = Math.min(needed, even);
  const playArea = even === SCALING.defaultRooms && occupied < SCALING.defaultRooms
    ? { roomIndex: occupied, convertsBackWhen: `roomsNeeded >= ${SCALING.defaultRooms}` }
    : null;
  const parkingBays = even + 1; // one staff bay per room + owner reserved
  const placements = MAIN_SLOTS.map((s, i) => placement(i, "main", 1, s.cx, s.side, 0));
  const mainBuilding = {
    id: "main", kind: "main", rooms: Math.min(even, SCALING.defaultRooms), floors: 1,
    lengthM: SCALING.baseLengthM, widthM: SCALING.widthM, agentRoomsOnly: false,
    rect: { minX: MAIN_MIN_X, maxX: MAIN_MAX_X, minZ: -HALF_W, maxZ: HALF_W },
    entrance: { x: MAIN_MIN_X, z: 0 }, eastDoor: { x: MAIN_MAX_X, z: 0 },
    doors: 15, windows: 24, cctv: 13, parkingBays: 7, coreRooms: CORE_ROOMS,
  };

  if (strat === "floor") {
    const overflow = Math.max(0, even - SCALING.defaultRooms);
    const floors = 1 + Math.ceil(overflow / SCALING.maxRoomsPerFloor);
    for (let i = SCALING.defaultRooms; i < even; i++) {
      const up = i - SCALING.defaultRooms;
      const floor = 2 + Math.floor(up / SCALING.maxRoomsPerFloor);
      const s = UPPER_SLOTS[up % SCALING.maxRoomsPerFloor];
      placements.push(placement(i, "main", floor, s.cx, s.side,
        (floor - 1) * SCALING.floorHeightM));
    }
    mainBuilding.floors = floors;
    mainBuilding.rooms = even;
    // Occupied upper rooms get doors, plus both stair-side rooms on
    // every upper floor even when unoccupied (no double count when
    // a stair-side room is occupied), plus one staircase window
    // per upper floor facing the annex side.
    const stairOccupied = placements.filter(p => p.floor > 1 &&
      STAIR_SIDE_ROOMS.some(s => s.cx === p.cx && s.side === p.side)).length;
    mainBuilding.doors = 15 + overflow +
      Math.max(0, (floors - 1) * STAIR_SIDE_ROOMS.length - stairOccupied);
    mainBuilding.windows = 24 + overflow * 2 + Math.max(0, floors - 1);
    mainBuilding.cctv = 13 + overflow + (floors - 1) * 2; // corridor + staircase cam per upper floor
    const stairs = floors > 1 ? {
      x: 14.7, z: STAIRWELL.centerZ, widthM: STAIRWELL.widthM, landingM: 1.5,
      flights: Array.from({ length: floors - 1 }, (_, f) => ({
        fromFloor: f + 1, toFloor: f + 2,
        route: stairRoute(f + 2),
      })),
      route: stairRoute(2),
    } : null;
    return {
      strategy: strat, roomsNeeded: needed, rooms: even, floors,
      roomsPerFloor: floors > 1 ? SCALING.maxRoomsPerFloor : SCALING.defaultRooms,
      lengthM: SCALING.baseLengthM, widthM: SCALING.widthM,
      heightM: floors * SCALING.floorHeightM,
      tier: floors > 1 ? "two-floor" : "default",
      playArea, parkingBays, buildings: [mainBuilding], campus: null,
      stairs, placements,
      city: { eastRoadX: 41, eastFootpathX: 39.8, neighbourShiftM: 0,
        parkingRows: ["meeting-left", "meeting-right"], mapMaxX: 71,
        northRoadZ: -27, southRoadZ: 16 },
      coreRooms: CORE_ROOMS,
    };
  }

  // Campus strategy (default): overflow beyond the default 6 rooms
  // goes to annex building(s) east of the main building, separated by
  // a courtyard. Each annex holds up to 12 agent rooms (pairs,
  // north/south of its corridor) plus a small lobby.
  const buildings = [mainBuilding];
  let overflow = even - SCALING.defaultRooms;
  let cursorX = MAIN_MAX_X, annexIndex = 0, roomIndex = SCALING.defaultRooms;
  const paths = [];
  while (overflow > 0) {
    annexIndex++;
    const rooms = Math.min(overflow, SCALING.annex.maxRooms);
    const aLen = annexLengthM(rooms);
    const minX = cursorX + SCALING.annex.courtyardGapM;
    const rect = { minX, maxX: minX + aLen, minZ: -HALF_W, maxZ: HALF_W };
    const id = `annex-${annexIndex}`;
    buildings.push({
      id, kind: "annex", rooms, floors: 1,
      lengthM: aLen, widthM: SCALING.widthM, agentRoomsOnly: true,
      rect, entrance: { x: minX, z: 0 }, eastDoor: { x: minX + aLen, z: 0 },
      doors: rooms + 4, windows: rooms * 2 + 2, cctv: rooms + 1,
      parkingBays: rooms, coreRooms: [],
      smallOffice: { lobbyM: SCALING.annex.lobbyM, corridor: true,
        roomsOnly: true, walkView: true, topView: true },
    });
    for (let i = 0; i < rooms; i++) {
      const side = i % 2 === 0 ? -1 : 1, pair = Math.floor(i / 2);
      const cx = minX + SCALING.annex.lobbyM + pair * SCALING.pairLengthM + 4.3;
      placements.push(placement(roomIndex++, id, 1, cx, side, 0));
    }
    paths.push({
      from: "main", to: id, widthM: SCALING.annex.pathWidthM,
      rect: { minX: -25.5, maxX: minX, minZ: 12.3, maxZ: 15.3 },
      route: campusRouteTo(minX),
    });
    overflow -= rooms;
    cursorX = minX + aLen;
  }
  const campusMaxX = cursorX;
  const eastRoadX = buildings.length > 1 ? campusMaxX + 14.2 : 41;
  const parkingLots = buildings.slice(1).map(b => ({
    building: b.id, bays: b.parkingBays,
    rect: { minX: b.rect.minX + 2, maxX: b.rect.maxX - 2, minZ: -15.4, maxZ: -13.0 },
  }));
  return {
    strategy: strat, roomsNeeded: needed, rooms: even, floors: 1,
    roomsPerFloor: SCALING.defaultRooms,
    lengthM: SCALING.baseLengthM, widthM: SCALING.widthM,
    heightM: SCALING.floorHeightM,
    tier: buildings.length > 1 ? "campus" : "default",
    playArea, parkingBays, buildings, placements,
    campus: buildings.length > 1 ? {
      buildings: buildings.length, annexBuildings: buildings.length - 1,
      overflowRooms: even - SCALING.defaultRooms, paths, parkingLots,
      walkRoute: paths[paths.length - 1].route,
      bounds: { minX: MAIN_MIN_X, maxX: campusMaxX, minZ: -HALF_W, maxZ: HALF_W },
    } : null,
    stairs: null,
    city: { eastRoadX, eastFootpathX: eastRoadX - 1.2,
      neighbourShiftM: eastRoadX - 41,
      parkingRows: ["meeting-left", "meeting-right",
        ...buildings.slice(1).map(b => `${b.id}-north`)],
      mapMaxX: eastRoadX + 30, northRoadZ: -27, southRoadZ: 16 },
    coreRooms: CORE_ROOMS,
  };
}

// Stair flight route from the floor below up to `floor` (y in metres).
// Flight runs east along the hallway north lane (z=-1.2), landing at
// the top, then steps into the upper corridor.
export function stairRoute(floor) {
  const y = (floor - 1) * SCALING.floorHeightM;
  return [
    { x: 11.4, z: 0, y: y - SCALING.floorHeightM },
    { x: 12.0, z: STAIRWELL.centerZ, y: y - SCALING.floorHeightM },
    { x: 14.7, z: STAIRWELL.centerZ, y: y - SCALING.floorHeightM / 2 },
    { x: 17.6, z: STAIRWELL.centerZ, y },
    { x: 17.6, z: 0, y },
  ];
}
// Courtyard route: main hallway -> lobby -> main entrance -> south
// campus path (clear of parking rows and annex walls) -> annex lobby.
export function campusRouteTo(annexMinX) {
  return [
    { x: -14, z: 0, y: 0 }, { x: -20.5, z: 0, y: 0 },
    { x: -23.2, z: 0, y: 0 }, { x: -25.5, z: 0, y: 0 },
    { x: -25.5, z: 13.8, y: 0 }, { x: annexMinX - 3, z: 13.8, y: 0 },
    { x: annexMinX - 3, z: 0, y: 0 }, { x: annexMinX + 2.4, z: 0, y: 0 },
  ];
}
// Route from a room's corridor point to the main hallway (z=0, y=0).
// Main rooms: already there. Annex: courtyard path. Upper floor:
// down the staircase flight by flight.
export function routeToMainHall(plan, place) {
  if (!place || (place.buildingId === "main" && place.floor === 1))
    return [{ x: place ? place.cx : 0, z: 0, y: 0 }];
  if (place.buildingId !== "main") {
    const b = plan.buildings.find(x => x.id === place.buildingId);
    const minX = b ? b.rect.minX : place.cx - 10;
    return [
      { x: place.cx, z: 0, y: 0 },
      { x: minX + 2.4, z: 0, y: 0 },
      ...campusRouteTo(minX).slice().reverse(),
    ];
  }
  const pts = [{ x: place.cx, z: 0, y: place.y }];
  for (let f = place.floor; f >= 2; f--) {
    pts.push({ x: 17.6, z: 0, y: (f - 1) * SCALING.floorHeightM });
    pts.push(...stairRoute(f).slice().reverse());
  }
  return pts;
}
// Route from the main hallway to a room's corridor point.
export function routeFromMainHall(plan, place) {
  return routeToMainHall(plan, place).slice().reverse();
}
// Full route between two rooms' corridor points (via main hallway
// when buildings/floors differ).
export function routeBetweenRooms(plan, from, to) {
  if (from.buildingId === to.buildingId && from.floor === to.floor)
    return [from.corridor, to.corridor];
  return [...routeToMainHall(plan, from), ...routeFromMainHall(plan, to)];
}

// Zero-overlap audit of the scaled plan: room rects per floor/building,
// buildings, courtyard paths, parking lots and shifted roads must
// never intersect (either strategy).
export function scalingAuditIssues(plan) {
  const issues = [];
  const hit = (a, b) => a.minX < b.maxX - 1e-9 && b.minX < a.maxX - 1e-9 &&
    a.minZ < b.maxZ - 1e-9 && b.minZ < a.maxZ - 1e-9;
  const rects = (plan.placements || []).map(p => ({
    name: `room${p.index + 1}`, floor: p.floor, building: p.buildingId, ...p.rect,
  }));
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++)
      if (rects[i].floor === rects[j].floor && rects[i].building === rects[j].building &&
          hit(rects[i], rects[j]))
        issues.push(`${rects[i].name} overlaps ${rects[j].name}`);
  const solids = (plan.buildings || []).map(b => ({ name: b.id, ...b.rect }));
  for (let i = 0; i < solids.length; i++)
    for (let j = i + 1; j < solids.length; j++)
      if (hit(solids[i], solids[j]))
        issues.push(`${solids[i].name} overlaps ${solids[j].name}`);
  for (const p of plan.campus?.paths || [])
    for (const s of solids)
      if (hit(p.rect, s)) issues.push(`path ${p.from}->${p.to} overlaps ${s.name}`);
  for (const lot of plan.campus?.parkingLots || []) {
    for (const s of solids)
      if (hit(lot.rect, s)) issues.push(`parking ${lot.building} overlaps ${s.name}`);
    for (const p of plan.campus?.paths || [])
      if (hit(lot.rect, p.rect)) issues.push(`parking ${lot.building} overlaps path`);
  }
  const road = { minX: plan.city.eastRoadX, maxX: plan.city.eastRoadX + 7, minZ: -24, maxZ: 44 };
  for (const s of solids)
    if (hit(s, road)) issues.push(`${s.name} overlaps east road`);
  if (plan.rooms % 2 !== 0) issues.push("rooms not in pairs");
  if ((plan.placements || []).length !== plan.rooms)
    issues.push(`placements ${(plan.placements || []).length} != plan rooms ${plan.rooms}`);
  const planned = (plan.buildings || []).reduce((s, b) => s + b.rooms, 0);
  if (plan.strategy === "campus" && planned !== plan.rooms)
    issues.push(`building rooms ${planned} != plan rooms ${plan.rooms}`);
  return issues;
}

// Floor-view switch states: Floor 1 -> Floor 2 -> ... -> Floor 1.
// There is deliberately NO "both floors" state: showing every floor
// stacked made the slab read as a transparent floor bottom. Label
// shows the CURRENT view (never the next one).
export function floorViewStates(maxFloor) {
  const n = Math.max(1, Math.floor(maxFloor) || 1);
  return Array.from({ length: n }, (_, i) => i + 1);
}
export function nextFloorView(current, maxFloor) {
  const states = floorViewStates(maxFloor);
  const i = states.indexOf(Number(current));
  return states[(i + 1) % states.length]; // legacy "both" -> Floor 1
}
export function floorViewLabel(state, maxFloor) {
  const n = Math.max(1, Math.floor(maxFloor) || 1);
  return `Floor ${Math.min(n, Math.max(1, Number(state) || 1))}`;
}
// Building layers at/below the selected floor are present: the
// selected floor top-open, floors below covered by their opaque slab
// with packed full-height walls. Floors above are hidden. (Rooms and
// agents are stricter in the engine: only the selected floor's.)
export function floorVisible(state, floor) {
  return Number(floor) <= Math.max(1, Number(state) || 1);
}
// Packed dollhouse layer plan: ONLY the selected floor is open
// (topOpen, walls cut to top-view height); floors below are visible
// as a packed building under the opaque slab (never see-through,
// never wall-scaled into a floating gap), floors above are hidden.
export function floorLayerPlan(state, maxFloor) {
  const n = Math.max(1, Math.floor(maxFloor) || 1);
  const open = Math.min(n, Math.max(1, Number(state) || 1));
  return Array.from({ length: n }, (_, i) => {
    const floor = i + 1;
    return {
      floor,
      visible: floor <= open,
      topOpen: floor === open,
      covered: floor < open,
      packedWalls: floor < open,
      wallScale: floor === open ? "top" : "full",
    };
  });
}
// Render-stability standard: caps that keep iPhone Safari from
// flickering/crashing, and minimum separation between stacked
// horizontal surfaces so nothing z-fights (ceiling vs slab etc.).
export const RENDER_STABILITY = {
  // FIXED pixel ratio for the whole session: NO adaptive quality at
  // all. Even monotonic step-down reallocates the drawing buffer
  // (blank/flash frame + top-view refit) up to 3x per session, and
  // load hovering near the threshold made frame times alternate
  // between two buffer sizes. 1.5 fixed is 44% fewer pixels than
  // the old cap-2 start (26% fewer than the 1.75 flicker round; iPhone
  // tab crashes are memory/fill driven, so crash headroom wins) (steadier frame pacing on iPhone) while
  // staying well above CSS resolution, so text stays crisp.
  fixedPixelRatio: 1.5, maxPixelRatio: 1.5, walkPixelRatio: 1.5,
  minPixelRatio: 1.5, adaptiveQuality: false, adaptiveStepUp: false,
  // 1024 over a campus-tight frustum, refreshed every 2nd frame
  // (2048 every frame was a full extra scene pass at 4x the texels;
  // was 1024 over 280m = 27cm texels,
  // normalBias 0.03 << texel: shadow acne shimmered on every move).
  // PCF (not PCFSoft) sampling: soft taps over the huge merged/
  // ground receivers were a major fill cost -> frame-time variance.
  shadowMapPx: 1024, shadowUpdateEveryFrames: 2, shadowBias: -0.0002, shadowNormalBias: 0.05,
  shadowType: "PCF", shadowRadius: 2,
  minSurfaceGapM: 0.03,
  ceilingYM: 3.32, slabThicknessM: 0.18, slabTopGapM: 0.02,
  // CCTV tile = full scene re-render + synchronous pixel readback +
  // full big-screen texture upload inside the frame: a periodic
  // hitch. Slower cadence, smaller target, never stacked with the
  // game/laptop texture uploads in the same frame.
  cctvTileSec: 3.0, cctvTileWalkSec: 6.0, cctvOverlaySec: 1.0,
  cctvTargetW: 192, cctvTargetH: 120,
  gameTexSec: 0.2, laptopTexSec: 0.8, laptopTexWalkSec: 1.4,
  maxAnisotropy: 4, maxCanvasTexPixels: 262144,
  unfinishedBlocks: 0,
  // FIXED camera depth range per mode. The old top view mutated
  // near/far with zoom distance every frame (far = dist+220), so
  // depth precision changed continuously while zooming and distant
  // near-coplanar surfaces flipped winner mid-zoom (flicker).
  walkNearM: 0.15, walkFarM: 260, topNearM: 0.5, topFarM: 460,
  // Fog must finish INSIDE the walk far plane (was 140-420 vs far
  // 260: geometry clipped hard at ~43% fog = popping/flicker edge).
  fogNearM: 130, fogFarM: 250,
  // Logarithmic depth evaluated and REJECTED: kills early-z on tile
  // GPUs, breaks polygonOffset layering + the sky ShaderMaterial
  // (no logdepth chunks), and costs fill everywhere to fix a range
  // the fixed near/far above already keeps <= ~1700:1.
  logarithmicDepthBuffer: false,
};
// Horizontal surface layers that overlap in plan view. Any pair whose
// tops are closer than minSurfaceGapM MUST carry different
// polygonOffset factors (deterministic depth winner) or not overlap.
// Rects are the generic city/office footprints (metres, x1<x2, z1<z2).
export const SURFACE_LAYERS = [
  { n: "ground", top: -0.30, offset: 6, x1: -190, x2: 270, z1: -160, z2: 160 },
  { n: "slabShadow", top: -0.27, offset: 0, x1: -22.9, x2: 26.1, z1: -12.9, z2: 16.1 },
  { n: "neighbourPlot", top: -0.26, offset: 4, x1: -60, x2: 90, z1: -46, z2: 46 },
  { n: "neighbourLawn", top: -0.17, offset: 3, x1: -58, x2: 88, z1: -44, z2: 44 },
  { n: "roadH", top: -0.16, offset: 2, x1: -38, x2: 90, z1: -24, z2: 23 },
  { n: "roadV", top: -0.16, offset: 1, x1: -38, x2: 90, z1: -24, z2: 44 },
  { n: "parking", top: -0.14, offset: 0, x1: 23, x2: 90, z1: -15.4, z2: 11.7 },
  { n: "bayLines", top: -0.12, offset: -4, x1: 23, x2: 90, z1: -15.4, z2: 11.7 },
  { n: "footpathH", top: -0.10, offset: 2, x1: -39.2, x2: 90, z1: -25.2, z2: 24.2 },
  { n: "footpathV", top: -0.10, offset: 1, x1: -39.2, x2: 90, z1: -25.2, z2: 24.2 },
  { n: "campusPathH", top: -0.075, offset: 0, x1: -27, x2: 90, z1: 12.3, z2: 15.3 },
  { n: "campusPathV", top: -0.075, offset: -1, x1: -27, x2: 90, z1: 0, z2: 15.3 },
  { n: "roadMarkings", top: -0.11, offset: -4, x1: -32, x2: 90, z1: 13, z2: 26 },
  { n: "dollhouseSlab", top: 0.0, offset: 3, x1: -23.3, x2: 27.7, z1: -13.3, z2: 13.3 },
  { n: "wingSlab", top: 0.0, offset: 2, x1: 21.7, x2: 27.7, z1: -2.5, z2: 2.5 },
  { n: "officeFloor", top: 0.02, offset: -1, x1: -22.2, x2: 22.2, z1: -12.2, z2: 12.2 },
  { n: "wingFloor", top: 0.02, offset: -1, x1: 22.2, x2: 27.8, z1: -2.3, z2: 2.3 },
  { n: "hallwayRunner", top: 0.07, offset: 0, x1: -14, x2: 22, z1: -1.35, z2: 1.35 },
  { n: "ceiling", top: 3.32, offset: 0, x1: -22.2, x2: 22.2, z1: -12.2, z2: 12.2 },
  { n: "wingCeiling", top: 3.32, offset: 0, x1: 22.2, x2: 27.8, z1: -2.3, z2: 2.3 },
];
export function nearCoplanarPairs(layers = SURFACE_LAYERS) {
  const pairs = [];
  for (let i = 0; i < layers.length; i++) for (let j = i + 1; j < layers.length; j++) {
    const a = layers[i], b = layers[j];
    const overlap = a.x1 < b.x2 && b.x1 < a.x2 && a.z1 < b.z2 && b.z1 < a.z2;
    const gap = Math.abs(a.top - b.top);
    if (overlap && gap < RENDER_STABILITY.minSurfaceGapM)
      pairs.push({ a: a.n, b: b.n, gapM: +gap.toFixed(3),
        resolvedByOffset: a.offset !== b.offset });
  }
  return pairs;
}
export function flickerAuditIssues() {
  const issues = [];
  for (const p of nearCoplanarPairs())
    if (!p.resolvedByOffset)
      issues.push(`near-coplanar ${p.a}/${p.b} gap ${p.gapM}m, same polygonOffset`);
  const r = RENDER_STABILITY;
  if (r.adaptiveQuality || r.adaptiveStepUp) issues.push("adaptive quality reallocates drawing buffer (flash frames)");
  if (r.fixedPixelRatio !== r.maxPixelRatio || r.minPixelRatio !== r.fixedPixelRatio)
    issues.push("pixel ratio not fixed for the session");
  if (r.walkFarM / r.walkNearM > 2000) issues.push("walk near/far ratio starves depth buffer");
  if (r.topFarM / r.topNearM > 2000) issues.push("top near/far ratio starves depth buffer");
  if (r.fogFarM > r.walkFarM) issues.push("fog ends beyond walk far plane (hard clip pop)");
  if (r.logarithmicDepthBuffer) issues.push("log depth breaks polygonOffset/early-z on tile GPUs");
  if (r.cctvTileSec < 1.5) issues.push("CCTV readback cadence too frequent (periodic hitch)");
  if (r.shadowNormalBias < 0.04) issues.push("shadow normalBias too small for texel size (acne)");
  return issues;
}

// Crash/memory budget (iPhone Safari tab kills are the binding
// constraint): hard caps the engine must stay inside, plus a pure
// estimator so tests can prove a max-size office fits. Texture
// bytes assume RGBA8 + mip chain (x4/3); drawing buffer assumes
// RGBA8 + depth24/stencil8 at the fixed pixel ratio on a
// 390x844 CSS iPhone viewport, MSAA tile memory excluded (tile
// GPUs resolve on-chip). Shadow map is depth32 at shadowMapPx.
export const MEMORY_BUDGET = {
  viewportCssW: 390, viewportCssH: 844,
  maxDrawingBufferMB: 20, maxShadowMB: 5,
  maxStaticTextureMB: 160, maxDefaultStaticTextureMB: 64, maxDynamicTextureMB: 16,
  maxCanvasTexPixels: 262144, maxAnisotropy: 4,
  mergeCellM: 16, mergeMinBucket: 3,
};
// Canvas texture supersample factor: small labels stay crisp (2x),
// anything large is 1x, and NO texture may exceed the pixel cap
// (the old rule made the 512x1024 bookshelf 1024x2048 = ~11MB
// with mips, per shelf).
export function canvasTexScale(w, h) {
  const px = Math.max(1, w * h);
  let scale = px <= 40000 ? 2 : px <= 120000 ? 1.5 : 1;
  const cap = Math.sqrt(MEMORY_BUDGET.maxCanvasTexPixels / px);
  return Math.min(scale, cap);
}
// Bigger offices get smaller textures automatically: a 24-room /
// 72-agent office cannot carry demo-size canvases on iPhone.
export function textureLoadScale(rooms = 6, agents = 6) {
  const load = Math.max(rooms / 6, agents / 6);
  return load <= 1 ? 1 : load <= 2 ? 0.75 : load <= 4 ? 0.6 : 0.5;
}
export function estimateTextureMB(w, h, { mips = true, scale = null, loadScale = 1 } = {}) {
  const sc = (scale == null ? canvasTexScale(w, h) : scale) * loadScale;
  return (w * sc) * (h * sc) * 4 * (mips ? 4 / 3 : 1) / 1048576;
}
// Representative per-unit texture inventory (logical canvas sizes
// from engine.js). Shared textures (keyboards, books) count once.
export function memoryEstimate({ rooms = 6, agents = 6 } = {}) {
  const ls = textureLoadScale(rooms, agents);
  const E = (w, h, o = {}) => estimateTextureMB(w, h, { ...o, loadScale: ls });
  const perRoomMB =
    E(1024, 560) + E(900, 620) + E(1100, 520) + E(384, 240);
  const perAgentMB =
    E(480, 113) + E(640, 214) + E(640, 119) +   // label/perm/task bubble
    E(540, 203, { mips: false, scale: 1 }) +     // speech bubble
    E(agents > 18 ? 256 : 384, agents > 18 ? 170 : 255,
      { mips: false, scale: 1 });                // laptop screen
  const sharedMB =
    E(512, 512) + E(512, 1024) + E(1024, 256) +
    E(256, 160) + E(384, 128) + 8 * ls * ls;
  const dynamicMB =
    estimateTextureMB(1024, 576, { mips: false, scale: 1 }) +
    estimateTextureMB(768, 432, { mips: false, scale: 1 }) +
    agents * E(agents > 18 ? 256 : 384, agents > 18 ? 170 : 255,
      { mips: false, scale: 1 });
  const r = RENDER_STABILITY;
  const drawingMB = MEMORY_BUDGET.viewportCssW * r.fixedPixelRatio *
    MEMORY_BUDGET.viewportCssH * r.fixedPixelRatio * 8 / 1048576;
  const shadowMB = r.shadowMapPx * r.shadowMapPx * 4 / 1048576;
  const staticMB = sharedMB + rooms * perRoomMB + agents * perAgentMB;
  return { rooms, agents, perRoomMB, perAgentMB, sharedMB, staticMB,
    dynamicMB, drawingMB, shadowMB,
    totalMB: staticMB + dynamicMB + drawingMB + shadowMB };
}
export function memoryBudgetIssues() {
  const issues = [], b = MEMORY_BUDGET, r = RENDER_STABILITY;
  if (r.fixedPixelRatio > 1.5) issues.push("fixed pixel ratio above 1.5 (fill/memory)");
  if (r.shadowMapPx > 1024) issues.push("shadow map above 1024 (extra scene pass)");
  if (r.shadowUpdateEveryFrames < 2) issues.push("shadow map re-renders every frame");
  if (r.maxAnisotropy > b.maxAnisotropy) issues.push("anisotropy above budget");
  if (r.maxCanvasTexPixels > b.maxCanvasTexPixels)
    issues.push("canvas texture pixel cap above budget");
  for (const [w, h] of [[512, 1024], [1024, 560], [1100, 520], [640, 150]])
    if (w * canvasTexScale(w, h) * h * canvasTexScale(w, h) > b.maxCanvasTexPixels + 1)
      issues.push(`canvasTex ${w}x${h} exceeds pixel cap`);
  const est = memoryEstimate({ rooms: 24, agents: 72 });
  if (est.drawingMB > b.maxDrawingBufferMB)
    issues.push(`drawing buffer ${est.drawingMB.toFixed(1)}MB over budget`);
  if (est.shadowMB > b.maxShadowMB)
    issues.push(`shadow map ${est.shadowMB.toFixed(1)}MB over budget`);
  if (est.staticMB > b.maxStaticTextureMB)
    issues.push(`static textures ${est.staticMB.toFixed(1)}MB over budget at 24 rooms/72 agents`);
  const def = memoryEstimate({ rooms: 6, agents: 6 });
  if (def.staticMB > b.maxDefaultStaticTextureMB)
    issues.push(`default static textures ${def.staticMB.toFixed(1)}MB over budget`);
  if (est.dynamicMB > b.maxDynamicTextureMB)
    issues.push(`dynamic textures ${est.dynamicMB.toFixed(1)}MB over budget`);
  return issues;
}

export function renderStabilityIssues(plan) {
  const issues = [];
  const r = RENDER_STABILITY;
  if (r.maxPixelRatio > 2) issues.push("pixel ratio cap above 2");
  if (r.walkPixelRatio > r.maxPixelRatio) issues.push("walk ratio above cap");
  // ceiling (floor 1) to underside of floor-2 slab
  const slabBottom = SCALING.floorHeightM - r.slabTopGapM - r.slabThicknessM;
  if (slabBottom - r.ceilingYM < r.minSurfaceGapM)
    issues.push(`ceiling/slab gap ${(slabBottom - r.ceilingYM).toFixed(3)}m z-fights`);
  if (r.unfinishedBlocks !== 0) issues.push("unfinished placeholder blocks present");
  for (const state of floorViewStates(plan?.floors || 1)) {
    const layers = floorLayerPlan(state, plan?.floors || 1);
    if (layers.filter(l => l.topOpen).length !== 1)
      issues.push(`floor view ${state}: not exactly one top-open floor`);
    for (const l of layers)
      if (l.covered && !l.packedWalls)
        issues.push(`floor view ${state}: covered floor ${l.floor} walls not packed`);
  }
  return issues;
}

// Proper city layout derived from the scaling plan (single source of
// truth): roads form a ring around the campus plot, footpaths separate
// road from plot, neighbours sit on their own plots beyond the roads,
// and the campus path/parking never touch a road or plot. When an
// annex shifts the east side, EVERYTHING east (road, footpaths,
// junction, towers, lamps) derives from the same eastRoadX.
export function cityPlanFor(plan) {
  const eastRoadX = plan.city.eastRoadX;
  const shift = eastRoadX - 41;
  const campusMaxX = plan.campus ? plan.campus.bounds.maxX : 27.4;
  const roads = [
    { n: "south", x1: -38, x2: eastRoadX + 23, z1: 16, z2: 23 },
    { n: "north", x1: -38, x2: eastRoadX + 7, z1: -24, z2: -17 },
    { n: "west", x1: -38, x2: -31, z1: -24, z2: 23 },
    { n: "east", x1: eastRoadX, x2: eastRoadX + 7, z1: -24, z2: 44 },
  ];
  const footpaths = [
    { x1: -38, x2: eastRoadX + 7, z1: 14.8, z2: 16 },
    { x1: -38, x2: eastRoadX + 7, z1: 23, z2: 24.2 },
    { x1: -38, x2: eastRoadX + 7, z1: -17, z2: -15.8 },
    { x1: -38, x2: eastRoadX + 7, z1: -25.2, z2: -24 },
    { x1: -31, x2: -29.8, z1: -24, z2: 23 },
    { x1: -39.2, x2: -38, z1: -24, z2: 23 },
    { x1: eastRoadX - 1.2, x2: eastRoadX, z1: -24, z2: 23 },
    { x1: eastRoadX + 7, x2: eastRoadX + 8.2, z1: -24, z2: 23 },
  ];
  const plots = [
    // campus plot stops north of the campus path strip (z 12.3..15.3)
    { n: "campus", x1: -29.8, x2: eastRoadX - 1.2, z1: -15.8, z2: 12.3 },
    { n: "park", x1: -29.5, x2: -8.5, z1: 25, z2: 42 },
    { n: "towerN1", x1: -26.5, x2: -7.5, z1: -42.5, z2: -26.5 },
    { n: "towerN2", x1: -6, x2: 14, z1: -43, z2: -27 },
    { n: "towerN3", x1: 15.5, x2: 32.5, z1: -42.5, z2: -26.5 },
    { n: "towerW1", x1: -57, x2: -40, z1: -15, z2: 3 },
    { n: "towerW2", x1: -56.5, x2: -40.5, z1: 6, z2: 22 },
    { n: "towerE1", x1: eastRoadX + 8.5, x2: eastRoadX + 26.5, z1: -16.5, z2: 0.5 },
    { n: "towerE2", x1: eastRoadX + 9, x2: eastRoadX + 26, z1: 26, z2: 42 },
    { n: "towerS1", x1: -4, x2: 16, z1: 26, z2: 43 },
    { n: "towerS2", x1: 16.5, x2: 33.5, z1: 26.5, z2: 43.5 },
  ];
  // Neighbours across the north/south roads from each annex, so the
  // shifted east side is a planned street, not empty ground.
  const extraTowers = [];
  for (const b of (plan.buildings || []).slice(1)) {
    const cx = (b.rect.minX + b.rect.maxX) / 2;
    extraTowers.push({ n: `towerN-${b.id}`, x: cx, z: -34.5, w: 15, d: 12, h: 20,
      x1: cx - 9.5, x2: cx + 9.5, z1: -42.5, z2: -26.5 });
    extraTowers.push({ n: `towerS-${b.id}`, x: cx, z: 34.5, w: 14, d: 12, h: 16,
      x1: cx - 9, x2: cx + 9, z1: 26.5, z2: 42.5 });
  }
  for (const t of extraTowers) plots.push(t);
  const lanes = [
    { axis: "x", at: 17.75, dir: 1, min: -29, max: eastRoadX - 2 },
    { axis: "x", at: 21.25, dir: -1, min: -29, max: eastRoadX - 2 },
    { axis: "z", at: eastRoadX + 1.75, dir: -1, min: -15, max: 14 },
    { axis: "z", at: eastRoadX + 5.25, dir: 1, min: -15, max: 14 },
  ];
  return {
    eastRoadX, shift, campusMaxX, roads, footpaths, plots, lanes, extraTowers,
    // camera pan/fit bounds: whole campus + annex + a margin, always
    panBounds: { minX: -34, maxX: campusMaxX + 10, minZ: -28, maxZ: 28 },
    fitBounds: { minX: -23.6, maxX: campusMaxX + 1.5, minZ: -16.2, maxZ: 16.2 },
    junction: { x: eastRoadX, z: 19.5 }, unfinishedBlocks: [],
  };
}
export function cityAuditIssues(plan) {
  const city = cityPlanFor(plan);
  const issues = [];
  const hit = (a, b) => a.x1 < b.x2 - 1e-9 && b.x1 < a.x2 - 1e-9 &&
    a.z1 < b.z2 - 1e-9 && b.z1 < a.z2 - 1e-9;
  for (const pl of city.plots) {
    for (const r of city.roads) if (hit(pl, r)) issues.push(`${pl.n} overlaps road ${r.n}`);
    for (const f of city.footpaths) if (hit(pl, f)) issues.push(`${pl.n} overlaps footpath`);
  }
  for (let i = 0; i < city.plots.length; i++)
    for (let j = i + 1; j < city.plots.length; j++)
      if (hit(city.plots[i], city.plots[j]))
        issues.push(`${city.plots[i].n} overlaps ${city.plots[j].n}`);
  const solids = (plan.buildings || []).map(b => ({
    name: b.id, x1: b.rect.minX, x2: b.rect.maxX, z1: b.rect.minZ, z2: b.rect.maxZ }));
  for (const s of solids) {
    for (const r of city.roads) if (hit(s, r)) issues.push(`${s.name} overlaps road ${r.n}`);
    for (const f of city.footpaths) if (hit(s, f)) issues.push(`${s.name} overlaps footpath`);
  }
  for (const p of plan.campus?.paths || []) {
    const pr = { x1: p.rect.minX, x2: p.rect.maxX, z1: p.rect.minZ, z2: p.rect.maxZ };
    for (const r of city.roads) if (hit(pr, r)) issues.push(`campus path overlaps road ${r.n}`);
    for (const pl of city.plots)
      if (pl.n !== "campus" && hit(pr, pl)) issues.push(`campus path overlaps ${pl.n}`);
  }
  for (const lot of plan.campus?.parkingLots || []) {
    const lr = { x1: lot.rect.minX, x2: lot.rect.maxX, z1: lot.rect.minZ, z2: lot.rect.maxZ };
    for (const r of city.roads) if (hit(lr, r)) issues.push(`parking ${lot.building} overlaps road ${r.n}`);
    for (const f of city.footpaths) if (hit(lr, f)) issues.push(`parking ${lot.building} overlaps footpath`);
  }
  for (const lane of city.lanes) {
    const onRoad = city.roads.some(r => lane.axis === "x"
      ? lane.at > r.z1 && lane.at < r.z2 && lane.min >= r.x1 && lane.max <= r.x2
      : lane.at > r.x1 && lane.at < r.x2 && lane.min >= r.z1 && lane.max <= r.z2);
    if (!onRoad) issues.push(`lane at ${lane.at} not on a road`);
  }
  if (city.panBounds.maxX < city.campusMaxX) issues.push("pan bounds do not reach annex");
  if (city.fitBounds.maxX < city.campusMaxX) issues.push("fit bounds do not include annex");
  return issues;
}
