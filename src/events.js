// Clan3D live event format + reducer. Pure module (browser + Node tests).
// See docs/EVENTS.md for the wire format any provider can send.
import { ACTIVITIES } from "./config.js";

export const EVENT_TYPES = [
  "agent.started", "task.updated", "activity.changed",
  "credits.used", "agent.done", "agent.quiet", "feed.message",
];

export function validateEvent(raw) {
  if (!raw || typeof raw !== "object") return { ok: false, error: "Event must be an object." };
  if (!EVENT_TYPES.includes(raw.type)) return { ok: false, error: `Unknown event type "${raw.type}".` };
  if (raw.type !== "feed.message" && (!raw.agentId || typeof raw.agentId !== "string"))
    return { ok: false, error: "agentId (string) is required." };
  if (raw.type === "activity.changed" && !ACTIVITIES.includes(raw.activity))
    return { ok: false, error: `activity must be one of ${ACTIVITIES.join(", ")}.` };
  if (raw.type === "credits.used" && (typeof raw.credits !== "number" || raw.credits < 0))
    return { ok: false, error: "credits must be a non-negative number." };
  return { ok: true, event: { ...raw, timestamp: raw.timestamp || new Date().toISOString() } };
}

// state: { agents: Map|object by id, feed: [] } — returns new state pieces (mutates copies).
export function applyEvent(state, rawEvent) {
  const v = validateEvent(rawEvent);
  if (!v.ok) return { state, error: v.error };
  const e = v.event;
  const agents = { ...state.agents };
  const feed = [...(state.feed || [])];
  const push = (text) => { feed.unshift({ text, at: e.timestamp }); if (feed.length > 40) feed.length = 40; };

  if (e.type === "feed.message") { push(String(e.message || "")); return { state: { ...state, agents, feed } }; }

  const prev = agents[e.agentId] || {
    id: e.agentId, name: e.name || e.agentId, role: e.role || "Agent",
    color: e.color || "#38bdf8", provider: e.provider || "",
    status: "working", activity: "working", task: "", credits: null,
  };
  const a = { ...prev };
  if (e.name) a.name = e.name;
  if (e.role) a.role = e.role;
  if (e.task !== undefined) a.task = String(e.task);

  switch (e.type) {
    case "agent.started":
      a.status = "working"; a.activity = e.activity && ACTIVITIES.includes(e.activity) ? e.activity : "working";
      push(`${a.name} started${a.task ? `: ${a.task}` : ""}`); break;
    case "task.updated":
      push(`${a.name}: ${a.task}`); break;
    case "activity.changed":
      a.activity = e.activity;
      a.status = e.activity === "done" ? "done" : e.activity === "quiet" ? "quiet"
        : e.activity === "needs_permission" ? "needs_permission" : "working";
      push(`${a.name} → ${e.activity.replace("_", " ")}${a.task ? `: ${a.task}` : ""}`); break;
    case "credits.used":
      a.credits = (a.credits || 0) + e.credits; break;
    case "agent.done":
      a.status = "done"; a.activity = "rest"; push(`${a.name} finished${a.task ? `: ${a.task}` : ""}`); break;
    case "agent.quiet":
      a.status = "quiet"; a.activity = "quiet"; push(`${a.name} went quiet`); break;
  }
  agents[e.agentId] = a;
  return { state: { ...state, agents, feed } };
}

export function totalCredits(agents) {
  const list = Array.isArray(agents) ? agents : Object.values(agents || {});
  const known = list.filter(a => typeof a.credits === "number");
  return known.length ? known.reduce((s, a) => s + a.credits, 0) : null;
}
