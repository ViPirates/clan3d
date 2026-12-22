# Clan3D — your agent clan, live in 3D

Turn any GitHub repository or agent workflow into a **live 3D office**. Your agents sit at real
desks, walk to the research room, meet in the meeting room, take coffee in the canteen, game in
the rest room, and walk to the owner's cabin when they need permission.

**The domain swap** (like `github.dev` or `gitdiagram.com`): change `github.com`
to the Clan3D host in any repository URL — path kept exactly — and the repo
opens as an office. Deep links work: `/tree/<branch>/<folder>` scans that
branch, `/blob/<branch>/<file>` opens the file explorer focused on that file
and its room, `/issues`, `/pull`, `/actions` and `/releases` open the
matching panel. On the current GitHub Pages host the swap carries the
project subpath:

```
github.com/facebook/react                     ->  vipirates.github.io/clan3d/facebook/react
github.com/facebook/react/blob/main/README.md ->  vipirates.github.io/clan3d/facebook/react/blob/main/README.md
github.com/ViPirates                          ->  vipirates.github.io/clan3d/ViPirates
```

Two views, both by swap: a **repo URL** opens that project's office
(rooms from its folders); a **profile URL** (`/owner`) opens the **owner
office** — all that user/org's public repos in one office, each repo a
room (24 most recently active rendered, forks/archived deprioritised but
never hidden; the Repos panel lists and searches every repo, tap one to
open its full office). Working/quiet state comes from last-push recency,
the cabin feed from recent public events, ~4 API requests, session-cached.
Private repos appear only with your own GitHub token in Settings.

Every link opens **directly in the live office — no landing form**. The root
link reopens the last owner/repo you opened (or the demo clan first time);
switch anytime with the HUD **Search** button, return with **Demo**, and find
swap examples plus a one-click bookmarklet in **Help**. For the pure swap with no extra segment
(`clan3d.<tld>/facebook/react`), deploy at a domain root — free
`pages.dev` / `vercel.app` / `netlify.app` subdomain, or a custom domain
on GitHub Pages / Cloudflare Pages. Full guide, DNS records included:
[docs/DOMAIN-SWAP.md](docs/DOMAIN-SWAP.md).

No install, no sign-up for public repos. Clan3D **scans the whole project** from your browser —
full file tree, README, languages and manifests — and builds the office from it: folders become
rooms (Frontend, Backend, QA Lab, DevOps…), contributors sit where their recent commits touched
files, languages/dependencies/CI go on the boards, and the Files explorer lists every scanned
file. Open PRs and issues become tasks, Actions runs become live work (running = working,
failed = needs you, green = done), and commits fill the activity feed.
See [docs/SCAN.md](docs/SCAN.md) for exactly what is read and the API budget (~14 requests,
cached for 10 minutes).

## Smart auto-resizing office

The office grows by need in room pairs up to 24 rooms: overflow
projects beyond the default 6 move to a fully furnished annex
building on a campus (agent rooms only, animated doors, CCTV,
parking, courtyard path agents walk) by default, or to furnished
upper floors with a staircase agents climb if config selects that
strategy; play area when a room is empty at default size. Identical
in every mode, and live projects build the next annex/floor on
demand. Full standard:
[docs/OFFICE-SCALING.md](docs/OFFICE-SCALING.md).

## Research room behaviour

Any agent whose activity is `research` — demo, GitHub repo scan (docs
room), owner-view break, `.clan3d.json`, or a live provider event
(Claude Code adapter, JS/Python SDK, webhook/SSE/WebSocket) — runs a
randomised research visit: bookshelf scan, pull a book, read standing
with page turns, put it back and try 1-3 books, then take the best
book to the research desk to read and take notes before returning it;
sometimes laptop research, sometimes the whiteboard instead. The book
prop exists only while carrying/reading. All office features (doors,
windows, receptionist, scheduler, CCTV, director tour, parking) are
shared config-driven engine features, identical in every mode; the
receptionist name is `receptionist.name` in `.clan3d.json` (default Mia).

## Refresh button

The HUD **Refresh** button (with last-updated time beside it) re-fetches
real data for the current mode: GitHub owner/repo offices clear the
10-minute session scan cache and rescan (requests used / rate remaining
shown), live mode reconnects to the event server and waits for a fresh
snapshot, and demo modes restart the labelled simulated state. It never
invents fresher data than the source provides.
If data ages past 15 minutes a small stale-data warning appears; a
completed Refresh or its dismiss ✕ snoozes it for the session (30
minutes), leaving only the updated-time label.

## Quick start

```bash
git clone https://github.com/ViPirates/clan3d.git
cd clan3d
npm start          # static server, or open index.html via any static host
npm test           # unit tests (config, GitHub mapping, event reducer)
```

Or just open the hosted page — it goes straight into the office. Use the
HUD **Search** button to open any owner/repo.

