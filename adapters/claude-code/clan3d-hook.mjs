#!/usr/bin/env node
// Clan3D Claude Code hook — zero dependencies, Node >= 18.
// Claude Code runs this on lifecycle events (see settings snippet /
// install.mjs) and passes JSON on stdin: session_id, cwd, hook_event_name,
// plus tool_name/tool_input on tool events and prompt on UserPromptSubmit.
// We translate that into one Clan3D event and POST it to the reference
// server. This hook NEVER blocks Claude: it always exits 0, prints
// nothing to stdout (stdout text would be injected into Claude's context
// on some events), and gives up quickly if the server is not running.
//
// Env:
//   CLAN3D_URL     event server base (default http://localhost:8787)
//   CLAN3D_TOKEN   optional bearer token if the server requires one
//   CLAN3D_REDACT  "1" hides prompt/command text (task shows tool only)
//   CLAN3D_NAME    agent display name (default "Claude")
//   CLAN3D_PROJECT override project/room name (default: cwd basename)
import { basename } from "node:path";
import { pathToFileURL } from "node:url";

const RESEARCH_TOOLS = new Set(["WebSearch", "WebFetch", "Read", "Grep", "Glob", "LS", "NotebookRead"]);
const BUILD_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit", "Bash", "BashOutput", "KillShell"]);
const SUBAGENT_TOOLS = new Set(["Task", "Agent"]);

const trunc = (s, n = 140) => {
  s = String(s ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};

export function projectFromCwd(cwd, env = {}) {
  if (env.CLAN3D_PROJECT) return env.CLAN3D_PROJECT;
  const base = basename(String(cwd || "").replace(/\/+$/, ""));
  return base || "Claude Project";
}

function toolDetail(hook, redact) {
  const input = hook.tool_input || {};
  if (redact) return "";
  const raw = input.file_path || input.path || input.command || input.pattern ||
    input.query || input.url || input.description || input.prompt || "";
  return trunc(raw, 90);
}

// Pure mapping: Claude Code hook JSON -> Clan3D event (or null to skip).
export function mapHookToEvent(hook, env = {}) {
  if (!hook || typeof hook !== "object") return null;
  const redact = env.CLAN3D_REDACT === "1";
  const session = String(hook.session_id || "session");
  const agentId = `claude-${session.slice(0, 12)}`;
  const project = projectFromCwd(hook.cwd, env);
  const base = { agentId, name: env.CLAN3D_NAME || "Claude", role: "Claude Code",
                 provider: "claude-code", project };
  const name = hook.hook_event_name;

  switch (name) {
    case "SessionStart":
      return { ...base, type: "agent.started", activity: "working",
               task: `Session started in ${project}` };
    case "UserPromptSubmit":
      return { ...base, type: "activity.changed", activity: "working",
               task: redact ? "Working on a new prompt" : trunc(hook.prompt) || "Working on a new prompt" };
    case "PreToolUse": {
      const tool = String(hook.tool_name || "tool");
      const detail = toolDetail(hook, redact);
      if (SUBAGENT_TOOLS.has(tool)) {
        const sub = trunc(hook.tool_input?.description || hook.tool_input?.subagent_type || "subagent", 60);
        return { ...base, agentId: `${agentId}-sub-${String(hook.tool_use_id || sub).slice(0, 10)}`,
                 name: `Subagent · ${redact ? "task" : sub}`, role: "Claude subagent",
                 parentId: agentId, type: "agent.started", activity: "working",
                 task: redact ? "Subagent task" : trunc(hook.tool_input?.prompt || sub) };
      }
      const activity = RESEARCH_TOOLS.has(tool) ? "research" : "working";
      return { ...base, type: "activity.changed", activity, tool,
               task: detail ? `${tool}: ${detail}` : `Using ${tool}` };
    }
    case "PostToolUse":
      return { ...base, type: "activity.changed", activity: "working",
               tool: String(hook.tool_name || ""), task: `Finished ${hook.tool_name || "tool"}` };
    case "PostToolUseFailure":
      return { ...base, type: "task.updated",
               tool: String(hook.tool_name || ""),
               task: `${hook.tool_name || "Tool"} failed — retrying / fixing` };
    case "PermissionRequest": {
      const tool = String(hook.tool_name || "tool");
      const detail = toolDetail(hook, redact);
      const request = redact ? `Allow ${tool}?` : `Allow ${tool}${detail ? `: ${detail}` : ""}?`;
      return { ...base, type: "permission.requested", task: request, permissionRequest: request };
    }
    case "Notification": {
      const kind = hook.notification_type || hook.matcher || "";
      const message = trunc(hook.message || "", 140);
      if (kind === "permission_prompt" || /permission|approve/i.test(message)) {
        const request = redact ? "Claude needs your permission" : message || "Claude needs your permission";
        return { ...base, type: "permission.requested", task: request, permissionRequest: request };
      }
      if (kind === "idle_prompt" || /waiting for your input|idle/i.test(message))
        return { ...base, type: "agent.quiet" };
      return null;
    }
    case "SubagentStop": {
      const subId = hook.agent_id || hook.subagent_id;
      return { ...base, agentId: subId ? `${agentId}-sub-${String(subId).slice(0, 10)}` : `${agentId}-sub`,
               parentId: agentId, type: "agent.done", task: "Subagent finished" };
    }
    case "Stop":
      return { ...base, type: "agent.done", task: "Turn finished — resting" };
    case "SessionEnd":
      return { ...base, type: "agent.offline" };
    default:
      return null;
  }
}

export async function postEvent(event, env = {}, fetchFn = fetch) {
  const base = (env.CLAN3D_URL || "http://localhost:8787").replace(/\/$/, "");
  const headers = { "content-type": "application/json" };
  if (env.CLAN3D_TOKEN) headers.authorization = `Bearer ${env.CLAN3D_TOKEN}`;
  const res = await fetchFn(`${base}/events`, {
    method: "POST", headers,
    body: JSON.stringify({ timestamp: new Date().toISOString(), ...event }),
    signal: AbortSignal.timeout(1500),
  });
  return res.ok;
}

async function main() {
  let raw = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) raw += chunk;
  let hook;
  try { hook = JSON.parse(raw); } catch { return; }
  const event = mapHookToEvent(hook, process.env);
  if (!event) return;
  try { await postEvent(event, process.env); } catch { /* server not running: stay silent */ }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {}).finally(() => process.exit(0));
}
