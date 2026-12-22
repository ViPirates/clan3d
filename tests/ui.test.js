import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const engineCss = readFileSync(new URL("../src/engine.css", import.meta.url), "utf8");
const chromeCss = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
const css = engineCss + "\n" + chromeCss;
const engine = readFileSync(new URL("../src/engine.js", import.meta.url), "utf8");

test("overlay UI uses one design-token system", () => {
  for (const token of ["--ui-bg", "--ui-surface", "--ui-border", "--ui-text",
    "--ui-muted", "--ui-accent", "--ui-radius-card", "--ui-radius-btn", "--ui-shadow"]) {
    assert.match(css, new RegExp(token.replace(/-/g, "\\-") + "\\s*:"));
  }
  assert.match(engineCss, /--ui-radius-card:\s*20px/);
  assert.match(engineCss, /--ui-radius-btn:\s*14px/);
});

test("every overlay button keeps a 44px tap target and visible states", () => {
  assert.match(css, /button \{ min-height: 44px; min-width: 44px;/);
  for (const sel of ["#detailClose", "#talkClose", "#camClose", "#clanPanelClose", "#clanStaleDismiss"]) {
    assert.match(css, new RegExp(sel.replace("#", "#") + "[^}]*44px", "s"), sel);
  }
  assert.match(css, /button:focus-visible/);
  assert.match(css, /button:active:not\(:disabled\)/);
  assert.match(css, /button:disabled/);
  assert.match(css, /#viewToggle button\.active/);
  assert.match(css, /#clanFloorBtn\.active/);
  assert.match(css, /prefers-reduced-motion/);
});

test("overlay respects iPhone safe areas and never wraps over the office", () => {
  assert.match(css, /env\(safe-area-inset-top/);
  assert.match(css, /env\(safe-area-inset-bottom/);
  assert.match(css, /env\(safe-area-inset-left/);
  assert.match(css, /env\(safe-area-inset-right/);
  // Bottom action bar is a single scrollable row.
  assert.match(chromeCss, /#clanBar \{[^}]*flex-wrap: nowrap;[^}]*overflow-x: auto;/s);
  // Walk controls sit above that bar.
  assert.match(engineCss, /#joystick \{[^}]*bottom: calc\(var\(--ui-safe-bottom\) \+ 78px\)/s);
  assert.match(engineCss, /#lookBtns \{[^}]*bottom: calc\(var\(--ui-safe-bottom\) \+ 86px\)/s);
});

test("inputs do not trigger iOS focus zoom and glass costs no GPU blur", () => {
  assert.match(chromeCss, /font-size: 16px; \/\* 16px stops iOS Safari focus zoom \*\//);
  assert.doesNotMatch(css, /backdrop-filter:\s*(blur|saturate)/);
  assert.match(chromeCss, /backdrop-filter: none/);
});

test("overlay CSS carries no private/personal content", () => {
  assert.doesNotMatch(css, /romantic|kiss|passcode|gold bell|Vi HQ|Tenvara|VOIDGARDEN/i);
  assert.doesNotMatch(css, /\bAria\b/); // aria-* attributes are not the name
});

test("mobile overlay is space-saving: compact stacks, 44px primaries, collapsed secondary", () => {
  const mobile = css.slice(css.indexOf("Mobile space-saving overlay"));
  // Top: HUD ~50px + view bar at +58 with 44px buttons (stack ~114px at 390x844).
  assert.match(mobile, /#viewBar \{ top: calc\(var\(--ui-safe-top\) \+ 58px\)/);
  assert.match(mobile, /#viewToggle button \{ min-height: 44px/);
  assert.match(mobile, /#roomsBtn \{ min-height: 44px/);
  // Bottom: 44px bar at +6, one-row 44px activity card at +56 (stack ~112px).
  assert.match(mobile, /#activityPanel \{[^}]*bottom: calc\(var\(--ui-safe-bottom\) \+ 56px\)/s);
  assert.match(mobile, /#feedToggle, #previewBtn, #tourBtn \{[^}]*min-height: 44px/s);
  assert.match(chromeCss, /#clanBar button \{\s*min-height: 44px; padding: 0 13px/);
  // Secondary Follow control collapses until Activity opens; updated chip reclaimed.
  assert.match(mobile, /#tourFollowWrap \{ display: none; \}/);
  assert.match(mobile, /#activityPanel\.open #tourFollowWrap/);
  assert.match(chromeCss, /#clanUpdated \{ display: none; \}/);
  // No wrap/overlap: single rows with ellipsis, walk controls above bottom bar.
  assert.match(mobile, /#viewBar \{[^}]*flex-wrap: nowrap/s);
  assert.match(mobile, /#joystick \{[^}]*width: 104px; height: 104px;[^}]*\+ 56px/s);
});


test("banners and signs have no bottom underline/accent bar", () => {
  // Shared wall signs and room/CAM/Play Area top sprites.
  assert.doesNotMatch(engine, /fillRect\(0, ch - 14, cw, 14\)/);
  assert.doesNotMatch(engine, /fillRect\(8, ch - 26, cw - 16, 10\)/);
  // Lobby, HQ and Agent Office partition signs.
  assert.doesNotMatch(engine, /fillRect\(0, h - (?:10|16|18), w, (?:10|16|18)\)/);
  // HUD/toast/stale banners carry no CSS bottom rule (row dividers in
  // file/key-value lists are content separators, not banners).
  for (const sel of ["#statusCard", "#toast", "#clanStaleBanner", "#hint", "#wherePill"]) {
    const blocks = [...css.matchAll(new RegExp(sel.replace("#", "#") + "\\s*\\{([^}]*)\\}", "g"))];
    for (const [, body] of blocks) assert.doesNotMatch(body, /border-bottom|inset 0 -/);
  }
});

test("painting visible, main banners solid, no empty strip above banner/window", async () => {
  const { TOP_VIEW_PACKING, topViewPackingIssues, TOP_WALL_HEIGHT } =
    await import("../src/office-life.js");
  // Numeric packing proof: banner packed on cut wall, window header
  // packs the strip shut, lintel crosses cut, painting in CCTV frame.
  assert.deepEqual(topViewPackingIssues(), []);
  const cut = TOP_WALL_HEIGHT;
  assert.ok(TOP_VIEW_PACKING.banner.centreY -
    TOP_VIEW_PACKING.banner.heightM / 2 <= cut + 0.01, "banner bottom packed");
  const glassTop = TOP_VIEW_PACKING.window.openingTopY *
    TOP_VIEW_PACKING.window.groupScale;
  assert.ok(Math.abs(glassTop - 2.431) < 0.001, "glass single-scaled top y2.43");
  assert.equal(TOP_VIEW_PACKING.window.glassScaleCount, 1);
  assert.equal(TOP_VIEW_PACKING.banner.spriteTransparentMarginPx, 0);
  // Engine wiring: glass topKeep (not double-scaled topWindow), every
  // room main banner + backing topKeep, lintels cut not hidden,
  // banner sprites full-bleed solid, painting proud + double-sided.
  assert.match(engine, /glass\.userData\.topKeep = true; glass\.renderOrder = 4/);
  assert.doesNotMatch(engine, /glass\.userData\.topWindow = 1/);
  assert.ok((engine.match(/mainBanner\(plane/g) || []).length >= 8,
    "all room main banners tagged visible");
  assert.ok((engine.match(/mainBanner\(box/g) || []).length >= 3,
    "banner backings tagged visible");
  assert.match(engine, /mesh\.userData\.topKeep = true;\s+mesh\.userData\.mainBanner = true/);
  assert.match(engine, /localMin < TOP_WALL_HEIGHT\) \{/);
  assert.doesNotMatch(engine, /localMin < 2\.35/);
  assert.match(engine, /ctx\.fillRect\(0, 0, cw, ch\);\s+ctx\.strokeStyle = accentCss/);
  assert.doesNotMatch(engine, /roundRect\(8, 8, cw - 16, ch - 16, 44\)/);
  assert.match(engine, /side: THREE\.DoubleSide,\s+polygonOffset: true, polygonOffsetFactor: -2/);
  assert.match(engine, /canvas\.userData\.wallPainting = panel\.name/);
  assert.match(engine, /topViewPackingIssues: topViewPackingIssues\(\)/);
});
