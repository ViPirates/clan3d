// Clan3D JS SDK — push live agent events from any Node/browser agent system.
//   import { Clan3D } from "./clan3d.js";
//   const clan = new Clan3D("http://localhost:8787");
//   await clan.activity("nova", "research", "Comparing provider APIs");
export class Clan3D {
  constructor(baseUrl, token = "") { this.base = baseUrl.replace(/\/$/, ""); this.token = token; }
  async send(event) {
    const res = await fetch(`${this.base}/events`, {
      method: "POST", headers: { "content-type": "application/json", ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
      body: JSON.stringify({ timestamp: new Date().toISOString(), ...event }),
    });
    if (!res.ok) throw new Error(`Clan3D event failed: ${res.status}`);
    return res.json();
  }
  started(agentId, task, extra = {}) { return this.send({ type: "agent.started", agentId, task, ...extra }); }
  // Multi-project workflow helpers: project = room, parentId = subagent.
  agentStarted(agentId, { project, task = "", name, parentId, provider } = {}) {
    return this.send({ type: "agent.started", agentId, project, task, name, parentId, provider });
  }
  permission(agentId, request, extra = {}) {
    return this.send({ type: "permission.requested", agentId, task: request, permissionRequest: request, ...extra });
  }
  offline(agentId) { return this.send({ type: "agent.offline", agentId }); }
  task(agentId, task) { return this.send({ type: "task.updated", agentId, task }); }
  activity(agentId, activity, task) { return this.send({ type: "activity.changed", agentId, activity, task }); }
  credits(agentId, credits) { return this.send({ type: "credits.used", agentId, credits }); }
  done(agentId, task) { return this.send({ type: "agent.done", agentId, task }); }
  quiet(agentId) { return this.send({ type: "agent.quiet", agentId }); }
}
