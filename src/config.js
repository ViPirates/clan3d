// Clan3D config validation + normalisation. Pure module (browser + Node tests).
export const ACTIVITIES = ["working","research","meeting","canteen","rest","needs_permission","done","quiet"];
export const ROOMS = ["desk","research","meeting","canteen","rest","owner"];

const HEX = /^#[0-9a-fA-F]{6}$/;
const PALETTE = ["#f59e0b","#38bdf8","#a78bfa","#34d399","#fb7185","#facc15","#60a5fa","#f472b6"];

export function validateConfig(raw) {
  const errors = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, errors: ["Config must be a JSON object."], config: null };
  }
  if (raw.company !== undefined && typeof raw.company !== "string") errors.push("company must be a string.");
  if (raw.owner !== undefined) {
    if (!raw.owner || typeof raw.owner !== "object") errors.push("owner must be an object {name, title}.");
    else {
      if (raw.owner.name !== undefined && typeof raw.owner.name !== "string") errors.push("owner.name must be a string.");
      if (raw.owner.title !== undefined && typeof raw.owner.title !== "string") errors.push("owner.title must be a string.");
    }
  }
  if (!Array.isArray(raw.agents) || raw.agents.length === 0) {
    errors.push("agents must be a non-empty array.");
  } else {
    const seen = new Set();
    raw.agents.forEach((a, i) => {
      if (!a || typeof a !== "object") { errors.push(`agents[${i}] must be an object.`); return; }
      if (!a.id || typeof a.id !== "string") errors.push(`agents[${i}].id is required (string).`);
      else if (seen.has(a.id)) errors.push(`agents[${i}].id "${a.id}" is duplicated.`);
      else seen.add(a.id);
      if (!a.name || typeof a.name !== "string") errors.push(`agents[${i}].name is required (string).`);
      if (a.color !== undefined && !HEX.test(a.color)) errors.push(`agents[${i}].color must be #rrggbb.`);
      if (a.activity !== undefined && !ACTIVITIES.includes(a.activity)) errors.push(`agents[${i}].activity must be one of ${ACTIVITIES.join(", ")}.`);
      if (a.credits !== undefined && (typeof a.credits !== "number" || a.credits < 0)) errors.push(`agents[${i}].credits must be a non-negative number.`);
    });
  }
  for (const key of ["assistant", "receptionist"]) {
    if (raw[key] !== undefined) {
      if (!raw[key] || typeof raw[key] !== "object") errors.push(`${key} must be an object {name}.`);
      else if (raw[key].name !== undefined && typeof raw[key].name !== "string") errors.push(`${key}.name must be a string.`);
    }
  }
  if (raw.scaling !== undefined) {
    if (!raw.scaling || typeof raw.scaling !== "object") errors.push("scaling must be an object {strategy}.");
    else if (raw.scaling.strategy !== undefined && !["campus", "floor"].includes(raw.scaling.strategy))
      errors.push('scaling.strategy must be "campus" or "floor".');
  }
  if (raw.workflow !== undefined && !Array.isArray(raw.workflow)) errors.push("workflow must be an array of stage names.");
  if (errors.length) return { ok: false, errors, config: null };
  return { ok: true, errors: [], config: normaliseConfig(raw) };
}

export function normaliseConfig(raw) {
  return {
    company: raw.company || "My Clan",
    owner: { name: raw.owner?.name || "Owner", title: raw.owner?.title || "Founder" },
    assistant: { name: raw.assistant?.name || "Assistant" },
    receptionist: { name: raw.receptionist?.name || "Mia" },
    scaling: { strategy: ["campus", "floor"].includes(raw.scaling?.strategy) ? raw.scaling.strategy : "campus" },
    workflow: Array.isArray(raw.workflow) ? raw.workflow.filter(s => typeof s === "string") : [],
    agents: raw.agents.map((a, i) => ({
      id: a.id,
      name: a.name,
      role: a.role || "Agent",
      room: a.room || "desk",
      provider: a.provider || "",
      color: a.color || PALETTE[i % PALETTE.length],
      status: a.status || "working",
      activity: ACTIVITIES.includes(a.activity) ? a.activity : "working",
      task: a.task || "",
      credits: typeof a.credits === "number" ? a.credits : null,
    })),
  };
}

export function demoConfig() {
  return normaliseConfig({
    company: "Demo Clan",
    owner: { name: "Alex", title: "Founder" },
    workflow: ["Research", "Build", "Review", "Ship"],
    agents: [
      { id: "nova",  name: "Nova",  role: "Researcher",  provider: "demo", activity: "research", task: "Comparing provider APIs", credits: 1240000 },
      { id: "atlas", name: "Atlas", role: "Builder",     provider: "demo", activity: "working",  task: "Building the checkout flow", credits: 3410000 },
      { id: "echo",  name: "Echo",  role: "Reviewer",    provider: "demo", activity: "meeting",  task: "Reviewing PR #42 with Atlas", credits: 860000 },
      { id: "pixel", name: "Pixel", role: "Designer",    provider: "demo", activity: "working",  task: "Polishing the landing page", credits: 1975000 },
      { id: "sage",  name: "Sage",  role: "Planner",     provider: "demo", activity: "needs_permission", task: "Approve production deploy?", credits: 540000 },
      { id: "bolt",  name: "Bolt",  role: "Runner",      provider: "demo", activity: "rest",     task: "Finished the test suite", credits: 720000 },
    ],
  });
}
