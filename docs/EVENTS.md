# Clan3D live events — open adapter format

Any agent provider can drive a Clan3D office by sending JSON events. Two transports:

1. **Webhook → SSE (reference server):** run `node server/server.js`, POST events to
   `http://localhost:8787/events`, and set Clan3D Settings → *Live events URL* to
   `http://localhost:8787/events` (Server-Sent Events stream).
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
| `agent.done` | `agentId` | Agent finishes and heads to the rest room. |
| `agent.quiet` | `agentId` | Agent shown quiet/grey — no fake typing. |
| `feed.message` | `message` | Line in the activity feed and owner big screen. |

`timestamp` is optional (server time is used). Invalid events are rejected with a console
warning; they never crash the viewer.

## SDKs

- JavaScript: [`sdk/clan3d.js`](../sdk/clan3d.js) — `started / task / activity / credits / done / quiet`
- Python: [`sdk/clan3d.py`](../sdk/clan3d.py) — same surface, stdlib only

```python
from clan3d import Clan3D
clan = Clan3D("http://localhost:8787")
clan.started("nova", "Comparing provider APIs", name="Nova", role="Researcher")
clan.activity("nova", "needs_permission", "Approve the production deploy?")
```

## Provider adapter ideas

Wrap your runtime's hooks and forward them: OpenClaw/Hermes gateway events, OpenAI Agents SDK
tracing, LangGraph stream events, CrewAI task callbacks, or plain CI webhooks. Adapters are
welcome as contributions — keep them dependency-light and honest (only forward real state).