## Make it *your* clan — `.clan3d.json`

Add one file to your repo root and Clan3D uses your company name, owner, agents and workflow
instead of auto-detecting contributors. See [docs/CONFIG.md](docs/CONFIG.md) and
[examples/.clan3d.json](examples/.clan3d.json):

```json
{
  "company": "Acme Agents",
  "owner": { "name": "Alex", "title": "Founder" },
  "workflow": ["Research", "Build", "Review", "Ship"],
  "agents": [
    { "id": "nova", "name": "Nova", "role": "Researcher", "provider": "openai",
      "color": "#38bdf8", "activity": "research", "task": "Comparing provider APIs" }
  ]
}
```

## Live agents — Claude Code and any provider

Your **running agents across different projects** in one office: one room
per project, each agent at its own desk, subagents beside their parent,
permission requests queueing at the owner cabin. **Claude Code works out
of the box** via hooks ([docs/AGENT-WORKFLOW.md](docs/AGENT-WORKFLOW.md)):

```bash
node server/server.js                    # 1. event server + office host
node adapters/claude-code/install.mjs    # 2. install Claude Code hooks
# 3. open http://localhost:8787/?live=http://localhost:8787/events
#    then use Claude Code as normal — sessions appear per project
```

No setup handy? Open `?demo=workflow` for a clearly labelled simulated
Claude workflow. Any other provider can drive the office with the same
open event format ([docs/EVENTS.md](docs/EVENTS.md)):

```js
import { Clan3D } from "./sdk/clan3d.js";
const clan = new Clan3D("http://localhost:8787");
await clan.agentStarted("nova", { project: "shop-api", task: "Fix checkout" });
await clan.activity("nova", "research", "Comparing provider APIs");
await clan.permission("nova", "Allow deploy to production?");
await clan.credits("nova", 12500);
await clan.done("nova", "Report shipped");
```

Python SDK included too ([sdk/clan3d.py](sdk/clan3d.py)). Activities: `working`, `research`,
`meeting`, `canteen`, `rest`, `needs_permission`, `done`, `quiet` — each one moves the agent to
the right room with the right behaviour. A WebSocket endpoint works as well as SSE.

## Features

- The full agent-office experience: 360° top view and first-person walk mode (joystick,
  drag-look, WASD, hold a second finger or Shift to sprint, collision, doorways), Rooms jump list, tap-an-agent detail and talk
- Spacious owner cabin: premium wide-plank wood flooring (warm natural-oak
  planks running door to desk, dark-walnut border, brass pinstripe), zoned
  lounge with sofa and sofa side table,
  coffee table, beverage counter beside the sofa side table with
  espresso coffee machine and cups (tap the machine, or wait for the
  capped schedule / after-tour activity trigger: the assistant or
  receptionist walks to the counter, brews with cup/steam/status
  light, carries the cup in both hands and hands it to the owner
  hand-to-hand at the desk or sofa (owner reaches out, accepts and
  drinks before the cup is set down; clean plain-text event bubbles),
  then returns to their desk/reception — one at a time, reserved brew
  spot, event bubble only), massage chair facing the
  CCTV camera grid big screen (packed-room feeds: camera inside the room, opaque walls,
  clipped far plane — never see-through to the road; tap a feed full-screen), side table,
  floor lamp, pendants, a full-wall five-panel gallery of real
  public-domain masterpieces behind the director chair between the
  operable windows (Hokusai's Great Wave, Leonardo's Mona Lisa,
  Friedrich's motivational Wanderer above the Sea of Fog in the
  centre, Van Gogh's Starry Night, and an original cubist-style
  Ascent — no actual Picasso, whose works remain copyrighted;
  covers the wall
  from just below the ceiling (complete frame/picture light visible)
  down to the window sill, walnut frames, brass
  picture lights, slim permissions plaque below; sources/licences in
  `docs/ARTWORK.md`),
  bookshelf and a wide clear walkway to the permission
  desk; credits board (only when real data provides credits) and live updates feed.
  The cabin's two south windows are operable casements — tap a window to open/close it
- Research room, enclosed glass meeting room, and animated open/close doors on
  EVERY room (project rooms, owner cabin, rest, canteen, research, meeting),
  a glass double door between lobby and hallway, and a premium glass main
  entrance door — doors open on approach and soft-close after entry. The
  meeting room sits in a lengthened east wing (reception restored original), with a
  receptionist who stands, waves and greets arrivals (name via
  `receptionist.name` in `.clan3d.json`). Top-view walls and doors sit just
  above agent height; walk/CCTV keep full-height walls. Room main banners
  stay solid and visible in every view (packed on the top-view cut wall,
  full-bleed banner sprites with no transparent margin), and window/door
  headers pack shut to the cut wall — no empty see-through strip above
  any banner or window. Windows are real
  see-through openings — interior frame, exterior facade frame and glass
  share one catalogue centre/size, no painted window panels,
  canteen with vending machine, rest room with a live
  gaming setup (animated racing game, sofa facing the TV, console + controllers)
