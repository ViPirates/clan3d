// Clan3D reference event server — zero dependencies.
//   node server/server.js            (PORT env, default 8787)
//   POST /events   {type, agentId, ...}   -> broadcast to all viewers
//   GET  /events   Server-Sent Events stream for the Clan3D page
// Point Clan3D Settings -> Live events URL at http://localhost:8787/events
import { createServer } from "node:http";

const port = Number(process.env.PORT || 8787);
const clients = new Set();

const server = createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }

  if (req.method === "GET" && req.url === "/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    res.write(": clan3d connected\n\n");
    clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25000);
    req.on("close", () => { clearInterval(ping); clients.delete(res); });
    return;
  }
  if (req.method === "POST" && req.url === "/events") {
    let body = "";
    req.on("data", c => { body += c; if (body.length > 65536) req.destroy(); });
    req.on("end", () => {
      let event;
      try { event = JSON.parse(body); } catch { res.writeHead(400); return res.end("invalid JSON"); }
      const payload = `data: ${JSON.stringify(event)}\n\n`;
      for (const c of clients) c.write(payload);
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, viewers: clients.size }));
    });
    return;
  }
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true, viewers: clients.size }));
  }
  res.writeHead(404); res.end("not found");
});
server.listen(port, () => console.log(`Clan3D event server on http://localhost:${port}  (POST /events, GET /events SSE)`));
