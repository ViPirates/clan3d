// Clan3D multi-project agent workflow allocation. Pure module.
// Turns a live agent state (from src/events.js) into office rooms:
// one room per project (cap 24 rendered across main + annex/floors,
// extras listed), multiple agents
// per project room at separate desks (cap per room, overflow listed),
// subagents seated beside their parent, and a permission queue listing
// every agent waiting on the owner.

export const MAX_PROJECT_ROOMS = 24;
export const MAX_AGENTS_PER_ROOM = 3; // main desk + 2 team desks

// agents: object/array of {id, name, project, parentId, status, activity,
// task, provider, credits, ...}. Returns allocation + honest overflow.
export function allocateWorkflow(agents, opts = {}) {
  const maxRooms = opts.maxRooms ?? MAX_PROJECT_ROOMS;
  const maxPerRoom = opts.maxPerRoom ?? MAX_AGENTS_PER_ROOM;
  const list = (Array.isArray(agents) ? agents : Object.values(agents || {}))
    .filter(a => a && a.status !== "offline");

  // Group by project, preserving first-seen order (stable rooms).
  const projects = [];
  const byProject = new Map();
  for (const a of list) {
    const project = a.project || "Agents";
    if (!byProject.has(project)) { byProject.set(project, []); projects.push(project); }
    byProject.get(project).push(a);
  }

  const rooms = [];
  const overflowProjects = [];
  const overflowAgents = [];

  projects.forEach((project, pi) => {
    const members = byProject.get(project);
    if (pi >= maxRooms) {
      overflowProjects.push({ project, agents: members.map(a => a.id) });
      return;
    }
    // Order desks: parents before their subagents, subagent right beside
    // its parent when a desk is free.
    const ordered = [];
    const placed = new Set();
    const byId = new Map(members.map(a => [a.id, a]));
    for (const a of members) {
      if (a.parentId && byId.has(a.parentId)) continue; // placed with parent
      ordered.push(a); placed.add(a.id);
      for (const sub of members)
        if (sub.parentId === a.id && !placed.has(sub.id)) { ordered.push(sub); placed.add(sub.id); }
    }
    for (const a of members) if (!placed.has(a.id)) { ordered.push(a); placed.add(a.id); }

    const seated = ordered.slice(0, maxPerRoom).map((a, deskIndex) => ({ agent: a, deskIndex }));
    for (const a of ordered.slice(maxPerRoom))
      overflowAgents.push({ agentId: a.id, name: a.name || a.id, project });
    rooms.push({ project, roomSlot: pi, desks: seated, totalAgents: members.length });
  });

  const permissionQueue = list
    .filter(a => a.status === "needs_permission" || a.activity === "needs_permission")
    .map(a => ({ agentId: a.id, name: a.name || a.id, project: a.project || "Agents",
                 request: a.permissionRequest || a.task || "Decision needed" }));

  return {
    rooms, overflowProjects, overflowAgents, permissionQueue,
    renderedAgents: rooms.reduce((n, r) => n + r.desks.length, 0),
    totalAgents: list.length,
    totalProjects: projects.length,
  };
}
