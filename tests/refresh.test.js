import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planRefresh, cacheKeysToClear, formatUpdated, refreshFeedback }
  from "../src/refresh.js";

test("refresh: GitHub repo/owner modes rescan with cache bypassed", () => {
  const repo = planRefresh({ mode: "repo", route: { owner: "facebook", repo: "react" } });
  assert.equal(repo.action, "rescan");
  assert.equal(repo.clearCache, true);
  assert.match(repo.label, /facebook\/react/);
  const owner = planRefresh({ mode: "owner", route: { owner: "facebook" } });
  assert.equal(owner.action, "rescan");
  assert.equal(owner.clearCache, true);
});

test("refresh: live reconnects for a snapshot; no URL is honest none", () => {
  assert.equal(planRefresh({ mode: "live", liveUrl: "http://localhost:8787/events" }).action,
    "reconnect");
  const none = planRefresh({ mode: "live", liveUrl: "" });
  assert.equal(none.action, "none");
  assert.match(none.label, /Settings/);
});

test("refresh: demo modes restart demo state, labelled simulated", () => {
  assert.deepEqual(
    (({ action, demo }) => ({ action, demo }))(planRefresh({ mode: "demo" })),
    { action: "restart-demo", demo: "1" });
  assert.equal(planRefresh({ mode: "demo-workflow" }).demo, "workflow");
  assert.match(refreshFeedback({ mode: "demo", ok: true }), /simulated/);
});

test("refresh: only scan/owner session-cache keys are cleared", () => {
  assert.deepEqual(cacheKeysToClear([
    "clan3d.scan.facebook/react@", "clan3d.owner.facebook",
    "clan3d.lastSelection", "other.key",
  ]), ["clan3d.scan.facebook/react@", "clan3d.owner.facebook"]);
});

test("refresh: last-updated label and honest feedback", () => {
  const now = new Date("2026-12-21T20:35:00").getTime();
  assert.equal(formatUpdated(null, now), "Not updated yet");
  assert.match(formatUpdated(now - 30000, now), /just now/);
  assert.match(formatUpdated(now - 5 * 60000, now), /5 min ago/);
  assert.match(refreshFeedback({ mode: "repo", ok: true, requestsUsed: 14, rateRemaining: 42 }),
    /14 API requests · rate remaining 42/);
  assert.match(refreshFeedback({ mode: "live", ok: true, agents: 3 }), /3 agents/);
  assert.match(refreshFeedback({ mode: "repo", ok: false, error: "rate limit" }),
    /Refresh failed: rate limit — showing previous data/);
});

test("refresh: HUD button + updated label exist in index, wired in main", () => {
  const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(index, /id="clanRefreshBtn"/);
  assert.match(index, /id="clanUpdated"/);
  assert.match(main, /planRefresh/);
  assert.match(main, /clanRefreshBtn.*onclick|onclick.*refreshOffice/s);
});
