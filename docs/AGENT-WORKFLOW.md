# Clan3D live agent workflow — Claude Code and any provider

Watch your **running agents across different projects** in one 3D office:
one room per project, each agent at its own desk, subagents beside their
parent, research tools send the agent to the research room, permission
requests walk to the owner cabin and queue there, finished agents rest
(seat-reserved, beside each other — never overlapping).

## Claude Code in 3 steps

```bash
git clone https://github.com/ViPirates/clan3d && cd clan3d

# 1. Start the event server (zero dependencies; also serves the office)
node server/server.js
#    -> http://localhost:8787/?live=http://localhost:8787/events

# 2. Install the Claude Code hooks (all projects; backs up settings first)
node adapters/claude-code/install.mjs
#    one project only:  node adapters/claude-code/install.mjs --project
#    remove later:      node adapters/claude-code/install.mjs --uninstall

# 3. Open the office, then use Claude Code as normal
#    http://localhost:8787/?live=http://localhost:8787/events
#    or on the hosted site: https://vipirates.github.io/clan3d/?live=http://localhost:8787/events
```

Every Claude Code session becomes an agent in a room named after its
project folder (`cwd` basename). Multiple sessions in one project sit at
separate desks; `Task` subagents appear beside their parent.

### What each Claude Code hook does in the office

| Hook | Office behaviour |
|---|---|
| `SessionStart` | Agent comes online in its project room |
| `UserPromptSubmit` | Working, task = your prompt (truncated) |
| `PreToolUse` WebSearch/WebFetch/Read/Grep/Glob | Walks to the research room |
| `PreToolUse` Edit/Write/Bash/… | Working at its desk, task shows tool + file/command |
| `PreToolUse` Task/Agent | Subagent appears beside the parent |
| `PermissionRequest`, `Notification` permission_prompt | Walks to the owner cabin, waits in the permission queue with the exact request |
| `Notification` idle_prompt | Quiet |
| `PostToolUseFailure` | Task shows the failure, agent keeps working |
| `SubagentStop` | Subagent done → rest room seat |
| `Stop` | Turn finished → rest room (seat reserved; overflow canteen → research → lobby → waiting queue) |
| `SessionEnd` | Agent leaves (offline) |

The hook never blocks Claude Code: it always exits 0, prints nothing, and
silently does nothing if the server is not running.

### Privacy / options (environment variables)

| Env | Effect |
|---|---|
| `CLAN3D_URL` | Event server base (default `http://localhost:8787`) |
| `CLAN3D_TOKEN` | Bearer token, if the server was started with one |
| `CLAN3D_REDACT=1` | Hide prompt/command text — office shows tool names only |
| `CLAN3D_NAME` | Agent display name (default `Claude`) |
| `CLAN3D_PROJECT` | Override the project/room name |

Set them where Claude Code runs, e.g. `CLAN3D_REDACT=1 claude`.
Prefer manual setup? Paste [`adapters/claude-code/settings.snippet.json`](../adapters/claude-code/settings.snippet.json)
into `~/.claude/settings.json` (all projects) or `.claude/settings.json`
(one project) and fix the path.

**Credits:** Claude Code hooks do not report token usage, so Clan3D shows
no credits for Claude agents — it never invents numbers. Providers that
do know usage can send `credits.used` events (see EVENTS.md).

## Any other provider

The office speaks one open event format ([EVENTS.md](EVENTS.md)). Send
JSON events with `project` (room), `agentId`, optional `parentId`
(subagent), `activity`, `task`, `tool`:

```bash
curl -X POST http://localhost:8787/events -H 'content-type: application/json' -d '{
  "type": "agent.started", "agentId": "nova-1", "name": "Nova",
  "project": "shop-api", "provider": "my-runtime", "task": "Fix checkout" }'
```

Or use the SDKs (`sdk/clan3d.js`, `sdk/clan3d.py`):

```python
from clan3d import Clan3D
clan = Clan3D("http://localhost:8787")
clan.agent_started("nova-1", project="shop-api", task="Fix checkout", name="Nova")
clan.activity("nova-1", "research", "Comparing payment APIs")
clan.permission("nova-1", "Allow deploy to production?")
clan.done("nova-1", "Checkout fixed")
```

Adapter notes, honestly: Clan3D can only show what your runtime sends.
OpenClaw/Hermes-style gateways need a small forwarder from their event
stream to `POST /events`; LangGraph/CrewAI/OpenAI Agents need a callback
or tracing hook calling the SDK (a few lines in your code). There is no
magic connection to a provider that sends nothing.

## Seats — no overlap, ever

Every shared seat is a reserved slot: gaming sofa (3, with controllers),
beanbags (2, watching), second sofa (3, watching), canteen tables (6),
research table (6), meeting table (6), lobby sofa (3). An agent reserves
before walking; neighbours sit beside each other (≥0.8m apart). If rest
is full, agents overflow in order: **canteen → research/learning room →
lobby sofa → standing waiting queue**; when a seat frees, the first
waiting agent takes it. Nobody stacks on another agent.

## Honest limits

- The static hosted site (GitHub Pages) **cannot receive webhooks
  itself** — the reference server runs on your machine and the page
  subscribes to it (`?live=…`). Your agents POST to the server; the
  server streams to the office (SSE) and remembers state, so reopening
  the office shows current agents immediately.
- **Phone viewing:** open `http://<your-computer-LAN-IP>:8787/?live=http://<your-computer-LAN-IP>:8787/events`
  on the same Wi-Fi (the server serves the office itself), or use a
  tunnel you control. `localhost` on the phone is the phone, not your
  computer. If you open the hosted Pages site with a `localhost` live
  URL from your computer's browser, that works on that computer.
- Caps: 6 project rooms and 3 desks per room are rendered; extra
  projects/agents are listed in the office note, never hidden or faked.
- Optional server token: `CLAN3D_TOKEN=secret node server/server.js`,
  then hooks/SDKs send the same token. The server binds all interfaces
  so your phone can reach it on LAN — use the token on untrusted networks.
- No setup handy? `?demo=workflow` on the site runs a clearly labelled
  simulated Claude workflow through the same pipeline.
