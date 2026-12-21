# Clan3D office scaling standard

Smart auto-resizing, identical in every mode (demo, GitHub owner view,
GitHub repo scan, `.clan3d.json`, live multi-provider events). The
deterministic algorithm is `planOffice()` in `src/scaling.js`; the
engine and every mode's config builder feed it the same inputs
(rooms needed + agent count), so the building is config-driven, never
personalised.

## Rules

- **Default size**: 6 project rooms, 1 floor, 49.8m × 24.4m — the
  current office. Nothing grows until need exceeds it.
- **Grow by need**: rooms needed = repo folder-rooms (scan), repos
  (owner view), projects (live), configured agents (config/demo).
- **Pair increments**: rooms are added two at a time (one north, one
  south) so the office stays symmetrical. Odd needs round up to a pair.
- **Length first**: each pair adds 9m of office length
  (6 rooms 49.8m → 8 rooms 58.8m → 10 rooms 67.8m → 12 rooms 76.8m).
- **Max length / floor trigger**: 76.8m / 12 rooms per floor is the
  maximum. Beyond that a **second floor** is added (18 rooms = 2 floors
  of 10/8, 24 rooms = 2 floors of 12) with a proper staircase
  (1.1m wide, railings, landing), agents walk the stairs, a floor
  view toggle/cutaway in top view, walk-view stairs, and CCTV cameras
  on both floors. Further growth adds floors the same way.
- **Play area**: at default size, an empty agent room becomes a play
  area (pool table, table tennis, indoor games; agents use it in
  breaks with reserved seats). It converts back to a project room as
  soon as rooms needed reaches 6.
- **Fixed core**: reception, canteen, research, rest/gaming, meeting,
  owner cabin and hallway never move or shrink at any tier.
- **Minimum standards**: project room ≥ 8.6m × 9.6m, walkway ≥ 0.88m,
  door leaf 1.0m animated, window ≥ 1.2m × 1.7m with 1.1m sill,
  real see-through glass matched inside/outside, top-view wall/door
  height = agent height + a bit.
- **Parking scales**: one staff bay per project room + owner reserved
  bay, split left/right of the meeting room, rows extend with length.
- **City grows with the office**: east road, footpaths, parking and
  neighbouring buildings shift east by the length increase; nothing
  ever overlaps (proven by `scalingAuditIssues()` in tests at
  6/12/18/24 rooms).
- **Deterministic**: same inputs → same plan, every mode, every user.
  No personal data in the plan; identity stays in config.
