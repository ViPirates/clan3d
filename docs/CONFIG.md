# `.clan3d.json` — declare your clan

Place this file in your repository root. When someone opens your repo in Clan3D, the office
uses your company, owner and agents instead of auto-detecting contributors. Invalid files fall
back to auto mode with a message naming the first error.

```json
{
  "company": "Acme Agents",
  "owner": { "name": "Alex", "title": "Founder" },
  "workflow": ["Research", "Build", "Review", "Ship"],
  "agents": [
    {
      "id": "nova",
      "name": "Nova",
      "role": "Researcher",
      "provider": "openai",
      "color": "#38bdf8",
      "activity": "research",
      "task": "Comparing provider APIs",
      "credits": 1240000
    }
  ]
}
```

## Fields

| Field | Type | Required | Notes |
|---|---|---|---|
| `company` | string | no | Shown on the building sign and HUD. Default `My Clan`. |
| `owner.name` / `owner.title` | string | no | Person in the owner cabin. Defaults `Owner` / `Founder`. |
| `scaling.strategy` | enum | no | Overflow past the default 6 rooms (up to 24): `campus` (default, annex building with agent rooms only) or `floor` (furnished upper floors + staircase). See [OFFICE-SCALING.md](OFFICE-SCALING.md). |
| `receptionist.name` | string | no | Receptionist at the main entrance desk. Default `Mia`. |
| `assistant.name` | string | no | Assistant in the owner cabin. Default `Assistant`. |
| `workflow` | string[] | no | Your pipeline stages (displayed in docs/panels). |
| `agents` | array | **yes** | Up to 24 shown (one room each; overflow beyond 6 goes to annex/floors). |
| `agents[].id` | string | **yes** | Unique; live events address agents by this id. |
| `agents[].name` | string | **yes** | Label above the agent. |
| `agents[].role` | string | no | e.g. Researcher, Builder, Reviewer. |
| `agents[].provider` | string | no | Free text: `openai`, `anthropic`, `custom`, … |
| `agents[].color` | `#rrggbb` | no | Shirt/label colour; palette assigned if omitted. |
| `agents[].activity` | enum | no | `working` (default), `research`, `meeting`, `canteen`, `rest`, `needs_permission`, `done`, `quiet`. Decides which room the agent is in. |
| `agents[].task` | string | no | Current task, shown in detail panel and feed. |
| `agents[].credits` | number | no | Tokens/credits used so far. Omit if unknown — Clan3D shows `—`, never invents a number. |

Live events (see [EVENTS.md](EVENTS.md)) update activity, task and credits in real time on top
of this starting state.
