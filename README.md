# Clan3D — your agent clan, live in 3D

Turn any GitHub repository or agent workflow into a **live 3D office**. Your agents sit at real
desks, walk to the research room, meet in the meeting room, take coffee in the canteen, game in
the rest room, and walk to the owner's cabin when they need permission.

**The URL trick** (like GitHub1s): append any repo to the Clan3D URL and it opens as an office —

```
https://vipirates.github.io/clan3d/facebook/react
https://vipirates.github.io/clan3d/?repo=facebook/react
```

No install, no sign-up for public repos. Clan3D reads the public GitHub API from your browser:
contributors become your clan, open PRs and issues become tasks, Actions workflow runs become
live work (running = working, failed = needs you, green = done), and commits fill the activity feed.

## Quick start

```bash
git clone https://github.com/ViPirates/clan3d.git
cd clan3d
npm start          # static server, or open index.html via any static host
npm test           # unit tests (config, GitHub mapping, event reducer)
```

Or just open the hosted page and paste `owner/repo`.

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

## Live agents from any provider

Any agent system can drive the office with a tiny open event format
([docs/EVENTS.md](docs/EVENTS.md)). Run the zero-dependency reference server, point Clan3D
Settings → *Live events URL* at it, and push events from your agents:

```bash
node server/server.js   # POST /events webhook, GET /events SSE stream
```

```js
import { Clan3D } from "./sdk/clan3d.js";
const clan = new Clan3D("http://localhost:8787");
await clan.activity("nova", "research", "Comparing provider APIs");
await clan.credits("nova", 12500);
await clan.done("nova", "Report shipped");
```

Python SDK included too ([sdk/clan3d.py](sdk/clan3d.py)). Activities: `working`, `research`,
`meeting`, `canteen`, `rest`, `needs_permission`, `done`, `quiet` — each one moves the agent to
the right room with the right behaviour. A WebSocket endpoint works as well as SSE.

## Features

- 360° top view with pinch/wheel/button zoom, tap-an-agent detail, slim mobile HUD
- Owner cabin with live-updates + credits big screen, research room, meeting room, canteen with
  vending machine, rest room with a live gaming setup
- Standard desks: monitor squarely facing the agent, laptop, keyboard, mouse, PC tower
- Activity feed, status counts, credits board (only when real data provides credits)
- Demo mode with a clearly labelled sample clan; honest empty/error states, no fake data
- Optional GitHub token (Settings) for private repos and higher rate limits — stored only in
  your browser's localStorage, sent only to `api.github.com`

## Architecture

Static site, no build step. Vanilla JS modules + Three.js (CDN):

```
index.html          landing + HUD shell        404.html   GitHub Pages /owner/repo trick
src/scene.js        3D office (coordinate-plan layout, agents, animation)
src/main.js         modes + HUD wiring         src/config.js   .clan3d.json validation
src/github.js       GitHub API -> clan mapping src/events.js   live event format + reducer
server/server.js    reference webhook -> SSE bridge (zero deps)
sdk/                JS + Python event SDKs     tests/          node:test unit tests
```

## Honest limits

- Anonymous GitHub API use is limited to 60 requests/hour per IP; a token raises it to 5,000/hour.
- "Live" is only as live as the events your provider sends — Clan3D never invents agent activity.
  Demo mode is labelled DEMO; repo mode shows real GitHub state at load time.
- Up to 8 agents are shown in the office (top contributors in auto mode).
- Three.js loads from a CDN; fully offline use needs vendoring (planned).

## Roadmap

- [ ] GitHub OAuth sign-in (private repos without pasting a token)
- [ ] Provider adapters: OpenClaw / Hermes gateway, OpenAI Agents SDK, LangGraph, CrewAI
- [ ] GitHub App webhooks for push/PR/workflow live updates without polling
- [ ] Walk mode (first-person) and office layout editor
- [ ] CI workflow, vendored Three.js, custom domain for the pure domain-swap trick
- [ ] Hosted version for teams

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Issues and PRs welcome — especially provider adapters.

## Licence

MIT © ViPirates. Clan3D is an independent project, not affiliated with GitHub or any agent provider.
