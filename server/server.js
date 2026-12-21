// Clan3D reference event server — zero dependencies.
//   node server/server.js            (PORT env, default 8787)
//   POST /events   {type, agentId, project, ...}  -> broadcast + remember state
//   GET  /events   Server-Sent Events; first message is a state snapshot
//   GET  /state    current agents/feed as JSON
//   GET  /         serves the Clan3D site itself (same origin, phone-friendly)
// Optional CLAN3D_TOKEN env: POSTs must send Authorization: Bearer <token>.
// The static GitHub Pages site cannot receive webhooks — this server runs
// on YOUR machine; agents (Claude Code hooks, SDKs, webhooks) POST here,
// and the office page subscribes via ?live=http://localhost:8787/events
// (or open http://<your-lan-ip>:8787/ on your phone, same network).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { applyEvent } from "../src/events.js";
import { markStaleAgents, STALE_DEFAULT_MS } from "../src/office-life.js";

const port = Number(process.env.PORT || 8787);
const token = process.env.CLAN3D_TOKEN || "";
const root = fileURLToPath(new URL("..", import.meta.url));
const clients = new Set();
let state = { agents: {}, feed: [] };

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".md": "text/markdown",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon" };

function snapshotEvent() {
  return { type: "snapshot", agents: Object.values(state.agents),
           feed: state.feed, timestamp: new Date().toISOString() };
}
function broadcast(event) {
  const payload = `data: ${JSON.stringify(event)}\n\n`;
  for (const c of clients) c.write(payload);
}

const server = createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type, authorization");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, "http://localhost");

  if (req.method === "GET" && url.pathname === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify(snapshotEvent())}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25000);
    req.on("close", () => { clearInterval(ping); clients.delete(res); });
    return;
  }
  if (req.method === "POST" && url.pathname === "/events") {
    if (token && req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ ok: false, error: "bad or missing CLAN3D_TOKEN" }));
    }
    let body = "";
    req.on("data", c => { body += c; if (body.length > 65536) req.destroy(); });
    req.on("end", () => {
      let event;
      try { event = JSON.parse(body); } catch { res.writeHead(400); return res.end("invalid JSON"); }
      const { state: next, error } = applyEvent(state, event);
      if (error) {
        res.writeHead(422, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ ok: false, error }));
      }
      state = next;
      broadcast(event);
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, viewers: clients.size,
        agents: Object.keys(state.agents).length }));
    });
    return;
  }
  if (req.method === "GET" && url.pathname === "/state") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify(snapshotEvent()));
  }
  if (req.method === "GET" && url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true, viewers: clients.size,
      agents: Object.keys(state.agents).length }));
  }
  if (req.method === "GET") {
    // Static site (SPA fallback to index.html for swapped deep paths).
    let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    if (path === "/" || path === "\\") path = "/index.html";
    try {
      const file = join(root, path);
      if (!file.startsWith(root)) throw new Error("outside root");
      const data = await readFile(file);
      res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream" });
      return res.end(data);
    } catch {
      try {
        const data = await readFile(join(root, "index.html"));
        res.writeHead(200, { "Content-Type": "text/html" });
        return res.end(data);
      } catch { res.writeHead(404); return res.end("not found"); }
    }
  }
  res.writeHead(404); res.end("not found");
});
// Heartbeat/staleness: a working agent with no event for
// CLAN3D_STALE_MS (default 5 min) is marked Quiet and broadcast, so a
// stopped agent never keeps showing as working. SessionEnd/offline
// events remove the agent immediately via the reducer.
const staleMs = Number(process.env.CLAN3D_STALE_MS || STALE_DEFAULT_MS);
setInterval(() => {
  const changed = markStaleAgents(state.agents, Date.now(), staleMs);
  for (const id of changed) {
    const a = state.agents[id];
    broadcast({ type: "agent.quiet", agentId: id, stale: true,
      task: a.task, timestamp: new Date().toISOString() });
    console.log(`Clan3D: ${id} stale (${a.lastEventLabel}) -> quiet`);
  }
}, 30000).unref?.();

server.listen(port, () => console.log(
  `Clan3D server on http://localhost:${port}\n` +
  `  Office:  http://localhost:${port}/?live=http://localhost:${port}/events\n` +
  `  Agents POST events to http://localhost:${port}/events` +
  (token ? " (token required)" : "")));
