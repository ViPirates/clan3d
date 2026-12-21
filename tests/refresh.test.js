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

test("stale warning: hidden while fresh, shown when old, snoozed after refresh/dismiss", async () => {
  const { staleWarningState, staleSnoozeUntil, STALE_WARN_AFTER_MS, STALE_SNOOZE_MS } =
    await import("../src/refresh.js");
  const now = 1_800_000_000_000;
  assert.equal(staleWarningState({ updatedAt: null, now }).show, false);
  assert.equal(staleWarningState({ updatedAt: now - 60000, now }).show, false);
  const old = now - STALE_WARN_AFTER_MS - 60000;
  assert.equal(staleWarningState({ updatedAt: old, now }).show, true);
  // Refresh completed / dismiss tapped -> snoozed for the session
  const until = staleSnoozeUntil(now);
  assert.equal(until, now + STALE_SNOOZE_MS);
  assert.equal(staleWarningState({ updatedAt: old, now, snoozedUntil: until }).show, false);
  assert.equal(staleWarningState({ updatedAt: old, now: now + 10 * 60000, snoozedUntil: until }).show, false);
  // Returns only after the long snooze interval if data is still old
  assert.equal(staleWarningState({ updatedAt: old, now: until + 1000, snoozedUntil: until }).show, true);
  // Genuinely newer data resets age -> hidden even after snooze expiry
  assert.equal(staleWarningState({ updatedAt: until, now: until + 60000, snoozedUntil: until }).show, false);
});

test("stale warning: banner + dismiss X in index, snooze wired in main", () => {
  const index = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  assert.match(index, /id="clanStaleBanner"[^>]*hidden/);
  assert.match(index, /id="clanStaleDismiss"/);
  assert.match(main, /clanStaleDismiss.*onclick = snoozeStaleWarning/);
  assert.match(main, /STALE_SNOOZE_KEY/);
  assert.match(main, /snoozeStaleWarning\(\)/);
});