- Small-city exterior: crossroads with traffic lights, moving cars that stop at red, parked
  cars, neighbouring buildings, trees and footpaths
- Agents with realistic working behaviour (eyes on screen, blinking, typing, mouse, coffee,
  stretch), activity actions, permission walk to the owner cabin with decision bubble,
  walk-view greetings and Status?/Any blocker?/Keep going conversations
- Full-range zoom (whole city to one laptop), fixed stable pixel ratio (no adaptive flashing)
- Live multi-project workflow: Claude Code hooks adapter, project rooms, team desks,
  subagents beside parents, permission queue at the owner cabin
- Seat reservation everywhere (gaming sofa/beanbags/second sofa, canteen, research,
  meeting, lobby): agents sit beside each other, overflow canteen -> research -> lobby
  -> waiting queue, never overlapping
- Interior daylight windows in every room (clear of boards/TVs), event-and-proximity speech/think
  bubbles (gaming invite only when someone is around, receptionist greeting only
  when someone newly enters reception; coordinating/welcome/task/activity bubbles
  default hidden, event + proximity only with expiry/cooldown; no constant/rotating bubbles
  in Top View; the owner/director name label, speech, top and permission bubbles in the
  cabin are smaller, west-offset, translucent and fade out so they never cover the
  full-wall paintings in Top/Walk view, and CCTV feeds hide labels/bubbles entirely)
  from each agent's real task/activity, and a Director review tour (owner walks every
  project room, asks for an update, hears the real status; pauses for permission requests)
- Live staleness: a working agent silent past the timeout (default 5 min, `?staleMin=` /
  `CLAN3D_STALE_MS`) auto-marks Quiet with "last event Xm ago" — stopped agents never keep
  showing as working; `agent.offline`/SessionEnd removes them
- Demo mode with a clearly labelled sample clan; honest empty/error states, no fake data
- Optional GitHub token (Settings) for private repos and higher rate limits — stored only in
  your browser's localStorage, sent only to `api.github.com`

## Architecture

Static site, no build step. Vanilla JS modules + Three.js (CDN):

```
index.html          direct-entry chrome (search/help/scan/files) + office HUD
404.html            domain-swap fallback redirect (hosts without rewrites)
_redirects          SPA fallback for Cloudflare Pages / Netlify
vercel.json         SPA fallback for Vercel
src/route.js        domain-swap URL parsing (every GitHub path shape)
src/engine.js       the office engine (genericised viewer code; all names/rooms/agents
                    come from config — see src/office-config.js)
src/engine.css      office HUD styles          src/styles.css  Clan3D chrome styles
src/main.js         data-source bootstrap      src/office-config.js  demo/scan/config -> office
src/github.js       project scan + mapping     src/config.js   .clan3d.json validation
src/events.js       live event format + reducer (project/parent/tool aware)
src/workflow.js     multi-project room/desk allocation + permission queue
src/seats.js        reserved-seat allocator (no-overlap seating + overflow)
adapters/claude-code/  Claude Code hook + safe settings installer
server/server.js    reference event server: webhook -> SSE + state snapshot + static host
sdk/                JS + Python event SDKs     tests/          node:test unit tests
```

## Honest limits

- Anonymous GitHub API use is limited to 60 requests/hour per IP; a token raises it to 5,000/hour.
- "Live" is only as live as the events your provider sends — Clan3D never invents agent activity.
  Demo mode is labelled DEMO; repo mode shows real GitHub state at load time.
- The office has 6 project-room slots; extra folders/contributors are listed in the Scan
  panel and file explorer rather than rendered as rooms.
- GitHub may truncate the file tree of huge repos — Clan3D labels counts as partial when so.
- Three.js loads from a CDN; fully offline use needs vendoring (planned).

## Roadmap

- [ ] GitHub OAuth sign-in (private repos without pasting a token)
- [x] Claude Code hooks adapter (multi-project live workflow, see docs/AGENT-WORKFLOW.md)
- [ ] Provider adapters: OpenClaw / Hermes gateway, OpenAI Agents SDK, LangGraph, CrewAI
- [ ] GitHub App webhooks for push/PR/workflow live updates without polling
- [ ] Office layout editor and more than 6 project rooms
- [x] Domain-swap routing for every GitHub URL shape (see docs/DOMAIN-SWAP.md)
- [ ] Custom domain / root subdomain for the pure swap (owner purchase + DNS)
- [ ] CI workflow, vendored Three.js
- [ ] Hosted version for teams

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Issues and PRs welcome — especially provider adapters.

## Licence

MIT © ViPirates. Clan3D is an independent project, not affiliated with GitHub or any agent provider.
