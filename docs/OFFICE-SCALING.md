# Clan3D office scaling standard

Smart auto-resizing, identical in every mode (demo, GitHub owner view,
GitHub repo scan, `.clan3d.json`, live multi-provider events). The
deterministic algorithm is `planOffice()` in `src/scaling.js`; the
engine and every mode's config builder feed it the same inputs
(rooms needed + agent count + optional strategy), so the building is
config-driven, never personalised.

## Rules

- **Default size**: 6 project rooms, 1 floor, 49.8m × 24.4m — the
  current office. Nothing grows until need exceeds it.
- **Grow by need**: rooms needed = repo folder-rooms (scan), repos
  (owner view), projects (live), configured agents (config/demo).
  Up to **24 rooms** render (3 desks per room = 72 agents); anything
  beyond is listed honestly, never dropped silently. Live growth
  works too: a new project beyond the current plan builds the next
  annex building / upper floor on demand.
- **Pair increments**: rooms are added two at a time (one north, one
  south) so the office stays symmetrical. Odd needs round up to a pair.
- **Overflow beyond the default 6 rooms** uses one of **two
  strategies**; config chooses, **campus is the default**. (The main
  building itself does not stretch: its east end is the meeting wing
  with the mirrored parking rows, so extra projects go to a real
  annex building or a real upper floor instead of a stretched shell.)

  ### Strategy A — Campus (default)

  Overflow projects move to **another building** nearby: small annex
  offices with **only agent rooms** (plus a small lobby/corridor —
  no duplicated reception/canteen/meeting core), the same setup as
  main agent rooms: fully furnished rooms (desks, monitors, chairs,
  boards, signs), animated doors, two real see-through windows per
  room matched inside/outside, CCTV per room + lobby camera, parking
  lot with parked cars beside the annex, and the same walk view and
  3D/top view. Overflow agents sit at their annex desks working and
  typing. A courtyard walk path connects the main entrance around to
  each annex entrance; agents use it for the director tour,
  permission walks, reviews and breaks, and the walk player can walk
  it too. Each annex holds up to 12 rooms (12 total = main 6 + annex
  6; 18 = main 6 + annex 12; 24 = main 6 + annex 12 + annex 6).

  ### Strategy B — Upper floors (alternative, retained)

  Set `"scaling": { "strategy": "floor" }` in `.clan3d.json` (or
  `scalingStrategy: "floor"` in live config) and overflow instead
  adds a **second floor** and further furnished upper floors on the main building (10 rooms per
  floor: 12 total = floor 2 with 6 rooms, 16 = full floor 2, 24 =
  floors 2 + 3) with a proper 1.5m-wide staircase (steps, landing, railings,
  stairwell guard with landing-exit gap), agents walk up/down the stairs for the tour,
  permission, reviews and breaks, the walk player climbs the same
  flight, a floor cutaway toggle in top view, and CCTV cameras on
  every floor. Both rooms nearest the staircase (east pair) always
  have a proper animated door on every upper floor, even before an
  agent occupies them, and the staircase/landing east wall has a
  real see-through window facing east toward the annex/courtyard
  side. The walk camera eye height follows the actual stair
  height step by step (flat on landing/floors), and each upper
  floor has a dedicated staircase CCTV above the landing framing
  the full flight (entry, mid-flight and landing). This is kept fully working — it is simply not the
  default.

- **Empty overflow rooms** are still fully furnished (desks,
  monitors, chairs, signs, CCTV) and ready; when an agent arrives
  live it sits straight down at that desk.
- **Play area**: at default size, an empty agent room becomes a play
  area (pool table, table tennis, indoor games; agents use it in
  breaks with reserved seats). It converts back to a project room as
  soon as rooms needed reaches 6.
- **Fixed core**: reception, canteen, research, rest/gaming, meeting,
  owner cabin and hallway never move or shrink at any tier, and live
  only in the main building.
- **Minimum standards**: project room ≥ 8.6m × 9.6m, walkway ≥ 0.88m,
  animated doors, window ≥ 1.2m × 1.7m with 1.1m sill, real
  see-through glass matched inside/outside, top-view wall/door
  height = agent height + a bit. Annex and upper-floor rooms follow
  the same standards as main rooms.
- **Parking scales**: one staff bay per project room + owner reserved
  bay; main rows split left/right of the meeting room, annex bays in
  a lot beside each annex with parked cars for its agents.
- **City/map grows with the campus**: the east road, footpaths,
  junction, traffic and neighbouring east towers physically shift
  east beyond the last building; nothing overlaps buildings,
  courtyard paths, parking or roads (proven by
  `scalingAuditIssues()` in tests at 6/12/18/24 rooms for **both**
  strategies, plus route tests for the courtyard path and stairs).
- **Deterministic**: same inputs → same plan, every mode, every user.
  No personal data in the plan; identity stays in config.

Floor view switch cycles Floor 1 -> Floor 2 ( -> Floor 3) -> Floor 1, label shows current view. There is no "both floors" view: the selected floor is top-open and floors below stay covered under their opaque slab with packed walls. One-finger drag pans the map across the whole campus to the annex; Whole office fits main + annex. City layout (roads, footpaths, junction, neighbours) derives from the scaling plan so the shifted east side stays a planned street with no overlaps.
