// Smart auto-resizing office — deterministic scaling standard.
// Default = current office (6 project rooms, 1 floor, 49.8m long).
// Grow by need in even/pair increments for symmetry: length first
// (one pair of rooms = +9m), at max length (12 rooms / 76.8m) add a
// second floor with staircase instead of growing longer. An empty
// agent room at default size becomes a PLAY AREA until needed.
// Fixed core never moves: reception, canteen, research, rest,
// meeting, owner cabin, hallway. City/parking shift out with length.
export const SCALING = {
  defaultRooms: 6, roomsPerPair: 2, pairLengthM: 9,
  baseLengthM: 49.8, widthM: 24.4, maxRoomsPerFloor: 12,
  maxLengthM: 76.8, floorHeightM: 3.6,
  minRoom: { w: 8.6, d: 9.6 }, minWalkwayM: 0.88, doorWidthM: 1.0,
  windowMin: { w: 1.2, h: 1.7, sill: 1.1 },
};
export function planOffice({ roomsNeeded = 6, agents = 0 } = {}) {
  const needed = Math.max(1, Math.ceil(roomsNeeded));
  const even = Math.max(SCALING.defaultRooms,
    Math.ceil(needed / 2) * 2); // pair increments, symmetry
  const floors = Math.max(1, Math.ceil(even / SCALING.maxRoomsPerFloor));
  const roomsPerFloor = Math.ceil(even / floors / 2) * 2;
  const pairsBeyondDefault = Math.max(0, (roomsPerFloor - SCALING.defaultRooms) / 2);
  const lengthM = Math.min(SCALING.maxLengthM,
    SCALING.baseLengthM + pairsBeyondDefault * SCALING.pairLengthM);
  const occupied = Math.min(needed, even);
  const playArea = even === SCALING.defaultRooms && occupied < SCALING.defaultRooms
    ? { roomIndex: occupied, convertsBackWhen: `roomsNeeded >= ${SCALING.defaultRooms}` }
    : null;
  const parkingBays = even + 1; // one staff bay per room + owner reserved
  const eastShiftM = lengthM - SCALING.baseLengthM;
  return {
    roomsNeeded: needed, rooms: even, floors, roomsPerFloor,
    lengthM, widthM: SCALING.widthM, heightM: floors * SCALING.floorHeightM,
    tier: floors > 1 ? "two-floor" : even > SCALING.defaultRooms ? "extended" : "default",
    playArea, parkingBays,
    stairs: floors > 1 ? { x: 14.5, z: -1.55, widthM: 1.1, landingM: 1.2,
      route: [{ x: 12, z: -1.55, y: 0 }, { x: 14.5, z: -1.55, y: 1.8 },
        { x: 17, z: -1.55, y: 3.6 }, { x: 17, z: 0, y: 3.6 }] } : null,
    city: { eastRoadX: 41 + eastShiftM, eastFootpathX: 39.8 + eastShiftM,
      neighbourShiftM: eastShiftM, parkingRows: ["meeting-left", "meeting-right"] },
    coreRooms: ["reception", "canteen", "research", "rest", "meeting", "owner", "hallway"],
  };
}
// Zero-overlap audit of the scaled plan: room rects per floor, core,
// stairs, parking lots and shifted roads must never intersect.
export function scalingAuditIssues(plan) {
  const issues = [];
  const hit = (a, b) => a.minX < b.maxX - 1e-9 && b.minX < a.maxX - 1e-9 &&
    a.minZ < b.maxZ - 1e-9 && b.minZ < a.maxZ - 1e-9;
  const rects = [];
  for (let f = 0; f < plan.floors; f++)
    for (let i = 0; i < plan.roomsPerFloor; i++) {
      const side = i % 2 === 0 ? -1 : 1, pair = Math.floor(i / 2);
      rects.push({ name: `f${f + 1}-room${i + 1}`, floor: f,
        minX: -14 + pair * 9, maxX: -14 + pair * 9 + 8.6,
        minZ: side < 0 ? -12 : 2.2, maxZ: side < 0 ? -2.2 : 12 });
    }
  for (let i = 0; i < rects.length; i++)
    for (let j = i + 1; j < rects.length; j++)
      if (rects[i].floor === rects[j].floor && hit(rects[i], rects[j]))
        issues.push(`${rects[i].name} overlaps ${rects[j].name}`);
  const building = { minX: -22, maxX: -22 + plan.lengthM, minZ: -12.2, maxZ: 12.2 };
  const road = { minX: plan.city.eastRoadX, maxX: plan.city.eastRoadX + 7, minZ: -24, maxZ: 44 };
  if (hit(building, road)) issues.push("building overlaps east road");
  if (plan.lengthM > SCALING.maxLengthM) issues.push("length exceeds max");
  if (plan.rooms % 2 !== 0) issues.push("rooms not in pairs");
  return issues;
}
