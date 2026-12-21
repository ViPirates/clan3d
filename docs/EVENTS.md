# Clan3D live events — open adapter format

Any agent provider can drive a Clan3D office by sending JSON events. Two transports:

1. **Webhook → SSE (reference server):** run `node server/server.js`, POST events to
   `http://localhost:8787/events`, and open the office with
   `?live=http://localhost:8787/events` (or set it in Settings). The server
   remembers agent state and sends a snapshot on connect, so reopening the
   office shows current agents immediately. It also serves the office
   itself at `http://localhost:8787/` for same-network phone viewing.
   Claude Code users: see [AGENT-WORKFLOW.md](AGENT-WORKFLOW.md) — hooks
   adapter included, no code needed.
2. **Direct WebSocket/SSE:** point the same setting at your own `wss://…` or SSE endpoint;
   send one JSON event per message.

## Event format

```json
{ "type": "activity.changed", "agentId": "nova", "activity": "research",
  "task": "Comparing provider APIs", "timestamp": "2026-12-21T12:00:00Z" }
```

| Type | Required fields | Effect in the office |
|---|---|---|
| `agent.started` | `agentId` (+ optional `name`, `role`, `color`, `provider`, `task`, `activity`) | Agent appears/returns to work. Unknown ids create a new agent. |
| `task.updated` | `agentId`, `task` | Updates the agent's current task + feed. |
| `activity.changed` | `agentId`, `activity` | Agent walks to the matching room: `working` desk, `research` research room, `meeting` meeting room, `canteen`, `rest` gaming sofa, `needs_permission` owner cabin, `done`, `quiet`. |
| `credits.used` | `agentId`, `credits` (number, added) | Adds to the agent's credits total and the credits board. |
| `agent.done` | `agentId` | Agent finishes and heads to the rest room (reserved seat). |
| `agent.quiet` | `agentId` | Agent shown quiet/grey — no fake typing. |
| `agent.offline` | `agentId` | Agent leaves the office. |
| `permission.requested` | `agentId`, `permissionRequest` | Agent walks to the owner cabin and joins the permission queue. |
| `feed.message` | `message` | Line in the activity feed and owner big screen. |

`timestamp` is optional (server time is used). Every event stamps
`lastEventAt` on the agent; snapshots include it.

**Heartbeat / staleness:** a `working` agent with no event for the
timeout (default 5 minutes) is auto-marked `quiet` with a
"last event Xm ago" label — by the reference server
(`CLAN3D_STALE_MS` env, broadcasts `agent.quiet` with `stale: true`)
and by the viewer itself (`?staleMin=` query). A stopped agent never
keeps showing as working/typing. Send periodic `task.updated` events
as a heartbeat for long-running work, `agent.done`/`agent.quiet` when
finished, and `agent.offline` (Claude Code `SessionEnd`) to leave. Invalid events are rejected with a console
warning; they never crash the viewer.

**Multi-project fields (any event):** `project` (room name — one room per
project, 6 rendered, extras listed), `parentId` (subagent: seated beside
its parent, 3 desks per room, overflow listed), `name`, `role`,
`provider`, `tool` (current tool label). Credits appear only from
explicit `credits.used` events — providers that do not report usage
(e.g. Claude Code hooks) simply show none.

## SDKs

- JavaScript: [`sdk/clan3d.js`](../sdk/clan3d.js) — `agentStarted / task / activity / permission / credits / done / quiet / offline`
- Python: [`sdk/clan3d.py`](../sdk/clan3d.py) — same surface, stdlib only

```python
from clan3d import Clan3D
clan = Clan3D("http://localhost:8787")
clan.agent_started("nova", project="shop-api", task="Comparing provider APIs", name="Nova")
clan.permission("nova", "Approve the production deploy?")
```

## Provider adapter ideas

Claude Code ships in-repo: [`adapters/claude-code/`](../adapters/claude-code/) (hook +
installer, guide in [AGENT-WORKFLOW.md](AGENT-WORKFLOW.md)). For other runtimes, wrap their
hooks and forward them: OpenClaw/Hermes gateway events, OpenAI Agents SDK tracing,
LangGraph stream events, CrewAI task callbacks, or plain CI webhooks — Clan3D can only
show what your runtime sends. Adapters are welcome as contributions — keep them
dependency-light and honest (only forward real state).
