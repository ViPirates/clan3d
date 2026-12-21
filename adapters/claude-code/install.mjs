#!/usr/bin/env node
// Install Clan3D hooks into Claude Code settings — safely.
//   node adapters/claude-code/install.mjs            -> ~/.claude/settings.json (all projects)
//   node adapters/claude-code/install.mjs --project  -> ./.claude/settings.json (this project)
//   node adapters/claude-code/install.mjs --settings <path>   (explicit file; used by tests)
//   node adapters/claude-code/install.mjs --uninstall [--project|--settings <path>]
// Merges into existing settings (never replaces other keys/hooks),
// backs up the file first (<file>.clan3d-backup), and is idempotent:
// running it twice does not duplicate hooks.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

export const HOOK_EVENTS = [
  "SessionStart", "UserPromptSubmit", "PreToolUse", "PermissionRequest",
  "PostToolUse", "PostToolUseFailure", "Notification", "SubagentStop",
  "Stop", "SessionEnd",
];
const MARKER = "clan3d-hook.mjs";

export function hookCommand(hookPath) {
  return `node ${JSON.stringify(hookPath)}`;
}

// Pure merge: returns new settings object with Clan3D hooks added once.
export function mergeHooks(settings, command) {
  const out = JSON.parse(JSON.stringify(settings || {}));
  out.hooks = out.hooks && typeof out.hooks === "object" ? out.hooks : {};
  for (const event of HOOK_EVENTS) {
    const groups = Array.isArray(out.hooks[event]) ? out.hooks[event] : [];
    const already = groups.some(g => (g.hooks || []).some(h =>
      typeof h.command === "string" && h.command.includes(MARKER)));
    if (!already) groups.push({ hooks: [{ type: "command", command, timeout: 5 }] });
    out.hooks[event] = groups;
  }
  return out;
}

// Pure removal: strips only Clan3D hook entries, keeps everything else.
export function removeHooks(settings) {
  const out = JSON.parse(JSON.stringify(settings || {}));
  if (!out.hooks) return out;
  for (const event of Object.keys(out.hooks)) {
    out.hooks[event] = (out.hooks[event] || [])
      .map(g => ({ ...g, hooks: (g.hooks || []).filter(h =>
        !(typeof h.command === "string" && h.command.includes(MARKER))) }))
      .filter(g => g.hooks.length);
    if (!out.hooks[event].length) delete out.hooks[event];
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  return out;
}

export function installTo(settingsPath, { uninstall = false, hookPath } = {}) {
  const dir = dirname(settingsPath);
  mkdirSync(dir, { recursive: true });
  let settings = {};
  if (existsSync(settingsPath)) {
    const raw = readFileSync(settingsPath, "utf8").trim();
    if (raw) {
      try { settings = JSON.parse(raw); }
      catch { throw new Error(`${settingsPath} is not valid JSON — fix it first, nothing was changed.`); }
    }
    copyFileSync(settingsPath, `${settingsPath}.clan3d-backup`);
  }
  const next = uninstall ? removeHooks(settings)
    : mergeHooks(settings, hookCommand(hookPath || join(dirname(fileURLToPath(import.meta.url)), MARKER)));
  writeFileSync(settingsPath, JSON.stringify(next, null, 2) + "\n");
  return { settingsPath, backup: existsSync(`${settingsPath}.clan3d-backup`) ? `${settingsPath}.clan3d-backup` : null };
}

function main(argv) {
  const args = argv.slice(2);
  const settingsIdx = args.indexOf("--settings");
  const settingsPath = settingsIdx >= 0 ? resolve(args[settingsIdx + 1])
    : args.includes("--project") ? resolve(".claude/settings.json")
    : join(homedir(), ".claude", "settings.json");
  const { backup } = installTo(settingsPath, { uninstall: args.includes("--uninstall") });
  console.log(args.includes("--uninstall")
    ? `Clan3D hooks removed from ${settingsPath}`
    : `Clan3D hooks installed in ${settingsPath}\nStart the event server (node server/server.js), then open Clan3D with ?live=http://localhost:8787/events`);
  if (backup) console.log(`Backup of previous settings: ${backup}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv); } catch (e) { console.error(e.message); process.exit(1); }
}
