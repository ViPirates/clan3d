// Clan3D office engine: the Live Agent Viewer office code, genericised.
// Every company/owner/assistant/room/agent/task/credit rendered here comes
// from the CFG object passed to startOffice() (see src/office-config.js).
// No personal names, projects, private tasks or credit numbers are baked in.
import { createSeatAllocator, SEAT_CATALOGUE, WAITING_SPOTS } from './seats.js';
import { planOffice, routeToMainHall, routeFromMainHall, routeBetweenRooms, SCALING as SCALING_STD, cityPlanFor, floorVisible, floorViewLabel, floorLayerPlan, RENDER_STABILITY, STAIRWELL, STAIR_SIDE_ROOMS, STAIRCASE_WINDOW, stairGroundY, stairEyeY, staircaseCctvFrame, nearCoplanarPairs, flickerAuditIssues, canvasTexScale, MEMORY_BUDGET, memoryEstimate, textureLoadScale } from './scaling.js';
import { speechLines, createBubbleGate, bubbleAudience, sameFloorProximity, edgeEntered, BUBBLE_RULES, tourReply, tourStops, cctvFrame, controllerVisible, reviewLines, createActivityScheduler, withCctvUnitsHidden, followCamPose, clampFollowPos, createDoorState,
  TOP_WALL_HEIGHT, TOP_DOOR_HEIGHT, DOOR_PANEL_HEIGHT, receptionGreetings, RECEPTIONIST, WINDOW_OPENINGS, WALL_LINES, planResearchVisit, RESEARCH_SPOTS, researchBubble,
  BOOKSHELF, BOOK_PAGE, bookPageFlipAngle, researchShelfYaw, WALK_SPEED, walkSpeedMps, createSecondFingerSprint, createWindowToggle, OWNER_CABIN, COFFEE_SERVICE, coffeeServicePlan, createCoffeeScheduler, coffeeBrewState, coffeeHandoverState, cleanBubbleText, TOP_VIEW_PACKING, topViewPackingIssues, OWNER_BUBBLE_LAYOUT, ownerBubbleLayout, ownerBubbleIssues, bubbleFadeOpacity, bubbleSizeForMessage } from './office-life.js';
import { DIRECTOR_MASTERPIECES_DATA_URI } from './director-masterpieces.js';
const THREE = window.THREE;
export function startOffice(CFG) {
  'use strict';
  var errBox = document.getElementById('errBox');
  window.addEventListener('error', function (e) {
    errBox.style.display = 'block';
    errBox.textContent = 'Something failed to load: ' + (e.message || 'unknown error') + '. Please reopen the page.';
  });

  /* ================= Office data (all from CFG) ================= */
  var DATA_LABEL = CFG.dataLabel;
  var CREDITS_AS_OF = CFG.creditsAsOf || '';
  var CREDITS_TOTAL = CFG.creditsTotal;
  var OWNER = CFG.owner, ASSISTANT = CFG.assistant;
  var RECEPTIONIST_CFG = CFG.receptionist || { name: 'Mia' };
  var OWNER_OFFICE_LABEL = OWNER.name + "'s Office";
  function fmtCredits(n) { return n == null ? '\u2014' : (n / 1000000).toFixed(2) + 'M'; }
  function exactCredits(n) { return n == null ? '\u2014' : n.toLocaleString('en-US'); }
  /* Scaling plan decides every room placement: main 6, then annex
     building rooms (campus) or upper-floor rooms (floor strategy). */
  var SCALING = CFG.scaling || planOffice({ roomsNeeded: CFG.agents.length, agents: CFG.agents.length });
  var SLOTS = SCALING.placements;
  var TEX_LOAD_SCALE = textureLoadScale(SLOTS.length, CFG.agents.length);
  /* One room per project slot; several agents may share a room at
     separate desks (deskIndex 0 = main desk, 1/2 = team desks). */
  var AGENTS = CFG.agents.slice(0, 72).map(function (a, i) {
    var slot = a.roomSlot != null ? a.roomSlot : Math.min(i, SLOTS.length - 1);
    slot = Math.max(0, Math.min(slot, SLOTS.length - 1));
    var pl = SLOTS[slot];
    return Object.assign({}, a, { cx: pl.cx, side: pl.side, y: pl.y,
      buildingId: pl.buildingId, floor: pl.floor, placement: pl,
      roomSlot: slot, deskIndex: a.deskIndex || 0 });
  });
  var OWNER_OFFICE = { cx: 17.5, side: 1, accent: '#b8860b', accentHex: 0xb8860b };
  var LOUNGE = { cx: 8.5, side: 1 };
  function counts() {
    var w = 0, q = 0, p = 0;
    AGENTS.forEach(function (a) {
      if (a.state === 'working') w++; else if (a.state === 'quiet') q++;
      else if (a.state === 'permission') p++;
    });
    return { working: w, quiet: q, permission: p, total: AGENTS.length };
  }
  function permWalkFor(a) {
    var found = null;
    permissionWalks.forEach(function (pw) { if (pw.agent === a) found = pw; });
    return found;
  }
  function stateDotColor(a) {
    if (permWalkFor(a)) return '#f5b93f';
    if (a.state === 'working') return '#2ee06f';
    if (a.state === 'permission') return '#f5b93f';
    if (a.state === 'done') return '#60a5fa';
    return '#94a3b8';
  }
  function stateLabel(a) {
    var pw0 = permWalkFor(a);
    if (pw0) {
      var tag = pw0.demo ? 'Demo: ' : '';
      if (pw0.phase === 'waiting') return tag + 'At ' + OWNER.name + '\u2019s desk';
      if (pw0.phase === 'returning' || pw0.phase === 'sitting') return tag + 'Walking back';
      return tag + 'Walking to ' + OWNER.name;
    }
    if (a.state === 'working') return 'Working';
    if (a.state === 'permission') return 'Needs permission';
    if (a.state === 'done') return 'Done';
    return 'Quiet';
  }
  var permissionWalk = null; /* first entry of permissionWalks (UI) */
  var directorTour = null; /* owner review tour state */
  /* Walk-view director follow cam: third-person, damped, collision-
     aware. Active only during a tour in walk view with Follow on
     (default ON when a walk-view tour starts; checkbox turns off).
     Dragging orbits it around the director (yaw/pitch offsets). */
  var followCam = { active: false, pos: null, look: null,
    yawOffset: 0, pitchOffset: 0, roomsVisited: [] };
  var permissionWalks = [];
  var occupiedSlots = {};
  AGENTS.forEach(function (a) { occupiedSlots[a.roomSlot] = true; });
  var PLAY_SLOT = null;
  if (SCALING.playArea) {
    for (var psi = 0; psi < 6; psi++)
      if (!occupiedSlots[psi]) { PLAY_SLOT = psi; break; }
  }
  var playSeats = [];
  if (PLAY_SLOT != null) {
    var pslot = SLOTS[PLAY_SLOT], pcz = pslot.side * 7.7;
    [[-1.6, -1.5], [1.6, -1.5], [-1.6, 1.5], [1.6, 1.5]].forEach(function (off, i) {
      playSeats.push({ id: 'play-' + (i + 1), zone: 'play',
        x: pslot.cx + off[0], z: pcz + off[1] * (pslot.side < 0 ? -1 : 1) * -1,
        yaw: Math.atan2(-off[0], -(off[1] * (pslot.side < 0 ? -1 : 1) * -1)) });
    });
  }
  var seatAlloc = createSeatAllocator(
    SEAT_CATALOGUE.concat(playSeats), WAITING_SPOTS); /* reserved seats, no overlap */
  var pageStart = Date.now();
  function runtimeSec(a) { return a.startMin * 60 + Math.floor((Date.now() - pageStart) / 1000); }
  function fmtRuntime(a) {
    var s = runtimeSec(a), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return h > 0 ? h + ':' + p(m) + ':' + p(ss) : p(m) + ':' + p(ss);
  }

  /* ================= Renderer / scene ================= */
  var canvas = document.getElementById('scene');
  /* Software renderers (no GPU) get a lighter frame so the page stays responsive. */
  var isSoftwareGL = false;
  try {
    var probeCtx = document.createElement('canvas').getContext('webgl');
    var dbg = probeCtx && probeCtx.getExtension('WEBGL_debug_renderer_info');
    var rendererName = dbg ? String(probeCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    isSoftwareGL = /swiftshader|llvmpipe|software/i.test(rendererName) ||
      (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2);
    /* Release the probe context: iOS caps live WebGL contexts and
       an orphaned one holds GPU memory for the whole session. */
    var lose = probeCtx && probeCtx.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
  } catch (e) { isSoftwareGL = false; }
  /* alpha/stencil off: unused buffers still cost tile-GPU bandwidth
     and compositing on iPhone. Log depth deliberately NOT used
     (see RENDER_STABILITY.logarithmicDepthBuffer). */
  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: !isSoftwareGL,
    alpha: false, stencil: false, depth: true, preserveDrawingBuffer: false,
    logarithmicDepthBuffer: RENDER_STABILITY.logarithmicDepthBuffer,
    powerPreference: 'high-performance' });
  /* Real GPU: full device pixel ratio up to 3x. Software renderer (audit):
     0.85x so labels stay legible instead of heavily pixelated. */
  /* FIXED ratio, set once, never changed again (no adaptive step
     down/up: every change reallocates the drawing buffer = flash
     frame). Software renderer keeps its tiny fixed ratio. */
  var currentRatio = isSoftwareGL
    ? Math.max(0.25, Math.min(0.85, Math.sqrt(70000 / (window.innerWidth * window.innerHeight))))
    : Math.min(window.devicePixelRatio || 1, RENDER_STABILITY.fixedPixelRatio);
  renderer.setPixelRatio(currentRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  canvas.addEventListener('webglcontextlost', function (e) {
    e.preventDefault(); /* allow restore instead of a dead frozen canvas */
    var eb = document.getElementById('errBox');
    if (eb) { eb.style.display = 'block'; eb.textContent = 'Graphics paused by the browser \u2014 restoring\u2026'; }
  });
  canvas.addEventListener('webglcontextrestored', function () {
    /* Reload once to rebuild GPU resources; guard against a
       crash/reload loop eating the tab on a struggling device. */
    try {
      var last = Number(sessionStorage.getItem('clan3d-ctx-reload') || 0);
      if (Date.now() - last < 30000) return;
      sessionStorage.setItem('clan3d-ctx-reload', String(Date.now()));
    } catch (e) { /* storage blocked: still reload once below */ }
    window.location.reload();
  });

  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0xbfd4e6);
  scene.fog = new THREE.Fog(0xd7e4ee, RENDER_STABILITY.fogNearM, RENDER_STABILITY.fogFarM);
  var camera = new THREE.PerspectiveCamera(68, 1, RENDER_STABILITY.walkNearM, RENDER_STABILITY.walkFarM);

  var skyDome = new THREE.Mesh(new THREE.SphereGeometry(170, 24, 12), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false,
    uniforms: { top: { value: new THREE.Color(0x8fb8dd) }, bottom: { value: new THREE.Color(0xe8eef2) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vP; void main(){ float h = clamp(normalize(vP).y * 1.6 + 0.25, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, h), 1.0); }'
  }));
  skyDome.renderOrder = -10; if (!isSoftwareGL) scene.add(skyDome);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x9a8a76, 1.05));
  scene.add(new THREE.AmbientLight(0xffffff, 0.38));
  var sun = new THREE.DirectionalLight(0xfff2dd, 0.85);
  sun.position.set(34, 48, 20);
  if (!isSoftwareGL) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap; /* cheaper taps than PCFSoft over huge receivers */
    sun.castShadow = true;
    sun.shadow.mapSize.set(RENDER_STABILITY.shadowMapPx, RENDER_STABILITY.shadowMapPx);
    /* Campus-tight frustum: was 280x124m at 1024px (27cm texels,
       normalBias 0.03) = shadow acne shimmering on ground/merged
       props whenever the camera moved. */
    var shadowEast = (SCALING.campus ? SCALING.campus.bounds.maxX : 28) + 18;
    sun.shadow.camera.left = -72; sun.shadow.camera.right = shadowEast;
    sun.shadow.camera.top = 52; sun.shadow.camera.bottom = -52;
    sun.shadow.camera.near = 5; sun.shadow.camera.far = 160;
    sun.shadow.bias = RENDER_STABILITY.shadowBias;
    sun.shadow.normalBias = RENDER_STABILITY.shadowNormalBias;
    sun.shadow.radius = RENDER_STABILITY.shadowRadius;
    /* Shadow map renders once per main frame only (flag set right
       before the main render). CCTV tile renders reuse it instead of
       re-rendering shadows with packed walls then back (flicker+cost). */
    renderer.shadowMap.autoUpdate = false;
  }
  scene.add(sun);
  scene.add(sun.target);

  /* ================= Helpers ================= */
  var colliders = []; // {minX,maxX,minZ,maxZ}
  function addCollider(cx, cz, w, d, y) {
    colliders.push({ minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, y: y || 0 });
  }
  var matCache = {};
  function mat(color, rough, metal) {
    var key = color + '|' + (rough == null ? 0.8 : rough) + '|' + (metal || 0);
    if (!matCache[key]) matCache[key] = new THREE.MeshLambertMaterial({ color: color });
    return matCache[key];
  }
  /* Layered ground/city surfaces: distinct polygonOffset per layer so
     overlapping coplanar tops (road junctions, footpath corners,
     markings over footpaths) have a deterministic depth winner
     instead of z-fighting. Catalogue: SURFACE_LAYERS in scaling.js. */
  var offsetMatCache = {};
  function offsetMat(color, factor) {
    var key = color + '|' + factor;
    if (!offsetMatCache[key]) offsetMatCache[key] = new THREE.MeshLambertMaterial({
      color: color, polygonOffset: true,
      polygonOffsetFactor: factor, polygonOffsetUnits: factor });
    return offsetMatCache[key];
  }
  var geoCache = {};
  function cachedGeo(key, make) {
    if (!geoCache[key]) geoCache[key] = make();
    return geoCache[key];
  }
  function box(parent, w, h, d, material, x, y, z, ry) {
    var m = new THREE.Mesh(cachedGeo('b' + w + ',' + h + ',' + d, function () {
      return new THREE.BoxGeometry(w, h, d); }), material);
    m.position.set(x, y, z); if (ry) m.rotation.y = ry; parent.add(m); return m;
  }
  function rbox(parent, w, h, d, r, material, x, y, z, ry) {
    var m = new THREE.Mesh(cachedGeo('r' + w + ',' + h + ',' + d + ',' + r, function () {
      return THREE.RoundedBoxGeometry ? new THREE.RoundedBoxGeometry(w, h, d, 2, r)
        : new THREE.BoxGeometry(w, h, d); }), material);
    m.position.set(x, y, z); if (ry) m.rotation.y = ry; parent.add(m); return m;
  }
  function cyl(parent, rT, rB, h, material, x, y, z, seg) {
    seg = seg || 12;
    var m = new THREE.Mesh(cachedGeo('c' + rT + ',' + rB + ',' + h + ',' + seg, function () {
      return new THREE.CylinderGeometry(rT, rB, h, seg); }), material);
    m.position.set(x, y, z); parent.add(m); return m;
  }
  function sph(parent, r, material, x, y, z) {
    var m = new THREE.Mesh(cachedGeo('s' + r, function () {
      return new THREE.SphereGeometry(r, 14, 10); }), material);
    m.position.set(x, y, z); parent.add(m); return m;
  }
  function capsule(parent, r, len, material, x, y, z) {
    var m = new THREE.Mesh(cachedGeo('k' + r + ',' + len, function () {
      return new THREE.CapsuleGeometry(r, len, 3, 8); }), material);
    m.position.set(x, y, z); parent.add(m); return m;
  }
  function canvasTex(w, h, draw) {
    /* Crisp but memory-safe: large sign/board textures stay 1x (already >=900px
       wide, far above their on-screen size); small ones get 2x. The old 2-3x
       on every canvas pushed iPhone texture memory into tab-crash territory. */
    var scale = canvasTexScale(w, h) * TEX_LOAD_SCALE * (isSoftwareGL ? 0.7 : 1);
    var c = document.createElement('canvas'); c.width = w * scale; c.height = h * scale;
    var ctx = c.getContext('2d');
    ctx.scale(scale, scale);
    draw(ctx, w, h);
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = Math.min(RENDER_STABILITY.maxAnisotropy, renderer.capabilities.getMaxAnisotropy());
    return t;
  }
  /* Identical textures (keyboards, books, per-room monitors) are
     built once and shared: every duplicate was a full GPU upload. */
  var sharedTexCache = {};
  function sharedTex(key, w, h, draw) {
    if (!sharedTexCache[key]) sharedTexCache[key] = canvasTex(w, h, draw);
    return sharedTexCache[key];
  }
  /* Frequently redrawn canvas textures: no mipmap regeneration on
     every needsUpdate (shimmer + upload cost); linear filtering. */
  function dynTex(t) {
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
    t.anisotropy = Math.min(RENDER_STABILITY.maxAnisotropy, renderer.capabilities.getMaxAnisotropy());
    return t;
  }
  function plane(parent, w, h, material, x, y, z, ry, rx) {
    var m = new THREE.Mesh(cachedGeo('p' + w + ',' + h, function () {
      return new THREE.PlaneGeometry(w, h); }), material);
    m.position.set(x, y, z);
    if (ry) m.rotation.y = ry; if (rx) m.rotation.x = rx;
    parent.add(m); return m;
  }
  function texMat(tex, emissive) {
    return new THREE.MeshLambertMaterial({ map: tex, polygonOffset: true,
      polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      emissive: 0xffffff, emissiveMap: emissive ? tex : null, emissiveIntensity: emissive ? 0.55 : 0 });
  }
  function wrapText(ctx, text, x, y, maxW, lineH, maxLines) {
    var words = text.split(' '), line = '', lines = 0;
    for (var i = 0; i < words.length; i++) {
      var test = line ? line + ' ' + words[i] : words[i];
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, x, y); y += lineH; line = words[i]; lines++;
        if (maxLines && lines >= maxLines) return y;
      } else line = test;
    }
    if (line) { ctx.fillText(line, x, y); y += lineH; }
    return y;
  }

  /* Palette */
  var WALL = 0xf3efe8, WALL_HALL = 0xe9e4da, TRIM = 0x2b2f36, OAK = 0xb9895a, OAK_DARK = 0x8a6238;
  var WHITE = 0xffffff, CHARCOAL = 0x23272e, STEEL = 0x9aa3ad;

  /* ================= Floor / ceiling ================= */
  var floorTex = canvasTex(512, 512, function (ctx, w, h) {
    ctx.fillStyle = '#c8a173'; ctx.fillRect(0, 0, w, h);
    var rows = 6;
    for (var r = 0; r < rows; r++) {
      var y = r * h / rows;
      ctx.fillStyle = ['#cfa87c', '#c39a6b', '#cda678', '#bf9566'][r % 4];
      ctx.fillRect(0, y, w, h / rows - 2);
      ctx.fillStyle = 'rgba(120,82,45,0.55)'; ctx.fillRect(0, y + h / rows - 2, w, 2);
      var seam = ((r * 197) % w);
      ctx.fillRect(seam, y, 2, h / rows - 2);
      ctx.strokeStyle = 'rgba(140,100,60,0.18)'; ctx.lineWidth = 1;
      for (var g = 0; g < 5; g++) {
        ctx.beginPath();
        var gy = y + 8 + g * (h / rows - 16) / 4;
        ctx.moveTo(0, gy); ctx.bezierCurveTo(w * 0.3, gy + 3, w * 0.6, gy - 3, w, gy + 2); ctx.stroke();
      }
    }
  });
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping; floorTex.repeat.set(22, 12);
  var ground = plane(scene, 460, 320, offsetMat(0x8fa583, 6), 40, -0.30, 0, 0, -Math.PI / 2);
  ground.receiveShadow = true;
  ground.userData.topKeep = true;
  box(scene, 46.6, 0.2, 26.6, offsetMat(0xd8d2c4, 3), 0, -0.1, 0); /* dollhouse slab */
  box(scene, 6.0, 0.2, 5.0, offsetMat(0xd8d2c4, 2), 24.7, -0.1, 0); /* wing slab: top coplanar with main slab in overlap */
  var slabShadow = plane(scene, 49, 29, new THREE.MeshBasicMaterial({ color: 0x3f4a3a, transparent: true, opacity: 0.18, depthWrite: false }), 1.6, -0.27, 1.6, 0, -Math.PI / 2);
  slabShadow.userData.topKeep = true;
  var floor = plane(scene, 44.4, 24.4, new THREE.MeshLambertMaterial({ map: floorTex, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 0, 0.02, 0, 0, -Math.PI / 2);
  floor.receiveShadow = false;
  /* meeting wing floor (office lengthened east at hallway end) */
  /* x[22.2,27.8]: was centred 24.7, overlapping main floor by 0.3m
     with only 0.001m height difference = z-fight strip. */
  var wingFloor = plane(scene, 5.6, 4.6, new THREE.MeshLambertMaterial({ map: floorTex, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 25.0, 0.02, 0, 0, -Math.PI / 2);
  wingFloor.receiveShadow = false;

  var ceil = plane(scene, 44.4, 24.4, mat(0xf7f5f0, 0.95), 0, RENDER_STABILITY.ceilingYM, 0, 0, Math.PI / 2); /* >=0.06m below slab underside: no z-fight */
  plane(scene, 5.6, 4.6, mat(0xf7f5f0, 0.95), 25.0, RENDER_STABILITY.ceilingYM, 0, 0, Math.PI / 2); /* wing ceiling, no overlap with main ceiling */
  /* ceiling light panels */
  var lightPanelMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xfff6e0, emissiveIntensity: 1.6 });
  function lightPanel(x, z, w, d) {
    box(scene, w, 0.05, d, lightPanelMat, x, RENDER_STABILITY.ceilingYM - 0.04, z);
  }
  [-9.5, -0.5, 8.5, 17.5].forEach(function (cx) { lightPanel(cx - 2.2, -7, 2.2, 0.7); lightPanel(cx + 2.2, -7, 2.2, 0.7);
                                       lightPanel(cx - 2.2, 7, 2.2, 0.7); lightPanel(cx + 2.2, 7, 2.2, 0.7); });
  lightPanel(-18, 0, 2.6, 0.8); lightPanel(24.9, 0, 2.6, 0.8); lightPanel(-18, -7, 2.4, 0.7); lightPanel(-18, 7, 2.4, 0.7);
  for (var hx = -11; hx <= 20; hx += 5.2) lightPanel(hx, 0, 2.6, 0.55);

  /* hallway runner + lobby rug */
  box(scene, 36, 0.05, 2.7, mat(0x3d4a5c, 0.95), 4, 0.045, 0);
  box(scene, 36, 0.03, 0.12, mat(0xf5b93f, 0.9), 4, 0.085, -1.32);
  box(scene, 36, 0.03, 0.12, mat(0xf5b93f, 0.9), 4, 0.085, 1.32);
  var lobbyRug = cyl(scene, 1.45, 1.45, 0.05, mat(0x44546a, 0.95), -15.5, 0.045, 2.6, 40);
  cyl(scene, 1.2, 1.2, 0.05, mat(0x55677f, 0.95), -15.5, 0.095, 2.6, 40);
  cyl(scene, 1.9, 1.9, 0.05, mat(0x44546a, 0.95), -19.7, 0.045, -1.85, 40);
  cyl(scene, 1.6, 1.6, 0.05, mat(0x55677f, 0.95), -19.7, 0.095, -1.85, 40);

  /* ================= Walls ================= */
  var H = 3.4, T = 0.18;
  function wall(x, z, w, d, color, kind) {
    box(scene, w, H, d, mat(color || WALL, 0.92), x, H / 2, z).userData.wallKind = kind || 'partition';
    addCollider(x, z, w, d);
    /* skirting */
    if (w > d) box(scene, w, 0.12, d + 0.1, mat(TRIM, 0.6), x, 0.06, z);
    else box(scene, w + 0.1, 0.12, d, mat(TRIM, 0.6), x, 0.06, z);
  }
  function lintel(x, z, w, d) { box(scene, w, H - 2.42, d, mat(WALL, 0.92), x, 2.42 + (H - 2.42) / 2, z); }
  /* ===== Real see-through windows =====
     One opening catalogue (WINDOW_OPENINGS) drives wall segments,
     interior frame, exterior facade frame and glass: same centre and
     size on both faces, real holes in the wall, transparent glass.
     No painted/opaque window panels anywhere. */
  var windowGroups = [];
  var operableWindows = []; /* owner cabin casements: tap to open/close */
  var windowHitTargets = [];
  var realGlassMat = new THREE.MeshLambertMaterial({ color: 0xbfe0f2,
    transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false,
    emissive: 0x9fc8e0, emissiveIntensity: 0.12 });
  function realWindow(o) {
    var line = WALL_LINES[o.wall];
    var g = new THREE.Group();
    if (line.axis === 'x') g.position.set(o.at, 0, line.at);
    else { g.position.set(line.at, 0, o.at); g.rotation.y = Math.PI / 2; }
    scene.add(g); windowGroups.push(g);
    /* frame posts/header/sill spanning the wall thickness, mullions,
       one transparent glass pane in the middle of the opening */
    var fm = mat(TRIM, 0.45, 0.4);
    [-1, 1].forEach(function (sgn) {
      box(g, 0.09, o.h + 0.12, 0.3, fm, sgn * (o.w / 2 + 0.02), o.y, 0).userData.topKeep = true;
    });
    box(g, o.w + 0.14, 0.09, 0.3, fm, 0, o.y + o.h / 2 + 0.02, 0).userData.topKeep = true;
    box(g, o.w + 0.3, 0.07, 0.42, mat(WHITE, 0.6), 0, o.y - o.h / 2 - 0.04, 0).userData.topKeep = true;
    if (o.operable) {
      /* Casement pair: two sashes hinged at the outer jambs, swinging
         OUTWARD (south, +z) so they never hit desk/plants inside.
         Same matched opening/frame/sill as every real window; tap a
         sash to open/close (see pickAgent + updateWindows). Sash
         pivots are dynamic so static merge never bakes them shut. */
      var sashW = o.w / 2 - 0.04, sashes = [];
      [-1, 1].forEach(function (sgn) {
        var pivot = new THREE.Group();
        pivot.position.set(sgn * (o.w / 2 - 0.02), o.y, 0);
        pivot.userData.dynamic = true;
        g.add(pivot);
        var cxS = -sgn * sashW / 2; /* sash extends toward centre */
        var sGlass = plane(pivot, sashW - 0.08, o.h - 0.1, realGlassMat, cxS, 0, 0);
        sGlass.userData.topKeep = true; sGlass.renderOrder = 4;
        sGlass.userData.windowName = o.name;
        windowHitTargets.push(sGlass);
        [-(o.h / 2 - 0.035), o.h / 2 - 0.035].forEach(function (ry2) {
          box(pivot, sashW, 0.07, 0.07, fm, cxS, ry2, 0).userData.topKeep = true;
        });
        box(pivot, 0.07, o.h, 0.07, fm, cxS - sashW / 2 + 0.035, 0, 0).userData.topKeep = true;
        box(pivot, 0.07, o.h, 0.07, fm, cxS + sashW / 2 - 0.035, 0, 0).userData.topKeep = true;
        box(pivot, sashW - 0.1, 0.045, 0.05, fm, cxS, 0, 0).userData.topKeep = true;
        /* handle near the meeting stile, inside face */
        var handle = cyl(pivot, 0.02, 0.02, 0.3, mat(STEEL, 0.35, 0.7),
          -sgn * (sashW - 0.12), -0.1, -0.09);
        handle.userData.topKeep = true;
        sashes.push({ pivot: pivot, sgn: sgn });
      });
      operableWindows.push({ name: o.name, at: o.at, sashes: sashes,
        machine: createWindowToggle() });
      return g;
    }
    box(g, 0.055, o.h, 0.06, fm, 0, o.y, 0).userData.topKeep = true;
    box(g, o.w, 0.055, 0.06, fm, 0, o.y, 0).userData.topKeep = true;
    var glass = plane(g, o.w, o.h, realGlassMat, 0, o.y, 0);
    /* topKeep, NOT topWindow: the window GROUP already scales to the
       2.50m cut wall in Top View. Tagging the glass topWindow scaled
       it a second time, dropping its top to y2.17 and leaving an
       empty see-through strip above every window (user feedback).
       Single-scaled, glass top is y2.43 and the frame header packs
       the rest shut to the cut wall. See TOP_VIEW_PACKING. */
    glass.userData.topKeep = true; glass.renderOrder = 4;
    /* subtle reflection streak, still see-through */
    var streak = plane(g, o.w * 0.32, o.h * 0.92,
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide }),
      -o.w * 0.22, o.y, 0.012);
    streak.rotation.z = 0.18; streak.userData.topKeep = true; streak.renderOrder = 5;
    return g;
  }
  /* Wall along a line with real openings: full-height segments between
     openings, solid sill + header boxes over/under each opening. */
  function wallWithOpenings(wallName, from, to, extraGaps) {
    var line = WALL_LINES[wallName];
    var ops = WINDOW_OPENINGS.filter(function (o) { return o.wall === wallName; })
      .concat(extraGaps || []).sort(function (a, b) { return a.at - b.at; });
    var cur = from;
    function seg(a, b) {
      if (b - a < 0.03) return;
      if (line.axis === 'x') wall((a + b) / 2, line.at, b - a, T, WALL, 'back');
      else wall(line.at, (a + b) / 2, T, b - a, WALL, 'back');
    }
    ops.forEach(function (o) {
      if (o.at + o.w / 2 < from || o.at - o.w / 2 > to) return;
      seg(cur, o.at - o.w / 2);
      var sillH = o.y - o.h / 2, headY = o.y + o.h / 2;
      if (line.axis === 'x') {
        box(scene, o.w, sillH, T, mat(WALL, 0.92), o.at, sillH / 2, line.at).userData.wallKind = 'back';
        box(scene, o.w, H - headY, T, mat(WALL, 0.92), o.at, (H + headY) / 2, line.at).userData.wallKind = 'back';
      } else {
        box(scene, T, sillH, o.w, mat(WALL, 0.92), line.at, sillH / 2, o.at).userData.wallKind = 'back';
        box(scene, T, H - headY, o.w, mat(WALL, 0.92), line.at, (H + headY) / 2, o.at).userData.wallKind = 'back';
      }
      cur = o.at + o.w / 2;
    });
    seg(cur, to);
    /* one collider for the whole wall line (windows are not doors) */
    if (line.axis === 'x') addCollider((from + to) / 2, line.at, to - from, T);
    else addCollider(line.at, (from + to) / 2, T, to - from);
  }
  /* outer walls with real window openings; lobby band extends 4m west */
  wallWithOpenings('north', -22.2, 22.2);
  wallWithOpenings('south', -22.2, 22.2);
  wallWithOpenings('west', -12.2, 12.2, [{ at: 0, w: 2.2, h: 2.42, y: 1.21 }]);
  /* east wall: solid either side of the hallway opening into the
     meeting wing (reception restored original; meeting moved east) */
  wall(22, -7.2, T, 10.0, WALL, 'back'); wall(22, 7.2, T, 10.0, WALL, 'back');
  box(scene, T, H - 2.7, 4.4, mat(WALL, 0.92), 22, 2.7 + (H - 2.7) / 2, 0).userData.wallKind = 'back';
  wallWithOpenings('meetingNorth', 22, 27.4);
  wallWithOpenings('meetingSouth', 22, 27.4);
  wallWithOpenings('meetingEast', -2.2, 2.2);
  WINDOW_OPENINGS.forEach(realWindow);
  /* hallway walls with door gaps (door width 1.7 at each room centre) */
  function hallWall(z) {
    var doors = [-9.5, -0.5, 8.5, 17.5], x = -14;
    doors.forEach(function (dc) {
      var segEnd = dc - 0.85;
      if (segEnd > x) wall((x + segEnd) / 2, z, segEnd - x, T, WALL_HALL, 'front');
      lintel(dc, z, 1.7, T);
      x = dc + 0.85;
    });
    if (22 > x) wall((x + 22) / 2, z, 22 - x, T, WALL_HALL, 'front');
  }
  hallWall(-2); hallWall(2);
  /* room partitions */
  [-5, 4, 13].forEach(function (x) { wall(x, -7, T, 10); wall(x, 7, T, 10); });
  /* lobby partition (opening z -2..2) */
  wall(-14, -7, T, 10); wall(-14, 7, T, 10);
  /* canteen partition z=-4: door gap on the RIGHT (east) side of the
     wall, centre x=-15.55 (gap x[-16.4,-14.7]); the north lobby sofa
     and canteen tables shifted left (west) to keep it fully clear.
     Research partition z=4 keeps its door gap at x=-18. */
  wall(-19.2, -4, 5.6, T, WALL, 'partition');
  wall(-14.35, -4, 0.7, T, WALL, 'partition');
  lintel(-15.55, -4, 1.7, T);
  wall(-20.425, 4, 3.15, T, WALL, 'partition');
  wall(-15.575, 4, 3.15, T, WALL, 'partition');
  lintel(-18, 4, 1.7, T);
  box(scene, T, H - 2.7, 4, mat(WALL, 0.92), -14, 2.7 + (H - 2.7) / 2, 0);
  box(scene, 0.26, 0.1, 4.1, mat(OAK_DARK, 0.6), -14, 2.68, 0);

  /* exterior facade: window-grid panels on all outer walls */
  (function facade() {
    var facadeTex = canvasTex(1024, 256, function (ctx, w, h) {
      /* mostly solid premium stone cladding with grouped window bands */
      ctx.fillStyle = '#d9d0bd'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(120,105,80,0.35)'; ctx.lineWidth = 2;
      for (var px = 0; px <= w; px += 128) { ctx.beginPath(); ctx.moveTo(px, 34); ctx.lineTo(px, h - 22); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(0, 150); ctx.lineTo(w, 150); ctx.stroke();
      ctx.fillStyle = '#8a7f68'; ctx.fillRect(0, 0, w, 34); /* parapet band */
      ctx.fillStyle = '#f5b93f'; ctx.fillRect(0, 34, w, 6); /* signage accent */
      ctx.fillStyle = '#a89c84'; ctx.fillRect(0, h - 22, w, 22); /* plinth */
      /* columns */
      ctx.fillStyle = '#c4b99f';
      [0, 256, 512, 768, 992].forEach(function (cx) { ctx.fillRect(cx, 40, 32, h - 62); });
    });
    facadeTex.wrapS = THREE.RepeatWrapping;
    function facadePanel(wdt, hgt, x, y, z, ry) {
      if (wdt < 0.03 || hgt < 0.03) return;
      var tex = facadeTex.clone();
      tex.needsUpdate = true;
      tex.wrapS = THREE.RepeatWrapping; tex.repeat.set(Math.max(0.1, wdt / 11), 1);
      var m = plane(scene, wdt, hgt, new THREE.MeshLambertMaterial({ map: tex }), x, y, z, ry);
      m.userData.wallKind = 'back';
      return m;
    }
    /* Cladding segments around the SAME openings as the interior:
       exterior frame/opening exactly matches interior centre/size. */
    function facadeWall(wallName, from, to, extraGaps) {
      var line = WALL_LINES[wallName];
      var out = wallName === 'north' || wallName === 'meetingNorth' ? -0.16
        : wallName === 'south' || wallName === 'meetingSouth' ? 0.16
        : wallName === 'meetingEast' ? 0.16 : -0.16;
      var ry = wallName === 'north' || wallName === 'meetingNorth' ? Math.PI
        : wallName === 'south' || wallName === 'meetingSouth' ? 0
        : wallName === 'meetingEast' ? Math.PI / 2 : -Math.PI / 2;
      var ops = WINDOW_OPENINGS.filter(function (o) { return o.wall === wallName; })
        .concat(extraGaps || []).sort(function (a, b) { return a.at - b.at; });
      var cur = from;
      function panel(a, b, y0, y1) {
        var wdt = b - a, hgt = y1 - y0;
        if (line.axis === 'x') facadePanel(wdt, hgt, (a + b) / 2, (y0 + y1) / 2, line.at + out, ry);
        else facadePanel(wdt, hgt, line.at + out, (y0 + y1) / 2, (a + b) / 2, ry);
      }
      ops.forEach(function (o) {
        if (o.at + o.w / 2 < from || o.at - o.w / 2 > to) return;
        panel(cur, o.at - o.w / 2, 0, H);
        panel(o.at - o.w / 2, o.at + o.w / 2, 0, o.y - o.h / 2);
        panel(o.at - o.w / 2, o.at + o.w / 2, o.y + o.h / 2, H);
        cur = o.at + o.w / 2;
      });
      panel(cur, to, 0, H);
    }
    facadeWall('north', -22.2, 22.2);
    facadeWall('south', -22.2, 22.2);
    facadeWall('west', -12.2, 12.2, [{ at: 0, w: 2.2, h: 2.42, y: 1.21 }]);
    facadeWall('meetingNorth', 22, 27.4);
    facadeWall('meetingSouth', 22, 27.4);
    facadeWall('meetingEast', -2.2, 2.2);
    /* parapet rim around the open top */
    box(scene, 44.7, 0.18, 0.34, mat(0x8a7f68, 0.8), 0, 3.46, -12).userData.topHide = true;
    box(scene, 44.7, 0.18, 0.34, mat(0x8a7f68, 0.8), 0, 3.46, 12).userData.topHide = true;
    box(scene, 0.34, 0.18, 8.7, mat(0x8a7f68, 0.8), -22, 3.46, -8).userData.topHide = true;
    box(scene, 0.34, 0.18, 8.7, mat(0x8a7f68, 0.8), -22, 3.46, 8).userData.topHide = true;
    box(scene, 5.6, 0.18, 0.34, mat(0x8a7f68, 0.8), 24.7, 3.46, -2.2).userData.topHide = true;
    box(scene, 5.6, 0.18, 0.34, mat(0x8a7f68, 0.8), 24.7, 3.46, 2.2).userData.topHide = true;
    box(scene, 0.34, 0.18, 4.7, mat(0x8a7f68, 0.8), 27.4, 3.46, 0).userData.topHide = true;
    box(scene, 0.34, 0.18, 24.7, mat(0x8a7f68, 0.8), 22, 3.46, 0).userData.topHide = true;
    box(scene, 0.34, 0.18, 24.7, mat(0x8a7f68, 0.8), -22, 3.46, 0).userData.topHide = true;
  })();

  /* ================= Animated doors =================
     Shared door system: framed panel on a hinge pivot + handle,
     state machine (closed/opening/open/closing, soft-close easing)
     from office-life.js. A door opens as an agent or the walk player
     approaches, stays open while someone is in the doorway, then
     closes after entry/exit. Panel extends -x from the hinge when
     closed; openAngle sign chooses the swing direction. */
  var animatedDoors = [];
  function animatedDoor(name, hingeX, hingeZ, width, openAngle, color, opts) {
    opts = opts || {};
    var pivot = new THREE.Group();
    pivot.position.set(hingeX, opts.y || 0, hingeZ);
    pivot.rotation.y = opts.baseRy || 0;
    pivot.userData.dynamic = true; /* never merged / top-scaled as wall */
    scene.add(pivot);
    var panel = opts.glass
      ? rbox(pivot, width, 2.42, 0.05, 0.02, new THREE.MeshLambertMaterial({ color: 0x9fc8e0, transparent: true, opacity: 0.45, depthWrite: false }), -width / 2, 1.21, 0)
      : rbox(pivot, width, 2.42, 0.06, 0.02, mat(color || OAK, 0.55), -width / 2, 1.21, 0);
    if (opts.glass) { /* premium glass leaf: slim dark frame rails */
      box(pivot, width, 0.09, 0.07, mat(TRIM, 0.45, 0.4), -width / 2, 2.38, 0).userData.topKeep = true;
      box(pivot, width, 0.14, 0.07, mat(TRIM, 0.45, 0.4), -width / 2, 0.07, 0).userData.topKeep = true;
      box(pivot, 0.07, 2.42, 0.07, mat(TRIM, 0.45, 0.4), -0.035, 1.21, 0).userData.topKeep = true;
      box(pivot, 0.07, 2.42, 0.07, mat(TRIM, 0.45, 0.4), -width + 0.035, 1.21, 0).userData.topKeep = true;
    }
    panel.userData.topKeep = true;
    /* inset panel + narrow glass strip + handle, both faces */
    [-1, 1].forEach(function (sideSign) {
      box(pivot, width - 0.24, 1.9, 0.02, mat(OAK_DARK, 0.6), -width / 2, 1.18, sideSign * 0.04).userData.topKeep = true;
      box(pivot, 0.16, 1.5, 0.02, new THREE.MeshLambertMaterial({ color: 0xbfe0f2, transparent: true, opacity: 0.55, depthWrite: false }),
        -width + 0.22, 1.45, sideSign * 0.045).userData.topKeep = true;
      var handle = cyl(pivot, 0.022, 0.022, 0.34, mat(STEEL, 0.35, 0.7), -width + 0.13, 1.05, sideSign * 0.09);
      handle.userData.topKeep = true;
    });
    /* frame posts + header around the opening */
    if (!opts.baseRy) {
      var dy = opts.y || 0;
      box(scene, 0.1, 2.5, 0.14, mat(TRIM, 0.45, 0.4), hingeX + 0.03, dy + 1.25, hingeZ).userData.topKeep = true;
      box(scene, 0.1, 2.5, 0.14, mat(TRIM, 0.45, 0.4), hingeX - width - 0.03, dy + 1.25, hingeZ).userData.topKeep = true;
      box(scene, width + 0.16, 0.12, 0.14, mat(TRIM, 0.45, 0.4), hingeX - width / 2, dy + 2.48, hingeZ).userData.topKeep = true;
    }
    var door = { name: name, pivot: pivot, baseRy: opts.baseRy || 0,
      cx: opts.cx != null ? opts.cx : hingeX - width / 2,
      z: opts.cz != null ? opts.cz : hingeZ,
      trigger: opts.trigger || 1.15, y: opts.y || 0,
      machine: createDoorState({ openAngle: openAngle }) };
    animatedDoors.push(door);
    return door;
  }
  function updateDoors(dt) {
    if (!animatedDoors.length) return;
    var points = [];
    animatedAgents.forEach(function (an) { points.push(agentWorldPos(an)); });
    if (viewMode === 'walk') points.push({ x: player.x, z: player.z, y: player.y || 0 });
    animatedDoors.forEach(function (door) {
      var near = points.some(function (pt) {
        /* 1.15m: approach lane/doorway trigger it, but the nearest
           meeting chair (1.35m from door centre) must not hold it open */
        return sameFloorProximity(pt, { x: door.cx, z: door.z, y: door.y || 0 },
          door.trigger);
      });
      var res = door.machine.step(dt, near);
      door.pivot.rotation.y = door.baseRy + res.angle;
      door.state = res.state;
    });
  }

  function toggleOwnerWindow(name) {
    var win = null;
    operableWindows.forEach(function (w) { if (w.name === name) win = w; });
    if (!win) return false;
    var nowOpen = win.machine.toggle();
    showToast(OWNER_OFFICE_LABEL + ' window ' + (nowOpen ? 'opening' : 'closing'));
    return nowOpen;
  }
  function updateWindows(dt) {
    operableWindows.forEach(function (win) {
      var angle = win.machine.step(dt, reducedMotion);
      win.sashes.forEach(function (sash) {
        /* left sash (sgn -1, extends +x) rotates -angle, right +angle:
           both swing outward (+z, away from the cabin interior) */
        sash.pivot.rotation.y = sash.sgn * angle;
      });
    });
  }

  /* ================= Shared furniture builders ================= */
  function plant(parent, x, z, s, baseY) {
    s = s || 1;
    var g = new THREE.Group(); g.position.set(x, baseY || 0, z); g.scale.setScalar(s); parent.add(g);
    cyl(g, 0.24, 0.19, 0.42, mat(0x374151, 0.7), 0, 0.21, 0);
    cyl(g, 0.035, 0.05, 0.75, mat(0x5b4632, 0.9), 0, 0.72, 0);
    var greens = [0x2f7d46, 0x3a9957, 0x27703c, 0x45a862];
    for (var i = 0; i < 6; i++) {
      var a = i / 6 * Math.PI * 2, r = 0.16 + (i % 3) * 0.09;
      var leaf = sph(g, 0.21, mat(greens[i % 4], 0.85), Math.cos(a) * r, 1.12 + (i % 4) * 0.14, Math.sin(a) * r);
      leaf.scale.set(1, 1.35, 1); leaf.rotation.z = Math.cos(a) * 0.5; leaf.rotation.x = -Math.sin(a) * 0.5;
    }
    sph(g, 0.26, mat(0x35914f, 0.85), 0, 1.42, 0).scale.set(1, 1.3, 1);
    return g;
  }
  function officeChair(parent, x, z, ry, color) {
    var g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; parent.add(g);
    var fabric = mat(color || 0x2e3440, 0.9);
    rbox(g, 0.52, 0.09, 0.5, 0.04, fabric, 0, 0.5, 0);
    var back = rbox(g, 0.5, 0.68, 0.09, 0.04, fabric, 0, 0.95, -0.27); back.rotation.x = -0.1;
    cyl(g, 0.035, 0.035, 0.42, mat(STEEL, 0.35, 0.7), 0, 0.26, 0);
    cyl(g, 0.3, 0.33, 0.05, mat(CHARCOAL, 0.6), 0, 0.045, 0);
    [-0.3, 0.3].forEach(function (ax) {
      rbox(g, 0.07, 0.24, 0.34, 0.02, fabric, ax, 0.62, 0.02);
    });
    return g;
  }
  /* Monitor on a proper stand (or flat wall bracket). Screen faces +z of its
     group, perfectly vertical, content aspect matches the panel exactly. */
  function monitor(parent, x, y, z, ry, accentCss, label, wallMount) {
    var g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; parent.add(g);
    var cy = wallMount ? 0 : 0.5; /* screen centre height above desk */
    rbox(g, 0.68, 0.43, 0.04, 0.015, mat(0x14171c, 0.4, 0.3), 0, cy, 0);
    var tex = sharedTex('monitor|' + label + '|' + accentCss, 384, 240, function (ctx, w, h) {
      ctx.fillStyle = '#10151d'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = accentCss; ctx.fillRect(0, 0, w, 34);
      ctx.fillStyle = '#ffffff'; ctx.font = '700 17px Arial'; ctx.fillText(label, 14, 23);
      ctx.fillStyle = '#2ee06f'; ctx.beginPath(); ctx.arc(w - 22, 17, 7, 0, 7); ctx.fill();
      var cols = ['#7dd3fc', '#a5b4fc', '#86efac', '#fca5a5', '#fcd34d', '#cbd5e1'];
      var seed = label.length * 37;
      for (var r = 0; r < 9; r++) {
        var lx = 16 + ((seed + r * 53) % 60);
        for (var s2 = 0; s2 < 3; s2++) {
          var len = 34 + ((seed + r * 71 + s2 * 97) % 90);
          ctx.fillStyle = cols[(r + s2) % cols.length];
          ctx.globalAlpha = 0.85;
          ctx.fillRect(lx, 52 + r * 20, len, 8);
          lx += len + 14; if (lx > w - 50) break;
        }
      }
      ctx.globalAlpha = 1;
    });
    plane(g, 0.608, 0.38, texMat(tex, true), 0, cy, 0.023);
    sph(g, 0.009, new THREE.MeshLambertMaterial({ color: 0x2ee06f, emissive: 0x2ee06f, emissiveIntensity: 1.4 }), 0.29, cy - 0.195, 0.023);
    if (wallMount) {
      box(g, 0.3, 0.3, 0.07, mat(0x23272e, 0.45, 0.5), 0, 0, -0.055); /* wall bracket */
    } else {
      box(g, 0.09, 0.44, 0.045, mat(0x1c2129, 0.45, 0.5), 0, 0.24, -0.055); /* neck */
      box(g, 0.2, 0.07, 0.05, mat(0x1c2129, 0.45, 0.5), 0, 0.46, -0.045); /* VESA plate */
      rbox(g, 0.34, 0.03, 0.25, 0.012, mat(0x14171c, 0.4, 0.3), 0, 0.015, -0.01); /* foot */
      var cable = cyl(g, 0.012, 0.012, 0.42, mat(0x0c0e12, 0.7), 0.07, 0.22, -0.085);
      cable.rotation.x = 0.12;
    }
    return g;
  }
  /* Big wall screen: bezel + panel mounted FLAT and vertical on the wall,
     level and centred, small even gap, no tilt in any axis. Faces +z. */
  function wallScreen(parent, w, h, material, x, y, z, ry, keepTop) {
    var g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry || 0; parent.add(g);
    var bezel = rbox(g, w + 0.16, h + 0.16, 0.09, 0.03, mat(0x101318, 0.4, 0.3), 0, 0, 0);
    var screen = plane(g, w, h, material, 0, 0, 0.052);
    box(g, 0.5, 0.34, 0.06, mat(0x23272e, 0.5, 0.5), 0, 0, -0.07); /* wall bracket */
    sph(g, 0.014, new THREE.MeshLambertMaterial({ color: 0x2ee06f, emissive: 0x2ee06f, emissiveIntensity: 1.4 }),
      w / 2 - 0.02, -h / 2 - 0.04, 0.05);
    if (keepTop) { bezel.userData.topKeep = true; screen.userData.topKeep = true; }
    return { group: g, bezel: bezel, screen: screen };
  }
  /* Standard office desk: 0.9m deep top, four legs, modesty panel,
     cable tray and grommet. Top surface at y = 0.77. */
  function desk(parent, x, z, ry, w) {
    var g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; parent.add(g);
    rbox(g, w, 0.06, 0.9, 0.02, mat(OAK, 0.55), 0, 0.74, 0);
    box(g, w, 0.025, 0.02, mat(OAK_DARK, 0.6), 0, 0.725, 0.45); /* front edge band */
    [-w / 2 + 0.14, w / 2 - 0.14].forEach(function (lx) {
      box(g, 0.07, 0.71, 0.07, mat(CHARCOAL, 0.45, 0.5), lx, 0.355, 0.36);
      box(g, 0.07, 0.71, 0.07, mat(CHARCOAL, 0.45, 0.5), lx, 0.355, -0.36);
      box(g, 0.16, 0.03, 0.16, mat(CHARCOAL, 0.5, 0.5), lx, 0.015, 0.36);
      box(g, 0.16, 0.03, 0.16, mat(CHARCOAL, 0.5, 0.5), lx, 0.015, -0.36);
    });
    box(g, w - 0.34, 0.36, 0.04, mat(OAK_DARK, 0.6), 0, 0.5, -0.4); /* modesty panel */
    box(g, w - 0.6, 0.09, 0.16, mat(0x2b3242, 0.6, 0.4), 0, 0.64, -0.3); /* cable tray */
    cyl(g, 0.045, 0.045, 0.015, mat(CHARCOAL, 0.5, 0.5), w / 2 - 0.32, 0.775, -0.32); /* grommet */
    return g;
  }
  /* Bookshelf matched to the raised walls: BOOKSHELF.height (3.0m,
     0.4m below the 3.4m ceiling) with BOOKSHELF.rows (7) book rows,
     same 1.5x0.34 footprint so windows/boards/doors stay clear. */
  function shelf(parent, x, z, ry, accentHex) {
    var g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; parent.add(g);
    box(g, BOOKSHELF.width, BOOKSHELF.height, BOOKSHELF.depth,
      mat(0x3a3f47, 0.7), 0, BOOKSHELF.height / 2, 0);
    var booksTex = sharedTex('books', 512, 1024, function (ctx, w, h) {
      ctx.fillStyle = '#2c3038'; ctx.fillRect(0, 0, w, h);
      var cols = ['#b91c1c', '#1d4ed8', '#15803d', '#b45309', '#6d28d9', '#0e7c86', '#f5b93f', '#e5e7eb', '#374151'];
      var rowH = (h - 48) / BOOKSHELF.rows;
      for (var lvl = 0; lvl < BOOKSHELF.rows; lvl++) {
        var shelfY = h - 24 - lvl * rowH;
        ctx.fillStyle = '#8a6238'; ctx.fillRect(14, shelfY, w - 28, 14);
        var bx = 26, seed = lvl * 137 + 41;
        while (bx < w - 60) {
          seed = (seed * 73 + 19) % 997;
          var bw = 22 + (seed % 26), bh = 104 + (seed % 30);
          if (seed % 11 === 0) { bx += 44; continue; }
          ctx.fillStyle = cols[seed % cols.length];
          ctx.fillRect(bx, shelfY - bh, bw, bh);
          ctx.fillStyle = 'rgba(255,255,255,0.35)';
          ctx.fillRect(bx + 3, shelfY - bh + 12, bw - 6, 5);
          bx += bw + 5;
        }
      }
    });
    plane(g, BOOKSHELF.width - 0.12, BOOKSHELF.height - 0.12,
      texMat(booksTex, false), 0, BOOKSHELF.height / 2, BOOKSHELF.depth / 2 + 0.01);
    /* accent top trim inside the shelf height, never above it */
    box(g, BOOKSHELF.width, 0.08, BOOKSHELF.depth + 0.04,
      mat(accentHex, 0.7), 0, BOOKSHELF.height - 0.04, 0);
    return g;
  }
  /* Sofa facing +z: seat top 0.55 (matches seated hips), back cushions,
     arms clear of the seat cushions. Wide sofas get three seat cushions. */
  function sofa(parent, x, z, ry, color, w) {
    w = w || 2.2;
    var g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; parent.add(g);
    var fabric = mat(color, 0.95);
    rbox(g, w, 0.34, 0.92, 0.08, fabric, 0, 0.25, 0); /* base, top 0.42 */
    rbox(g, w, 0.58, 0.24, 0.09, fabric, 0, 0.72, -0.36); /* backrest */
    rbox(g, 0.26, 0.32, 0.92, 0.09, fabric, -w / 2 + 0.13, 0.58, 0); /* arms */
    rbox(g, 0.26, 0.32, 0.92, 0.09, fabric, w / 2 - 0.13, 0.58, 0);
    var seats = w >= 3 ? 3 : 2;
    var inner = w - 0.52, cw = inner / seats;
    for (var i = 0; i < seats; i++) {
      var cx2 = -inner / 2 + cw * (i + 0.5);
      rbox(g, cw - 0.06, 0.15, 0.62, 0.06, fabric, cx2, 0.475, 0.08); /* seat cushion, top 0.55 */
      var bc = rbox(g, cw - 0.08, 0.44, 0.15, 0.06, fabric, cx2, 0.76, -0.2); /* back cushion */
      bc.rotation.x = -0.08;
    }
    var cushion = rbox(g, 0.4, 0.4, 0.13, 0.06, mat(0xf5b93f, 0.9), -w / 2 + 0.52, 0.72, -0.12);
    cushion.rotation.z = 0.16;
    [-w / 2 + 0.18, w / 2 - 0.18].forEach(function (lx) {
      cyl(g, 0.035, 0.045, 0.09, mat(0x2b2f36, 0.5, 0.5), lx, 0.045, 0.36);
      cyl(g, 0.035, 0.045, 0.09, mat(0x2b2f36, 0.5, 0.5), lx, 0.045, -0.36);
    });
    return g;
  }
  function signPlane(text, sub, accentCss, w, h) {
    var tex = canvasTex(1024, Math.round(1024 * h / w), function (ctx, cw, ch) {
      ctx.fillStyle = accentCss; ctx.fillRect(0, 0, cw, ch);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
      ctx.font = '800 ' + (sub ? 92 : 104) + 'px Arial';
      ctx.fillText(text, cw / 2, sub ? ch / 2 - 8 : ch / 2 + 38);
      if (sub) { ctx.font = '600 44px Arial'; ctx.globalAlpha = 0.88; ctx.fillText(sub, cw / 2, ch / 2 + 62); ctx.globalAlpha = 1; }
      ctx.textAlign = 'left';
    });
    return texMat(tex, false);
  }
  /* Room main banners + backings stay visible in EVERY view. Their
     top (y3.23) is above the 2.50m top-view cut wall, so the top
     collector used to hide them as floating headers — every room
     main banner vanished in Top View (user feedback). Banner bottom
     y2.49 sits packed on the cut wall: solid, aligned, no strip. */
  function mainBanner(mesh) {
    mesh.userData.topKeep = true;
    mesh.userData.mainBanner = true;
    return mesh;
  }


  var topScaleObjects = [];
  /* Animated task displays on laptop screens, themed per project.
     These are task displays for the concept, not real screen captures. */
  var laptopScreens = [];
  var SCREEN_STATUS = {};
  AGENTS.forEach(function (a) { SCREEN_STATUS[a.id] = a.bubble + ' \u00b7 ' + stateLabel(a); });
  SCREEN_STATUS.owner = OWNER.title + ' \u00b7 Cameras';
  SCREEN_STATUS.assistant = 'Coordinating ' + AGENTS.length + ' agents';
  function drawLaptopScreen(rec, t) {
    var ctx = rec.ctx, w = 512, h = 340;
    ctx.fillStyle = rec.dim ? '#23272e' : '#0d1420'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = rec.dim ? '#4b5563' : rec.accent; ctx.fillRect(0, 0, w, 46);
    ctx.fillStyle = '#ffffff'; ctx.font = '700 24px Arial';
    var title = rec.label;
    while (ctx.measureText(title).width > w - 150 && title.length > 4) title = title.slice(0, -1);
    ctx.fillText(title, 16, 32);
    ctx.font = '600 19px Arial'; ctx.globalAlpha = 0.92;
    ctx.fillText(rec.status || '', 16, 74); ctx.globalAlpha = 1;
    ctx.fillStyle = rec.dim ? '#6b7280' : '#2ee06f';
    ctx.beginPath(); ctx.arc(w - 28, 23, 10, 0, 7); ctx.fill();
    if (rec.dim) {
      ctx.fillStyle = '#9aa3ad'; ctx.font = '600 38px Arial'; ctx.textAlign = 'center';
      ctx.fillText('Quiet', w / 2, h / 2 + 26); ctx.textAlign = 'left';
      return;
    }
    var cols = ['#7dd3fc', '#a5b4fc', '#86efac', '#fca5a5', '#fcd34d', '#cbd5e1'];
    function codeLines(x, y, rows, maxW, speed) {
      var off = Math.floor(t * speed + rec.seed) % 7;
      for (var r = 0; r < rows; r++) {
        var lx = x + ((rec.seed + (r + off) * 47) % 54);
        for (var s2 = 0; s2 < 3; s2++) {
          var len = 40 + ((rec.seed + (r + off) * 67 + s2 * 89) % 105);
          if (lx + len > x + maxW) len = x + maxW - lx;
          if (len < 12) break;
          ctx.fillStyle = cols[(r + off + s2) % cols.length]; ctx.globalAlpha = 0.9;
          ctx.fillRect(lx, y + r * 26, len, 10);
          lx += len + 16;
        }
      }
      ctx.globalAlpha = 1;
    }
    function chart(x, y, cw, ch) {
      ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2;
      ctx.strokeRect(x, y, cw, ch);
      ctx.beginPath();
      for (var i = 0; i <= 12; i++) {
        var px = x + i * cw / 12;
        var py = y + ch - 12 - (Math.sin(t * 1.7 + i * 0.9 + rec.seed) * 0.5 + 0.5) * (ch - 26);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = '#2ee06f'; ctx.lineWidth = 4; ctx.stroke();
    }
    var theme = rec.theme;
    if (theme === 'checklist') {
      codeLines(20, 96, 5, 280, 1.6);
      ctx.font = '700 22px Arial';
      [['Build', true], ['Tests', true], ['Review', true], ['Ship', false]].forEach(function (row, i) {
        ctx.fillStyle = row[1] ? '#2ee06f' : '#f5b93f';
        ctx.fillText(row[1] ? '\u2713' : '\u25cf', 330, 122 + i * 42);
        ctx.fillStyle = '#eef3fa'; ctx.fillText(row[0], 362, 122 + i * 42);
      });
      chart(20, 240, 280, 76);
    } else if (theme === 'design') {
      ctx.fillStyle = '#f7f3ea'; ctx.fillRect(28, 92, 300, 220);
      ctx.fillStyle = '#23272e'; ctx.font = '800 34px Georgia'; ctx.fillText((CFG.company || 'Clan').slice(0, 2), 52, 150);
      ctx.strokeStyle = '#23272e'; ctx.lineWidth = 4; ctx.beginPath();
      var prog = (t * 0.14 + rec.seed * 0.01) % 1;
      for (var i = 0; i <= 40 * prog; i++) {
        var px = 52 + i * 6.4, py = 196 + Math.sin(i * 0.55) * 22;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.fillStyle = '#b45309'; ctx.beginPath();
      ctx.arc(52 + 40 * prog * 6.4, 196 + Math.sin(40 * prog * 0.55) * 22, 7, 0, 7); ctx.fill();
      codeLines(352, 100, 7, 140, 1.2);
    } else if (theme === 'game') {
      var grad = ctx.createLinearGradient(0, 86, 0, h);
      grad.addColorStop(0, '#14532d'); grad.addColorStop(1, '#052e16');
      ctx.fillStyle = grad; ctx.fillRect(0, 86, w, h - 86);
      for (var p2 = 0; p2 < 8; p2++) {
        var a = p2 / 8 * Math.PI * 2 + Math.sin(t * 1.3) * 0.08;
        ctx.fillStyle = p2 % 2 ? '#f9a8d4' : '#f472b6';
        ctx.beginPath();
        ctx.ellipse(180 + Math.cos(a) * 62, 212 + Math.sin(a) * 52, 42, 24, a, 0, 7);
        ctx.fill();
      }
      ctx.fillStyle = '#fde68a'; ctx.beginPath(); ctx.arc(180, 212, 40, 0, 7); ctx.fill();
      ctx.fillStyle = '#78350f';
      ctx.beginPath(); ctx.arc(166, 204, 6, 0, 7); ctx.arc(194, 204, 6, 0, 7); ctx.fill();
      ctx.strokeStyle = '#78350f'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(180, 218, 16, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      for (var f = 0; f < 14; f++) {
        var fx = 320 + ((f * 53 + Math.floor(t * 40)) % 160);
        var fy = 300 - ((f * 37 + Math.floor(t * 55)) % 170);
        ctx.fillStyle = f % 2 ? '#fb923c' : '#facc15';
        ctx.beginPath(); ctx.arc(fx, fy, 5 + (f % 3) * 2, 0, 7); ctx.fill();
      }
      codeLines(330, 100, 3, 160, 1.4);
    } else if (theme === 'arcade') {
      ctx.fillStyle = '#2a1206'; ctx.fillRect(0, 86, w, h - 86);
      ctx.strokeStyle = '#c2410c'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.ellipse(200, 216, 150, 92, 0, 0, 7); ctx.stroke();
      for (var seg = 7; seg >= 0; seg--) {
        var sx = 105 + seg * 27, sy = 226 + Math.sin(t * 3.2 + seg * 0.8) * 20 - seg * 3;
        ctx.fillStyle = seg === 0 ? '#f97316' : (seg % 2 ? '#ea580c' : '#c2410c');
        ctx.beginPath(); ctx.arc(sx, sy, 30 - seg * 1.6, 0, 7); ctx.fill();
        ctx.fillStyle = 'rgba(255,220,150,0.55)';
        ctx.beginPath(); ctx.arc(sx - 8, sy - 9, 9, 0, 7); ctx.fill();
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(96, 210 + Math.sin(t * 3.2) * 20, 9, 0, 7); ctx.arc(122, 208 + Math.sin(t * 3.2) * 20, 9, 0, 7); ctx.fill();
      ctx.fillStyle = '#14100c';
      ctx.beginPath(); ctx.arc(94, 212 + Math.sin(t * 3.2) * 20, 4, 0, 7); ctx.arc(120, 210 + Math.sin(t * 3.2) * 20, 4, 0, 7); ctx.fill();
      ctx.strokeStyle = '#ec4899'; ctx.lineWidth = 8;
      ctx.beginPath(); ctx.moveTo(82, 238 + Math.sin(t * 3.2) * 20);
      ctx.quadraticCurveTo(58, 252 + Math.sin(t * 3.2) * 20, 46, 238 + Math.sin(t * 3.2) * 20); ctx.stroke();
      codeLines(360, 110, 6, 132, 1.5);
    } else if (theme === 'video') {
      ctx.fillStyle = '#111827'; ctx.fillRect(24, 92, 300, 150);
      for (var tv = 0; tv < 3; tv++) {
        var tx = 86 + tv * 92, ty = 150 + Math.sin(t * 1.8 + tv * 2) * 14;
        ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 5;
        ctx.strokeRect(tx - 34, ty - 26, 68, 52);
        ctx.fillStyle = '#1d4ed8'; ctx.fillRect(tx - 28, ty - 20, 56, 40);
        ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(tx, ty - 26); ctx.lineTo(tx - 20, ty - 48);
        ctx.moveTo(tx, ty - 26); ctx.lineTo(tx + 22, ty - 46); ctx.stroke();
      }
      var tracks = ['#1d4ed8', '#7c3aed', '#0e7c86'];
      tracks.forEach(function (col, tr) {
        ctx.fillStyle = '#1f2937'; ctx.fillRect(24, 262 + tr * 24, 464, 18);
        for (var clip = 0; clip < 5; clip++) {
          ctx.fillStyle = col; ctx.globalAlpha = 0.55 + (clip % 2) * 0.4;
          ctx.fillRect(32 + clip * 92 + tr * 18, 264 + tr * 24, 72, 14);
        }
        ctx.globalAlpha = 1;
      });
      var playX = 24 + ((t * 42 + rec.seed * 7) % 464);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(playX, 254, 4, 80);
      chart(352, 100, 136, 90);
    } else if (theme === 'owner') {
      var names = AGENTS.map(function (a) { return a.project; }).concat(['Canteen', 'Rest', 'Research']).slice(0, 9);
      names.forEach(function (name, i) {
        var tx2 = 20 + (i % 3) * 164, ty2 = 92 + Math.floor(i / 3) * 78;
        ctx.fillStyle = '#1c2735'; ctx.fillRect(tx2, ty2, 152, 66);
        ctx.fillStyle = (AGENTS[i] && AGENTS[i].state === 'quiet') ? '#94a3b8' : '#2ee06f';
        ctx.beginPath(); ctx.arc(tx2 + 16, ty2 + 18, 6, 0, 7); ctx.fill();
        ctx.fillStyle = '#eef3fa'; ctx.font = '700 19px Arial'; ctx.fillText(name, tx2 + 30, ty2 + 25);
        ctx.fillStyle = 'rgba(125,211,252,0.5)';
        ctx.fillRect(tx2 + 14, ty2 + 40, 70 + ((i * 37 + Math.floor(t * 20)) % 50), 8);
      });
    } else if (theme === 'assistant') {
      var rows = AGENTS.map(function (a) { return [a.project, stateDotColor(a)]; });
      rows.forEach(function (row, i) {
        ctx.fillStyle = i === Math.floor(t * 0.8) % Math.max(1, rows.length) ? 'rgba(245,185,63,0.20)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(20, 92 + i * 40, 472, 34);
        ctx.fillStyle = row[1]; ctx.beginPath(); ctx.arc(42, 109 + i * 40, 7, 0, 7); ctx.fill();
        ctx.fillStyle = '#eef3fa'; ctx.font = '700 21px Arial'; ctx.fillText(row[0], 62, 117 + i * 40);
      });
    } else {
      codeLines(20, 96, 7, 320, 1.8);
      chart(364, 100, 128, 110);
    }
    if (Math.floor(t * 2) % 2 === 0) {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(20, h - 26, 12, 18);
    }
  }
  /* Laptop: base, keyboard, trackpad, hinge, thin-bezel screen. Faces +z. */
  function laptop(parent, x, y, z, ry, accentCss, label, dim, theme) {
    var g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; g.userData.dynamic = true; parent.add(g);
    rbox(g, 0.64, 0.035, 0.44, 0.012, mat(0x2a2f38, 0.45, 0.4), 0, 0.018, 0);
    var kbTex = sharedTex('laptop-kb', 256, 160, function (ctx, w, h) {
      ctx.fillStyle = '#1b1f27'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#39414f';
      for (var r = 0; r < 4; r++) for (var c = 0; c < 11; c++) ctx.fillRect(14 + c * 21, 12 + r * 22, 16, 15);
      ctx.fillStyle = '#2c333f'; ctx.fillRect(78, 104, 100, 42);
      ctx.strokeStyle = '#4b5563'; ctx.strokeRect(78, 104, 100, 42);
    });
    plane(g, 0.56, 0.36, texMat(kbTex, false), 0, 0.037, 0.01, 0, -Math.PI / 2);
    var hinge = cyl(g, 0.022, 0.022, 0.5, mat(0x14171c, 0.4, 0.5), 0, 0.035, -0.21);
    hinge.rotation.z = Math.PI / 2;
    var screenG = new THREE.Group(); screenG.position.set(0, 0.03, -0.21); screenG.rotation.x = -0.24; g.add(screenG);
    rbox(screenG, 0.64, 0.44, 0.028, 0.012, mat(0x14171c, 0.4, 0.3), 0, 0.22, 0);
    var scrCanvas = document.createElement('canvas');
    var scrScale = AGENTS.length > 18 ? 0.5 : 0.75;
    scrCanvas.width = Math.round(512 * scrScale);
    scrCanvas.height = Math.round(340 * scrScale);
    var scrCtx = scrCanvas.getContext('2d'); scrCtx.scale(scrScale, scrScale);
    var rec = { ctx: scrCtx, label: label, accent: accentCss, dim: dim,
      theme: theme || 'code', status: SCREEN_STATUS[theme] || (dim ? 'Quiet' : 'Working'),
      seed: label.length * 53 + 17 };
    drawLaptopScreen(rec, 0);
    var scrTex = dynTex(new THREE.CanvasTexture(scrCanvas));
    scrTex.anisotropy = Math.min(RENDER_STABILITY.maxAnisotropy, renderer.capabilities.getMaxAnisotropy());
    rec.tex = scrTex;
    if (!dim && theme) laptopScreens.push(rec);
    var scrMat = new THREE.MeshLambertMaterial({ map: scrTex, emissive: 0xffffff,
      emissiveMap: scrTex, emissiveIntensity: dim ? 0.18 : 0.95 });
    plane(screenG, 0.58, 0.38, scrMat, 0, 0.22, 0.017);
    sph(screenG, 0.008, mat(0x7dd3fc, 0.3), 0, 0.425, 0.017); /* webcam */
    topScaleObjects.push(g);
    return g;
  }

  /* CCTV camera unit with blinking red dot. Every unit (body, mount,
     lens, red dot, CAM label) is registered in cctvUnits so feed
     renders can hide them all — otherwise the feed camera, sitting
     centimetres from its own unit, sees its black body + blinking
     red dot drift into frame (the red/black dot in feeds). Units
     stay visible in normal top/walk views. */
  var cctvUnits = [];
  var camDotMat = new THREE.MeshLambertMaterial({ color: 0xff2a2a, emissive: 0xff2a2a, emissiveIntensity: 1.6 });
  function cameraUnit(parent, x, y, z, yaw, label) {
    var g = new THREE.Group(); g.position.set(x, y, z);
    g.rotation.order = 'YXZ'; g.rotation.y = yaw; g.rotation.x = 0.34;
    g.userData.cctvUnit = true;
    parent.add(g);
    box(g, 0.07, 0.3, 0.07, mat(CHARCOAL, 0.5, 0.4), 0, 0.22, -0.1);
    rbox(g, 0.17, 0.12, 0.3, 0.03, mat(0xf3f4f6, 0.45), 0, 0, 0);
    var lens = cyl(g, 0.045, 0.055, 0.07, mat(0x111827, 0.3, 0.5), 0, -0.01, 0.17);
    lens.rotation.x = Math.PI / 2;
    sph(g, 0.022, camDotMat, 0.06, 0.045, 0.155);
    cctvUnits.push(g);
    if (!isSoftwareGL) {
      var sp = topSprite(label, null, '#ef4444', 3.4, 0.63, true); sp.userData.showBelowDist = 38;
      sp.position.set(x, y + 0.42, z);
      sp.userData.cctvUnit = true;
      parent.add(sp);
      cctvUnits.push(sp);
    }
    return g;
  }
  var CAMERA_NAMES = AGENTS.filter(function (a) { return !a.deskIndex; })
    .map(function (a) { return a.project; })
    .concat(SLOTS.filter(function (pl, slot) { return emptyRoomSlots[slot]; })
      .map(function (pl) {
        return (pl.buildingId === 'main' ? 'Floor ' + pl.floor : 'Annex') +
          ' Room ' + (pl.index - 5);
      }))
    .concat(SCALING.buildings.slice(1).map(function (bld, bi) {
      return 'Annex ' + (bi + 1) + ' Lobby'; }))
    .concat(Array.from({ length: Math.max(0, SCALING.floors - 1) }, function (_, i) {
      return ['Floor ' + (i + 2) + ' Corridor',
        'Staircase · Floor ' + (i + 2)]; }).flat())
    .concat([OWNER_OFFICE_LABEL, 'Rest Room', 'Canteen', 'Research Room',
      'Meeting Room', 'Lobby', 'Hallway']);
  var bigScreenCanvas = document.createElement('canvas');
  bigScreenCanvas.width = 1024; bigScreenCanvas.height = 576; /* upload 36% smaller */
  var bigScreenCtx = bigScreenCanvas.getContext('2d'); bigScreenCtx.scale(0.8, 0.8);
  function drawCreditsBoard() {
    var ctx = bigScreenCtx, x0 = 888;
    ctx.fillStyle = '#101826'; ctx.fillRect(x0, 0, 392, 720);
    ctx.fillStyle = '#f5b93f'; ctx.fillRect(x0, 0, 392, 8);
    ctx.fillStyle = '#ffffff'; ctx.font = '800 37px Arial';
    ctx.fillText('Credits Used', x0 + 26, 58);
    ctx.fillStyle = '#93a3ba'; ctx.font = '600 21px Arial';
    ctx.fillText(CFG.showCredits ? 'Tokens \u00b7 as of ' + CREDITS_AS_OF : 'No credits recorded for this office', x0 + 26, 92);
    var rows = AGENTS.slice().sort(function (a, b) {
      return (b.credits || -1) - (a.credits || -1);
    }).slice(0, 6);
    var max = rows.length ? rows[0].credits : null;
    rows.forEach(function (a, i) {
      var y = 138 + i * 82;
      ctx.fillStyle = a.accent;
      ctx.beginPath(); ctx.arc(x0 + 38, y - 10, 9, 0, 7); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.font = '700 25px Arial';
      ctx.fillText(a.project, x0 + 58, y);
      ctx.textAlign = 'right';
      ctx.font = '800 27px Arial'; ctx.fillStyle = '#ffd97a';
      ctx.fillText(fmtCredits(a.credits), x0 + 366, y);
      ctx.textAlign = 'left';
      ctx.fillStyle = 'rgba(255,255,255,0.13)';
      ctx.fillRect(x0 + 26, y + 14, 340, 13);
      if (a.credits != null) {
        ctx.fillStyle = a.accent;
        ctx.fillRect(x0 + 26, y + 14, Math.max(10, 340 * a.credits / (max || 1)), 13);
      }
    });
    ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x0 + 26, 642); ctx.lineTo(x0 + 366, 642); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 27px Arial';
    ctx.fillText('Total', x0 + 26, 686);
    ctx.textAlign = 'right'; ctx.fillStyle = '#ffd97a'; ctx.font = '800 32px Arial';
    ctx.fillText(fmtCredits(CREDITS_TOTAL), x0 + 366, 686);
    ctx.textAlign = 'left';
  }
  var liveFeedIdx = 0;
  function drawLiveFeed() {
    var ctx = bigScreenCtx;
    ctx.fillStyle = '#0d1522'; ctx.fillRect(0, 656, 888, 64);
    ctx.fillStyle = '#f5b93f'; ctx.fillRect(0, 656, 888, 4);
    ctx.fillStyle = '#ff2a2a'; ctx.beginPath(); ctx.arc(30, 690, 9, 0, 7); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 25px Arial'; ctx.textAlign = 'left';
    ctx.fillText('LIVE UPDATES', 52, 699);
    var items = (CFG.feed && CFG.feed.length) ? CFG.feed
      : AGENTS.map(function (a) { return a.project + ' \u2014 ' + stateLabel(a) + ': ' + a.task; });
    var msg = items[liveFeedIdx % items.length] || '';
    ctx.font = '600 24px Arial'; ctx.fillStyle = '#c9d5e5';
    while (ctx.measureText(msg).width > 600 && msg.length > 8) msg = msg.slice(0, -1);
    ctx.fillText(msg, 262, 699);
  }
  function drawBigScreenBase() {
    bigScreenCtx.fillStyle = '#0b1018'; bigScreenCtx.fillRect(0, 0, 1280, 720);
    CAMERA_NAMES.slice(0, 12).forEach(function (name, i) {
      var tx = (i % 3) * 296, ty = Math.floor(i / 3) * 164;
      bigScreenCtx.fillStyle = '#16202e'; bigScreenCtx.fillRect(tx + 3, ty + 3, 290, 158);
      bigScreenCtx.fillStyle = 'rgba(5,8,13,0.82)'; bigScreenCtx.fillRect(tx + 3, ty + 124, 290, 34);
      bigScreenCtx.fillStyle = '#ff2a2a';
      bigScreenCtx.beginPath(); bigScreenCtx.arc(tx + 22, ty + 141, 7, 0, 7); bigScreenCtx.fill();
      bigScreenCtx.fillStyle = '#ffffff'; bigScreenCtx.font = '700 20px Arial';
      bigScreenCtx.fillText(name, tx + 40, ty + 149);
      bigScreenCtx.fillStyle = '#93a3ba'; bigScreenCtx.font = '600 16px Arial';
      bigScreenCtx.fillText(CFG.camTimeLabel || '', tx + 196, ty + 149);
    });
    drawCreditsBoard();
    drawLiveFeed();
  }
  drawBigScreenBase();
  var bigScreenTex = dynTex(new THREE.CanvasTexture(bigScreenCanvas));

  /* Floating labels that only show in Top View */
  var topOnlySprites = [];
  var topGrowMeshes = [];
  /* Dollhouse room: exactly two walls in Top View — the back wall plus this
     west side wall. The front (hallway) and east sides stay open. */
  function topSideWall(parent, accentHex) {
    var w = box(parent, 0.14, 1.35, 9.8, mat(0xe9e4da, 0.92), -4.42, 0.675, 0);
    var rail = box(parent, 0.2, 0.08, 9.8, mat(accentHex, 0.7), -4.42, 1.39, 0);
    [w, rail].forEach(function (m) {
      m.userData.topGrow = true;
      topGrowMeshes.push({ o: m, origY: m.position.y });
    });
  }
  function topSprite(title, sub, accentCss, w, h, dark) {
    var tex = canvasTex(640, sub ? 160 : 119, function (ctx, cw0, ch0) {
      ctx.scale(cw0 / 1024, ch0 / (sub ? 256 : 190));
      var cw = 1024, ch = sub ? 256 : 190;
      /* Full-bleed solid banner: the old rounded rect was inset from
         the canvas edge, leaving a transparent see-through strip
         around every room/CAM banner (user feedback). Fill the whole
         canvas, accent border inside the edge, no empty margin. */
      ctx.fillStyle = dark ? 'rgba(10,14,20,0.96)' : 'rgba(255,255,255,0.97)';
      ctx.fillRect(0, 0, cw, ch);
      ctx.strokeStyle = accentCss; ctx.lineWidth = 12;
      ctx.strokeRect(6, 6, cw - 12, ch - 12);
      ctx.textAlign = 'center'; ctx.fillStyle = dark ? '#ffffff' : '#17202c';
      var titleSize = 118;
      ctx.font = '800 ' + titleSize + 'px Arial';
      while (ctx.measureText(title).width > cw - 56 && titleSize > 44) {
        titleSize -= 4; ctx.font = '800 ' + titleSize + 'px Arial';
      }
      ctx.fillText(title, cw / 2, sub ? 122 : ch / 2 + 40);
      if (sub) {
        var subSize = 74;
        ctx.font = '600 ' + subSize + 'px Arial'; ctx.fillStyle = dark ? '#c9d5e5' : '#526173';
        while (ctx.measureText(sub).width > cw - 56 && subSize > 34) {
          subSize -= 3; ctx.font = '600 ' + subSize + 'px Arial';
        }
        ctx.fillText(sub, cw / 2, 208);
      }
      ctx.textAlign = 'left';
    });
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0 }));
    sp.scale.set(w, h, 1); sp.visible = false; sp.renderOrder = 20;
    sp.userData.signage = true; /* room/CAM sign, not a message bubble */
    topOnlySprites.push(sp);
    return sp;
  }
  /* Message bubble sprite sized from its text (not signage): short
     text = small bubble, long text wraps taller/wider within caps. */
  function messageSprite(text, accentCss, kind, opts) {
    var size = bubbleSizeForMessage(text, Object.assign({ kind: kind || 'top' }, opts || {}));
    var px = 150, cw = Math.round(size.w * px), ch = Math.round(size.h * px);
    var tex = canvasTex(cw, ch, function (ctx) {
      ctx.fillStyle = 'rgba(255,255,255,0.97)'; ctx.fillRect(0, 0, cw, ch);
      ctx.strokeStyle = accentCss; ctx.lineWidth = 7;
      ctx.strokeRect(4, 4, cw - 8, ch - 8);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#17202c'; ctx.font = '700 36px Arial';
      var lineH = 0.34 * px;
      var y0 = ch / 2 - (size.lineTexts.length - 1) * lineH / 2;
      size.lineTexts.forEach(function (line, i) { ctx.fillText(line, cw / 2, y0 + i * lineH); });
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    });
    var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0 }));
    sp.scale.set(size.w, size.h, 1); sp.visible = false; sp.renderOrder = 20;
    sp.userData.signage = false; sp.userData.messageBubble = true;
    sp.userData.bubbleSize = size; sp.userData.bubbleText = text;
    topOnlySprites.push(sp);
    return sp;
  }
  function roomTopSign(parent, title, sub, accentCss, x, y, z, agentId, scaleW) {
    var sp = topSprite(title, sub, accentCss, scaleW || 7.6, (scaleW || 7.6) / 4, true);
    sp.position.set(x, y, z);
    if (agentId) { sp.userData.agentId = agentId; clickTargets.push(sp); }
    parent.add(sp);
    return sp;
  }

  /* ================= Agent character ================= */
  var animatedAgents = [];
  var clickTargets = [];
  function buildAgent(a, parent, x, z) {
    var g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(1.12); g.userData.dynamic = true; parent.add(g);
    var chair = officeChair(parent, x, z - 0.03, 0, 0x2e3440);
    chair.userData.dynamic = true;
    var skin = mat(a.skin, 0.65), shirt = mat(a.shirt, 0.85), pants = mat(0x2b3242, 0.9);
    /* legs on hip pivots so the agent can stand and walk (facing +z) */
    var legs = [];
    [-0.14, 0.14].forEach(function (lx, li) {
      var hip = new THREE.Group(); hip.position.set(lx, 0.56, 0.04); g.add(hip);
      var thighGeo = new THREE.CapsuleGeometry(0.085, 0.26, 3, 8); thighGeo.translate(0, -0.19, 0);
      hip.add(new THREE.Mesh(thighGeo, pants));
      var knee = new THREE.Group(); knee.position.set(0, -0.44, 0); hip.add(knee);
      var shinGeo = new THREE.CapsuleGeometry(0.068, 0.26, 3, 8); shinGeo.translate(0, -0.18, 0);
      knee.add(new THREE.Mesh(shinGeo, pants));
      rbox(knee, 0.11, 0.07, 0.27, 0.03, mat(0xf3f4f6, 0.7), 0, -0.455, 0.08);
      hip.rotation.x = -1.42; knee.rotation.x = 1.42;
      legs.push({ hip: hip, knee: knee, phase: li === 0 ? 0 : Math.PI });
    });
    var bodyG = new THREE.Group(); g.add(bodyG);
    rbox(bodyG, 0.42, 0.24, 0.34, 0.09, pants, 0, 0.58, 0.02); /* hips on seat */
    var torso = capsule(bodyG, 0.21, 0.34, shirt, 0, 0.94, -0.02); torso.scale.set(1.18, 1, 0.82);
    cyl(bodyG, 0.1, 0.13, 0.09, shirt, 0, 1.2, 0); /* collar */
    /* head group (animated) */
    var headG = new THREE.Group(); headG.position.set(0, 1.26, 0); bodyG.add(headG);
    sph(headG, 0.205, skin, 0, 0.14, 0).scale.set(0.92, 1.05, 0.96);
    sph(headG, 0.045, skin, -0.19, 0.13, 0); sph(headG, 0.045, skin, 0.19, 0.13, 0); /* ears */
    var hairMat = mat(a.hair, 0.9);
    if (a.hairStyle === 'bun') {
      var hair = sph(headG, 0.215, hairMat, 0, 0.2, -0.035); hair.scale.set(0.95, 0.92, 0.98);
      sph(headG, 0.09, hairMat, 0, 0.38, -0.14);
      var face = sph(headG, 0.19, skin, 0, 0.1, 0.045); face.scale.set(0.88, 1, 0.92);
    } else if (a.hairStyle === 'flat') {
      var hair2 = sph(headG, 0.21, hairMat, 0, 0.24, -0.02); hair2.scale.set(0.95, 0.72, 0.97);
    } else {
      var hair3 = sph(headG, 0.215, hairMat, 0, 0.22, -0.03); hair3.scale.set(0.95, 0.85, 0.98);
      var face2 = sph(headG, 0.185, skin, 0, 0.09, 0.05); face2.scale.set(0.88, 1, 0.92);
    }
    var eyes = [];
    [-0.068, 0.068].forEach(function (ex) {
      var eye = sph(headG, 0.021, mat(0x14100c, 0.35), ex, 0.16, 0.185);
      eyes.push({ mesh: eye, baseX: ex, baseY: 0.16 });
      var brow = box(headG, 0.055, 0.012, 0.012, hairMat, ex, 0.215, 0.19); brow.rotation.z = ex < 0 ? 0.12 : -0.12;
    });
    sph(headG, 0.028, skin, 0, 0.1, 0.2).scale.set(0.8, 1.1, 0.8); /* nose */
    box(headG, 0.07, 0.014, 0.012, mat(0x8a4b3a, 0.7), 0, 0.015, 0.185); /* mouth */
    if (a.headphones) {
      var band = new THREE.Mesh(new THREE.TorusGeometry(0.215, 0.028, 10, 28, Math.PI), mat(0x1c1f26, 0.5));
      band.position.set(0, 0.17, 0); headG.add(band);
      [-0.21, 0.21].forEach(function (ex) {
        var cup = cyl(headG, 0.085, 0.085, 0.055, mat(a.accentHex, 0.55), ex, 0.13, 0);
        cup.rotation.z = Math.PI / 2;
      });
    }
    /* arms: typing when seated, swinging when walking */
    var arms = [];
    [-1, 1].forEach(function (sideSign) {
      var shoulder = new THREE.Group(); shoulder.position.set(sideSign * 0.27, 1.12, 0.02); bodyG.add(shoulder);
      sph(shoulder, 0.095, shirt, 0, 0, 0);
      var upperGeo = new THREE.CapsuleGeometry(0.072, 0.24, 6, 12); upperGeo.translate(0, -0.17, 0);
      shoulder.add(new THREE.Mesh(upperGeo, shirt));
      shoulder.rotation.x = -0.62; shoulder.rotation.z = sideSign * 0.16;
      var elbow = new THREE.Group(); elbow.position.set(0, -0.34, 0); shoulder.add(elbow);
      var foreGeo = new THREE.CapsuleGeometry(0.058, 0.22, 6, 12); foreGeo.translate(0, -0.15, 0);
      elbow.add(new THREE.Mesh(foreGeo, skin));
      elbow.rotation.x = -0.85;
      sph(elbow, 0.062, skin, 0, -0.32, 0.01).scale.set(0.9, 0.65, 1.25); /* hand */
      var fingers = [];
      [-0.032, 0, 0.032].forEach(function (fx, fi) {
        var finger = new THREE.Group();
        finger.position.set(fx, -0.34, 0.07);
        elbow.add(finger);
        var fgeo = new THREE.CapsuleGeometry(0.013, 0.05, 2, 6);
        fgeo.translate(0, -0.035, 0.02);
        finger.add(new THREE.Mesh(fgeo, skin));
        fingers.push({ group: finger, phase: fi * 1.7 + (sideSign > 0 ? 0 : 2.4) });
      });
      arms.push({ shoulder: shoulder, elbow: elbow, sideSign: sideSign, fingers: fingers,
        phase: sideSign > 0 ? 0 : Math.PI });
    });
    /* name label sprite with honest state dot */
    var labelTex = canvasTex(480, 113, function (ctx, w0, h0) { ctx.scale(w0 / 640, h0 / 150); var w = 640, h = 150;
      ctx.fillStyle = 'rgba(10,14,20,0.88)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(6, 18, w - 12, h - 36, 52); else ctx.rect(6, 18, w - 12, h - 36);
      ctx.fill();
      ctx.strokeStyle = a.accent; ctx.lineWidth = 5; ctx.stroke();
      ctx.fillStyle = stateDotColor(a); ctx.beginPath(); ctx.arc(56, h / 2, 20, 0, 7); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'middle';
      var labelSize = 74;
      ctx.font = '800 ' + labelSize + 'px Arial';
      var labelText = a.label || a.project;
      while (ctx.measureText(labelText).width > w - 128 && labelSize > 36) {
        labelSize -= 4; ctx.font = '800 ' + labelSize + 'px Arial';
      }
      ctx.fillText(labelText, 92, h / 2 + 2);
    });
    var sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex, transparent: true, depthWrite: false }));
    var labelSize = bubbleSizeForMessage(a.label || a.project, { kind: 'label' });
    sprite.scale.set(labelSize.w, labelSize.h, 1); sprite.position.set(0, 1.98, 0); sprite.renderOrder = 21;
    sprite.userData.bubbleSize = labelSize;
    sprite.userData.agentId = a.id; g.add(sprite);
    /* small task bubble, Top View only */
    var bubble = messageSprite(a.bubble, a.accent, 'top',
      a.id === 'owner' ? { maxW: OWNER_BUBBLE_LAYOUT.top.top.w } : null);
    bubble.userData.showBelowDist = 38;
    bubble.userData.eventBubbleUntil = 0; bubble.visible = false; bubble.material.opacity = 0; /* default hidden */
    bubble.position.set(0, 2.65 + bubble.userData.bubbleSize.h / 2, 0);
    bubble.userData.agentId = a.id; g.add(bubble);
    clickTargets.push(bubble);
    /* permission speech bubble (real request text, or clearly marked demo) */
    var permText = a.permissionRequest || 'Demo preview \u2014 not a real request';
    var permSize = bubbleSizeForMessage(permText, { kind: 'permission' });
    var permPx = 190, permW = Math.round(permSize.w * permPx), permH = Math.round(permSize.h * permPx);
    var permTex = canvasTex(permW, permH, function (ctx) {
      ctx.fillStyle = 'rgba(255,251,235,0.97)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(6, 6, permW - 12, permH - 44, 34); else ctx.rect(6, 6, permW - 12, permH - 44);
      ctx.fill();
      ctx.strokeStyle = '#f5b93f'; ctx.lineWidth = 7; ctx.stroke();
      ctx.fillStyle = 'rgba(255,251,235,0.97)';
      ctx.beginPath(); ctx.moveTo(permW / 2 - 28, permH - 40); ctx.lineTo(permW / 2 + 28, permH - 40);
      ctx.lineTo(permW / 2, permH - 6); ctx.closePath(); ctx.fill();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#7c4a03'; ctx.font = '800 34px Arial';
      ctx.fillText('Needs your permission', permW / 2, 42);
      ctx.fillStyle = '#526173'; ctx.font = '600 30px Arial';
      permSize.lineTexts.forEach(function (line, i) {
        ctx.fillText(line, permW / 2, 42 + (i + 1) * 0.3 * permPx);
      });
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    });
    var permBubble = new THREE.Sprite(new THREE.SpriteMaterial({ map: permTex, transparent: true, depthWrite: false, opacity: 0 }));
    permBubble.scale.set(permSize.w, permSize.h, 1);
    permBubble.position.set(0, 2.7 + permSize.h / 2, 0);
    permBubble.userData.bubbleSize = permSize;
    permBubble.visible = false; permBubble.renderOrder = 30; g.add(permBubble);
    /* No legacy greeting sprite: the gated speech bubble is the
       only message bubble (welcome/coordinating text included). */
    var greetBubble = null;
    /* live speech/think bubble (walk proximity + director tour) */
    var speechCanvas = document.createElement('canvas');
    speechCanvas.width = 540; speechCanvas.height = 203; /* 44% fewer texels per agent */
    var speechTex = new THREE.CanvasTexture(speechCanvas);
    speechTex.colorSpace = THREE.SRGBColorSpace;
    var speechBubble = new THREE.Sprite(new THREE.SpriteMaterial({
      map: speechTex, transparent: true, depthWrite: false, opacity: 0 }));
    speechBubble.scale.set(1.15, 0.64, 1);
    speechBubble.position.set(0, 2.55, 0);
    speechBubble.visible = false;
    speechBubble.renderOrder = 33;
    speechBubble.userData.agentId = a.id;
    g.add(speechBubble);
    /* generous invisible tap target */
    var hit = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.3, 1.15),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }));
    hit.position.set(0, 1.05, 0.15); hit.userData.agentId = a.id; g.add(hit);
    clickTargets.push(hit, sprite);
    animatedAgents.push({
      agent: a, group: g, chair: chair, body: bodyG, head: headG, arms: arms, legs: legs,
      seed: a.cx * 1.7 + a.side, label: sprite, bubble: bubble, permBubble: permBubble,
      mode: 'seated', stand: 0, walkPhase: 0, homeLocal: { x: x, z: z }, eyes: eyes, atHome: true,
      baseY: a.y || 0,
      greetBubble: greetBubble, greetUntil: 0, greetCooldownUntil: 0, greeting: a.greeting || '',
      speechBubble: speechBubble, speechCanvas: speechCanvas, speechTex: speechTex,
      speechLine: '', speechKind: ''
    });
    return g;
  }

  function keyboard(parent, x, y, z, ry) {
    var g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; parent.add(g);
    rbox(g, 0.78, 0.035, 0.27, 0.012, mat(0x23272e, 0.55), 0, 0.018, 0);
    var kbTex2 = sharedTex('desk-kb', 384, 128, function (ctx, w, h) {
      ctx.fillStyle = '#1b1f27'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#454f5e';
      for (var r = 0; r < 4; r++) for (var c = 0; c < 14; c++) ctx.fillRect(10 + c * 26, 10 + r * 27, 21, 20);
      ctx.fillRect(110, 108, 160, 14);
    });
    plane(g, 0.74, 0.24, texMat(kbTex2, false), 0, 0.038, 0, 0, -Math.PI / 2);
    return g;
  }
  function pcTower(parent, x, z, ry, accentHex) {
    var g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; parent.add(g);
    rbox(g, 0.24, 0.52, 0.52, 0.03, mat(0x1c2129, 0.45, 0.4), 0, 0.27, 0);
    box(g, 0.02, 0.4, 0.42, mat(accentHex, 0.4), 0.125, 0.28, 0);
    sph(g, 0.025, new THREE.MeshLambertMaterial({ color: 0x2ee06f, emissive: 0x2ee06f, emissiveIntensity: 1.4 }), 0, 0.48, 0.27);
    return g;
  }

  /* ================= Rooms ================= */
  function roomCollider(a, lx, lz, w, d) {
    var rot = a.side > 0;
    addCollider(a.cx + (rot ? -lx : lx), a.side * 7 + (rot ? -lz : lz), w, d, a.y || 0);
  }
  function buildRoom(a, opts) {
    opts = opts || {};
    var g = new THREE.Group();
    g.position.set(a.cx, a.y || 0, a.side * 7);
    g.rotation.y = a.side > 0 ? Math.PI : 0;
    scene.add(g);
    /* accent back wall panel + side stripe */
    box(g, 8.9, 1.08, 0.06, mat(a.accentHex, 0.92), 0, 0.54, -4.9).userData.wallKind = 'back';
    box(g, 8.9, 0.58, 0.06, mat(a.accentHex, 0.92), 0, 3.11, -4.9).userData.wallKind = 'back';
    box(g, 4.35, 1.74, 0.06, mat(a.accentHex, 0.92), 0, 1.95, -4.9).userData.wallKind = 'back';
    box(g, 8.9, 0.5, 0.07, mat(0xffffff, 0.9), 0, 0.25, -4.88);
    /* rug */
    rbox(g, 5.6, 0.05, 4.4, 0.01, mat(a.accentHex, 0.98), 0, 0.045, -1.6);
    rbox(g, 5.1, 0.05, 3.9, 0.01, mat(0xe8e2d4, 0.98), 0, 0.095, -1.6);
    /* wall display with real task */
    var dispTex = canvasTex(1024, 560, function (ctx, w, h) {
      ctx.fillStyle = '#0d1219'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = a.accent; ctx.fillRect(0, 0, w, 92);
      ctx.fillStyle = '#ffffff'; ctx.font = '800 54px Arial'; ctx.fillText(a.project, 36, 64);
      ctx.fillStyle = stateDotColor(a); ctx.beginPath(); ctx.arc(w - 210, 46, 13, 0, 7); ctx.fill();
      ctx.font = '800 36px Arial'; ctx.fillText(stateLabel(a).toUpperCase(), w - 182, 59);
      ctx.fillStyle = '#93a3ba'; ctx.font = '700 30px Arial'; ctx.fillText('CURRENT TASK', 36, 152);
      ctx.fillStyle = '#eef3fa'; ctx.font = '500 40px Arial';
      var y = wrapText(ctx, a.task, 36, 208, w - 72, 52, 5);
      ctx.fillStyle = '#93a3ba'; ctx.font = '600 30px Arial';
      ctx.fillText(DATA_LABEL + ' \u00b7 Last activity: ' + a.last.toLowerCase(), 36, h - 36);
    });
    var disp = wallScreen(g, 3.48, 1.9, texMat(dispTex, true), 0, 2.32, -4.8, 0, false).screen;
    /* interior windows flanking the wall display, clear of it */
    if (!opts.empty) { disp.userData.agentId = a.id; clickTargets.push(disp); }
    /* main desk + agent */
    desk(g, 0, -2.55, 0, 3.9); roomCollider(a, 0, -2.55, 4.0, 1.0);
    /* Standard desk setup, all on the desktop (top y 0.77, z -3.0..-2.1):
       main monitor centred squarely in front of the agent, laptop left and
       second monitor right, both angled INWARD toward the agent's face,
       keyboard centred, mouse on pad at the right hand. */
    laptop(g, -1.12, 0.775, -2.66, Math.PI - 0.35, a.accent, a.project, a.state !== 'working', a.theme || 'code');
    monitor(g, 0, 0.77, -2.34, Math.PI, a.accent, a.project);
    monitor(g, 1.1, 0.77, -2.44, Math.PI + 0.38, a.accent, a.project);
    keyboard(g, 0, 0.77, -2.82, 0);
    rbox(g, 0.3, 0.015, 0.36, 0.01, mat(0x2b3242, 0.8), 0.6, 0.778, -2.82); /* mouse pad */
    rbox(g, 0.11, 0.045, 0.17, 0.02, mat(0x23272e, 0.55), 0.6, 0.81, -2.82); /* mouse */
    pcTower(g, 1.66, -2.58, 0, a.accentHex); /* under desk, right end */
    cyl(g, 0.055, 0.048, 0.12, mat(a.accentHex, 0.5), -1.72, 0.83, -2.86); /* mug */
    box(g, 0.4, 0.015, 0.54, mat(WHITE, 0.9), 1.66, 0.78, -2.84).rotation.y = 0.18; /* papers */
    plant(g, 1.78, -2.28, 0.34, 0.77); /* small desk plant, clear of screens */
    /* desk lamp, back-left corner, clear of the laptop screen */
    cyl(g, 0.11, 0.13, 0.03, mat(CHARCOAL, 0.5, 0.4), -1.8, 0.79, -2.3);
    var lampArm = cyl(g, 0.02, 0.02, 0.58, mat(CHARCOAL, 0.5, 0.4), -1.74, 1.06, -2.3); lampArm.rotation.z = -0.3;
    var shade = cyl(g, 0.07, 0.13, 0.18, mat(a.accentHex, 0.5), -1.62, 1.32, -2.3); shade.rotation.z = 0.45;
    if (!opts.empty) buildAgent(a, g, 0, -3.55);
    else officeChair(g, 0, -3.58, 0, 0x2e3440);
    roomCollider(a, 0, -3.55, 0.95, 0.95);
    /* visitor chairs (skipped where a team-desk agent sits instead) */
    var roomMates = AGENTS.filter(function (x) { return x.roomSlot === a.roomSlot; });
    if (!roomMates.some(function (x) { return x.deskIndex === 1; }))
      officeChair(g, -1.45, -1.15, Math.PI + 0.22, 0x4b5563);
    if (!roomMates.some(function (x) { return x.deskIndex === 2; }))
      officeChair(g, 1.45, -1.15, Math.PI - 0.22, 0x4b5563);
    roomCollider(a, -1.45, -1.15, 0.7, 0.7); roomCollider(a, 1.45, -1.15, 0.7, 0.7);
    /* side desk (empty) along west wall */
    desk(g, -3.85, 0.4, Math.PI / 2, 2.4); roomCollider(a, -3.85, 0.4, 1.0, 2.5);
    monitor(g, -4.02, 0.77, 0.15, Math.PI / 2, a.accent, a.project);
    laptop(g, -3.88, 0.775, 1.05, Math.PI / 2 + 0.45, a.accent, a.project, true);
    keyboard(g, -3.6, 0.77, 0.15, Math.PI / 2);
    rbox(g, 0.34, 0.015, 0.28, 0.01, mat(0x2b3242, 0.8), -3.6, 0.778, -0.42);
    rbox(g, 0.17, 0.045, 0.11, 0.02, mat(0x23272e, 0.55), -3.6, 0.81, -0.42);
    officeChair(g, -3.0, 0.15, -Math.PI / 2, 0x374151); roomCollider(a, -3.0, 0.15, 0.7, 0.7);
    /* shelf + sofa along east wall */
    shelf(g, 4.15, -2.6, -Math.PI / 2, a.accentHex); roomCollider(a, 4.15, -2.6, 0.6, 1.7);
    sofa(g, 3.95, 1.5, -Math.PI / 2, 0x51606f, 2.3); roomCollider(a, 3.95, 1.5, 1.1, 2.5);
    rbox(g, 0.55, 0.06, 1.15, 0.02, mat(OAK, 0.55), 3.05, 0.42, 1.5);
    box(g, 0.45, 0.4, 1.0, mat(CHARCOAL, 0.6), 3.05, 0.2, 1.5); roomCollider(a, 3.05, 1.5, 0.65, 1.25);
    /* GitHub / whiteboard on west wall */
    var boardTex = canvasTex(900, 620, function (ctx, w, h) {
      ctx.fillStyle = '#fbfaf7'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = a.accent; ctx.fillRect(0, 0, w, 16);
      ctx.fillStyle = '#1f2937'; ctx.font = '800 52px Arial'; ctx.fillText(a.boardTitle || 'Project', 44, 96);
      ctx.fillStyle = '#8a6508'; ctx.font = '800 42px Arial';
      if (a.credits != null) ctx.fillText('Credits used: ' + exactCredits(a.credits) + ' tokens', 44, h - 78);
      ctx.fillStyle = '#6b7280'; ctx.font = '600 32px Arial';
      ctx.fillText(a.credits != null ? 'As of ' + CREDITS_AS_OF : DATA_LABEL, 44, h - 34);
      ctx.font = '500 40px Arial';
      var lines = (a.boardLines && a.boardLines.length) ? a.boardLines
        : [['No board data yet', '#6b7280']];
      lines.slice(0, 4).forEach(function (ln, i) {
        ctx.fillStyle = ln[1] || '#374151';
        var txt = ln[0];
        while (ctx.measureText(txt).width > w - 88 && txt.length > 8) txt = txt.slice(0, -1);
        ctx.fillText(txt, 44, 176 + i * 76);
      });
    });
    box(g, 0.07, 1.75, 2.55, mat(STEEL, 0.4, 0.6), -4.4, 1.85, -2.9);
    var board = plane(g, 2.32, 1.6, texMat(boardTex, false), -4.35, 1.85, -2.9, Math.PI / 2);
    if (!opts.empty) { board.userData.agentId = a.id; clickTargets.push(board); }
    /* plants + floor lamp */
    plant(g, -3.85, -4.2, 1.15); roomCollider(a, -3.85, -4.2, 0.6, 0.6);
    plant(g, 3.9, 4.25, 1.0); roomCollider(a, 3.9, 4.25, 0.6, 0.6);
    plant(g, -2.7, 4.3, 0.8); roomCollider(a, -2.7, 4.3, 0.5, 0.5);
    cyl(g, 0.16, 0.19, 0.04, mat(CHARCOAL, 0.5, 0.4), 2.85, 0.02, 4.3);
    cyl(g, 0.022, 0.022, 1.5, mat(CHARCOAL, 0.5, 0.4), 2.85, 0.78, 4.3);
    cyl(g, 0.17, 0.23, 0.34, new THREE.MeshLambertMaterial({ color: 0xfff3d6, emissive: 0xffdf9e, emissiveIntensity: 0.9 }), 2.85, 1.62, 4.3);
    roomCollider(a, 2.85, 4.3, 0.45, 0.45);
    /* hallway sign above door */
    var signZ = a.side * 2 - a.side * 0.14;
    var sign = mainBanner(plane(scene, 2.9, 0.74, signPlane(a.project, a.sub, a.accent, 2.9, 0.74),
      a.cx, (a.y || 0) + 2.86, signZ, a.side > 0 ? Math.PI : 0));
    mainBanner(box(scene, 3.02, 0.86, 0.06, mat(TRIM, 0.5, 0.3), a.cx, (a.y || 0) + 2.86, a.side * 2 - a.side * 0.1));
    if (!opts.empty) { sign.userData.agentId = a.id; clickTargets.push(sign); }
    /* glass sidelight beside door (hallway side) */
    var glass = plane(scene, 1.15, 2.42, new THREE.MeshLambertMaterial({
      color: a.accentHex, transparent: true, opacity: 0.28, depthWrite: false }),
      a.cx + 1.62, (a.y || 0) + 1.21, a.side * 2 - a.side * 0.11, a.side > 0 ? Math.PI : 0);
    glass.userData.wallKind = 'front';
    box(scene, 1.27, 2.54, 0.05, mat(TRIM, 0.45, 0.4), a.cx + 1.62, (a.y || 0) + 1.27, a.side * 2 - a.side * 0.08).userData.wallKind = 'front';
    /* floating room sign for Top View, near the door so it never covers the agent */
    cameraUnit(g, 3.95, 2.85, 4.35, Math.atan2(-3.95, -7.55), 'CAM \u00b7 ' + a.project);
    roomTopSign(g, a.project, opts.empty ? 'Empty \u00b7 ready' : stateLabel(a), a.accent, -2.35, 2.55, 3.55, opts.empty ? null : a.id);
    return g;
  }
  var roomGroups = {};
  AGENTS.filter(function (a) { return !a.deskIndex; }).forEach(function (a) {
    roomGroups[a.roomSlot] = buildRoom(a);
  });
  /* Overflow rooms (annex / upper floor) with no agent yet are still
     fully furnished: desks, monitors, chairs, signs, CCTV. */
  var emptyRoomSlots = {};
  SLOTS.forEach(function (pl, slot) {
    if (slot < 6 || roomGroups[slot]) return;
    var label = (pl.buildingId === 'main' ? 'Floor ' + pl.floor : 'Annex') +
      ' Room ' + (slot - 5);
    roomGroups[slot] = buildRoom({ id: 'empty-' + slot, project: label,
      sub: 'Empty \u00b7 ready for an agent', accent: '#64748b', accentHex: 0x64748b,
      state: 'quiet', task: 'No agent assigned yet.', last: '—', credits: null,
      theme: 'code', boardTitle: label, boardLines: [['Ready for an agent', '#374151']],
      cx: pl.cx, side: pl.side, y: pl.y, roomSlot: slot, deskIndex: 0 }, { empty: true });
    emptyRoomSlots[slot] = true;
  });
  /* Team desks: extra agents in the same project room, each at their own
     desk beside the main agent (subagents sit beside their parent). */
  var TEAM_DESKS = [{ x: -1.45, z: -1.15 }, { x: 1.45, z: -1.15 }];
  function buildTeamAgent(a) {
    var g = roomGroups[a.roomSlot];
    if (!g) return null;
    var spot = TEAM_DESKS[a.deskIndex - 1] || TEAM_DESKS[0];
    rbox(g, 1.35, 0.07, 0.72, 0.02, mat(OAK, 0.55), spot.x, 0.74, spot.z + 0.68);
    box(g, 1.15, 0.68, 0.06, mat(CHARCOAL, 0.6), spot.x, 0.37, spot.z + 0.95);
    laptop(g, spot.x, 0.775, spot.z + 0.62, Math.PI, a.accent, a.project,
      a.state !== 'working', a.theme || 'code');
    keyboard(g, spot.x, 0.775, spot.z + 0.42, 0);
    buildAgent(a, g, spot.x, spot.z);
    roomCollider(a, spot.x, spot.z + 0.68, 1.45, 0.85);
    return g;
  }
  AGENTS.filter(function (a) { return a.deskIndex > 0; }).forEach(buildTeamAgent);

  function localCollider(cx, side, lx, lz, w, d) {
    var rot = side > 0;
    addCollider(cx + (rot ? -lx : lx), side * 7 + (rot ? -lz : lz), w, d);
  }

  /* ================= Rest Room + gaming setup =================
     Local frame: group rotated PI, back wall at local z=-4.9 (world south).
     Gaming TV flat on the back wall; sofa facing it (ry=PI) 3m away;
     coffee table between; agent sits centre-cushion facing the TV. */
  var gameCanvas = document.createElement('canvas');
  gameCanvas.width = 768; gameCanvas.height = 432; /* upload 44% smaller */
  var gameCtx = gameCanvas.getContext('2d'); gameCtx.scale(0.75, 0.75);
  function drawGame(t) {
    var ctx = gameCtx, w = 1024, h = 576;
    /* sky + sun + clouds */
    var sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#1e3a8a'); sky.addColorStop(0.55, '#38bdf8'); sky.addColorStop(1, '#bae6fd');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fde047'; ctx.beginPath(); ctx.arc(892, 84, 44, 0, 7); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    for (var c = 0; c < 5; c++) {
      var cx3 = ((c * 260 + t * 22) % (w + 240)) - 120, cy3 = 56 + (c % 3) * 42;
      ctx.beginPath(); ctx.ellipse(cx3, cy3, 62, 20, 0, 0, 7);
      ctx.ellipse(cx3 + 42, cy3 + 6, 44, 16, 0, 0, 7); ctx.fill();
    }
    /* parallax hills + city */
    ctx.fillStyle = '#166534';
    ctx.beginPath(); ctx.moveTo(0, 360);
    for (var hx = 0; hx <= w; hx += 64)
      ctx.lineTo(hx, 320 + Math.sin(hx * 0.008 + t * 0.35) * 34);
    ctx.lineTo(w, 400); ctx.lineTo(0, 400); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(30,41,59,0.75)';
    for (var b = 0; b < 9; b++) {
      var bx = ((b * 150 - t * 60) % (w + 160) + w + 160) % (w + 160) - 80;
      ctx.fillRect(bx, 268 + (b % 3) * 26, 74, 132);
      ctx.fillStyle = 'rgba(253,224,71,0.85)';
      for (var wy = 0; wy < 3; wy++) ctx.fillRect(bx + 12 + wy * 20, 292 + (b % 3) * 26, 10, 12);
      ctx.fillStyle = 'rgba(30,41,59,0.75)';
    }
    /* road with perspective + moving lane dashes */
    ctx.fillStyle = '#14532d'; ctx.fillRect(0, 392, w, h - 392);
    ctx.fillStyle = '#334155';
    ctx.beginPath(); ctx.moveTo(392, 392); ctx.lineTo(632, 392);
    ctx.lineTo(940, h); ctx.lineTo(84, h); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f8fafc';
    for (var d = 0; d < 7; d++) {
      var f = ((d / 7) + (t * 0.55) % (1 / 7) * 7 / 7) % 1;
      var yy = 398 + f * f * 172, ww = 4 + f * 15, hh = 5 + f * 30;
      ctx.fillRect(512 - ww / 2, yy, ww, hh);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(392 - f * 300, yy, 6 + f * 12, hh);
      ctx.fillRect(626 + f * 300, yy, 6 + f * 12, hh);
      ctx.fillStyle = '#f8fafc';
    }
    function car(x, y, sc, body, dark) {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath(); ctx.ellipse(x, y + 34 * sc, 74 * sc, 13 * sc, 0, 0, 7); ctx.fill();
      ctx.fillStyle = body;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x - 72 * sc, y - 26 * sc, 144 * sc, 52 * sc, 16 * sc);
      else ctx.rect(x - 72 * sc, y - 26 * sc, 144 * sc, 52 * sc);
      ctx.fill();
      ctx.fillStyle = dark;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x - 44 * sc, y - 58 * sc, 88 * sc, 38 * sc, 13 * sc);
      else ctx.rect(x - 44 * sc, y - 58 * sc, 88 * sc, 38 * sc);
      ctx.fill();
      ctx.fillStyle = '#bae6fd'; ctx.fillRect(x - 36 * sc, y - 52 * sc, 72 * sc, 24 * sc);
      ctx.fillStyle = '#111827';
      [-46, 46].forEach(function (wx) {
        ctx.beginPath(); ctx.arc(x + wx * sc, y + 26 * sc, 17 * sc, 0, 7); ctx.fill();
        ctx.fillStyle = '#e5e7eb'; ctx.beginPath(); ctx.arc(x + wx * sc, y + 26 * sc, 7 * sc, 0, 7); ctx.fill();
        ctx.fillStyle = '#111827';
      });
      ctx.fillStyle = '#fef9c3';
      ctx.fillRect(x - 64 * sc, y - 12 * sc, 20 * sc, 11 * sc);
      ctx.fillRect(x + 44 * sc, y - 12 * sc, 20 * sc, 11 * sc);
      ctx.fillStyle = '#ffffff'; ctx.font = '800 ' + Math.round(26 * sc) + 'px Arial';
      ctx.textAlign = 'center'; ctx.fillText('7', x, y + 9 * sc); ctx.textAlign = 'left';
    }
    /* rival cars ahead, player car weaving between lanes */
    var rivalX = 512 + Math.sin(t * 0.7) * 74;
    car(rivalX, 438, 0.52, '#2563eb', '#1e3a8a');
    car(512 - Math.sin(t * 0.5 + 2) * 96, 462, 0.66, '#7c3aed', '#4c1d95');
    var playerX = 512 + Math.sin(t * 1.15) * 128;
    car(playerX, 512, 1.0, '#dc2626', '#7f1d1d');
    /* coins to collect */
    ctx.fillStyle = '#facc15'; ctx.strokeStyle = '#ca8a04'; ctx.lineWidth = 3;
    for (var cn = 0; cn < 4; cn++) {
      var cf = ((cn / 4) + (t * 0.4) % 0.25) % 1;
      var coinY = 404 + cf * cf * 150, coinX = 512 + Math.sin(cn * 2.1) * (30 + cf * 150);
      ctx.beginPath(); ctx.arc(coinX, coinY, 5 + cf * 11, 0, 7); ctx.fill(); ctx.stroke();
    }
    /* HUD: title, score, lap, speed, health, minimap */
    ctx.fillStyle = 'rgba(5,8,13,0.72)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(24, 22, 356, 104, 16); else ctx.rect(24, 22, 356, 104);
    ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 40px Arial'; ctx.fillText('REST ROOM GP', 44, 68);
    ctx.font = '700 27px Arial'; ctx.fillStyle = '#7df0a8';
    var score = 12400 + Math.floor(t * 137) % 8600;
    ctx.fillText('SCORE ' + score.toLocaleString('en-US'), 44, 108);
    ctx.fillStyle = 'rgba(5,8,13,0.72)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(w - 252, 22, 228, 104, 16); else ctx.rect(w - 252, 22, 228, 104);
    ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 34px Arial'; ctx.textAlign = 'right';
    ctx.fillText('LAP 2/3 · 1st', w - 44, 66);
    ctx.fillStyle = '#7dd3fc'; ctx.font = '800 30px Arial';
    ctx.fillText((168 + Math.round(Math.sin(t * 1.15) * 22)) + ' km/h', w - 44, 108);
    ctx.textAlign = 'left';
    /* health / boost bar */
    ctx.fillStyle = 'rgba(5,8,13,0.72)'; ctx.fillRect(24, h - 52, 300, 30);
    ctx.fillStyle = '#22c55e'; ctx.fillRect(30, h - 46, 288 * (0.72 + Math.sin(t * 0.8) * 0.14), 18);
    ctx.fillStyle = '#ffffff'; ctx.font = '800 19px Arial'; ctx.fillText('BOOST', 40, h - 31);
    /* minimap */
    ctx.fillStyle = 'rgba(5,8,13,0.72)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(w - 176, h - 176, 152, 152, 16); else ctx.rect(w - 176, h - 176, 152, 152);
    ctx.fill();
    ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 7; ctx.beginPath();
    ctx.ellipse(w - 100, h - 100, 52, 58, 0.3, 0, 7); ctx.stroke();
    var ma = t * 0.55;
    ctx.fillStyle = '#ef4444'; ctx.beginPath();
    ctx.arc(w - 100 + Math.cos(ma) * 52, h - 100 + Math.sin(ma) * 58, 9, 0, 7); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.font = '800 18px Arial'; ctx.fillText('MAP', w - 162, h - 142);
  }
  drawGame(2.4);
  var gameTex = dynTex(new THREE.CanvasTexture(gameCanvas));
  gameTex.colorSpace = THREE.SRGBColorSpace;
  gameTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  (function lounge() {
    var cx = LOUNGE.cx;
    var g = new THREE.Group(); g.position.set(cx, 0, 7); g.rotation.y = Math.PI; scene.add(g);
    box(g, 8.9, 1.08, 0.06, mat(0x51606f, 0.92), 0, 0.54, -4.9).userData.wallKind = 'back';
    box(g, 8.9, 0.58, 0.06, mat(0x51606f, 0.92), 0, 3.11, -4.9).userData.wallKind = 'back';
    box(g, 4.35, 1.74, 0.06, mat(0x51606f, 0.92), 0, 1.95, -4.9).userData.wallKind = 'back';
    box(g, 8.9, 0.5, 0.07, mat(0xffffff, 0.9), 0, 0.25, -4.88);
    box(g, 7.7, 0.04, 8.7, mat(0x9db8a4, 0.98), 0, 0.04, 0); /* calm carpet */
    /* gaming rug under sofa + coffee table */
    rbox(g, 4.7, 0.035, 3.6, 0.01, mat(0x334155, 0.98), 0, 0.075, -2.0);
    rbox(g, 4.3, 0.035, 3.2, 0.01, mat(0x475569, 0.98), 0, 0.11, -2.0);
    /* ===== Big gaming TV: flat, vertical, centred on the back wall ===== */
    var ledMat = new THREE.MeshLambertMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.7 });
    box(g, 3.94, 0.07, 0.04, ledMat, 0, 3.02, -4.86).userData.topKeep = true;
    box(g, 3.94, 0.07, 0.04, ledMat, 0, 0.68, -4.86).userData.topKeep = true;
    box(g, 0.07, 2.4, 0.04, ledMat, -1.97, 1.85, -4.86).userData.topKeep = true;
    box(g, 0.07, 2.4, 0.04, ledMat, 1.97, 1.85, -4.86).userData.topKeep = true;
    var gtv = wallScreen(g, 3.6, 2.025, new THREE.MeshLambertMaterial({
      map: gameTex, emissive: 0xffffff, emissiveMap: gameTex, emissiveIntensity: 0.95 }),
      0, 1.85, -4.8, 0, true);
    gtv.screen.userData.gameScreen = true;
    /* media console under the TV, clear of the screen bottom (0.84) */
    rbox(g, 3.4, 0.46, 0.55, 0.04, mat(0x2b3442, 0.6), 0, 0.27, -4.42);
    box(g, 3.4, 0.04, 0.57, mat(OAK, 0.55), 0, 0.52, -4.42);
    [-0.85, 0.85].forEach(function (dx) {
      box(g, 1.5, 0.3, 0.03, mat(0x1f2937, 0.65), dx, 0.27, -4.13);
      box(g, 0.34, 0.035, 0.04, mat(STEEL, 0.35, 0.7), dx, 0.4, -4.11);
    });
    localCollider(cx, 1, 0, -4.42, 3.55, 0.75);
    /* soundbar centred under the TV */
    rbox(g, 1.6, 0.11, 0.15, 0.04, mat(0x14171c, 0.5), 0, 0.6, -4.34);
    sph(g, 0.016, ledMat, 0.72, 0.6, -4.26);
    /* PS5-style console standing on the media unit, right side (no logo) */
    var consoleG = new THREE.Group(); consoleG.position.set(1.32, 0.54, -4.44); g.add(consoleG);
    rbox(consoleG, 0.17, 0.6, 0.4, 0.05, mat(0x111827, 0.4), 0, 0.3, 0);
    rbox(consoleG, 0.045, 0.66, 0.46, 0.05, mat(0xf8fafc, 0.35), -0.115, 0.33, 0);
    rbox(consoleG, 0.045, 0.66, 0.46, 0.05, mat(0xf8fafc, 0.35), 0.115, 0.33, 0);
    box(consoleG, 0.02, 0.48, 0.03, ledMat, 0, 0.32, 0.21);
    cyl(consoleG, 0.16, 0.18, 0.03, mat(0x111827, 0.5), 0, 0.015, 0);
    /* controller charging dock, left side of the media unit */
    rbox(g, 0.52, 0.07, 0.3, 0.03, mat(0x14171c, 0.5), -1.32, 0.58, -4.42);
    [-1.45, -1.19].forEach(function (dx) {
      var dockCtrl = new THREE.Group(); dockCtrl.position.set(dx, 0.62, -4.42);
      dockCtrl.rotation.x = -0.5; g.add(dockCtrl);
      rbox(dockCtrl, 0.3, 0.06, 0.18, 0.03, mat(0xf8fafc, 0.4), 0, 0.03, 0);
      rbox(dockCtrl, 0.17, 0.045, 0.11, 0.02, mat(0x111827, 0.4), 0, 0.07, 0);
    });
    /* ===== Gaming sofa facing the TV, coffee table between ===== */
    sofa(g, 0, -0.95, Math.PI, 0x3f5a52, 3.4);
    localCollider(cx, 1, 0, -0.95, 3.55, 1.1);
    rbox(g, 1.55, 0.07, 0.8, 0.02, mat(OAK, 0.55), 0, 0.44, -2.55);
    box(g, 1.3, 0.38, 0.58, mat(CHARCOAL, 0.6), 0, 0.2, -2.55);
    localCollider(cx, 1, 0, -2.55, 1.7, 0.95);
    /* second controller + snacks + drink on the coffee table, spaced */
    var ctrl2 = new THREE.Group(); ctrl2.position.set(-0.45, 0.48, -2.5); ctrl2.rotation.y = 0.4; g.add(ctrl2);
    rbox(ctrl2, 0.34, 0.07, 0.2, 0.03, mat(0xf8fafc, 0.4), 0, 0.035, 0);
    rbox(ctrl2, 0.2, 0.05, 0.13, 0.02, mat(0x111827, 0.4), 0, 0.075, 0);
    sph(ctrl2, 0.028, mat(0x374151, 0.5), -0.07, 0.1, 0.02);
    sph(ctrl2, 0.028, mat(0x374151, 0.5), 0.07, 0.1, 0.02);
    cyl(g, 0.17, 0.12, 0.1, mat(0xf59e0b, 0.6), 0.28, 0.53, -2.62); /* snack bowl */
    sph(g, 0.13, mat(0xfde68a, 0.9), 0.28, 0.58, -2.62).scale.set(1, 0.45, 1);
    cyl(g, 0.045, 0.04, 0.14, mat(0xdc2626, 0.5), 0.58, 0.55, -2.42); /* drink can */
    box(g, 0.3, 0.04, 0.22, mat(0x1d4ed8, 0.7), -0.05, 0.5, -2.78).rotation.y = -0.25; /* game case */
    /* second sofa behind the gaming sofa, facing the TV (watching row) */
    sofa(g, 0, 1.15, Math.PI, 0x51606f, 3.0);
    localCollider(cx, 1, 0, 1.15, 3.2, 1.1);
    /* beanbags flanking the setup, angled toward the TV, clear spacing */
    [[-2.65, -2.1, 0x7fb069], [2.65, -2.1, 0xe0a458]].forEach(function (b) {
      var bean = sph(g, 0.52, mat(b[2], 0.95), b[0], 0.3, b[1]);
      bean.scale.set(1.15, 0.62, 1.15);
      var beanBack = sph(g, 0.36, mat(b[2], 0.95), b[0], 0.52, b[1] + 0.24);
      beanBack.scale.set(1.1, 0.65, 0.9);
      localCollider(cx, 1, b[0], b[1], 1.15, 1.15);
    });
    /* side table with drink + snacks beside the sofa */
    cyl(g, 0.3, 0.3, 0.05, mat(OAK, 0.55), 2.15, 0.58, -0.95, 20);
    cyl(g, 0.035, 0.05, 0.55, mat(CHARCOAL, 0.5, 0.5), 2.15, 0.29, -0.95);
    cyl(g, 0.2, 0.23, 0.04, mat(CHARCOAL, 0.5), 2.15, 0.02, -0.95, 20);
    cyl(g, 0.05, 0.044, 0.12, mat(0x2a7f8f, 0.5), 2.02, 0.67, -1.05);
    box(g, 0.26, 0.09, 0.18, mat(0xec4899, 0.7), 2.3, 0.65, -0.85).rotation.y = 0.3;
    localCollider(cx, 1, 2.15, -0.95, 0.7, 0.7);
    plant(g, -2.3, -0.85, 0.95); localCollider(cx, 1, -2.3, -0.85, 0.6, 0.6);
    /* kitchen counter along the east wall (local +x after rotation) */
    box(g, 0.75, 0.92, 4.4, mat(0x374151, 0.7), 4.0, 0.46, 0.7);
    box(g, 0.85, 0.06, 4.5, mat(WHITE, 0.4), 4.0, 0.95, 0.7); localCollider(cx, 1, 4.0, 0.7, 0.95, 4.6);
    cyl(g, 0.14, 0.11, 0.3, mat(STEEL, 0.3, 0.8), 4.0, 1.13, -0.5);
    box(g, 0.5, 0.34, 0.4, mat(0x14171c, 0.5), 4.0, 1.15, 1.5);
    /* mini fridge + snacks near the counter, clear of the TV wall */
    rbox(g, 0.62, 0.95, 0.58, 0.04, mat(0xe5e7eb, 0.4), 3.55, 0.48, -4.25);
    box(g, 0.5, 0.04, 0.04, mat(0x9aa3ad, 0.4, 0.6), 3.55, 0.78, -3.95);
    box(g, 0.34, 0.24, 0.1, mat(0xf59e0b, 0.7), 3.55, 1.08, -4.25).rotation.y = 0.3;
    localCollider(cx, 1, 3.55, -4.25, 0.75, 0.7);
    /* floor lamp in the far corner, clear of the screen */
    cyl(g, 0.16, 0.19, 0.04, mat(CHARCOAL, 0.5, 0.4), -3.95, 0.02, -4.25);
    cyl(g, 0.022, 0.022, 1.5, mat(CHARCOAL, 0.5, 0.4), -3.95, 0.78, -4.25);
    cyl(g, 0.17, 0.23, 0.34, new THREE.MeshLambertMaterial({ color: 0xfff3d6, emissive: 0xffdf9e, emissiveIntensity: 0.9 }), -3.95, 1.62, -4.25);
    plant(g, -3.9, 4.3, 1.0); localCollider(cx, 1, -3.9, 4.3, 0.6, 0.6);
    plant(g, 3.85, 4.3, 0.9); localCollider(cx, 1, 3.85, 4.3, 0.6, 0.6);
    mainBanner(plane(scene, 2.9, 0.74, signPlane('Rest Room', 'Done \u00b7 Idle \u00b7 Breaks', '#4d7c6f', 2.9, 0.74), cx, 2.86, 1.86, Math.PI));
    mainBanner(box(scene, 3.02, 0.86, 0.06, mat(TRIM, 0.5, 0.3), cx, 2.86, 1.9));
    cameraUnit(g, 3.95, 2.85, 4.35, Math.atan2(-3.95, -7.55), 'CAM \u00b7 Rest Room');
    roomTopSign(g, 'Rest Room', 'Done \u00b7 Idle', '#4d7c6f', -1.5, 2.55, 3.55, null);
  })();

  /* ================= Owner cabin — permission desk ================= */
  var permissionRing = null;
  (function ownerOffice() {
    var cx = OWNER_OFFICE.cx;
    var g = new THREE.Group(); g.position.set(cx, 0, 7); g.rotation.y = Math.PI; scene.add(g);
    box(g, 8.9, 1.08, 0.06, mat(0x27324a, 0.92), 0, 0.54, -4.9).userData.wallKind = 'back';
    box(g, 8.9, 0.58, 0.06, mat(0x27324a, 0.92), 0, 3.11, -4.9).userData.wallKind = 'back';
    box(g, 4.35, 1.74, 0.06, mat(0x27324a, 0.92), 0, 1.95, -4.9).userData.wallKind = 'back';
    box(g, 8.9, 0.5, 0.07, mat(0xf5b93f, 0.85), 0, 0.25, -4.88);
    /* Premium wide-plank wood flooring (generic, every mode): warm
       natural-oak planks running door -> desk so the cabin reads
       longer and more spacious, long staggered joints, dark-walnut
       border and brass pinstripe tying into the walnut desk, oak
       coffee table, navy sofa and cream rugs. One shared capped
       512px texture (4 planks per tile, repeated 5x2 = 20 wide
       planks across), layered above the base office floor and below
       both rugs with distinct polygon offsets, so nothing flickers.
       Floor only: no collider, furniture and walkway footprints
       unchanged. Spec: OWNER_CABIN.flooring. */
    (function widePlankWoodFloor() {
      var fl = OWNER_CABIN.flooring;
      var wM = fl.rect.maxX - fl.rect.minX, dM = fl.rect.maxZ - fl.rect.minZ;
      var woodTex = sharedTex('ownerWidePlankWood', fl.texturePx, fl.texturePx,
        function (ctx, w, h) {
          /* 4 wide planks per tile, long axis vertical in texture
             space (= cabin depth, door -> desk). Deterministic grain
             (no Math.random: identical every load, no shimmer). */
          var tones = ['#a9743f', '#b07d47', '#9d6a39', '#ac7842'];
          var pw = w / fl.texturePlanks;
          for (var pIdx = 0; pIdx < fl.texturePlanks; pIdx++) {
            var px = pIdx * pw;
            ctx.fillStyle = tones[pIdx]; ctx.fillRect(px, 0, pw, h);
            /* soft long grain streaks, varied per plank */
            for (var gl = 0; gl < 22; gl++) {
              var seed = pIdx * 131 + gl * 37 + 11;
              var gx = px + 6 + (seed * 29) % (pw - 12);
              ctx.strokeStyle = gl % 4 === 0
                ? 'rgba(90,55,25,0.30)' : 'rgba(122,76,38,0.20)';
              ctx.lineWidth = gl % 5 === 0 ? 2.0 : 1.1;
              ctx.beginPath(); ctx.moveTo(gx, -8);
              ctx.bezierCurveTo(gx + ((seed % 9) - 4), h * 0.33,
                gx + ((seed % 7) - 3), h * 0.66, gx + ((seed % 5) - 2), h + 8);
              ctx.stroke();
            }
            /* a few elongated knots, kept subtle */
            for (var kn = 0; kn < 2; kn++) {
              var kSeed = pIdx * 57 + kn * 89 + 23;
              var kx = px + pw * (0.3 + (kSeed % 40) / 100);
              var ky = (kSeed * 67) % h;
              ctx.strokeStyle = 'rgba(84,50,22,0.35)'; ctx.lineWidth = 1.4;
              ctx.beginPath(); ctx.ellipse(kx, ky, 4.5, 10, 0, 0, 7); ctx.stroke();
              ctx.beginPath(); ctx.ellipse(kx, ky, 2, 5, 0, 0, 7); ctx.stroke();
            }
            /* staggered end joints: each plank breaks at a different
               height, so joints never line up across the room */
            var jointY = ((pIdx * 197 + 83) % 360) + 60;
            ctx.fillStyle = 'rgba(70,42,18,0.65)';
            ctx.fillRect(px, jointY, pw, 2.5);
            ctx.fillRect(px, (jointY + h / 2) % h, pw, 2.5);
            /* plank side seam + a light edge so planks read wide */
            ctx.fillStyle = 'rgba(70,42,18,0.70)'; ctx.fillRect(px, 0, 2.5, h);
            ctx.fillStyle = 'rgba(255,226,180,0.16)';
            ctx.fillRect(px + 2.5, 0, 2, h);
          }
        });
      woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
      woodTex.repeat.set(fl.repeatX, fl.repeatZ);
      var wood = plane(g, wM, dM, new THREE.MeshLambertMaterial({
        map: woodTex, polygonOffset: true,
        polygonOffsetFactor: fl.polygonOffset,
        polygonOffsetUnits: fl.polygonOffset }),
        0, fl.y, 0, 0, -Math.PI / 2);
      wood.userData.topKeep = true; wood.receiveShadow = false;
      /* dark-walnut border + brass pinstripe: non-overlapping strip
         segments (corners never double-drawn), own offsets */
      function border(inset, width, material, y) {
        var hx = wM / 2 - inset, hz = dM / 2 - inset;
        [[2 * hx, width, 0, -hz + width / 2], [2 * hx, width, 0, hz - width / 2],
         [width, 2 * hz - 2 * width, -hx + width / 2, 0],
         [width, 2 * hz - 2 * width, hx - width / 2, 0]].forEach(function (s) {
          var strip = plane(g, s[0], s[1], material, s[2], y, s[3], 0, -Math.PI / 2);
          strip.userData.topKeep = true; strip.receiveShadow = false;
        });
      }
      border(fl.borderInsetM, fl.borderWidthM,
        offsetMat(0x4a2f1b, fl.borderPolygonOffset), fl.y + 0.004);
      border(fl.pinstripeInsetM, fl.pinstripeWidthM,
        offsetMat(0xb8860b, fl.pinstripePolygonOffset), fl.y + 0.006);
    })();
    rbox(g, 6.0, 0.05, 4.8, 0.01, mat(0x27324a, 0.98), 0, 0.045, -1.7);
    rbox(g, 5.5, 0.05, 4.3, 0.01, mat(0xe8e2d4, 0.98), 0, 0.095, -1.7);
    /* Full-wall rare masterpieces behind the director chair: real
       public-domain images (Hokusai Great Wave, Leonardo Mona Lisa,
       Friedrich Wanderer centre, Van Gogh Starry Night) plus an
       original cubist-style Ascent (not a Picasso copy; Picasso is
       still copyrighted) in one local capped atlas,
       covering the solid bay between operable windows from just
       below the ceiling (complete frame/light visible, never cut)
       down exactly to the window sill/bottom edge. Sources
       and licences: docs/ARTWORK.md. Walnut frames, slim cream mats,
       brass trim and integrated picture-light strips; topKeep so
       visible in top/walk/CCTV. Spec: OWNER_CABIN.wallPaintings. */
    (function directorWallPaintings() {
      var wp = OWNER_CABIN.wallPaintings;
      /* Dark premium placeholder only until the local atlas loads;
         one shared texture upload, capped 682x384, no per-frame work. */
      var artTex = sharedTex('ownerDirectorPaintingsPlaceholder', 64, 36,
        function (ctx, w, h) {
          var g = ctx.createLinearGradient(0, 0, 0, h);
          g.addColorStop(0, '#31556b'); g.addColorStop(1, '#16283d');
          ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
        });
      var frameM = mat(0x3d2f21, 0.5), brassM = mat(0xb8860b, 0.4, 0.65),
        matM = mat(0xf1e8d2, 0.92);
      var artM = new THREE.MeshLambertMaterial({ map: artTex,
        emissive: 0xffffff, emissiveMap: artTex, emissiveIntensity: 0.34,
        side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2,
        polygonOffsetUnits: -2 });
      if (!sharedTexCache.ownerDirectorMasterpieces) {
        sharedTexCache.ownerDirectorMasterpieces = new THREE.TextureLoader().load(
          DIRECTOR_MASTERPIECES_DATA_URI,
          function (tex) {
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.generateMipmaps = true;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.magFilter = THREE.LinearFilter;
            tex.anisotropy = Math.min(RENDER_STABILITY.maxAnisotropy,
              renderer.capabilities.getMaxAnisotropy());
            artM.map = tex; artM.emissiveMap = tex; artM.needsUpdate = true;
          });
      } else {
        artM.map = sharedTexCache.ownerDirectorMasterpieces;
        artM.emissiveMap = sharedTexCache.ownerDirectorMasterpieces;
      }
      wp.panels.forEach(function (panel) {
        var localX = cx - panel.x; /* group is rotated PI: local x mirrors */
        var frame = rbox(g, panel.w, panel.h, wp.frameDepthM, 0.025,
          frameM, localX, panel.y, -4.80);
        frame.userData.topKeep = true;
        var innerW = panel.w - 0.10, innerH = panel.h - 0.10;
        var mount = plane(g, innerW + 0.04, innerH + 0.04, matM,
          localX, panel.y, -4.762);
        mount.userData.topKeep = true;
        /* canvas plane with this panel's crop of the shared atlas */
        var geo = new THREE.PlaneGeometry(innerW, innerH);
        var uv = geo.attributes.uv;
        for (var vi = 0; vi < uv.count; vi++)
          uv.setX(vi, panel.u[0] + (panel.u[1] - panel.u[0]) * uv.getX(vi));
        var canvas = new THREE.Mesh(geo, artM);
        canvas.position.set(localX, panel.y, -4.755);
        canvas.userData.topKeep = true; canvas.userData.wallPainting = panel.name;
        frame.userData.wallPainting = panel.name; g.add(canvas);
        /* slim brass inner trim, proud of the canvas by 3mm only */
        [[innerW + 0.04, 0.025, 0, innerH / 2 + 0.012],
         [innerW + 0.04, 0.025, 0, -innerH / 2 - 0.012],
         [0.025, innerH + 0.04, -innerW / 2 - 0.012, 0],
         [0.025, innerH + 0.04, innerW / 2 + 0.012, 0]].forEach(function (t) {
          var trim = box(g, t[0], t[1], 0.018, brassM,
            localX + t[2], panel.y + t[3], -4.752);
          trim.userData.topKeep = true;
        });
        /* integrated brass picture-light strip on the top frame edge,
           below the ceiling and clear of the window headers */
        var lightY = panel.y + panel.h / 2 + wp.pictureLight.offsetY;
        [-0.28, 0.28].forEach(function (fx) {
          var arm = cyl(g, 0.012, 0.012, 0.16, brassM,
            localX + fx * panel.w, lightY, -4.75);
          arm.rotation.x = Math.PI / 2; arm.userData.topKeep = true;
        });
        var bar = cyl(g, wp.pictureLight.radiusM, wp.pictureLight.radiusM,
          panel.w * 0.62, brassM,
          localX, lightY, -4.67);
        bar.rotation.z = Math.PI / 2; bar.userData.topKeep = true;
        var glow = box(g, panel.w * 0.56, 0.018, 0.018,
          new THREE.MeshLambertMaterial({ color: 0xfff2cc,
            emissive: 0xffe9a8, emissiveIntensity: 1.35 }),
          localX, lightY - 0.032, -4.67);
        glow.userData.topKeep = true;
      });
    })();
    /* slim permissions plaque below the paintings */
    var boardTex = canvasTex(1024, 176, function (ctx, w, h) {
      ctx.fillStyle = '#10151d'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#b8860b'; ctx.fillRect(0, 0, w, 14);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
      ctx.font = '800 48px Arial';
      ctx.fillText(OWNER.name + ' \u2014 ' + OWNER.title, w / 2, 78);
      ctx.fillStyle = '#c9d5e5'; ctx.font = '600 34px Arial';
      ctx.fillText('Permissions \u00b7 Approvals at this desk', w / 2, 132);
      ctx.textAlign = 'left';
    });
    wallScreen(g, 2.9, 0.5, texMat(boardTex, true), 0, 0.62, -4.8, 0, false);
    /* owner cabin: best windows, wider, flanking the paintings */
    /* big manager desk */
    rbox(g, 3.7, 0.09, 1.25, 0.03, mat(0x5b4632, 0.5), 0, 0.76, -2.7);
    box(g, 3.3, 0.68, 0.08, mat(0x3d2f21, 0.6), 0, 0.38, -2.18);
    [-1.65, 1.65].forEach(function (lx) { box(g, 0.55, 0.72, 1.05, mat(0x4a3826, 0.6), lx, 0.37, -2.7); });
    localCollider(cx, 1, 0, -2.7, 3.85, 1.4);
    /* standard setup: main monitor centred on the owner, laptop + second monitor
       angled inward, keyboard centred, mouse on pad at the right hand */
    laptop(g, -1.12, 0.815, -2.92, Math.PI - 0.35, '#b8860b', OWNER_OFFICE_LABEL, false, 'owner');
    monitor(g, 0, 0.81, -2.62, Math.PI, '#b8860b', 'Permissions');
    monitor(g, 1.1, 0.81, -2.72, Math.PI + 0.38, '#b8860b', 'Credits');
    keyboard(g, 0, 0.81, -3.08, 0);
    rbox(g, 0.3, 0.015, 0.36, 0.01, mat(0x2b3242, 0.8), 0.6, 0.818, -3.08);
    rbox(g, 0.11, 0.045, 0.17, 0.02, mat(0x23272e, 0.55), 0.6, 0.85, -3.08);
    pcTower(g, -2.22, -2.7, 0, 0xf5b93f); /* floor, beside the desk */
    /* name plate + permission tray */
    var plateTex = canvasTex(420, 130, function (ctx, w, h) {
      ctx.fillStyle = '#141a24'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#f5b93f'; ctx.lineWidth = 6; ctx.strokeRect(6, 6, w - 12, h - 12);
      ctx.fillStyle = '#ffffff'; ctx.font = '800 40px Arial'; ctx.textAlign = 'center';
      ctx.fillText(OWNER.name + ' \u2014 ' + OWNER.title, w / 2, 84); ctx.textAlign = 'left';
    });
    var plate = plane(g, 0.95, 0.29, texMat(plateTex, true), 0, 0.98, -2.16, Math.PI);
    plate.rotation.x = -0.18;
    rbox(g, 0.62, 0.05, 0.45, 0.01, mat(0x374151, 0.6), 1.58, 0.84, -3.02);
    box(g, 0.5, 0.03, 0.36, mat(WHITE, 0.9), 1.58, 0.88, -3.02).rotation.y = 0.12;
    cyl(g, 0.055, 0.048, 0.12, mat(0xf5b93f, 0.5), -1.68, 0.87, -3.05);
    /* Owner seated at the desk, centred on the chair */
    buildAgent({ id:'owner', agentName:OWNER.name, project:OWNER.name + ' \u00b7 ' + OWNER.title, sub:OWNER.title, accent:'#f5b93f', accentHex:0xf5b93f,
      state:'working', bubble:'Owner office', task:'', startMin:0, last:'', side:1, cx:cx,
      greeting:'Hello! I\u2019m ' + OWNER.name + ', ' + OWNER.title + '. Approvals and final decisions happen here.',
      shirt:0x1f2a44, skin:0xc98d64, hair:0x1c1917, hairStyle:'cap', headphones:false }, g, 0, -3.95);
    localCollider(cx, 1, 0, -3.95, 0.8, 0.8);
    /* Assistant: small desk just inside the cabin entrance, shifted
       0.35m toward the north wall to fill the gap (seat, monitor,
       laptop, keyboard, mouse, tower all move with it) */
    desk(g, 3.05, 3.9, 0, 2.6); localCollider(cx, 1, 3.05, 3.9, 2.7, 1.0);
    /* main monitor centred on the assistant, laptop angled inward, keyboard centred,
       mouse on pad at the right hand, PC tower under the desk */
    monitor(g, 3.05, 0.77, 4.15, Math.PI, '#b8860b', 'Agents');
    laptop(g, 4.02, 0.775, 3.97, Math.PI + 0.35, '#f5b93f', ASSISTANT.name, false, 'assistant');
    keyboard(g, 3.05, 0.77, 3.69, 0);
    rbox(g, 0.3, 0.015, 0.36, 0.01, mat(0x2b3242, 0.8), 2.47, 0.778, 3.69);
    rbox(g, 0.11, 0.045, 0.17, 0.02, mat(0x23272e, 0.55), 2.47, 0.81, 3.69);
    pcTower(g, 2.1, 4.07, 0, 0xf5b93f);
    cyl(g, 0.05, 0.044, 0.11, mat(0xf5b93f, 0.5), 2.28, 0.83, 3.65);
    box(g, 0.36, 0.015, 0.5, mat(WHITE, 0.9), 2.32, 0.78, 4.13).rotation.y = -0.15;
    buildAgent({ id:'assistant', agentName:ASSISTANT.name, project:ASSISTANT.name + ' \u00b7 Assistant', sub:'Assistant', accent:'#f5b93f', accentHex:0xf5b93f,
      state:'working', bubble:'Assistant', task:'', startMin:0, last:'', side:1, cx:cx,
      greeting:'Hello! I\u2019m ' + ASSISTANT.name + ', coordinating ' + AGENTS.length + ' agents in this office.',
      shirt:0x374151, skin:0xe0ac84, hair:0x292524, hairStyle:'bun', headphones:true }, g, 3.05, 3.07);
    localCollider(cx, 1, 3.05, 3.07, 0.75, 0.75);
    /* guest chairs spaced wider for a spacious desk zone; the
       permission spot between them stays completely clear */
    officeChair(g, -1.6, -1.3, Math.PI + 0.18, 0x4b5563); localCollider(cx, 1, -1.6, -1.3, 0.7, 0.7);
    officeChair(g, 1.6, -1.3, Math.PI - 0.18, 0x4b5563); localCollider(cx, 1, 1.6, -1.3, 0.7, 0.7);
    /* bookshelf shifted a little toward the south window
       (world centre 21.7,10.32) to free lounge-side space */
    shelf(g, -4.2, -3.32, Math.PI / 2, 0xb8860b); localCollider(cx, 1, -4.2, -3.32, 0.48, 1.58);
    /* ===== Spacious lounge zone (west/centre) =====
       Sofa on the west wall facing the east big screen, coffee table
       in front of it, massage chair facing the screen, side table,
       floor lamp, pendants and wall art. Footprints are the audited
       OWNER_CABIN/FURNITURE_RECTS plan: the centre walkway
       (door -> permission desk) and assistant desk stay clear, and
       nothing overlaps sofa/coffee/massage/console/door swing. */
    rbox(g, 6.3, 0.025, 2.0, 0.01, mat(0x334155, 0.98), 0, 0.032, 1.85);
    rbox(g, 5.9, 0.02, 1.7, 0.01, mat(0xe8e2d4, 0.98), 0, 0.052, 1.85);
    sofa(g, 3.95, 1.5, -Math.PI / 2, 0x27324a, 2.3); localCollider(cx, 1, 3.95, 1.5, 1.1, 2.5);
    /* coffee table: long axis along the sofa, tray + books + cup */
    (function coffeeTable() {
      var ct = new THREE.Group(); ct.position.set(2.5, 0, 1.5); g.add(ct);
      rbox(ct, 0.85, 0.06, 1.5, 0.02, mat(OAK, 0.5), 0, 0.44, 0);
      rbox(ct, 0.7, 0.04, 1.3, 0.01, mat(OAK_DARK, 0.6), 0, 0.16, 0);
      [[-0.34, -0.64], [0.34, -0.64], [-0.34, 0.64], [0.34, 0.64]].forEach(function (leg) {
        box(ct, 0.06, 0.42, 0.06, mat(CHARCOAL, 0.5, 0.5), leg[0], 0.21, leg[1]);
      });
      rbox(ct, 0.5, 0.03, 0.7, 0.01, mat(0x2b3442, 0.6), 0, 0.485, -0.3); /* tray */
      cyl(ct, 0.055, 0.045, 0.1, mat(0xf5b93f, 0.5), -0.12, 0.55, -0.42);
      cyl(ct, 0.07, 0.05, 0.16, mat(0x9fc8e0, 0.4), 0.13, 0.58, -0.18); /* carafe */
      box(ct, 0.34, 0.045, 0.46, mat(0xb91c1c, 0.8), 0, 0.495, 0.38).rotation.y = 0.14;
      box(ct, 0.3, 0.04, 0.42, mat(0x1d4ed8, 0.8), 0.02, 0.54, 0.4).rotation.y = -0.08;
      box(ct, 0.4, 0.03, 0.55, mat(WHITE, 0.9), 0, 0.2, 0.25).rotation.y = 0.1;
      localCollider(cx, 1, 2.5, 1.5, 0.85, 1.5);
    })();
    /* massage chair facing the big screen (local -x = world +x/east):
       reclined back, headrest, armrests, leg rest, side controls */
    (function massageChair() {
      var mc = new THREE.Group(); mc.position.set(-2.2, 0, 1.5);
      mc.rotation.y = -Math.PI / 2; g.add(mc); /* faces +z of group */
      var leather = mat(0x3b2f2f, 0.75), trimM = mat(0xb8860b, 0.45, 0.5);
      rbox(mc, 0.8, 0.22, 1.05, 0.06, mat(0x23272e, 0.6), 0, 0.14, 0.05); /* base */
      rbox(mc, 0.72, 0.18, 0.62, 0.07, leather, 0, 0.42, 0.12); /* seat */
      var back = rbox(mc, 0.72, 1.05, 0.2, 0.08, leather, 0, 0.92, -0.32);
      back.rotation.x = 0.32; /* reclined */
      var head = rbox(mc, 0.44, 0.3, 0.16, 0.07, leather, 0, 1.42, -0.48);
      head.rotation.x = 0.32;
      rbox(mc, 0.5, 0.1, 0.06, 0.03, trimM, 0, 1.08, -0.2).rotation.x = 0.32;
      [-0.44, 0.44].forEach(function (ax) {
        rbox(mc, 0.16, 0.34, 0.85, 0.06, leather, ax, 0.52, 0.02); /* arms */
        rbox(mc, 0.18, 0.06, 0.5, 0.03, trimM, ax, 0.72, 0.08);
      });
      var leg = rbox(mc, 0.62, 0.16, 0.55, 0.06, leather, 0, 0.3, 0.62);
      leg.rotation.x = -0.22; /* raised leg rest */
      rbox(mc, 0.2, 0.04, 0.3, 0.01, mat(0x14171c, 0.5), 0.44, 0.78, 0.28);
      sph(mc, 0.028, new THREE.MeshLambertMaterial({ color: 0x2ee06f,
        emissive: 0x2ee06f, emissiveIntensity: 1.2 }), 0.44, 0.81, 0.22);
      localCollider(cx, 1, -2.2, 1.5, 1.5, 0.95);
    })();
    /* round side table beside the massage chair + book and cup */
    cyl(g, 0.28, 0.28, 0.05, mat(OAK, 0.5), -2.2, 0.56, 2.65);
    cyl(g, 0.035, 0.035, 0.54, mat(CHARCOAL, 0.5, 0.5), -2.2, 0.28, 2.65);
    cyl(g, 0.2, 0.23, 0.04, mat(CHARCOAL, 0.5, 0.5), -2.2, 0.03, 2.65);
    box(g, 0.3, 0.04, 0.4, mat(0x15803d, 0.8), -2.28, 0.61, 2.6).rotation.y = 0.2;
    cyl(g, 0.05, 0.042, 0.1, mat(WHITE, 0.5), -2.05, 0.64, 2.78);
    localCollider(cx, 1, -2.2, 2.65, 0.55, 0.55);
    /* floor lamp at the sofa's north end, clear of assistant seat */
    cyl(g, 0.19, 0.22, 0.04, mat(CHARCOAL, 0.5, 0.5), 2.35, 0.03, 2.95);
    cyl(g, 0.025, 0.025, 1.5, mat(STEEL, 0.4, 0.6), 2.35, 0.79, 2.95);
    cyl(g, 0.16, 0.24, 0.34, mat(0xf5e6c8, 0.85), 2.35, 1.68, 2.95);
    sph(g, 0.07, new THREE.MeshLambertMaterial({ color: 0xfff2cc,
      emissive: 0xffe9a8, emissiveIntensity: 1.5 }), 2.35, 1.6, 2.95);
    localCollider(cx, 1, 2.35, 2.95, 0.42, 0.42);
    /* sofa side table at the sofa's south end (world centre
       13.38,7.02; audited ownerSofaSideTable rect): book + cup,
       clear of sofa, coffee counter, walkway and window swing */
    (function sofaSideTable() {
      var st = new THREE.Group(); st.position.set(4.12, 0, -0.02); g.add(st);
      rbox(st, 0.56, 0.05, 0.38, 0.015, mat(OAK, 0.5), 0, 0.56, 0);
      rbox(st, 0.48, 0.04, 0.3, 0.01, mat(OAK_DARK, 0.6), 0, 0.16, 0);
      [[-0.23, -0.14], [0.23, -0.14], [-0.23, 0.14], [0.23, 0.14]]
        .forEach(function (leg) {
          box(st, 0.05, 0.54, 0.05, mat(CHARCOAL, 0.5, 0.5), leg[0], 0.27, leg[1]);
        });
      box(st, 0.3, 0.04, 0.22, mat(0x1d4ed8, 0.8), 0.05, 0.61, 0).rotation.y = 0.12;
      cyl(st, 0.045, 0.038, 0.09, mat(WHITE, 0.45), -0.16, 0.63, 0.08);
      localCollider(cx, 1, 4.12, -0.02, 0.6, 0.42);
    })();
    /* beverage counter + coffee machine beside the sofa side table
       on the west wall (world centre 13.38,8.02; audited
       ownerCoffeeCounter rect). Local -x is the east/front face.
       Everything sits within the counter footprint: clear of sofa,
       side table, walkway, door swing/entry, CCTV corner and the
       outward south-window swing. Static geometry only, no new
       textures/canvases, so no added flicker/crash load. */
    (function coffeeMachineCounter() {
      var cc = new THREE.Group(); cc.position.set(4.12, 0, -1.02); g.add(cc);
      var cabM = mat(0x2b3442, 0.65), steelM = mat(STEEL, 0.35, 0.7),
        darkM = mat(0x14171c, 0.5), goldM = mat(0xb8860b, 0.45, 0.6);
      /* cabinet with plinth, stone top, two doors + drawer line */
      box(cc, 0.56, 0.1, 1.4, darkM, 0.02, 0.05, 0);
      rbox(cc, 0.62, 0.8, 1.5, 0.03, cabM, 0, 0.5, 0);
      rbox(cc, 0.68, 0.05, 1.56, 0.015, mat(0xe8e2d4, 0.45), -0.01, 0.925, 0);
      [-0.38, 0.38].forEach(function (dz) {
        box(cc, 0.03, 0.58, 0.64, mat(0x354153, 0.6), -0.32, 0.42, dz);
        cyl(cc, 0.014, 0.014, 0.3, goldM, -0.35, 0.66, dz).rotation.x = Math.PI / 2;
      });
      box(cc, 0.03, 0.14, 1.4, mat(0x354153, 0.6), -0.32, 0.8, 0);
      cyl(cc, 0.014, 0.014, 0.5, goldM, -0.35, 0.8, 0).rotation.x = Math.PI / 2;
      /* espresso machine (north end of the counter, front facing east) */
      var cm = new THREE.Group(); cm.position.set(0.06, 0.95, 0.38); cc.add(cm);
      rbox(cm, 0.42, 0.46, 0.56, 0.04, steelM, 0, 0.25, 0); /* body */
      rbox(cm, 0.44, 0.05, 0.58, 0.015, darkM, 0, 0.505, 0); /* cup warmer */
      rbox(cm, 0.1, 0.3, 0.48, 0.02, darkM, 0.18, 0.28, 0); /* water tank */
      box(cm, 0.06, 0.1, 0.5, darkM, -0.22, 0.4, 0); /* front panel */
      [-0.16, -0.05, 0.06].forEach(function (bz) {
        sph(cm, 0.02, goldM, -0.26, 0.43, bz); /* brew buttons */
      });
      sph(cm, 0.02, new THREE.MeshLambertMaterial({ color: 0x2ee06f,
        emissive: 0x2ee06f, emissiveIntensity: 1.2 }), -0.26, 0.43, 0.17);
      rbox(cm, 0.14, 0.09, 0.2, 0.02, darkM, -0.2, 0.27, 0); /* brew head */
      cyl(cm, 0.045, 0.045, 0.05, steelM, -0.22, 0.2, 0); /* portafilter basket */
      cyl(cm, 0.016, 0.016, 0.24, darkM, -0.22, 0.2, 0.16).rotation.x = Math.PI / 2;
      cyl(cm, 0.012, 0.012, 0.07, steelM, -0.24, 0.14, -0.04); /* spouts */
      cyl(cm, 0.012, 0.012, 0.07, steelM, -0.24, 0.14, 0.04);
      rbox(cm, 0.3, 0.03, 0.46, 0.01, darkM, -0.14, 0.015, 0); /* drip tray */
      for (var gi = -2; gi <= 2; gi++)
        box(cm, 0.24, 0.012, 0.03, steelM, -0.14, 0.036, gi * 0.08);
      cyl(cm, 0.05, 0.04, 0.09, mat(WHITE, 0.45), -0.24, 0.085, 0); /* cup under spouts */
      cyl(cm, 0.042, 0.042, 0.012, mat(0x4a2c14, 0.6), -0.24, 0.125, 0);
      var wand = cyl(cm, 0.011, 0.011, 0.3, steelM, -0.18, 0.16, -0.3);
      wand.rotation.z = 0.5; wand.rotation.x = 0.25; /* steam wand */
      cyl(cm, 0.035, 0.03, 0.1, steelM, -0.24, 0.08, -0.34); /* milk jug */
      /* cups + saucers, beans and sugar jars (south end of counter) */
      [[-0.12, -0.28], [-0.12, -0.52], [0.12, -0.4]].forEach(function (cp) {
        cyl(cc, 0.075, 0.075, 0.014, mat(WHITE, 0.45), cp[0], 0.958, cp[1]);
        cyl(cc, 0.052, 0.042, 0.09, mat(WHITE, 0.45), cp[0], 1.01, cp[1]);
      });
      cyl(cc, 0.052, 0.042, 0.09, mat(0xf5b93f, 0.5), -0.12, 1.1, -0.28); /* stacked cup */
      cyl(cc, 0.07, 0.07, 0.2, mat(0x6b4423, 0.55), 0.16, 1.05, -0.62); /* beans jar */
      cyl(cc, 0.075, 0.075, 0.03, goldM, 0.16, 1.165, -0.62);
      cyl(cc, 0.055, 0.055, 0.14, mat(WHITE, 0.5), 0.16, 1.02, -0.18); /* sugar jar */
      cyl(cc, 0.06, 0.06, 0.025, goldM, 0.16, 1.1, -0.18);
      localCollider(cx, 1, 4.12, -1.02, 0.66, 1.5);
    })();
    /* wall art above the sofa (west wall) + pendant lights over the
       coffee table and massage chair: premium, no floor footprint */
    box(g, 0.06, 1.15, 1.9, mat(TRIM, 0.5, 0.3), 4.42, 2.25, 1.5);
    plane(g, 1.74, 0.99, mat(0x27324a, 0.9), 4.38, 2.25, 1.5, -Math.PI / 2);
    plane(g, 0.7, 0.7, mat(0xf5b93f, 0.85), 4.37, 2.25, 1.15, -Math.PI / 2);
    plane(g, 0.45, 0.45, mat(0x9fc8e0, 0.85), 4.37, 2.18, 1.95, -Math.PI / 2);
    [2.5, -2.2].forEach(function (px) {
      cyl(g, 0.015, 0.015, 0.42, mat(CHARCOAL, 0.5, 0.5), px, 3.14, 1.5);
      cyl(g, 0.09, 0.24, 0.26, mat(0xb8860b, 0.45, 0.6), px, 2.82, 1.5);
      sph(g, 0.06, new THREE.MeshLambertMaterial({ color: 0xfff2cc,
        emissive: 0xffe9a8, emissiveIntensity: 1.6 }), px, 2.72, 1.5);
    });
    plant(g, 3.9, -4.45, 1.15); localCollider(cx, 1, 3.9, -4.45, 0.6, 0.6); /* swapped to vacated corner */
    /* assistant-desk flower pot at the owner's left-hand corner
       (east side; mirrored from the wrong side), standard
       corner offset from both walls: world (21.4, 11.45) */
    plant(g, -3.9, -4.45, 0.9); localCollider(cx, 1, -3.9, -4.45, 0.55, 0.55);
    plant(g, -2.7, 4.3, 0.8); localCollider(cx, 1, -2.7, 4.3, 0.5, 0.5);
    mainBanner(plane(scene, 2.9, 0.74, signPlane(OWNER_OFFICE_LABEL, OWNER.title + ' \u00b7 Permissions', '#8a6508', 2.9, 0.74), cx, 2.86, 1.86, Math.PI));
    mainBanner(box(scene, 3.02, 0.86, 0.06, mat(TRIM, 0.5, 0.3), cx, 2.86, 1.9));
    /* BIG SCREEN: live camera grid of every room + Credits board.
       One panel, mounted FLAT and vertical on the west wall, level and
       centred, clear of the media console below and the shelf beside it. */
    var bigTv = wallScreen(g, 4.8, 2.7, new THREE.MeshLambertMaterial({
      map: bigScreenTex, emissive: 0xffffff, emissiveMap: bigScreenTex, emissiveIntensity: 0.95 }),
      -4.4, 1.98, 0.9, Math.PI / 2, true);
    bigTv.screen.userData.cameraGrid = true;
    clickTargets.push(bigTv.screen);
    /* media console under the TV, clear of the screen bottom (0.63) */
    var tvConsole = rbox(g, 0.5, 0.42, 4.4, 0.04, mat(0x2b3442, 0.6), -4.14, 0.24, 0.9);
    tvConsole.userData.topKeep = true;
    box(g, 0.52, 0.04, 4.4, mat(OAK, 0.55), -4.14, 0.47, 0.9).userData.topKeep = true;
    rbox(g, 0.14, 0.1, 1.7, 0.04, mat(0x14171c, 0.5), -4.14, 0.55, 0.9).userData.topKeep = true; /* soundbar */
    localCollider(cx, 1, -4.14, 0.9, 0.7, 4.55);
    cameraUnit(g, 3.95, 2.85, 4.35, Math.atan2(-3.95, -7.55), 'CAM \u00b7 ' + OWNER_OFFICE_LABEL);
    roomTopSign(g, OWNER_OFFICE_LABEL, OWNER.title, '#f5b93f', 0.6, 2.55, 3.9, null);
    /* gold ring marking where an agent waits for permission (world 17.5, 8.0) */
    permissionRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.56, 36),
      new THREE.MeshBasicMaterial({ color: 0xf5b93f, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
    permissionRing.rotation.x = -Math.PI / 2;
    permissionRing.position.set(cx, 0.14, 8.0);
    permissionRing.renderOrder = 5;
    scene.add(permissionRing);
    var deskSign = topSprite('Permission desk', null, '#f5b93f', 5.6, 1.04, true);
    deskSign.position.set(cx + 0.7, 2.85, 8.8);
    scene.add(deskSign);
  })();

  /* ================= Lobby ================= */
  (function lobby() {
    var g = new THREE.Group(); scene.add(g);
    /* west wall sign */
    var signTex = canvasTex(1100, 520, function (ctx, w, h) {
      ctx.fillStyle = '#141a24'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
      ctx.font = '800 118px Arial'; ctx.fillText((CFG.company || 'AGENT OFFICE').toUpperCase().slice(0, 18), w / 2, 215);
      ctx.fillStyle = '#2ee06f'; ctx.beginPath(); ctx.arc(w / 2 - 215, 322, 15, 0, 7); ctx.fill();
      ctx.fillStyle = '#c9d5e5'; ctx.font = '700 54px Arial';
      ctx.fillText(CFG.statusLine, w / 2 + 28, 342);
      ctx.fillStyle = '#7e8da3'; ctx.font = '500 38px Arial';
      ctx.fillText(DATA_LABEL, w / 2, 432);
      ctx.textAlign = 'left';
    });
    box(g, 0.09, 1.45, 2.95, mat(TRIM, 0.5, 0.3), -21.86, 2.05, 2.6);
    mainBanner(plane(g, 2.8, 1.32, texMat(signTex, true), -21.8, 2.05, 2.6, Math.PI / 2));
    /* reception desk (north side, facing south-east) */
    var rd = new THREE.Group(); rd.position.set(-19.75, 0, 2.6); /* shifted back from entrance for entry room */ rd.rotation.y = Math.PI / 2; g.add(rd);
    rbox(rd, 2.6, 1.08, 0.95, 0.06, mat(0x2b3242, 0.7), 0, 0.54, 0);
    rbox(rd, 2.8, 0.08, 1.1, 0.03, mat(OAK, 0.5), 0, 1.12, 0);
    box(rd, 2.2, 0.5, 0.05, mat(0xf5b93f, 0.6), 0, 0.62, 0.5);
    monitor(rd, -0.65, 1.16, 0.08, Math.PI, '#f5b93f', 'Reception');
    monitor(rd, 0.65, 1.16, 0.08, Math.PI, '#f5b93f', 'Reception');
    keyboard(rd, -0.65, 1.16, -0.3, 0);
    keyboard(rd, 0.65, 1.16, -0.3, 0);
    rbox(rd, 0.11, 0.045, 0.17, 0.02, mat(0x23272e, 0.55), -0.05, 1.19, -0.3);
    rbox(rd, 0.11, 0.045, 0.17, 0.02, mat(0x23272e, 0.55), 1.15, 1.19, -0.3);
    plant(rd, 0, 0.28, 0.36, 1.16);
    addCollider(-19.75, 2.6, 1.25, 2.9);
    officeChair(g, -20.75, 3.5, Math.PI / 2, 0x374151); addCollider(-20.75, 3.5, 0.7, 0.7);
    /* Receptionist: elegant, professional, master at greetings.
       Seated behind the desk facing the entrance/lobby (east). */
    (function receptionist() {
      var rg = new THREE.Group();
      rg.position.set(RECEPTIONIST.x, 0, RECEPTIONIST.z);
      rg.rotation.y = Math.PI / 2; /* face +x, toward entrance */
      g.add(rg);
      buildAgent({ id: 'reception', project: RECEPTIONIST_CFG.name + ' \u00b7 Reception',
        sub: 'Reception', accent: '#c2185b', accentHex: 0xc2185b,
        state: 'working', bubble: 'Reception', task: 'Greeting guests', startMin: 0,
        last: '', side: -1, cx: RECEPTIONIST.x,
        parentTransform: { x: RECEPTIONIST.x, z: RECEPTIONIST.z, yaw: Math.PI / 2 },
        greeting: 'Welcome to ' + CFG.company + '! I\u2019m ' + RECEPTIONIST_CFG.name +
          ' at reception. How may I help you?',
        shirt: 0x27324a, skin: 0xe8b48f, hair: 0x3a2418, hairStyle: 'bun',
        headphones: false }, rg, 0, 0);
      var an = animatedAgents[animatedAgents.length - 1];
      /* elegant styling: blazer lapels, gold necklace, earrings,
         styled long hair panel, tasteful skirt silhouette */
      var lapelM = mat(0x1b2436, 0.6);
      [-1, 1].forEach(function (sgn) {
        var lap = box(an.body, 0.09, 0.3, 0.03, lapelM, sgn * 0.09, 1.02, 0.17);
        lap.rotation.z = sgn * 0.35;
        sph(an.head, 0.022, mat(0xf5b93f, 0.3, 0.7), sgn * 0.2, 0.02, 0.02);
      });
      var neck = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.014, 8, 24),
        mat(0xf5b93f, 0.3, 0.7));
      neck.position.set(0, 1.16, 0.05); neck.rotation.x = 1.15; an.body.add(neck);
      box(an.head, 0.3, 0.52, 0.08, mat(0x3a2418, 0.85), 0, -0.12, -0.17); /* long styled hair */
      var skirt = cyl(an.body, 0.24, 0.34, 0.42, mat(0x27324a, 0.7), 0, 0.42, 0.02);
      skirt.scale.z = 0.85;
      /* desk phone she answers between greetings */
      rbox(g, 0.34, 0.07, 0.26, 0.02, mat(0x1c2129, 0.5), -19.5, 1.2, 3.4);
      box(g, 0.3, 0.05, 0.07, mat(0x2b3242, 0.5), -19.5, 1.26, 3.29);
      addCollider(RECEPTIONIST.x, RECEPTIONIST.z, 0.8, 0.8);
    })();
    /* north waiting corner: sofa + coffee table shifted LEFT (west)
       so the canteen door on the right side of its wall stays clear */
    sofa(g, -19.7, -2.85, 0, 0x44546a, 2.6); addCollider(-19.7, -2.85, 2.8, 1.1);
    rbox(g, 1.4, 0.07, 0.75, 0.02, mat(OAK, 0.55), -19.7, 0.44, -1.8);
    box(g, 1.15, 0.4, 0.5, mat(CHARCOAL, 0.6), -19.7, 0.2, -1.8); addCollider(-19.7, -1.8, 1.5, 0.85);
    plant(g, -21.55, -3.5, 1.0); addCollider(-21.55, -3.5, 0.6, 0.6);
    plant(g, -21.55, 3.55, 0.9); addCollider(-21.55, 3.55, 0.5, 0.5); /* moved to west wall, clear of shifted desk */
    /* south waiting sofa outside the research room: shifted east and
       narrowed (x[-16.8,-14.2]) so it never covers the research door
       gap x[-18.85,-17.15], its swing or the entry path */
    sofa(g, -15.5, 3.35, Math.PI, 0x44546a, 2.4); addCollider(-15.5, 3.35, 2.6, 1.1);
    /* ===== Meeting Room (east wing, fully enclosed, animated door) =====
       Moved out of reception (restored original) to a new wing at the
       hallway end. Interior x[22.49,27.29] (4.8m) z[-2.11,2.11]
       (4.22m) = 20.3m2. Glass west partition with animated door
       (centre z=0, swings inward), real windows north/south/east,
       table 2.8x1.3, six chairs, >=0.88m walkways. */
    (function meeting() {
      var glassM = new THREE.MeshLambertMaterial({ color: 0xbfe0f2, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false });
      /* glass west partition x=22.4: segments either side of door */
      [[-2.11, -0.5], [0.5, 2.11]].forEach(function (seg) {
        var wdt = seg[1] - seg[0], cz = (seg[0] + seg[1]) / 2;
        var gp = plane(g, wdt, 2.42, glassM, 22.4, 1.21, cz, Math.PI / 2); gp.userData.topKeep = true;
        box(g, 0.1, 0.98, wdt, mat(WALL, 0.92), 22.4, 2.91, cz).userData.topHide = true;
        addCollider(22.4, cz, 0.16, wdt);
        for (var bi = 0; bi < 4; bi++)
          box(g, 0.03, 0.09, wdt - 0.15, mat(0xe8e2d4, 0.85), 22.46, 2.28 - bi * 0.17, cz).userData.topKeep = true;
      });
      [-2.11, -1.3, -0.5, 0.5, 1.3, 2.11].forEach(function (pz) {
        box(g, 0.12, 2.5, 0.09, mat(TRIM, 0.5, 0.4), 22.4, 1.25, pz).userData.topKeep = true;
      });
      box(g, 0.12, 0.1, 4.3, mat(TRIM, 0.5, 0.4), 22.4, 2.47, 0).userData.topKeep = true;
      box(g, 0.1, 0.98, 1.0, mat(WALL, 0.92), 22.4, 2.91, 0).userData.topHide = true;
      /* animated door: hinge south jamb, swings inward (east) */
      animatedDoor('meeting', 22.4, 0.5, 1.0, -1.6, OAK,
        { baseRy: -Math.PI / 2, cx: 22.4, cz: 0, trigger: 1.5 });
      /* name board outside in the hallway, beside the door */
      mainBanner(plane(scene, 1.9, 0.48, signPlane('Meeting Room', 'Reviews \u00b7 Decisions', '#51606f', 1.9, 0.48),
        22.32, 2.0, -1.35, -Math.PI / 2));
      /* accent panel + whiteboard on north wall west end */
      box(g, 1.7, 3.4, 0.06, mat(0x51606f, 0.92), 23.35, 1.7, -2.08).userData.wallKind = 'back';
      var wbTex = canvasTex(760, 520, function (ctx, w, h) {
        ctx.fillStyle = '#fbfaf7'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#51606f'; ctx.fillRect(0, 0, w, 14);
        ctx.fillStyle = '#1f2937'; ctx.font = '800 46px Arial'; ctx.fillText('REVIEW BOARD', 36, 80);
        ctx.strokeStyle = '#51606f'; ctx.lineWidth = 6;
        ctx.beginPath(); ctx.moveTo(60, 420); ctx.lineTo(230, 300); ctx.lineTo(390, 350); ctx.lineTo(580, 190); ctx.stroke();
        ctx.fillStyle = '#374151'; ctx.font = '600 34px Arial';
        ctx.fillText('Decisions \u2192 owners \u2192 dates', 36, 480);
        ['#facc15', '#ec4899', '#22c55e'].forEach(function (col, i) {
          ctx.fillStyle = col; ctx.fillRect(520 + i * 68, 90, 56, 56);
        });
      });
      box(g, 1.5, 1.1, 0.07, mat(STEEL, 0.4, 0.6), 23.35, 1.9, -2.04).userData.topKeep = true;
      plane(g, 1.38, 0.98, texMat(wbTex, false), 23.35, 1.9, -2.0).userData.topKeep = true;
      /* rug + table + six chairs at exact seat anchors */
      rbox(g, 3.9, 0.03, 2.9, 0.01, mat(0x5b6b7d, 0.98), 24.89, 0.06, 0);
      rbox(g, 2.8, 0.08, 1.3, 0.03, mat(OAK, 0.5), 24.89, 0.75, 0);
      [23.69, 26.09].forEach(function (lx) { box(g, 0.09, 0.72, 1.1, mat(CHARCOAL, 0.5, 0.4), lx, 0.37, 0); });
      addCollider(24.89, 0, 2.9, 1.4);
      [23.89, 24.89, 25.89].forEach(function (lx) {
        officeChair(g, lx, 0.95, Math.PI, 0x374151); addCollider(lx, 0.95, 0.65, 0.65);
        officeChair(g, lx, -0.95, 0, 0x374151); addCollider(lx, -0.95, 0.65, 0.65);
      });
      laptop(g, 24.89, 0.8, 0.3, 0, '#51606f', 'Meeting', true);
      laptop(g, 24.89, 0.8, -0.3, Math.PI, '#51606f', 'Meeting', true);
      cyl(g, 0.05, 0.044, 0.11, mat(0xf5b93f, 0.5), 25.69, 0.85, 0.35);
      cyl(g, 0.05, 0.044, 0.11, mat(0x2a7f8f, 0.5), 24.09, 0.85, -0.35);
      /* wall screen flat/straight on east wall, art panels flanking */
      var meetTex = canvasTex(900, 500, function (ctx, w, h) {
        ctx.fillStyle = '#10151d'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#51606f'; ctx.fillRect(0, 0, w, 84);
        ctx.fillStyle = '#ffffff'; ctx.font = '800 48px Arial'; ctx.fillText('MEETING ROOM', 36, 60);
        ctx.font = '600 38px Arial'; ctx.fillStyle = '#c9d5e5';
        ctx.fillText('Reviews \u00b7 gates \u00b7 decisions', 36, 170);
        ctx.fillStyle = '#93a3ba'; ctx.font = '500 34px Arial';
        wrapText(ctx, (CFG.meetingLines && CFG.meetingLines[0]) || 'Agents meet here for real reviews.', 36, 250, w - 72, 46, 2);
        wrapText(ctx, (CFG.meetingLines && CFG.meetingLines[1]) || '', 36, 360, w - 72, 46, 2);
      });
      wallScreen(g, 2.55, 1.42, texMat(meetTex, true), 27.28, 2.08, 0, -Math.PI / 2, true);
      [-1.75, 1.75].forEach(function (az) {
        box(g, 0.06, 1.7, 0.62, mat(TRIM, 0.5, 0.4), 27.32, 1.95, az).userData.topKeep = true;
        plane(g, 0.52, 1.58, signPlane('Focus', 'Review \u00b7 Decide \u00b7 Ship', '#51606f', 0.52, 1.58), 27.28, 1.95, az, -Math.PI / 2).userData.topKeep = true;
      });
      /* credenza south wall west end, plant NE corner, pendants */
      rbox(g, 1.5, 0.62, 0.42, 0.03, mat(0x2b3442, 0.6), 23.3, 0.33, 1.82);
      box(g, 1.54, 0.04, 0.46, mat(OAK, 0.55), 23.3, 0.66, 1.82);
      addCollider(23.3, 1.82, 1.6, 0.55);
      plant(g, 26.85, -1.7, 1.0); addCollider(26.85, -1.7, 0.55, 0.55);
      pendant(g, 24.1, 0, 0x51606f); pendant(g, 25.7, 0, 0x51606f);
      roomTopSign(g, 'Meeting Room', 'Reviews \u00b7 Decisions', '#51606f', 24.89, 3.15, 0, null, 4.6);
      cameraUnit(g, 26.95, 2.85, 1.75, Math.atan2(-2.1, -1.75), 'CAM \u00b7 Meeting');
    })();
    /* canteen + research doors share the animated-door system:
       1.0m panel centred in each 1.7m gap, glass sidelights filling
       the rest, swinging into their room */
    (function sideDoors() {
      var glassM2 = new THREE.MeshLambertMaterial({ color: 0xbfe0f2, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false });
      [[-16.4, -16.05, -4], [-15.05, -14.7, -4],
       [-18.85, -18.5, 4], [-17.5, -17.15, 4]].forEach(function (seg) {
        var wdt = seg[1] - seg[0], cx = (seg[0] + seg[1]) / 2;
        var gp = plane(g, wdt, 2.42, glassM2, cx, 1.21, seg[2]); gp.userData.topKeep = true;
        addCollider(cx, seg[2], wdt, 0.16);
      });
      animatedDoor('canteen', -15.05, -4, 1.0, -1.75, OAK); /* centre x=-15.55, right side of wall */
      animatedDoor('research', -17.5, 4, 1.0, 1.75, OAK);
    })();
    /* ===== ALL room doors animated (same system as meeting room) =====
       Every hallway room door (6 project rooms + rest + owner cabin):
       1.0m leaf centred in the 1.7m gap, glass sidelights filling the
       rest, swinging into the room. Lobby<->hallway and the main
       entrance are premium glass double doors. */
    (function allDoors() {
      var glassM3 = new THREE.MeshLambertMaterial({ color: 0xbfe0f2, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false });
      [-9.5, -0.5, 8.5, 17.5].forEach(function (cx) {
        [-1, 1].forEach(function (side) {
          var z = side * 2;
          [-0.675, 0.675].forEach(function (off) {
            var gp = plane(scene, 0.35, 2.42, glassM3, cx + off, 1.21, z);
            gp.userData.topKeep = true;
            addCollider(cx + off, z, 0.35, 0.16);
          });
          animatedDoor('room-' + (side < 0 ? 'n' : 's') + cx, cx + 0.5, z, 1.0,
            side < 0 ? -1.75 : 1.75, OAK);
        });
      });
      /* lobby <-> hallway glass double door in the x=-14 opening */
      [-1.5, 1.5].forEach(function (cz) {
        var gp = plane(scene, 1.0, 2.42, glassM3, -14, 1.21, cz, Math.PI / 2);
        gp.userData.topKeep = true;
        addCollider(-14, cz, 0.16, 1.0);
        box(scene, 0.12, 2.5, 0.1, mat(TRIM, 0.45, 0.4), -14, 1.25, cz > 0 ? 1.03 : -1.03).userData.topKeep = true;
      });
      var transom = plane(scene, 2.0, 0.28, glassM3, -14, 2.56, 0, Math.PI / 2);
      transom.userData.topKeep = true;
      animatedDoor('lobby-a', -14, 1.0, 1.0, 1.6, OAK,
        { baseRy: -Math.PI / 2, cx: -14, cz: 0.5, glass: true, trigger: 1.5 });
      animatedDoor('lobby-b', -14, -1.0, 1.0, -1.6, OAK,
        { baseRy: Math.PI / 2, cx: -14, cz: -0.5, glass: true, trigger: 1.5 });
      /* main office entrance: glass double door, west wall x=-22 */
      [-1.13, 1.13].forEach(function (cz) {
        box(scene, 0.14, 2.5, 0.1, mat(TRIM, 0.45, 0.4), -22, 1.25, cz).userData.topKeep = true;
      });
      box(scene, 0.14, 0.12, 2.36, mat(TRIM, 0.45, 0.4), -22, 2.48, 0).userData.topKeep = true;
      animatedDoor('entrance-a', -22, 1.1, 1.1, -1.6, OAK,
        { baseRy: -Math.PI / 2, cx: -22, cz: 0.55, glass: true, trigger: 1.9 });
      animatedDoor('entrance-b', -22, -1.1, 1.1, 1.6, OAK,
        { baseRy: Math.PI / 2, cx: -22, cz: -0.55, glass: true, trigger: 1.9 });
    })();
    rbox(g, 1.4, 0.07, 0.75, 0.02, mat(OAK, 0.55), -15.5, 0.44, 2.15);
    box(g, 1.15, 0.4, 0.5, mat(CHARCOAL, 0.6), -15.5, 0.2, 2.15); addCollider(-15.5, 2.15, 1.5, 0.85);
    plant(g, -21.2, -10.9, 1.25); addCollider(-21.2, -10.9, 0.65, 0.65);
    plant(g, -15.1, 10.9, 1.1); addCollider(-15.1, 10.9, 0.6, 0.6);
    plant(g, -15.1, -10.9, 1.1); addCollider(-15.1, -10.9, 0.6, 0.6);
    /* wall clock north */
    var clockTex = canvasTex(256, 256, function (ctx) {
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(128, 128, 120, 0, 7); ctx.fill();
      ctx.strokeStyle = '#23272e'; ctx.lineWidth = 10; ctx.stroke();
      for (var i = 0; i < 12; i++) {
        var a = i / 12 * Math.PI * 2;
        ctx.fillStyle = '#23272e';
        ctx.fillRect(128 + Math.cos(a) * 100 - 4, 128 + Math.sin(a) * 100 - 4, 8, 8);
      }
      /* wall clock: current local time */
      var nowD = new Date(); var ha = (((nowD.getHours() % 12) + nowD.getMinutes() / 60) / 12) * Math.PI * 2 - Math.PI / 2;
      var ma = (nowD.getMinutes() / 60) * Math.PI * 2 - Math.PI / 2;
      ctx.strokeStyle = '#14171c'; ctx.lineCap = 'round';
      ctx.lineWidth = 13; ctx.beginPath(); ctx.moveTo(128, 128);
      ctx.lineTo(128 + Math.cos(ha) * 58, 128 + Math.sin(ha) * 58); ctx.stroke();
      ctx.lineWidth = 9; ctx.beginPath(); ctx.moveTo(128, 128);
      ctx.lineTo(128 + Math.cos(ma) * 88, 128 + Math.sin(ma) * 88); ctx.stroke();
      ctx.fillStyle = '#f5b93f'; ctx.beginPath(); ctx.arc(128, 128, 11, 0, 7); ctx.fill();
    });
    var clock = cyl(g, 0.42, 0.42, 0.06, mat(TRIM, 0.5), -15.6, 2.65, -11.86);
    clock.rotation.x = Math.PI / 2;
    plane(g, 0.8, 0.8, texMat(clockTex, false), -15.6, 2.65, -11.82);
    cameraUnit(scene, -14.6, 2.85, 3.6, Math.atan2(-4.4, -4.6), 'CAM \u00b7 Lobby');
    cameraUnit(scene, 21.7, 2.9, 0, -Math.PI / 2, 'CAM \u00b7 Hallway');
    roomTopSign(scene, 'Lobby', 'Reception', '#f5b93f', -13.6, 3.6, 0, null, 5.0);
    var pl = new THREE.PointLight(0xfff1da, 18, 19, 1.9); pl.position.set(-20, 3.0, 0); scene.add(pl);
  })();


  /* ================= Canteen + vending machine ================= */
  function pendant(parent, x, z, color) {
    cyl(parent, 0.015, 0.015, 0.85, mat(CHARCOAL, 0.5), x, 3.0, z);
    cyl(parent, 0.09, 0.24, 0.24, mat(color, 0.55), x, 2.5, z);
    sph(parent, 0.07, new THREE.MeshLambertMaterial({ color: 0xfff3d6, emissive: 0xffdf9e, emissiveIntensity: 1.4 }), x, 2.4, z);
  }
  function vendingMachine(parent, x, z, ry) {
    var g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; parent.add(g);
    rbox(g, 1.05, 1.95, 0.72, 0.04, mat(0xb91c1c, 0.45), 0, 0.98, 0);
    var frontTex = canvasTex(420, 760, function (ctx, w, h) {
      ctx.fillStyle = '#7f1d1d'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff'; ctx.font = '800 44px Arial'; ctx.textAlign = 'center';
      ctx.fillText('SNACKS', w / 2, 58); ctx.textAlign = 'left';
      ctx.fillStyle = '#10151d'; ctx.fillRect(26, 84, 262, 470);
      var cols = ['#f59e0b', '#22c55e', '#3b82f6', '#ec4899', '#a855f7', '#ef4444', '#14b8a6', '#facc15'];
      for (var row = 0; row < 5; row++) {
        ctx.fillStyle = '#39414f'; ctx.fillRect(34, 160 + row * 92, 246, 8);
        for (var c = 0; c < 4; c++) {
          ctx.fillStyle = cols[(row * 4 + c) % cols.length];
          ctx.fillRect(46 + c * 62, 104 + row * 92, 42, 54);
          ctx.fillStyle = 'rgba(255,255,255,0.75)';
          ctx.fillRect(52 + c * 62, 112 + row * 92, 30, 12);
        }
      }
      ctx.fillStyle = 'rgba(190,225,255,0.20)'; ctx.fillRect(26, 84, 262, 470);
      ctx.fillStyle = '#1f2937'; ctx.fillRect(306, 110, 88, 150);
      ctx.fillStyle = '#7dd3fc'; ctx.fillRect(318, 124, 64, 42);
      ctx.fillStyle = '#e5e7eb';
      for (var r2 = 0; r2 < 4; r2++) for (var c2 = 0; c2 < 3; c2++) ctx.fillRect(320 + c2 * 24, 182 + r2 * 20, 16, 13);
      ctx.fillStyle = '#111827'; ctx.fillRect(306, 300, 88, 18);
      ctx.fillStyle = '#f5b93f'; ctx.beginPath(); ctx.arc(350, 360, 17, 0, 7); ctx.fill();
      ctx.fillStyle = '#0b0f16'; ctx.fillRect(40, 592, 340, 108);
      ctx.fillStyle = '#39414f'; ctx.fillRect(56, 612, 308, 14);
      ctx.fillStyle = '#ffffff'; ctx.font = '700 30px Arial'; ctx.textAlign = 'center';
      ctx.fillText('PUSH', w / 2, 676); ctx.textAlign = 'left';
    });
    var front = plane(g, 0.95, 1.72, texMat(frontTex, true), 0, 1.02, 0.37);
    front.userData.topKeep = true;
    box(g, 1.09, 0.08, 0.76, mat(0x7f1d1d, 0.5), 0, 1.99, 0);
    return g;
  }
  (function canteen() {
    var g = new THREE.Group(); g.position.set(-18, 0, -8); scene.add(g);
    box(g, 7.9, 1.08, 0.06, mat(0xc2703d, 0.92), 0, 0.54, -3.92).userData.wallKind = 'back';
    box(g, 7.9, 0.58, 0.06, mat(0xc2703d, 0.92), 0, 3.11, -3.92).userData.wallKind = 'back';
    box(g, 4.5, 1.74, 0.06, mat(0xc2703d, 0.92), -0.48, 1.95, -3.92).userData.wallKind = 'back';
    var tileTex = canvasTex(512, 512, function (ctx, w, h) {
      ctx.fillStyle = '#e8ded0'; ctx.fillRect(0, 0, w, h);
      for (var r = 0; r < 8; r++) for (var c = 0; c < 8; c++) {
        ctx.fillStyle = (r + c) % 2 ? '#dfd2bd' : '#efe6d8';
        ctx.fillRect(c * 64 + 2, r * 64 + 2, 60, 60);
      }
    });
    tileTex.wrapS = tileTex.wrapT = THREE.RepeatWrapping; tileTex.repeat.set(2, 2);
    box(g, 7.85, 0.04, 7.85, new THREE.MeshLambertMaterial({ map: tileTex }), 0, 0.04, 0);
    /* serving counter + menu board */
    box(g, 4.8, 0.95, 0.85, mat(0x6b4a2f, 0.65), -0.9, 0.48, -3.35);
    box(g, 5.0, 0.07, 1.0, mat(WHITE, 0.4), -0.9, 0.99, -3.35);
    addCollider(-18.9, -11.35, 5.0, 1.05);
    [-2.4, -1.2, 0, 1.1].forEach(function (lx, i) {
      cyl(g, 0.17, 0.13, 0.16, mat([0xf59e0b, 0x22c55e, 0xef4444, 0x3b82f6][i], 0.5), lx, 1.11, -3.35);
    });
    var menuTex = canvasTex(900, 460, function (ctx, w, h) {
      ctx.fillStyle = '#1d242e'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f5b93f'; ctx.font = '800 62px Arial'; ctx.fillText('CANTEEN MENU', 44, 84);
      ctx.font = '600 44px Arial'; ctx.fillStyle = '#eef3fa';
      ['Tea & coffee', 'Sandwiches', 'Fruit bowl', 'Snacks from the machine'].forEach(function (item, i) {
        ctx.fillText('\u00b7  ' + item, 54, 172 + i * 70);
      });
    });
    wallScreen(g, 3.34, 1.7, texMat(menuTex, true), -0.9, 2.18, -3.82, 0, false);
    /* round tables + chairs + pendants */
    [[-2.3, 0.1], [0.5, 1.3], [-1.6, -1.7]] /* table 3 shifted left, door lane east stays clear */.forEach(function (tp, ti) {
      cyl(g, 0.62, 0.62, 0.06, mat(WHITE, 0.45), tp[0], 0.74, tp[1], 24);
      cyl(g, 0.05, 0.07, 0.72, mat(CHARCOAL, 0.5, 0.5), tp[0], 0.37, tp[1]);
      cyl(g, 0.3, 0.34, 0.04, mat(CHARCOAL, 0.5), tp[0], 0.02, tp[1], 20);
      addCollider(-18 + tp[0], -8 + tp[1], 1.15, 1.15);
      cyl(g, 0.05, 0.044, 0.11, mat([0xc2703d, 0x2a7f8f, 0x4d7c6f][ti], 0.5), tp[0] + 0.25, 0.83, tp[1] + 0.15);
      officeChair(g, tp[0] - 0.95, tp[1], Math.PI / 2, 0x8a5a3b);
      officeChair(g, tp[0] + 0.95, tp[1], -Math.PI / 2, 0x8a5a3b);
      pendant(g, tp[0], tp[1], 0xc2703d);
    });
    vendingMachine(g, 3.42, -2.5, -Math.PI / 2);
    addCollider(-14.58, -10.5, 0.85, 1.2);
    plant(g, -3.5, 3.4, 1.0); addCollider(-21.5, -4.6, 0.6, 0.6);
    cameraUnit(g, 3.5, 2.85, 3.5, Math.atan2(-3.5, -7), 'CAM \u00b7 Canteen');
    roomTopSign(g, 'Canteen', 'Vending machine', '#e0a458', -2.7, 2.55, 3.1, null, 5.6);
    mainBanner(plane(scene, 2.2, 0.56, signPlane('Canteen', 'Tea \u00b7 Snacks', '#c2703d', 2.2, 0.56), -15.55, 2.62, -3.86, 0));
  })();

  /* ================= Research room ================= */
  (function research() {
    var g = new THREE.Group(); g.position.set(-18, 0, 8); g.rotation.y = Math.PI; scene.add(g);
    box(g, 7.9, 1.08, 0.06, mat(0x2a7f8f, 0.92), 0, 0.54, -3.92).userData.wallKind = 'back';
    box(g, 7.9, 0.58, 0.06, mat(0x2a7f8f, 0.92), 0, 3.11, -3.92).userData.wallKind = 'back';
    box(g, 2.95, 1.74, 0.06, mat(0x2a7f8f, 0.92), -2.48, 1.95, -3.92).userData.wallKind = 'back';
    box(g, 2.95, 1.74, 0.06, mat(0x2a7f8f, 0.92), 2.48, 1.95, -3.92).userData.wallKind = 'back';
    box(g, 7.85, 0.04, 7.85, mat(0x5b7183, 0.98), 0, 0.04, 0);
    rbox(g, 5.4, 0.05, 4.2, 0.01, mat(0xd8e2e8, 0.98), 0, 0.085, 0.2);
    /* big shared table + chairs */
    rbox(g, 3.6, 0.08, 1.7, 0.03, mat(OAK, 0.55), 0, 0.75, 0.3);
    [-1.6, 1.6].forEach(function (lx) { box(g, 0.09, 0.72, 1.4, mat(CHARCOAL, 0.5, 0.4), lx, 0.37, 0.3); });
    addCollider(-18, 7.7, 3.7, 1.85);
    [-1.2, 0, 1.2].forEach(function (lx) {
      officeChair(g, lx, -0.85, 0, 0x2a5a66);
      officeChair(g, lx, 1.45, Math.PI, 0x2a5a66);
    });
    laptop(g, -1.2, 0.8, 0.0, Math.PI, '#2a7f8f', 'Research', true);
    laptop(g, 1.2, 0.8, 0.6, 0, '#2a7f8f', 'Research', true);
    /* sticky notes on the table */
    [[-0.2, 0.1, 0xfacc15], [0.15, 0.45, 0xec4899], [0.45, 0.05, 0x22c55e], [-1.5, 0.6, 0x7dd3fc]].forEach(function (n) {
      var note = plane(g, 0.22, 0.22, mat(n[2], 0.9), n[0], 0.8, n[1], 0, -Math.PI / 2);
      note.rotation.z = n[0] * 2;
    });
    /* whiteboard with diagrams + sticky notes (west local wall) */
    var wbTex = canvasTex(980, 640, function (ctx, w, h) {
      ctx.fillStyle = '#fbfaf7'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#2a7f8f'; ctx.fillRect(0, 0, w, 16);
      ctx.fillStyle = '#1f2937'; ctx.font = '800 54px Arial'; ctx.fillText('RESEARCH', 44, 92);
      ctx.strokeStyle = '#2a7f8f'; ctx.lineWidth = 7;
      ctx.beginPath(); ctx.arc(230, 300, 105, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(230, 300, 58, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(230, 195); ctx.lineTo(230, 405); ctx.moveTo(125, 300); ctx.lineTo(335, 300); ctx.stroke();
      ctx.strokeStyle = '#c2703d';
      ctx.beginPath(); ctx.moveTo(430, 470); ctx.lineTo(560, 330); ctx.lineTo(660, 390); ctx.lineTo(820, 210); ctx.stroke();
      ctx.fillStyle = '#374151'; ctx.font = '600 38px Arial';
      ctx.fillText('Ideas \u2192 tests \u2192 proof', 430, 540);
      var notes = ['#facc15', '#ec4899', '#22c55e', '#7dd3fc', '#f59e0b', '#a855f7'];
      notes.forEach(function (col, i) {
        ctx.fillStyle = col;
        ctx.save();
        ctx.translate(470 + (i % 3) * 150, 150 + Math.floor(i / 3) * 130);
        ctx.rotate((i - 2) * 0.06);
        ctx.fillRect(-52, -52, 104, 104);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.fillRect(-36, -26, 72, 9); ctx.fillRect(-36, -4, 56, 9); ctx.fillRect(-36, 18, 64, 9);
        ctx.restore();
      });
    });
    box(g, 0.08, 1.95, 3.0, mat(STEEL, 0.4, 0.6), -3.9, 1.9, -0.4);
    plane(g, 2.76, 1.8, texMat(wbTex, false), -3.85, 1.9, -0.4, Math.PI / 2);
    /* bookshelves on the back wall + monitor wall */ /* between the shelves */
    shelf(g, -2.7, -3.62, 0, 0x2a7f8f); addCollider(-15.3, 11.62, 1.7, 0.6);
    shelf(g, 2.7, -3.62, 0, 0xc2703d); addCollider(-20.7, 11.62, 1.7, 0.6);
    [['Research', -0.88], ['Diagrams', 0.88]].forEach(function (scr) {
      var scrTex = canvasTex(768, 432, function (ctx, w, h) {
        ctx.fillStyle = '#0d1620'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#2a7f8f'; ctx.fillRect(0, 0, w, 72);
        ctx.fillStyle = '#ffffff'; ctx.font = '800 40px Arial'; ctx.fillText(scr[0], 30, 50);
        ctx.fillStyle = '#2ee06f'; ctx.beginPath(); ctx.arc(w - 42, 36, 12, 0, 7); ctx.fill();
        var cols = ['#7dd3fc', '#a5b4fc', '#86efac', '#fcd34d', '#cbd5e1'];
        for (var r = 0; r < 7; r++) {
          var lx = 32 + ((r * 67) % 70);
          for (var s2 = 0; s2 < 3; s2++) {
            var len = 70 + ((r * 91 + s2 * 113) % 150);
            ctx.fillStyle = cols[(r + s2) % cols.length]; ctx.globalAlpha = 0.9;
            ctx.fillRect(lx, 108 + r * 42, len, 17);
            lx += len + 24; if (lx > w - 90) break;
          }
        }
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#2ee06f'; ctx.lineWidth = 5; ctx.beginPath();
        for (var i = 0; i <= 10; i++) {
          var px = 480 + i * 26, py = 360 - (Math.sin(i * 0.9) * 0.5 + 0.5) * 110;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
      });
      wallScreen(g, 1.55, 0.87, texMat(scrTex, true), 3.92, 1.98, scr[1], -Math.PI / 2, true);
    });
    pendant(g, -1.2, 0.3, 0x2a7f8f); pendant(g, 1.2, 0.3, 0x2a7f8f);
    /* flower pot moved to the diagonal opposite (north-west) corner,
       clear of the south-wall bookshelves and their standing spots,
       whiteboard (east), monitor wall (west), door and windows */
    plant(g, 3.4, 3.45, 1.05); addCollider(-21.4, 4.55, 0.6, 0.6);
    cameraUnit(g, 3.5, 2.85, 3.5, Math.atan2(-3.5, -7), 'CAM \u00b7 Research');
    roomTopSign(g, 'Research Room', 'Whiteboard \u00b7 Books', '#2a7f8f', -2.7, 2.55, 3.1, null, 5.6);
    mainBanner(plane(scene, 2.4, 0.56, signPlane('Research Room', 'Ideas \u00b7 Tests \u00b7 Proof', '#2a7f8f', 2.4, 0.56), -18, 2.62, 3.86, Math.PI));
  })();

  /* ===== Smart scaling: play area + second floor + staircase =====
     Plan from CFG.scaling (docs/OFFICE-SCALING.md). Empty room at
     default size = play area; >12 rooms = second floor shell with
     staircase, railings, landing, floor-2 CCTV, cutaway toggle. */
  if (PLAY_SLOT != null) (function playArea() {
    var slot = SLOTS[PLAY_SLOT], cx = slot.cx, cz = slot.side * 7.7;
    var g = new THREE.Group(); scene.add(g);
    /* pool table */
    rbox(g, 2.6, 0.18, 1.4, 0.04, mat(0x166534, 0.8), cx, 0.82, cz);
    rbox(g, 2.8, 0.3, 1.6, 0.05, mat(0x5b4632, 0.7), cx, 0.62, cz);
    [[-1.2, -0.65], [1.2, -0.65], [-1.2, 0.65], [1.2, 0.65]].forEach(function (o) {
      box(g, 0.12, 0.55, 0.12, mat(CHARCOAL, 0.6), cx + o[0], 0.28, cz + o[1]);
    });
    [0xf8fafc, 0xef4444, 0xf59e0b, 0x3b82f6, 0x111827].forEach(function (c, i) {
      sph(g, 0.055, mat(c, 0.35), cx - 0.7 + i * 0.32, 0.96, cz + (i % 2 ? 0.22 : -0.18));
    });
    addCollider(cx, cz, 2.9, 1.7);
    /* table tennis */
    var ttz = cz + slot.side * 2.6;
    rbox(g, 2.4, 0.08, 1.3, 0.02, mat(0x1d4ed8, 0.6), cx, 0.78, ttz);
    box(g, 0.04, 0.16, 1.3, mat(0xf8fafc, 0.8), cx, 0.9, ttz);
    [[-1.05, -0.55], [1.05, -0.55], [-1.05, 0.55], [1.05, 0.55]].forEach(function (o) {
      box(g, 0.09, 0.74, 0.09, mat(CHARCOAL, 0.6), cx + o[0], 0.37, ttz + o[1]);
    });
    addCollider(cx, ttz, 2.5, 1.4);
    /* stools at reserved play seats + sign + camera */
    playSeats.forEach(function (s) {
      cyl(g, 0.3, 0.34, 0.5, mat(0x374151, 0.8), s.x, 0.25, s.z);
    });
    roomTopSign(g, 'Play Area', 'Pool \u00b7 Table Tennis', '#16a34a', cx, 2.55, cz, null, 4.6);
    cameraUnit(g, cx + 3.9, 2.85, cz + slot.side * 3.6, Math.atan2(-3.9, -slot.side * 3.6), 'CAM \u00b7 Play Area');
  })();
  /* ===== Full annex buildings + upper floors (both strategies) =====
     Annex: small offices, agent rooms only + lobby/corridor, same
     setup as main — furnished rooms (buildRoom), animated doors,
     real see-through windows, CCTV, parking, courtyard path.
     Floor: furnished upper rooms, staircase agents/player climb,
     floor cutaway toggle, upper CCTV. Plan: src/scaling.js. */
  var floorGroups = {}; /* floor -> group (upper floors only) */
  var floorView = 1, campusGroup = null;
  var builtBuildings = {}, builtFloors = {};
  var scaleGlassM = new THREE.MeshLambertMaterial({ color: 0xbfe0f2,
    transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false });
  function segWall(parent, x, z, w, d, y, color) {
    var m = box(parent, w, H, d, mat(color || WALL, 0.92), x, y + H / 2, z);
    m.userData.wallKind = 'back';
    addCollider(x, z, Math.max(w, 0.3), Math.max(d, 0.3), y);
    return m;
  }
  /* Wall along x at z with real window openings [{cx,w}] (sill 1.1,
     header 2.8, glass + frame both faces — see-through). */
  function windowWallX(parent, x1, x2, z, y, openings) {
    var cur = x1;
    openings.slice().sort(function (a, b) { return a.cx - b.cx; }).forEach(function (o) {
      if (o.cx - o.w / 2 > cur) segWall(parent, (cur + o.cx - o.w / 2) / 2, z,
        o.cx - o.w / 2 - cur, T, y);
      box(parent, o.w, 1.1, T, mat(WALL, 0.92), o.cx, y + 0.55, z).userData.wallKind = 'back';
      box(parent, o.w, H - 2.8, T, mat(WALL, 0.92), o.cx, y + (H + 2.8) / 2, z).userData.wallKind = 'back';
      var glass = box(parent, o.w, 1.7, 0.04, scaleGlassM, o.cx, y + 1.95, z);
      var wFloor = Math.round(y / SCALING_STD.floorHeightM) + 1;
      glass.userData.topWindow = wFloor; glass.renderOrder = 4;
      /* proper frame spanning the wall thickness (0.34 deep vs 0.18
         wall: matched inside/outside, no coplanar faces), side
         jambs, header, sill ledge and cross mullions like main */
      box(parent, o.w + 0.14, 0.09, 0.34, mat(TRIM, 0.45, 0.4), o.cx, y + 2.84, z).userData.topWindow = wFloor;
      box(parent, o.w + 0.3, 0.07, 0.44, mat(WHITE, 0.6), o.cx, y + 1.06, z).userData.topWindow = wFloor;
      [-1, 1].forEach(function (sgn) {
        box(parent, 0.09, 1.82, 0.34, mat(TRIM, 0.45, 0.4),
          o.cx + sgn * (o.w / 2 + 0.02), y + 1.95, z).userData.topWindow = wFloor;
      });
      box(parent, 0.055, 1.7, 0.06, mat(TRIM, 0.45, 0.4), o.cx, y + 1.95, z).userData.topWindow = wFloor;
      box(parent, o.w, 0.055, 0.06, mat(TRIM, 0.45, 0.4), o.cx, y + 1.95, z).userData.topWindow = wFloor;
      addCollider(o.cx, z, o.w, 0.3, y);
      cur = o.cx + o.w / 2;
    });
    if (x2 > cur) segWall(parent, (cur + x2) / 2, z, x2 - cur, T, y);
  }
  /* Wall along z at x with window openings [{cz,w}] + optional door
     gap {cz,w} left fully open (entrance). */
  function windowWallZ(parent, z1, z2, x, y, openings, doorGap) {
    var ops = openings.map(function (o) { return { c: o.cz, w: o.w, win: true }; });
    if (doorGap) ops.push({ c: doorGap.cz, w: doorGap.w, win: false });
    ops.sort(function (a, b) { return a.c - b.c; });
    var cur = z1;
    ops.forEach(function (o) {
      if (o.c - o.w / 2 > cur) segWall(parent, x, (cur + o.c - o.w / 2) / 2,
        T, o.c - o.w / 2 - cur, y);
      if (o.win) {
        box(parent, T, 1.1, o.w, mat(WALL, 0.92), x, y + 0.55, o.c).userData.wallKind = 'back';
        box(parent, T, H - 2.8, o.w, mat(WALL, 0.92), x, y + (H + 2.8) / 2, o.c).userData.wallKind = 'back';
        var glass = box(parent, 0.04, 1.7, o.w, scaleGlassM, x, y + 1.95, o.c);
        var wFloorZ = Math.round(y / SCALING_STD.floorHeightM) + 1;
        glass.userData.topWindow = wFloorZ; glass.renderOrder = 4;
        box(parent, 0.34, 0.09, o.w + 0.14, mat(TRIM, 0.45, 0.4), x, y + 2.84, o.c).userData.topWindow = wFloorZ;
        box(parent, 0.44, 0.07, o.w + 0.3, mat(WHITE, 0.6), x, y + 1.06, o.c).userData.topWindow = wFloorZ;
        [-1, 1].forEach(function (sgn) {
          box(parent, 0.34, 1.82, 0.09, mat(TRIM, 0.45, 0.4),
            x, y + 1.95, o.c + sgn * (o.w / 2 + 0.02)).userData.topWindow = wFloorZ;
        });
        box(parent, 0.06, 1.7, 0.055, mat(TRIM, 0.45, 0.4), x, y + 1.95, o.c).userData.topWindow = wFloorZ;
        box(parent, 0.06, 0.055, o.w, mat(TRIM, 0.45, 0.4), x, y + 1.95, o.c).userData.topWindow = wFloorZ;
        addCollider(x, o.c, 0.3, o.w, y);
      } else {
        box(parent, T, H - 2.42, o.w, mat(WALL, 0.92), x, y + 2.42 + (H - 2.42) / 2, o.c)
          .userData.wallKind = 'back';
      }
      cur = o.c + o.w / 2;
    });
    if (z2 > cur) segWall(parent, x, (cur + z2) / 2, T, z2 - cur, y);
  }
  /* Corridor wall along x at z with 1.7m door gaps at doorCenters. */
  function corridorWall(parent, x1, x2, z, y, doorCenters) {
    var cur = x1;
    doorCenters.slice().sort(function (a, b) { return a - b; }).forEach(function (dc) {
      if (dc - 0.85 > cur) {
        var w = dc - 0.85 - cur;
        var m = box(parent, w, H, T, mat(WALL_HALL, 0.92), cur + w / 2, y + H / 2, z);
        m.userData.wallKind = 'front';
        addCollider(cur + w / 2, z, w, T, y);
      }
      box(parent, 1.7, H - 2.42, T, mat(WALL_HALL, 0.92), dc,
        y + 2.42 + (H - 2.42) / 2, z).userData.wallKind = 'front';
      cur = dc + 0.85;
    });
    if (x2 > cur) {
      var w2 = x2 - cur;
      var m2 = box(parent, w2, H, T, mat(WALL_HALL, 0.92), cur + w2 / 2, y + H / 2, z);
      m2.userData.wallKind = 'front';
      addCollider(cur + w2 / 2, z, w2, T, y);
    }
  }
  function roomDoor(pl, label) {
    /* proper door like the main office: 1.0m animated leaf centred
       in the 1.7m gap, framed glass sidelights filling the rest,
       swings into the room, floor-aware trigger via door y */
    [-0.675, 0.675].forEach(function (off) {
      var gp = plane(scene, 0.35, 2.42, scaleGlassM,
        pl.cx + off, (pl.y || 0) + 1.21, pl.side * 2);
      gp.userData.topKeep = true; gp.renderOrder = 4;
      addCollider(pl.cx + off, pl.side * 2, 0.35, 0.16, pl.y || 0);
    });
    animatedDoor(label, pl.cx + 0.5, pl.side * 2, 1.0,
      pl.side < 0 ? -1.75 : 1.75, OAK,
      { cx: pl.cx, cz: pl.side * 2, y: pl.y });
  }
  function buildAnnexBuilding(bld, bi) {
    if (builtBuildings[bld.id]) return;
    builtBuildings[bld.id] = true;
    if (!campusGroup) { campusGroup = new THREE.Group(); scene.add(campusGroup); }
    var g = campusGroup, r = bld.rect, cx0 = (r.minX + r.maxX) / 2;
    var rooms = SLOTS.filter(function (p) { return p.buildingId === bld.id; });
    /* floor slab + plinth + roof parapet band */
    box(g, bld.lengthM + 0.6, 0.12, 24.8, mat(0xc8a173, 0.9), cx0, 0.0, 0);
    box(g, bld.lengthM + 0.8, 0.1, 25.0, mat(0xb9b2a2, 0.95), cx0, -0.12, 0);
    /* outer walls with 2 real windows per room, matched in/out */
    [-1, 1].forEach(function (side) {
      var ops = [];
      rooms.filter(function (p) { return p.side === side; }).forEach(function (p) {
        ops.push({ cx: p.cx - 2.2, w: 1.6 }, { cx: p.cx + 2.2, w: 1.6 });
      });
      ops.push({ cx: r.minX + 2.4, w: 1.6 }); /* lobby window */
      windowWallX(g, r.minX, r.maxX, side * 12, 0, ops);
    });
    windowWallZ(g, -12, 12, r.maxX, 0, [{ cz: -7, w: 1.6 }, { cz: 7, w: 1.6 }], null);
    windowWallZ(g, -12, 12, r.minX, 0, [{ cz: -7, w: 1.6 }, { cz: 7, w: 1.6 }],
      { cz: 0, w: 2.2 });
    /* partitions: lobby wall + pair dividers (corridor opening kept) */
    var partX = [r.minX + SCALING_STD.annex.lobbyM];
    rooms.forEach(function (p) {
      if (partX.indexOf(p.cx - 4.45) < 0 && p.cx - 4.45 > r.minX + 5.4)
        partX.push(p.cx - 4.45);
    });
    partX.forEach(function (px) {
      segWall(g, px, -7, T, 10, 0); segWall(g, px, 7, T, 10, 0);
    });
    /* corridor walls + animated room doors */
    [-1, 1].forEach(function (side) {
      corridorWall(g, r.minX + SCALING_STD.annex.lobbyM, r.maxX, side * 2, 0,
        rooms.filter(function (p) { return p.side === side; })
          .map(function (p) { return p.cx; }));
    });
    rooms.forEach(function (p, i) { roomDoor(p, 'annex-room-' + (p.index + 1)); });
    /* lobby <-> corridor proper glass double door (was an open gap
       with no door at all), same as main lobby: sidelights, transom,
       frame posts, animated leaves */
    (function annexLobbyDoor() {
      var px = r.minX + SCALING_STD.annex.lobbyM;
      box(g, T, H - 2.7, 4, mat(WALL, 0.92), px, 2.7 + (H - 2.7) / 2, 0)
        .userData.wallKind = 'back';
      box(g, 0.26, 0.1, 4.1, mat(OAK_DARK, 0.6), px, 2.68, 0).userData.topKeep = true;
      [-1.5, 1.5].forEach(function (cz) {
        var gp = plane(g, 1.0, 2.42, scaleGlassM, px, 1.21, cz, Math.PI / 2);
        gp.userData.topKeep = true; gp.renderOrder = 4;
        addCollider(px, cz, 0.16, 1.0);
        box(g, 0.12, 2.5, 0.1, mat(TRIM, 0.45, 0.4), px, 1.25,
          cz > 0 ? 1.03 : -1.03).userData.topKeep = true;
      });
      var transom = plane(g, 2.0, 0.28, scaleGlassM, px, 2.56, 0, Math.PI / 2);
      transom.userData.topKeep = true; transom.renderOrder = 4;
      animatedDoor('annex-lobby-a', px, 1.0, 1.0, 1.6, OAK,
        { baseRy: -Math.PI / 2, cx: px, cz: 0.5, glass: true, trigger: 1.5 });
      animatedDoor('annex-lobby-b', px, -1.0, 1.0, -1.6, OAK,
        { baseRy: Math.PI / 2, cx: px, cz: -0.5, glass: true, trigger: 1.5 });
    })();
    /* entrance: framed animated glass double door + steps + canopy */
    [-1.13, 1.13].forEach(function (cz) {
      box(g, 0.14, 2.5, 0.1, mat(TRIM, 0.45, 0.4), r.minX, 1.25, cz)
        .userData.topKeep = true;
    });
    box(g, 0.14, 0.12, 2.36, mat(TRIM, 0.45, 0.4), r.minX, 2.48, 0)
      .userData.topKeep = true;
    animatedDoor('annex-entrance-l', r.minX, -1.1, 1.1, 1.6, OAK,
      { glass: true, baseRy: Math.PI / 2, cx: r.minX, cz: -0.55, trigger: 1.9 });
    animatedDoor('annex-entrance-r', r.minX, 1.1, 1.1, -1.6, OAK,
      { glass: true, baseRy: -Math.PI / 2, cx: r.minX, cz: 0.55, trigger: 1.9 });
    [0, 1, 2].forEach(function (i) {
      box(g, 0.55, 0.14, 3.6, mat(0xcfc8b8, 0.9), r.minX - 0.55 - i * 0.5, 0.02 - i * 0.045, 0);
    });
    box(g, 2.2, 0.14, 4.6, mat(0x2b3442, 0.5, 0.4), r.minX - 1.1, 2.95, 0);
    box(g, 2.2, 0.07, 4.6, mat(0xf5b93f, 0.5, 0.4), r.minX - 1.1, 2.85, 0);
    mainBanner(plane(g, 3.4, 0.8, signPlane('Annex Building ' + (bi + 1), 'Agent offices only',
      '#0e7c86', 3.4, 0.8), r.minX - 0.16, 2.9, 0, -Math.PI / 2));
    roomTopSign(g, 'Annex Building ' + (bi + 1), 'Agent offices only', '#0e7c86',
      cx0, 3.1, 0, null, 6);
    /* lobby: desk, sofa, plant, camera */
    rbox(g, 0.95, 1.08, 2.6, 0.06, mat(0x2b3242, 0.7), r.minX + 3.4, 0.54, 3.2);
    rbox(g, 1.1, 0.08, 2.8, 0.03, mat(OAK, 0.5), r.minX + 3.4, 1.12, 3.2);
    addCollider(r.minX + 3.4, 3.2, 1.2, 2.9);
    sofa(g, r.minX + 1.6, -6, Math.PI / 2, 0x51606f, 2.3);
    addCollider(r.minX + 1.6, -6, 1.1, 2.5);
    plant(g, r.minX + 0.8, -11.3, 1.0); addCollider(r.minX + 0.8, -11.3, 0.6, 0.6);
    plant(g, r.minX + 0.8, 11.3, 1.0); addCollider(r.minX + 0.8, 11.3, 0.6, 0.6);
    cameraUnit(g, r.minX + 0.7, 2.85, 3.5, Math.atan2(4, -3.5),
      'CAM \u00b7 Annex ' + (bi + 1) + ' Lobby');
    /* parking lot north of the annex: bays + parked cars */
    var lot = { minX: r.minX + 2, maxX: r.maxX - 2, minZ: -15.4, maxZ: -13.0 };
    box(g, lot.maxX - lot.minX, 0.06, lot.maxZ - lot.minZ, mat(0x3c434c, 0.95),
      (lot.minX + lot.maxX) / 2, -0.17, (lot.minZ + lot.maxZ) / 2);
    for (var b = 0; b <= bld.parkingBays; b++)
      box(g, 0.08, 0.02, 2.3, offsetMat(WHITE, -4),
        lot.minX + 0.4 + b * ((lot.maxX - lot.minX - 0.8) / Math.max(1, bld.parkingBays)),
        -0.13, (lot.minZ + lot.maxZ) / 2);
    roomTopSign(g, 'Annex Parking', bld.parkingBays + ' bays', '#51606f',
      (lot.minX + lot.maxX) / 2, 1.6, -14.2, null, 4.2);
    /* parked cars for this annex's agents, one per occupied room */
    var carCols = [0xb91c1c, 0x1d4ed8, 0xe5e7eb, 0x374151, 0x0e7c86, 0xf59e0b];
    AGENTS.filter(function (a) { return !a.deskIndex && a.buildingId === bld.id; })
      .slice(0, bld.parkingBays).forEach(function (a, ci) {
        var bayW = (lot.maxX - lot.minX - 0.8) / Math.max(1, bld.parkingBays);
        var carX = lot.minX + 0.4 + bayW * (ci + 0.5), carZ = -14.2;
        var cg = new THREE.Group(); cg.position.set(carX, -0.14, carZ);
        cg.rotation.y = Math.PI / 2; g.add(cg);
        rbox(cg, 2.1, 0.5, 1.7, 0.12, mat(carCols[ci % carCols.length], 0.35, 0.4), 0, 0.5, 0);
        rbox(cg, 1.2, 0.5, 1.55, 0.12, mat(0x18222e, 0.25, 0.4), -0.1, 0.95, 0);
        [[0.7, 0.8], [0.7, -0.8], [-0.7, 0.8], [-0.7, -0.8]].forEach(function (wp) {
          var tyre = cyl(cg, 0.3, 0.3, 0.2, mat(0x14171c, 0.85), wp[0], 0.3, wp[1], 14);
          tyre.rotation.x = Math.PI / 2;
        });
      });
  }
  var builtPathEndX = null;
  function buildCampusPaths() {
    if (!campusGroup) { campusGroup = new THREE.Group(); scene.add(campusGroup); }
    var g = campusGroup;
    /* courtyard walk path: main entrance -> south path -> annex */
    var last = SCALING.buildings[SCALING.buildings.length - 1];
    var endX = last.rect.minX - 3;
    if (builtPathEndX === endX) return;
    builtPathEndX = endX;
    box(g, 3.0, 0.05, 13.8, offsetMat(0xd8cfc0, -1), -25.5, -0.1, 6.9);
    box(g, endX + 25.5 + 3, 0.05, 3.0, offsetMat(0xd8cfc0, 0),
      (-25.5 + endX) / 2, -0.1, 13.8);
    SCALING.buildings.slice(1).forEach(function (bld) {
      box(g, 3.0, 0.05, 13.8, offsetMat(0xd8cfc0, -1), bld.rect.minX - 3, -0.1, 6.9);
      /* zebra crossing where the path meets the annex forecourt */
      for (var zi = 0; zi < 4; zi++)
        box(g, 0.55, 0.03, 2.6, offsetMat(0xf3f4f6, -4),
          bld.rect.minX - 4.6 + zi * 1.05, -0.06, 13.8);
    });
    roomTopSign(g, 'Campus Path', 'Main \u2194 Annex', '#51606f',
      (-25.5 + endX) / 2, 2.2, 13.8, null, 4.6);
    /* path lamps + hedges, clear of the walk lane */
    for (var lx = -20; lx < endX; lx += 14) {
      cyl(g, 0.05, 0.07, 3.2, mat(0x374151, 0.5, 0.5), lx, 1.6, 15.6);
      sph(g, 0.16, new THREE.MeshLambertMaterial({ color: 0xfff3d6,
        emissive: 0xffdf9e, emissiveIntensity: 1.2 }), lx, 3.3, 15.6);
      rbox(g, 5.5, 0.5, 0.5, 0.16, mat(0x357a40, 0.95), lx + 5, 0.1, 12.1);
    }
  }
  if (SCALING.campus) {
    SCALING.buildings.slice(1).forEach(buildAnnexBuilding);
    buildCampusPaths();
  }
  /* Upper floor: slab, corridor, furnished rooms (buildRoom already
     placed agents/empty rooms at floor height), windows, doors,
     staircase flight from the floor below, landing, railings. */
  function buildUpperFloor(floor) {
    if (builtFloors[floor]) return;
    builtFloors[floor] = true;
    var Y = (floor - 1) * SCALING_STD.floorHeightM;
    var g = new THREE.Group(); scene.add(g);
    floorGroups[floor] = g;
    var rooms = SLOTS.filter(function (p) { return p.floor === floor; });
    /* slab with stairwell opening over the flight below (x 11.8..18.4,
       z -2.2..-0.45, full headroom over the 1.5m flight): pieces around it */
    /* Opaque packed slab covering the floor below (top-open dollhouse
       above it). Top sits slabTopGapM below floor level and the
       underside >=0.06m above the ceiling: no coplanar z-fighting. */
    var slabY = Y - RENDER_STABILITY.slabTopGapM - RENDER_STABILITY.slabThicknessM / 2;
    box(g, 34.0, 0.18, 24.4, mat(0xc8a173, 0.9), -5.2, slabY, 0);
    box(g, 3.8, 0.18, 24.4, mat(0xc8a173, 0.9), 20.3, slabY, 0);
    box(g, 6.6, 0.18, 10.0, mat(0xc8a173, 0.9), 15.1, slabY, -7.2);
    box(g, 6.6, 0.18, 12.65, mat(0xc8a173, 0.9), 15.1, slabY, 5.875);
    if (floor === 2) /* packed roof cover over the meeting wing too */
      box(g, 5.8, 0.18, 4.8, mat(0x8a7f68, 0.9), 24.7, slabY, 0);
    /* outer walls with real windows (2 per room + corridor ends) */
    [-1, 1].forEach(function (side) {
      /* windows for EVERY upper slot (facade complete even where a
         room is not built yet), matched inside/outside */
      var ops = [];
      [-18, -9.5, -0.5, 8.5, 17.5].forEach(function (cx) {
        ops.push({ cx: cx - 2.2, w: 1.6 }, { cx: cx + 2.2, w: 1.6 });
      });
      windowWallX(g, -22, 22, side * 12, Y, ops);
    });
    windowWallZ(g, -12, 12, -22, Y, [{ cz: -7, w: 1.6 }, { cz: 7, w: 1.6 }], null);
    /* East wall: room windows plus the staircase/landing window at
       the corridor end — real see-through glass with the same
       packed frame/sill/header/mullions, facing east toward the
       annex/courtyard side (windowWallZ glass is depthWrite-off
       and floor-tagged, so no flicker / top-view mismatch). */
    windowWallZ(g, -12, 12, STAIRCASE_WINDOW.wallX, Y,
      [{ cz: -7, w: 1.6 },
       { cz: STAIRCASE_WINDOW.centerZ, w: STAIRCASE_WINDOW.widthM },
       { cz: 7, w: 1.6 }], null);
    /* partitions + corridor walls + animated doors */
    [-14, -5, 4, 13].forEach(function (px) {
      segWall(g, px, -7, T, 10, Y); segWall(g, px, 7, T, 10, Y);
    });
    [-1, 1].forEach(function (side) {
      var centers = rooms.filter(function (p) { return p.side === side; })
        .map(function (p) { return p.cx; });
      /* both rooms nearest the staircase always have a door gap,
         even before an agent occupies them */
      STAIR_SIDE_ROOMS.filter(function (s) { return s.side === side; })
        .forEach(function (s) {
          if (centers.indexOf(s.cx) < 0) centers.push(s.cx);
        });
      corridorWall(g, -22, 22, side * 2, Y, centers);
    });
    rooms.forEach(function (p) { roomDoor(p, 'floor' + floor + '-room-' + (p.index + 1)); });
    STAIR_SIDE_ROOMS.forEach(function (s) {
      var occupied = rooms.some(function (p) {
        return p.cx === s.cx && p.side === s.side;
      });
      if (!occupied)
        roomDoor({ cx: s.cx, side: s.side, y: Y },
          'floor' + floor + '-stair-room-' + (s.side < 0 ? 'n' : 's'));
    });
    /* corridor camera + plants + sign */
    cameraUnit(g, -20.5, Y + 2.85, 1.4, Math.atan2(20, -1.4),
      'CAM \u00b7 Floor ' + floor + ' Corridor');
    /* staircase cam above the landing at this floor's ceiling
       height, looking down the flight (staircaseCctvFrame) */
    var stairCam = staircaseCctvFrame(floor);
    cameraUnit(g, stairCam.pos.x, stairCam.pos.y, stairCam.pos.z,
      Math.atan2(stairCam.look.x - stairCam.pos.x,
        stairCam.look.z - stairCam.pos.z),
      'CAM \u00b7 Staircase Floor ' + floor);
    plant(g, -20.9, -1.25, 0.9, Y); addCollider(-20.9, -1.25, 0.55, 0.55, Y);
    plant(g, 20.9, 1.25, 0.9, Y); addCollider(20.9, 1.25, 0.55, 0.55, Y);
    roomTopSign(g, 'Floor ' + floor, 'Agent offices', '#51606f', 0, Y + 3.0, 0, null, 5);
    /* staircase flight from floor below: 12 steps rising east along
       the hallway north lane, landing, railings both sides */
    var sg = new THREE.Group(); scene.add(sg);
    var baseY = Y - SCALING_STD.floorHeightM;
    for (var s2 = 0; s2 < 12; s2++) {
      var topY = baseY + (s2 + 1) * (SCALING_STD.floorHeightM / 12);
      box(sg, 0.46, topY - baseY, STAIRWELL.widthM, mat(0x8a939e, 0.85),
        12.35 + s2 * 0.46, (baseY + topY) / 2, STAIRWELL.centerZ);
    }
    box(sg, 1.5, 0.16, STAIRWELL.widthM, mat(0x8a939e, 0.85), 18.05, Y - 0.08, STAIRWELL.centerZ);
    [-1.92, STAIRWELL.southRailZ].forEach(function (rz) {
      var rail = box(sg, 6.1, 0.06, 0.06, mat(STEEL, 0.4, 0.6), 15.1, baseY + 2.75, rz);
      rail.rotation.z = Math.atan2(SCALING_STD.floorHeightM, 5.52);
      for (var b = 0; b < 6; b++)
        box(sg, 0.05, 1.0, 0.05, mat(STEEL, 0.4, 0.6),
          12.6 + b * 1.0, baseY + 0.9 + b * 0.6, rz);
      /* stairwell guard on the upper floor: south guard stops at
         guardMaxX so the landing exit into the corridor stays open */
      if (rz === -1.92) box(g, 6.6, 0.06, 0.06, mat(STEEL, 0.4, 0.6), 15.1, Y + 1.0, -2.15);
      else box(g, 3.8, 0.06, 0.06, mat(STEEL, 0.4, 0.6), 15.0, Y + 1.0, STAIRWELL.guardZ);
    });
    roomTopSign(sg, 'Stairs \u2191 Floor ' + floor, '', '#f5b93f',
      14.7, baseY + 3.1, STAIRWELL.centerZ, null, 3.6);
    /* stair colliders: THIN rail colliders only (fat ones + the
       corridor-wall colliders left ~0.1m of free centre lane and the
       player could not climb). South rail covers the flight, not the
       landing exit; upper guard blocks falling into the opening from
       the corridor, with the exit gap east of guardMaxX. */
    addCollider(14.6, STAIRWELL.southRailZ, 5.0, 0.08, baseY);
    addCollider(15.0, STAIRWELL.guardZ, 3.8, 0.08, Y); /* gap west: entry to next flight; gap east: landing exit */
  }
  if (SCALING.strategy === 'floor')
    for (var fl = 2; fl <= SCALING.floors; fl++) buildUpperFloor(fl);
  /* Floor cutaway: NO both-floors view (transparent slab bottom).
     Selected floor top-open; building layers below stay present as
     packed walls under the opaque slab; only the selected floor's
     rooms/agents show in Top View (walk always shows the real
     building). Agents matched by current height. */
  function setFloorView(state) {
    state = Math.max(1, Math.min(SCALING.floors || 1, Number(state) || 1));
    floorView = state;
    var walk = typeof viewMode !== 'undefined' && viewMode === 'walk';
    Object.keys(floorGroups).forEach(function (f) {
      floorGroups[f].visible = walk || floorVisible(state, +f);
    });
    SLOTS.forEach(function (pl, slot) {
      if (roomGroups[slot])
        roomGroups[slot].visible = walk || pl.floor === state;
    });
    if (typeof topBlend !== 'undefined' && typeof applyTopBlend === 'function')
      applyTopBlend(topBlend); /* packed walls below, top-open selected floor */
    if (typeof animatedAgents !== 'undefined') animatedAgents.forEach(function (an) {
      var y = an.baseY || 0;
      try { y = agentWorldPos(an).y; } catch (e) {}
      var fl = Math.max(1, Math.round(y / SCALING_STD.floorHeightM) + 1);
      an.group.visible = walk || fl === state || !!an.offlineHidden;
      if (an.offlineHidden) an.group.visible = false;
    });
    return floorView;
  }
  var movingCars = [];
  /* ===== CITY COORDINATE PLAN (single source of truth, metres) =====
     Roads sit in the gaps between plots; footpaths separate road from plot.
     South road z[16,23] · North road z[-24,-17] · West road x[-38,-31] ·
     East road x[35,42]. Lane centrelines: south z=17.75 / 21.25,
     east x=42.75 / 46.25. Moving cars stay inside their road segment and
     never enter junction squares, plots, parking or footpaths. */
  /* City shifts east with the campus: east road, footpaths, junction
     and east towers move by the scaling plan's neighbour shift so the
     annex buildings never overlap roads or neighbours. */
  var CITY_PLAN = cityPlanFor(SCALING);
  var EAST_SHIFT = CITY_PLAN.shift;
  var EAST_ROAD_X = CITY_PLAN.eastRoadX;
  var CITY = {
    roads: CITY_PLAN.roads, footpaths: CITY_PLAN.footpaths,
    plots: CITY_PLAN.plots, lanes: CITY_PLAN.lanes,
    bays: [], heights: { ground:-0.30, plot:-0.22, road:-0.16, parking:-0.14,
      footpath:-0.10, marking:-0.11, floor:0.02, rug:0.07 }
  };
  /* staff parking: simple LEFT/RIGHT rows flanking the meeting
     room wing — left/north row + right/south row, mirrored */
  [-10.2, -7.05, -3.9, 3.9, 7.05, 10.2].forEach(function (cz) { CITY.bays.push({ x1:23, x2:29.7, z1:cz - 1.5, z2:cz + 1.5 }); });
  CITY.bays.push({ x1:-29, x2:-24.5, z1:5.4, z2:9.0 }); /* owner bay */
  function rectsOverlap(a, b) { return a.x1 < b.x2 && b.x1 < a.x2 && a.z1 < b.z2 && b.z1 < a.z2; }
  window.__cityPlanCheck = function () {
    var issues = [];
    CITY.plots.forEach(function (pl) {
      CITY.roads.forEach(function (r) { if (rectsOverlap(pl, r)) issues.push(pl.n + ' overlaps road ' + r.n); });
      CITY.footpaths.forEach(function (f) { if (rectsOverlap(pl, f)) issues.push(pl.n + ' overlaps footpath'); });
    });
    for (var i = 0; i < CITY.plots.length; i++) for (var j = i + 1; j < CITY.plots.length; j++)
      if (rectsOverlap(CITY.plots[i], CITY.plots[j])) issues.push(CITY.plots[i].n + ' overlaps ' + CITY.plots[j].n);
    movingCars.forEach(function (c, ci) {
      var x = c.g.position.x, z = c.g.position.z;
      var box = c.axis === 'z' ? {x1:x-0.95,x2:x+0.95,z1:z-2.2,z2:z+2.2}
                               : {x1:x-2.2,x2:x+2.2,z1:z-0.95,z2:z+0.95};
      CITY.plots.forEach(function (pl) { if (rectsOverlap(box, pl)) issues.push('car' + ci + ' on plot ' + pl.n); });
      CITY.bays.forEach(function (b) { if (rectsOverlap(box, b)) issues.push('car' + ci + ' in a parking bay'); });
      movingCars.forEach(function (d, di) {
        if (di <= ci) return;
        var dx = d.g.position.x, dz = d.g.position.z;
        var db = d.axis === 'z' ? {x1:dx-0.95,x2:dx+0.95,z1:dz-2.2,z2:dz+2.2}
                                : {x1:dx-2.2,x2:dx+2.2,z1:dz-0.95,z2:dz+0.95};
        if (rectsOverlap(box, db)) issues.push('car' + ci + ' overlaps car' + di);
      });
    });
    return { ok: issues.length === 0, issues: issues,
      roads: CITY.roads.length, plots: CITY.plots.length, lanes: CITY.lanes.length,
      bays: CITY.bays.length, movingCars: movingCars.length, heights: CITY.heights };
  };
  /* ================= Exterior: HQ entrance, path, parking, trees ================= */
  (function exterior() {
    /* entrance steps + pathway to the west lobby door */
    [0, 1, 2].forEach(function (i) {
      box(scene, 0.55, 0.14, 3.6, mat(0xcfc8b8, 0.9), -22.55 - i * 0.5, 0.02 - i * 0.045, 0);
    });
    box(scene, 5.2, 0.06, 3.4, mat(0xd8d2c4, 0.95), -25.4, -0.13, 0);
    /* HQ sign: freestanding by the path + on the west wall */
    var hqTex = canvasTex(760, 300, function (ctx, w, h) {
      ctx.fillStyle = '#141a24'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff'; ctx.font = '800 118px Arial'; ctx.textAlign = 'center';
      ctx.fillText((CFG.company || 'Clan HQ').slice(0, 22), w / 2, 150);
      ctx.fillStyle = '#c9d5e5'; ctx.font = '600 44px Arial';
      ctx.fillText('Agent Office', w / 2, 228); ctx.textAlign = 'left';
    });
    [-1.15, 1.15].forEach(function (dz) { cyl(scene, 0.06, 0.06, 1.5, mat(CHARCOAL, 0.5, 0.5), -24.6, 0.55, 3.6 + dz); });
    box(scene, 0.12, 1.15, 2.9, mat(TRIM, 0.5), -24.6, 1.75, 3.6);
    plane(scene, 2.75, 1.05, texMat(hqTex, true), -24.68, 1.75, 3.6, -Math.PI / 2);
    mainBanner(plane(scene, 3.4, 1.3, texMat(hqTex, true), -22.16, 2.9, 0, -Math.PI / 2));
    /* staff parking: LEFT row north of meeting room + RIGHT row
       south of meeting room, mirrored + street edge south */
    var parkTex = canvasTex(512, 1024, function (ctx, w, h) {
      ctx.fillStyle = '#3c434c'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 7;
      for (var i = 0; i <= 3; i++) {
        ctx.beginPath(); ctx.moveTo(30, 30 + i * 321); ctx.lineTo(w - 30, 30 + i * 321); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(30, 30); ctx.lineTo(30, h - 30); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(w - 30, 30); ctx.lineTo(w - 30, h - 30); ctx.stroke();
    });
    box(scene, 6.7, 0.06, 9.3, new THREE.MeshLambertMaterial({ map: parkTex }), 26.35, -0.17, -7.05); /* LEFT row x[23,29.7] z[-11.7,-2.4] */
    box(scene, 6.7, 0.06, 9.3, new THREE.MeshLambertMaterial({ map: parkTex }), 26.35, -0.17, 7.05); /* RIGHT row x[23,29.7] z[2.4,11.7] */
    var streetTex = canvasTex(1024, 128, function (ctx, w, h) {
      ctx.fillStyle = '#343a42'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#f5d76e';
      for (var x = 20; x < w; x += 110) ctx.fillRect(x, h / 2 - 5, 62, 10);
      ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillRect(0, 8, w, 6); ctx.fillRect(0, h - 14, w, 6);
    });
    streetTex.wrapS = THREE.RepeatWrapping; streetTex.repeat.set(3, 1);
    box(scene, 102 + EAST_SHIFT, 0.06, 7, new THREE.MeshLambertMaterial({ map: streetTex, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }), 13 + EAST_SHIFT / 2, -0.19, 19.5);
    box(scene, 102 + EAST_SHIFT, 0.08, 1.2, offsetMat(0xb9b2a2, 2), 13 + EAST_SHIFT / 2, -0.14, 15.4);
    /* trees around the building */
    function tree(x, z, sc) {
      var g = new THREE.Group(); g.position.set(x, -0.22, z); g.scale.setScalar(sc); scene.add(g);
      cyl(g, 0.95, 1.05, 0.14, mat(0x8a939e, 0.9), 0, 0.07, 0, 18); /* planter ring */
      cyl(g, 0.82, 0.88, 0.1, mat(0x5b4632, 1), 0, 0.16, 0, 18); /* mulch */
      cyl(g, 0.7, 0.78, 0.08, mat(0x6f9a5e, 1), 0, 0.22, 0, 18); /* grass */
      cyl(g, 0.08, 0.19, 2.0, mat(0x5b4632, 0.95), 0, 1.15, 0); /* trunk */
      cyl(g, 0.16, 0.24, 0.35, mat(0x4a3826, 0.95), 0, 0.32, 0); /* root flare */
      [[0.55, 0.3], [-0.6, 0.2], [0.15, -0.65], [-0.25, 0.6], [0.5, -0.45]].forEach(function (b) {
        var branch = cyl(g, 0.03, 0.065, 1.15, mat(0x5b4632, 0.95), b[0] * 0.55, 2.3, b[1] * 0.55);
        branch.rotation.z = -b[0] * 0.95; branch.rotation.x = b[1] * 0.95;
      });
      var greens = [0x2f6d3a, 0x3a7d44, 0x4c9455, 0x5da866, 0x357a40, 0x6db36a];
      [[0, 3.15, 0, 1.6], [0.78, 2.65, 0.32, 1.2], [-0.76, 2.7, -0.32, 1.15],
       [0.28, 2.55, -0.72, 1.05], [-0.34, 2.6, 0.68, 1.1], [0, 3.65, 0.12, 1.15],
       [0.62, 3.25, -0.5, 0.95], [-0.6, 3.3, 0.45, 0.9], [0.1, 2.85, 0.75, 0.9]
      ].forEach(function (f, i) {
        var leaf = sph(g, 0.55, mat(greens[i % greens.length], 0.95), f[0], f[1], f[2]);
        leaf.scale.set(f[3], f[3] * 0.86, f[3]);
        leaf.castShadow = true;
      });
      return g;
    }
    [[-23.5, -14.9, 1.0], [-27, 12.2, 0.9], [-15, -14.9, 1.15], [-3, -14.9, 1.0], [9, -14.9, 1.1],
     [20, -14.9, 1.0], [-15, -14.9, 0.85], [2, -14.9, 0.9], [16, -14.9, 0.85], [26, -13.2, 1.0],
     [-28.5, -13.5, 0.95], [EAST_ROAD_X - 3.5, -13.2, 0.9], [EAST_ROAD_X - 3.5, 13.2, 0.9]
    ].forEach(function (t) { tree(t[0], t[1], t[2]); });

    /* ---- cars: moving traffic, parked agent cars, owner premium car ---- */
    function makeCar(color, suv, premium) {
      var g = new THREE.Group();
      var paint = mat(color, 0.35, 0.4);
      rbox(g, 4.25, 0.6, 1.82, 0.14, paint, 0, 0.58, 0);
      rbox(g, 4.35, 0.22, 1.86, 0.08, mat(0x1c1f26, 0.6), 0, 0.3, 0);
      var cabinH = suv ? 0.78 : 0.56;
      rbox(g, suv ? 2.5 : 2.15, cabinH, 1.66, 0.16, mat(0x18222e, 0.25, 0.4), suv ? -0.25 : -0.18, 0.88 + cabinH / 2, 0);
      rbox(g, suv ? 2.3 : 1.95, 0.09, 1.58, 0.04, paint, suv ? -0.25 : -0.18, 0.92 + cabinH, 0);
      box(g, 0.1, 0.3, 1.3, mat(0x111827, 0.5), 2.14, 0.55, 0); /* grille */
      var headMat = new THREE.MeshLambertMaterial({ color: 0xfff6d8, emissive: 0xffedb5, emissiveIntensity: 1.5 });
      var tailMat = new THREE.MeshLambertMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 1.2 });
      [-0.58, 0.58].forEach(function (dz) {
        sph(g, 0.11, headMat, 2.16, 0.68, dz).scale.set(0.55, 0.8, 1.25);
        box(g, 0.06, 0.13, 0.42, tailMat, -2.16, 0.7, dz);
        box(g, 0.22, 0.07, 0.12, paint, 0.72, 1.08, dz * 1.62); /* mirrors */
      });
      if (premium) {
        box(g, 4.3, 0.07, 1.88, mat(0xf5b93f, 0.4, 0.6), 0, 0.82, 0);
        box(g, 0.5, 0.16, 0.06, mat(0xf5b93f, 0.4, 0.6), -2.18, 0.42, 0);
      }
      var wheels = [];
      [[1.38, 0.84], [1.38, -0.84], [-1.38, 0.84], [-1.38, -0.84]].forEach(function (wp) {
        var wg = new THREE.Group(); wg.position.set(wp[0], 0.35, wp[1]); g.add(wg);
        var tyre = cyl(wg, 0.35, 0.35, 0.24, mat(0x14171c, 0.85), 0, 0, 0, 18);
        tyre.rotation.x = Math.PI / 2;
        var hub = cyl(wg, 0.17, 0.17, 0.26, mat(0xc7ced8, 0.35, 0.7), 0, 0, 0, 12);
        hub.rotation.x = Math.PI / 2;
        wheels.push(wg);
      });
      g.traverse(function (o) { if (o.isMesh) o.castShadow = true; });
      g.userData.wheels = wheels;
      return g;
    }
    var trafficColors = [0xb91c1c, 0x1d4ed8, 0xe5e7eb, 0x374151, 0x0e7c86, 0xf59e0b, 0x6d28d9, 0x15803d];
    /* Lane-bound traffic from CITY.lanes: equal spacing + equal speed per
       lane keeps a constant >=11m gap; cars wrap inside their segment and
       never enter junctions, plots or parking. */
    CITY.lanes.forEach(function (lane, li) {
      var count = lane.axis === 'x' ? 4 : 2;
      var span = lane.max - lane.min;
      for (var ci = 0; ci < count; ci++) {
        var car = makeCar(trafficColors[(li * 3 + ci) % trafficColors.length], ci % 3 === 0, false);
        var along = lane.min + span * (ci + 0.5) / count;
        if (lane.axis === 'x') {
          car.position.set(along, -0.16, lane.at);
          car.rotation.y = lane.dir > 0 ? 0 : Math.PI;
        } else {
          car.position.set(lane.at, -0.16, along);
          car.rotation.y = lane.dir > 0 ? -Math.PI / 2 : Math.PI / 2;
        }
        car.userData.dynamic = true;
        scene.add(car);
        movingCars.push({ g: car, dir: lane.dir, speed: lane.axis === 'x' ? 8 : 7,
          axis: lane.axis, min: lane.min, max: lane.max });
      }
    });
    /* parked cars: LEFT row north of meeting room, RIGHT row south
       of meeting room (mirrored); owner bay stays west by door */
    var bayNames = AGENTS.filter(function (a) { return !a.deskIndex && a.roomSlot < 6; })
      .map(function (a) { return a.project; }).slice(0, 6);
    var leftSlots = [-10.2, -7.05, -3.9], rightSlots = [3.9, 7.05, 10.2];
    var leftCount = Math.ceil(bayNames.length / 2);
    bayNames.forEach(function (name, i) {
      var left = i < leftCount;
      var z = left ? leftSlots[i] : rightSlots[i - leftCount];
      var car = makeCar(trafficColors[(i * 3) % trafficColors.length], i % 2 === 0, false);
      car.position.set(26.35, -0.14, z);
      car.rotation.y = left ? 0 : Math.PI;
      scene.add(car);
      var labelTex = canvasTex(420, 96, function (ctx, w, h) {
        ctx.fillStyle = 'rgba(10,14,20,0.88)'; ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#f5b93f'; ctx.lineWidth = 5; ctx.strokeRect(4, 4, w - 8, h - 8);
        ctx.fillStyle = '#ffffff'; ctx.font = '700 40px Arial'; ctx.textAlign = 'center';
        ctx.fillText(name, w / 2, 62); ctx.textAlign = 'left';
      });
      var signX = left ? 23.35 : 29.35;
      var sign = plane(scene, 2.5, 0.57, texMat(labelTex, false), signX, 0.55, z, left ? Math.PI / 2 : -Math.PI / 2);
      sign.rotation.x = -0.18;
      cyl(scene, 0.035, 0.035, 0.55, mat(CHARCOAL, 0.5, 0.5), left ? 23.3 : 29.4, 0.12, z);
    });
    /* Owner premium car in the reserved bay near the entrance */
    box(scene, 4.5, 0.06, 3.6, mat(0x3c434c, 0.95), -26.75, -0.17, 7.2);
    var ownerCar = makeCar(0x111827, true, true);
    ownerCar.position.set(-26.75, -0.14, 7.2);
    ownerCar.rotation.y = 0;
    scene.add(ownerCar);
    var mdTex = canvasTex(760, 150, function (ctx, w, h) {
      ctx.fillStyle = '#141a24'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#f5b93f'; ctx.lineWidth = 7; ctx.strokeRect(6, 6, w - 12, h - 12);
      ctx.fillStyle = '#ffffff'; ctx.font = '800 52px Arial'; ctx.textAlign = 'center';
      ctx.fillText(OWNER.name + ' \u00b7 ' + OWNER.title, w / 2, 94); ctx.textAlign = 'left';
    });
    [-1.5, 1.5].forEach(function (dx) { cyl(scene, 0.04, 0.04, 1.1, mat(CHARCOAL, 0.5, 0.5), -26.75 + dx, 0.4, 9.55); });
    plane(scene, 3.6, 0.71, texMat(mdTex, true), -26.75, 1.25, 9.55, Math.PI);
    /* street lights along the road */
    for (var lx = -36; lx <= 36 + EAST_SHIFT; lx += 12) {
      if (Math.abs(lx + 25.5) < 3) continue; /* campus path connector */
      cyl(scene, 0.07, 0.09, 4.7, mat(0x374151, 0.5, 0.5), lx, 2.25, 15.4);
      box(scene, 0.09, 0.09, 1.5, mat(0x374151, 0.5, 0.5), lx, 4.6, 16.15);
      box(scene, 0.34, 0.1, 0.55, new THREE.MeshLambertMaterial({
        color: 0xfff3d6, emissive: 0xffdf9e, emissiveIntensity: 1.3 }), lx, 4.55, 16.8);
    }
    /* ---- planned city: road grid, plots, park, varied buildings ---- */
    function roadPlane(wdt, dep, x, z, vertical) {
      var tex = canvasTex(1024, 128, function (ctx, w, h) {
        ctx.fillStyle = '#333943'; ctx.fillRect(0, 0, w, h);
        for (var n = 0; n < 900; n++) {
          ctx.fillStyle = 'rgba(255,255,255,' + (Math.random() * 0.05) + ')';
          ctx.fillRect(Math.random() * w, Math.random() * h, 3, 2);
        }
        ctx.fillStyle = '#f5d76e';
        for (var dx = 20; dx < w; dx += 110) ctx.fillRect(dx, h / 2 - 5, 62, 10);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.fillRect(0, 8, w, 6); ctx.fillRect(0, h - 14, w, 6);
      });
      tex.wrapS = THREE.RepeatWrapping; tex.repeat.set(Math.max(1, Math.round((vertical ? dep : wdt) / 28)), 1);
      var m = box(scene, wdt, 0.06, dep, new THREE.MeshLambertMaterial({ map: tex, polygonOffset: true, polygonOffsetFactor: vertical ? 1 : 2, polygonOffsetUnits: vertical ? 1 : 2 }), x, -0.19, z);
      if (vertical) m.rotation.y = Math.PI / 2;
      m.receiveShadow = true;
      return m;
    }
    /* north street, west + east side streets (main road already south) */
    roadPlane(86 + EAST_SHIFT, 7, 5 + EAST_SHIFT / 2, -20.5, false);
    box(scene, 86 + EAST_SHIFT, 0.08, 1.2, offsetMat(0xb9b2a2, 2), 5 + EAST_SHIFT / 2, -0.14, -16.4);
    box(scene, 86 + EAST_SHIFT, 0.08, 1.2, offsetMat(0xb9b2a2, 2), 5 + EAST_SHIFT / 2, -0.14, -24.6);
    roadPlane(47, 7, -34.5, -0.5, true);
    box(scene, 1.2, 0.08, 47, offsetMat(0xb9b2a2, 1), -30.4, -0.14, -0.5);
    box(scene, 1.2, 0.08, 47, offsetMat(0xb9b2a2, 1), -38.6, -0.14, -0.5);
    roadPlane(68, 7, EAST_ROAD_X + 3.5, 10, true);
    box(scene, 1.2, 0.08, 68, offsetMat(0xb9b2a2, 1), EAST_ROAD_X - 0.6, -0.14, 10);
    box(scene, 1.2, 0.08, 68, offsetMat(0xb9b2a2, 1), EAST_ROAD_X + 7.6, -0.14, 10);
    box(scene, 102 + EAST_SHIFT, 0.08, 1.2, offsetMat(0xb9b2a2, 2), 13 + EAST_SHIFT / 2, -0.14, 23.6);
    /* junction: zebra crossings where east street meets the main road */
    for (var zi = 0; zi < 6; zi++) {
      box(scene, 2.6, 0.03, 0.55, offsetMat(0xf3f4f6, -4), EAST_ROAD_X - 1.8, -0.125, 16.8 + zi * 1.08);
      box(scene, 0.55, 0.03, 2.6, offsetMat(0xf3f4f6, -4), EAST_ROAD_X + 0.8 + zi * 1.08, -0.125, 14.6);
      box(scene, 2.6, 0.03, 0.55, offsetMat(0xf3f4f6, -4), -29.6, -0.125, 16.8 + zi * 1.08);
    }
    /* traffic light at the junction */
    cyl(scene, 0.06, 0.08, 3.6, mat(0x374151, 0.5, 0.5), EAST_ROAD_X - 0.6, 1.7, 15.4);
    box(scene, 0.34, 0.95, 0.3, mat(0x1c1f26, 0.6), EAST_ROAD_X - 0.6, 3.63, 15.4);
    window.__trafficMats = [0xef4444, 0xf59e0b, 0x22c55e].map(function (c, i) {
      var m = new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: i === 2 ? 1.6 : 0.12 });
      sph(scene, 0.1, m, EAST_ROAD_X - 0.6, 3.93 - i * 0.3, 15.58);
      return m;
    });
    /* ===== Proper four-way crossroads at east x south roads =====
       Zebra on all four arms, stop lines, lane arrows, kerb ramps,
       traffic lights on all four corners cycling EW / NS. */
    window.__lightsEW = [window.__trafficMats];
    window.__lightsNS = [];
    function trafficLight(x, z, faceYaw, list) {
      cyl(scene, 0.06, 0.08, 3.6, mat(0x374151, 0.5, 0.5), x, 1.7, z);
      var head = box(scene, 0.34, 0.95, 0.3, mat(0x1c1f26, 0.6), x, 3.63, z);
      head.rotation.y = faceYaw;
      var mats = [0xef4444, 0xf59e0b, 0x22c55e].map(function (c, i) {
        var m = new THREE.MeshLambertMaterial({ color: c, emissive: c, emissiveIntensity: 0.12 });
        sph(scene, 0.1, m, x + Math.sin(faceYaw) * 0.18, 3.93 - i * 0.3, z + Math.cos(faceYaw) * 0.18);
        return m;
      });
      list.push(mats);
    }
    trafficLight(EAST_ROAD_X + 7.6, 15.4, Math.PI, window.__lightsNS);
    trafficLight(EAST_ROAD_X - 0.6, 23.6, 0, window.__lightsNS);
    trafficLight(EAST_ROAD_X + 7.6, 23.6, Math.PI, window.__lightsEW);
    for (var zi2 = 0; zi2 < 6; zi2++) {
      /* east arm zebra + south arm zebra (west + north arms above) */
      box(scene, 2.6, 0.03, 0.55, offsetMat(0xf3f4f6, -4), EAST_ROAD_X + 8.8, -0.125, 16.8 + zi2 * 1.08);
      box(scene, 0.55, 0.03, 2.6, offsetMat(0xf3f4f6, -4), EAST_ROAD_X + 0.8 + zi2 * 1.08, -0.125, 24.6);
    }
    /* stop lines */
    box(scene, 0.45, 0.03, 3.2, offsetMat(0xffffff, -4), EAST_ROAD_X - 2.4, -0.125, 17.75);
    box(scene, 0.45, 0.03, 3.2, offsetMat(0xffffff, -4), EAST_ROAD_X + 9.4, -0.125, 21.25);
    box(scene, 3.2, 0.03, 0.45, offsetMat(0xffffff, -4), EAST_ROAD_X + 5.25, -0.125, 13.8);
    box(scene, 3.2, 0.03, 0.45, offsetMat(0xffffff, -4), EAST_ROAD_X + 1.75, -0.125, 25.4);
    /* lane arrows */
    function laneArrow(x, z, yaw) {
      var g = new THREE.Group(); g.position.set(x, -0.12, z); g.rotation.y = yaw; scene.add(g);
      box(g, 1.5, 0.03, 0.34, offsetMat(0xffffff, -4), -0.3, 0, 0);
      var tip = cyl(g, 0.02, 0.52, 0.03, offsetMat(0xffffff, -4), 0.75, 0, 0, 3);
      tip.rotation.y = Math.PI / 2;
    }
    laneArrow(EAST_ROAD_X - 5.5, 17.75, 0); laneArrow(EAST_ROAD_X + 12.5, 21.25, Math.PI);
    laneArrow(EAST_ROAD_X + 5.25, 10.5, Math.PI / 2); laneArrow(EAST_ROAD_X + 1.75, 28.5, -Math.PI / 2);
    /* kerb ramps at the four corners */
    [[EAST_ROAD_X - 0.6, 15.4], [EAST_ROAD_X + 7.6, 15.4], [EAST_ROAD_X - 0.6, 23.6], [EAST_ROAD_X + 7.6, 23.6]].forEach(function (c) {
      var ramp = box(scene, 1.1, 0.07, 1.1, mat(0xcac2ae, 0.95), c[0], -0.13, c[1]);
      ramp.rotation.z = c[0] < EAST_ROAD_X + 3 ? 0.1 : -0.1;
      ramp.rotation.x = c[1] < 19 ? -0.1 : 0.1;
    });
    /* turning cars: eastbound approach -> left-turn arc -> northbound lane.
       Path is sampled straight + quarter arc + straight; cars stop at the
       stop line on red and keep a minimum gap to the car ahead. */
    window.__turnCars = [];
    (function turningCars() {
      var pts = [];
      for (var x = EAST_ROAD_X - 11; x <= EAST_ROAD_X - 0.75; x += 1.25) pts.push({ x: x, z: 17.75 });
      for (var ai = 1; ai <= 10; ai++) {
        var ang = Math.PI / 2 * (1 - ai / 10);
        pts.push({ x: EAST_ROAD_X - 0.75 + 2.5 * Math.cos(ang), z: 15.25 + 2.5 * Math.sin(ang) });
      }
      for (var z = 13.75; z >= -16; z -= 1.5) pts.push({ x: EAST_ROAD_X + 1.75, z: z });
      var cum = [0];
      for (var pi = 1; pi < pts.length; pi++)
        cum.push(cum[pi - 1] + Math.hypot(pts[pi].x - pts[pi - 1].x, pts[pi].z - pts[pi - 1].z));
      var total = cum[cum.length - 1];
      var stopS = 32.6 - 24;
      [0.12, 0.62].forEach(function (frac, i) {
        var car = makeCar([0x0e7c86, 0xf59e0b][i], i === 0, false);
        car.userData.dynamic = true;
        scene.add(car);
        window.__turnCars.push({ g: car, pts: pts, cum: cum, total: total,
          s: total * frac, speed: 6.5, stopS: stopS });
        movingCars.push({ g: car, dir: 1, speed: 6.5, axis: 'turn', min: 0, max: total });
      });
    })();
    /* park / plaza plot south-west: lawn, paths, fountain, benches, flower beds */
    box(scene, 21, 0.08, 17, mat(0x6f9a5e, 1), -19, -0.22, 33.5);
    box(scene, 21, 0.05, 2.2, mat(0xd8d2c4, 0.95), -19, -0.145, 33.5);
    box(scene, 2.2, 0.05, 17, mat(0xd8d2c4, 0.95), -19, -0.145, 33.5);
    cyl(scene, 2.3, 2.5, 0.55, mat(0xcfc8b8, 0.85), -19, 0.1, 33.5, 24);
    cyl(scene, 2.05, 2.05, 0.12, new THREE.MeshLambertMaterial({
      color: 0x7cc4e8, emissive: 0x3d7ea6, emissiveIntensity: 0.35 }), -19, 0.42, 33.5, 24);
    cyl(scene, 0.16, 0.24, 1.1, mat(0xcfc8b8, 0.85), -19, 0.75, 33.5);
    sph(scene, 0.34, new THREE.MeshLambertMaterial({
      color: 0xbfe3f5, emissive: 0x6db3d8, emissiveIntensity: 0.5 }), -19, 1.45, 33.5);
    [[-26, 29.5], [-14, 29.5], [-26, 37.5], [-14, 37.5]].forEach(function (b) {
      box(scene, 2.0, 0.12, 0.55, mat(0x8a6a48, 0.8), b[0], 0.32, b[1]);
      box(scene, 2.0, 0.5, 0.1, mat(0x8a6a48, 0.8), b[0], 0.62, b[1] - 0.28);
      box(scene, 0.12, 0.32, 0.5, mat(CHARCOAL, 0.6), b[0] - 0.85, 0.14, b[1]);
      box(scene, 0.12, 0.32, 0.5, mat(CHARCOAL, 0.6), b[0] + 0.85, 0.14, b[1]);
    });
    [[-26.5, 33.5, 0xec4899], [-11.5, 33.5, 0xfacc15], [-19, 27.6, 0xef4444]].forEach(function (bed) {
      box(scene, 3.4, 0.22, 1.1, mat(0x5b4632, 0.95), bed[0], 0.02, bed[1]);
      for (var fi = 0; fi < 9; fi++) {
        sph(scene, 0.13, mat(bed[2], 0.8), bed[0] - 1.4 + fi * 0.35, 0.24, bed[1] + (fi % 2 ? 0.22 : -0.22));
        sph(scene, 0.15, mat(0x3a7d44, 0.9), bed[0] - 1.4 + fi * 0.35, 0.17, bed[1]);
      }
    });
    [[-27.5, 27.5, 1.1], [-10.5, 27.5, 1.0], [-27.5, 39.5, 1.05], [-10.5, 39.5, 1.15],
     [-24, 30.5, 0.85], [-14, 36.5, 0.9], [-24, 36.5, 0.9], [-14, 30.5, 0.85]
    ].forEach(function (t) { tree(t[0], t[1], t[2]); });
    /* hedges along HQ plot edges */
    [[-24.6, 11.8, 0.5, 4.4]] /* no south hedge: campus path lane stays clear */.forEach(function (hg) {
      rbox(scene, hg[2], 0.55, hg[3], 0.18, mat(0x357a40, 0.95), hg[0], 0.12, hg[1]);
    });
    /* entrance canopy over the west lobby door */
    box(scene, 2.2, 0.14, 4.6, mat(0x2b3442, 0.5, 0.4), -23.1, 2.95, 0);
    box(scene, 2.2, 0.07, 4.6, mat(0xf5b93f, 0.5, 0.4), -23.1, 2.85, 0);
    [-2.0, 2.0].forEach(function (dz) {
      cyl(scene, 0.05, 0.05, 2.9, mat(STEEL, 0.4, 0.6), -24.05, 1.45, dz);
    });
    /* varied neighbouring buildings, each on its own plot with setback */
    function tower(x, z, wdt, dep, hgt, style) {
      var styles = {
        glass: { base: '#5d7d94', frame: '#2e4256', glass: ['#dff1fb', '#7fb2d4', '#3d6a8c'] },
        stone: { base: '#c9bfa8', frame: '#6b5f49', glass: ['#e8f2f8', '#8fb0c4', '#56788e'] },
        brick: { base: '#a9715a', frame: '#5f3d2e', glass: ['#f4e9d8', '#c4a582', '#7d5f45'] },
        white: { base: '#e8eaec', frame: '#5b6672', glass: ['#eaf6fc', '#93bcd6', '#4d718c'] }
      };
      var st = styles[style] || styles.stone;
      var cols = Math.max(3, Math.round(wdt / 3.2)), rows = Math.max(3, Math.round(hgt / 4.2));
      var winTex = canvasTex(640, 640, function (ctx, w, h) {
        ctx.fillStyle = st.base; ctx.fillRect(0, 0, w, h);
        if (style === 'brick') {
          ctx.strokeStyle = 'rgba(90,50,35,0.35)'; ctx.lineWidth = 2;
          for (var by = 0; by < h; by += 26) { ctx.beginPath(); ctx.moveTo(0, by); ctx.lineTo(w, by); ctx.stroke(); }
        }
        var cw = w / cols, ch = h / rows;
        for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) {
          var wx = c * cw + cw * 0.24, wy = r * ch + ch * 0.22, ww = cw * 0.52, wh = ch * 0.5;
          var lit = (r * cols + c * 11 + Math.floor(Math.abs(x))) % 6 === 0;
          ctx.fillStyle = st.frame; ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
          var grad = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
          if (lit) { grad.addColorStop(0, '#fff3cf'); grad.addColorStop(1, '#f2c96b'); }
          else { grad.addColorStop(0, st.glass[0]); grad.addColorStop(0.5, st.glass[1]); grad.addColorStop(1, st.glass[2]); }
          ctx.fillStyle = grad; ctx.fillRect(wx, wy, ww, wh);
          ctx.fillStyle = 'rgba(255,255,255,0.45)';
          ctx.beginPath(); ctx.moveTo(wx + ww * 0.12, wy + wh); ctx.lineTo(wx + ww * 0.5, wy);
          ctx.lineTo(wx + ww * 0.72, wy); ctx.lineTo(wx + ww * 0.34, wy + wh); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = st.frame; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(wx + ww / 2, wy); ctx.lineTo(wx + ww / 2, wy + wh); ctx.stroke();
          ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(wx - 5, wy + wh + 4, ww + 10, 5);
        }
      });
      var m = new THREE.MeshLambertMaterial({ map: winTex });
      var roofM = mat(0x6b7280, 0.9);
      var t = new THREE.Mesh(new THREE.BoxGeometry(wdt, hgt, dep), [m, m, roofM, roofM, m, m]);
      t.position.set(x, hgt / 2 - 0.22, z);
      t.castShadow = true; t.receiveShadow = true;
      t.userData.neighbour = true; /* finished building: never top-scaled */
      scene.add(t);
      /* plot slab + lawn, separated heights (no coplanar flicker) */
      box(scene, wdt + 4, 0.08, dep + 4, offsetMat(0xb9b2a2, 4), x, -0.30, z).userData.neighbour = true;
      box(scene, wdt + 2.6, 0.06, dep + 2.6, offsetMat(0x7d9c6c, 3), x, -0.20, z).userData.neighbour = true;
      /* parapet, rooftop AC + water tank */
      box(scene, wdt + 0.4, 0.55, 0.3, mat(0x8a939e, 0.85), x, hgt + 0.1, z - dep / 2);
      box(scene, wdt + 0.4, 0.55, 0.3, mat(0x8a939e, 0.85), x, hgt + 0.1, z + dep / 2);
      box(scene, 0.3, 0.55, dep + 0.4, mat(0x8a939e, 0.85), x - wdt / 2, hgt + 0.1, z);
      box(scene, 0.3, 0.55, dep + 0.4, mat(0x8a939e, 0.85), x + wdt / 2, hgt + 0.1, z);
      box(scene, 1.9, 0.95, 1.5, mat(0x9aa3ad, 0.7), x - wdt / 4, hgt + 0.45, z - dep / 5);
      box(scene, 1.4, 0.75, 1.2, mat(0x8a939e, 0.7), x + wdt / 4, hgt + 0.35, z + dep / 5);
      if (hgt > 17) cyl(scene, 1.05, 1.05, 1.5, mat(0x4b5563, 0.7), x + wdt / 3.2, hgt + 0.75, z - dep / 3.4, 16);
      /* entrance canopy facing the nearest street (south side) */
      box(scene, 3.6, 0.16, 1.5, mat(0x2b3442, 0.5, 0.4), x, 2.7, z + dep / 2 + 0.7).userData.neighbour = true;
      box(scene, 2.4, 2.5, 0.14, mat(0x24313f, 0.35, 0.3), x, 1.1, z + dep / 2 + 0.05).userData.neighbour = true;
    }
    tower(-17, -34.5, 15, 12, 24, 'glass');
    tower(4, -35, 16, 13, 19, 'stone');
    tower(24, -34.5, 13, 12, 27, 'white');
    tower(-48.5, -6, 13, 14, 17, 'brick');
    tower(-48.5, 14, 12, 12, 12, 'stone');
    tower(58.5 + EAST_SHIFT, -8, 14, 13, 22, 'glass');
    tower(58.5 + EAST_SHIFT, 34, 13, 12, 15, 'white');
    tower(6, 34.5, 16, 12, 18, 'stone');
    tower(25, 35, 13, 12, 13, 'brick');
    CITY_PLAN.extraTowers.forEach(function (t, ti) {
      tower(t.x, t.z, t.w, t.d, t.h, ti % 2 ? 'white' : 'glass');
    });
    /* No distant silhouette ring: those plain transparent boxes read
       as unfinished square blocks beside the buildings (user feedback)
       and cost transparent overdraw. Finished neighbour towers +
       clouds carry the skyline. */
    if (!isSoftwareGL) {
      var cloudTex = canvasTex(384, 160, function (ctx, w, h) {
        [[110, 95, 62], [190, 78, 78], [275, 95, 60], [150, 105, 52], [240, 105, 50]].forEach(function (puff) {
          var grad = ctx.createRadialGradient(puff[0], puff[1], 6, puff[0], puff[1], puff[2]);
          grad.addColorStop(0, 'rgba(255,255,255,0.92)');
          grad.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = grad;
          ctx.beginPath(); ctx.arc(puff[0], puff[1], puff[2], 0, 7); ctx.fill();
        });
      });
      [[-70, 52, -80], [55, 58, -95], [90, 50, 30], [-95, 55, 45], [0, 62, -120]].forEach(function (cp) {
        var cloud = new THREE.Sprite(new THREE.SpriteMaterial({
          map: cloudTex, transparent: true, opacity: 0.85, depthWrite: false }));
        cloud.scale.set(46, 19, 1);
        cloud.position.set(cp[0], cp[1], cp[2]);
        scene.add(cloud);
      });
    }
    /* door frames on hallway doors */
    [-9.5, -0.5, 8.5, 17.5].forEach(function (cx) {
      [-1, 1].forEach(function (side) {
        [-0.92, 0.92].forEach(function (dx) {
          box(scene, 0.14, 2.5, 0.3, mat(OAK_DARK, 0.6), cx + dx, 1.25, side * 2);
        });
        box(scene, 1.98, 0.16, 0.3, mat(OAK_DARK, 0.6), cx, 2.52, side * 2);
      });
    });
  })();

  /* lobby partition: sign over hallway entrance + posters */
  (function lobbyPartition() {
    var tex = canvasTex(1024, 180, function (ctx, w, h) {
      ctx.fillStyle = '#141a24'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff'; ctx.font = '800 84px Arial'; ctx.textAlign = 'center';
      ctx.fillText('AGENT OFFICE', w / 2, 112); ctx.textAlign = 'left';
    });
    plane(scene, 3.6, 0.63, texMat(tex, true), -14.13, 3.04, 0, -Math.PI / 2);
    [-6, 6].forEach(function (z, i) {
      var ptex = canvasTex(420, 560, function (ctx, w, h) {
        ctx.fillStyle = i ? '#0e7c86' : '#b45309'; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.beginPath(); ctx.arc(w * 0.5, h * 0.38, 105, 0, 7); ctx.fill();
        ctx.fillStyle = i ? '#0e7c86' : '#b45309';
        ctx.beginPath(); ctx.arc(w * 0.5, h * 0.38, 62, 0, 7); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.font = '800 52px Arial'; ctx.textAlign = 'center';
        ctx.fillText(i ? 'BUILD' : 'SHIP', w / 2, h * 0.78);
        ctx.font = '600 34px Arial'; ctx.globalAlpha = 0.85;
        ctx.fillText(i ? 'every day' : 'with proof', w / 2, h * 0.78 + 52);
        ctx.globalAlpha = 1; ctx.textAlign = 'left';
      });
      box(scene, 0.06, 1.9, 1.45, mat(TRIM, 0.5, 0.3), -14.12, 1.8, z);
      plane(scene, 1.32, 1.76, texMat(ptex, false), -14.16, 1.8, z, -Math.PI / 2);
    });
  })();

  /* hallway art + plants */
  (function hallway() {
    var artCols = ['#0e7c86', '#b45309', '#15803d', '#c2410c', '#1d4ed8', '#51606f'];
    [-5, 4, 13, 20.7].forEach(function (x, i) {
      [-1, 1].forEach(function (s) {
        var tex = canvasTex(360, 460, function (ctx, w, h) {
          ctx.fillStyle = '#f4f1ea'; ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = artCols[(i * 2 + (s > 0 ? 1 : 0)) % artCols.length];
          ctx.beginPath(); ctx.arc(w * 0.62, h * 0.36, 92, 0, 7); ctx.fill();
          ctx.fillStyle = '#23272e'; ctx.fillRect(36, h * 0.66, w - 130, 16);
          ctx.fillStyle = '#9aa3ad'; ctx.fillRect(36, h * 0.66 + 34, w - 190, 12);
          ctx.fillStyle = '#f5b93f'; ctx.fillRect(36, 40, 54, 54);
        });
        box(scene, 0.95, 1.22, 0.05, mat(TRIM, 0.5, 0.3), x, 1.85, s * 2 - s * 0.1);
        plane(scene, 0.85, 1.12, texMat(tex, false), x, 1.85, s * 2 - s * 0.14, s > 0 ? Math.PI : 0);
      });
    });
    plant(scene, 20.9, -1.25, 0.95); addCollider(20.9, -1.25, 0.55, 0.55);
    /* right-side hallway flower pot removed: it blocked the meeting-room door approach */
    plant(scene, -13.2, -1.3, 0.85); addCollider(-13.2, -1.3, 0.5, 0.5);
    plant(scene, -13.2, 1.3, 0.85); addCollider(-13.2, 1.3, 0.5, 0.5);
    var pl1 = new THREE.PointLight(0xfff1da, 13, 14, 1.9); pl1.position.set(-4, 3.0, 0); scene.add(pl1);
    var pl2 = new THREE.PointLight(0xfff1da, 13, 14, 1.9); pl2.position.set(12, 3.0, 0); scene.add(pl2);
  })();

  /* ================= Player / controls ================= */
  var player = { x: -16.2, y: 0, z: 1.55, yaw: -Math.PI / 2, pitch: -0.04, targetYaw: null };
  var keys = {};
  var joyVec = { x: 0, y: 0, active: false };
  var autoWalk = false;
  /* Second-finger sprint: joystick finger down + second finger
     tap/hold = sprint until that finger lifts (Shift on desktop). */
  var sprintTouch = createSecondFingerSprint();
  function syncSprintUI() {
    var joyEl = document.getElementById('joystick');
    if (joyEl) joyEl.classList.toggle('sprint', sprintTouch.active());
  }
  var reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /* Top View is the opening view; Walk is the original first-person mode. */
  var viewMode = 'top';
  var topBlend = 1;
  var camAnim = null;
  var topFitted = true;
  var topCam = { target: new THREE.Vector3(2.4, 0, 0), azimuth: 1.38, elevation: 0.96, dist: 68 };
  var topVel = { az: 0, el: 0 };
  var topZoomVel = 0, lastTap = null, pendingPick = null;
  var topWallMeshes = [], topHideMeshes = [], topWindowMeshes = [];

  function collides(x, z, y) {
    var r = 0.34, py = y != null ? y : (player.y || 0);
    for (var i = 0; i < colliders.length; i++) {
      var c = colliders[i];
      if (Math.abs((c.y || 0) - py) > 1.8) continue;
      if (x > c.minX - r && x < c.maxX + r && z > c.minZ - r && z < c.maxZ + r) return true;
    }
    return false;
  }
  /* Ground height at a candidate spot: staircase ramp/landing when
     in the stairwell, otherwise the player's current floor level.
     Collision is tested at the CANDIDATE height so upper-floor walls
     and doors apply exactly when the player reaches that floor. */
  function playerGroundY(x, z) {
    if (SCALING.strategy === 'floor') {
      var gy = stairGroundY(x, z, player.y || 0, SCALING.floors);
      if (gy != null) return gy;
    }
    var H = SCALING_STD.floorHeightM;
    return Math.max(0, Math.min((SCALING.floors - 1) * H,
      Math.round((player.y || 0) / H) * H));
  }
  function movePlayer(dx, dz) {
    /* substep so a fast frame / joystick flick cannot tunnel
       through the rail or wall colliders beside the flight */
    var steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / WALK_SPEED.substepM));
    for (var i = 0; i < steps; i++) {
      var sx = dx / steps, sz = dz / steps;
      if (!collides(player.x + sx, player.z, playerGroundY(player.x + sx, player.z)))
        player.x += sx;
      if (!collides(player.x, player.z + sz, playerGroundY(player.x, player.z + sz)))
        player.z += sz;
      player.y = playerGroundY(player.x, player.z);
    }
    var maxX = SCALING.campus ? SCALING.campus.bounds.maxX - 0.4 : 26.9;
    player.x = Math.max(SCALING.campus ? -27.2 : -24.6, Math.min(maxX, player.x));
    player.z = Math.max(-11.55, Math.min(SCALING.campus ? 15.6 : 11.55, player.z));
    player.y = playerGroundY(player.x, player.z);
  }

  window.addEventListener('keydown', function (e) {
    keys[e.key.toLowerCase()] = true;
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].indexOf(e.key.toLowerCase()) >= 0) e.preventDefault();
    if (e.key === 'Escape') { closeDetail(); closeRooms(); }
    if ((e.key === 'r' || e.key === 'R') && viewMode === 'top') resetTopView(true);
  });
  window.addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = false; });
  window.addEventListener('blur', function () {
    keys = {}; sprintTouch.reset(); syncSprintUI();
  });

  /* Canvas pointers: Walk = drag to look. Top View = drag to pan, pinch to zoom. Tap selects in both. */
  var canvasPointers = {};
  var pinchState = null;
  function pointerCount() { return Object.keys(canvasPointers).length; }
  canvas.addEventListener('pointerdown', function (e) {
    var rec = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: Date.now(), moved: 0 };
    if (viewMode === 'walk') {
      /* Second finger while the joystick finger is down = sprint
         hold. It is inert for look/pick so the camera cannot jump;
         any extra walk finger is likewise inert (no pinch in walk). */
      if (e.pointerType === 'touch' && sprintTouch.sprintStart(e.pointerId)) {
        rec.sprint = true; syncSprintUI();
      } else if (pointerCount() >= 1) rec.inert = true;
    }
    canvasPointers[e.pointerId] = rec;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    if (viewMode === 'top' && pointerCount() === 2) {
      var pts = Object.keys(canvasPointers).map(function (k) { return canvasPointers[k]; });
      pinchState = { d: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y), dist: topCam.dist,
        midX: (pts[0].x + pts[1].x) / 2, midY: (pts[0].y + pts[1].y) / 2, lastDist: topCam.dist };
      topVel.az = 0; topVel.el = 0; topZoomVel = 0;
    }
  });
  canvas.addEventListener('pointermove', function (e) {
    var rec = canvasPointers[e.pointerId];
    if (!rec) return;
    var dx = e.clientX - rec.x, dy = e.clientY - rec.y;
    rec.moved += Math.abs(dx) + Math.abs(dy);
    rec.x = e.clientX; rec.y = e.clientY;
    if (rec.sprint || rec.inert) return; /* sprint finger never looks/pinches */
    if (camAnim) return;
    if (viewMode === 'top') {
      if (pointerCount() === 2 && pinchState) {
        var pts = Object.keys(canvasPointers).map(function (k) { return canvasPointers[k]; });
        var d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        var midX = (pts[0].x + pts[1].x) / 2, midY = (pts[0].y + pts[1].y) / 2;
        if (d > 10 && pinchState.d > 10) {
          var newDist = Math.max(3.2, Math.min(340, pinchState.dist * pinchState.d / d));
          zoomTopToward(midX, midY, newDist);
          topZoomVel = Math.log(newDist / pinchState.lastDist) * 42;
          pinchState.lastDist = newDist;
          topFitted = false;
        }
        panTop(midX - pinchState.midX, midY - pinchState.midY);
        pinchState.midX = midX; pinchState.midY = midY;
        return;
      }
      if (pointerCount() === 1 && rec.moved > 4) {
        /* one-finger drag PANS the map (all the way to the annex);
           orbit stays on the rotate buttons, Q/E and two fingers */
        panTop(dx, dy);
      }
    } else if (followCam.active) {
      /* Drag to look around while following: orbit the follow cam
         around the director instead of turning the player. */
      followCam.yawOffset -= dx * 0.005;
      followCam.pitchOffset = Math.max(-0.7, Math.min(0.7,
        followCam.pitchOffset + dy * 0.004));
    } else {
      player.yaw -= dx * 0.0042;
      player.pitch -= dy * 0.0038;
      player.pitch = Math.max(-1.05, Math.min(1.05, player.pitch));
      player.targetYaw = null;
    }
  });
  function canvasPointerEnd(e, cancelled) {
    var rec = canvasPointers[e.pointerId];
    if (!rec) return;
    delete canvasPointers[e.pointerId];
    if (pointerCount() < 2) pinchState = null;
    if (rec.sprint) { sprintTouch.end(e.pointerId); syncSprintUI(); }
    var wasTap = !cancelled && !rec.sprint && !rec.inert &&
      rec.moved < 9 && Date.now() - rec.t < 450 && pointerCount() === 0;
    if (wasTap && !camAnim) {
      if (viewMode === 'top') {
        var now = Date.now();
        if (lastTap && now - lastTap.t < 340 &&
            Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 44) {
          lastTap = null;
          if (pendingPick) { clearTimeout(pendingPick); pendingPick = null; }
          if (topCam.dist > 13) {
            topFitted = false;
            zoomTopToward(e.clientX, e.clientY, Math.max(4.2, topCam.dist * 0.32));
            startCamAnim(topCameraPose(), 46, 1, 0.7);
          } else {
            resetTopView(true);
          }
        } else {
          lastTap = { t: now, x: e.clientX, y: e.clientY };
          var tapX = e.clientX, tapY = e.clientY;
          pendingPick = setTimeout(function () { pendingPick = null; pickAgent(tapX, tapY); }, 300);
        }
      } else {
        pickAgent(e.clientX, e.clientY);
      }
    }
  }
  canvas.addEventListener('pointerup', function (e) { canvasPointerEnd(e, false); });
  canvas.addEventListener('pointercancel', function (e) { canvasPointerEnd(e, true); });
  canvas.addEventListener('wheel', function (e) {
    if (viewMode !== 'top' || camAnim) return;
    e.preventDefault();
    zoomTopToward(e.clientX, e.clientY,
      Math.max(3.2, Math.min(340, topCam.dist * (e.deltaY > 0 ? 1.1 : 0.9))));
    topFitted = false;
  }, { passive: false });
  function zoomTopToward(screenX, screenY, newDist) {
    var oldDist = topCam.dist;
    if (Math.abs(newDist - oldDist) < 0.001) return;
    var ndc = new THREE.Vector2((screenX / window.innerWidth) * 2 - 1,
      -(screenY / window.innerHeight) * 2 + 1);
    var ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, camera);
    var planeY = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.8);
    var point = new THREE.Vector3();
    if (ray.ray.intersectPlane(planeY, point)) {
      var ratio = newDist / oldDist;
      topCam.target.x = point.x + (topCam.target.x - point.x) * ratio;
      topCam.target.z = point.z + (topCam.target.z - point.z) * ratio;
      clampTopTarget();
    }
    topCam.dist = newDist;
  }
  function zoomTopStep(factor) {
    if (viewMode !== 'top') return;
    topFitted = false;
    topZoomVel = 0;
    var newDist = Math.max(3.2, Math.min(340, topCam.dist * factor));
    zoomTopToward(window.innerWidth / 2, window.innerHeight / 2, newDist);
    startCamAnim(topCameraPose(), 46, 1, 0.55);
  }
  function clampTopTarget() {
    var b = CITY_PLAN.panBounds;
    topCam.target.x = Math.max(b.minX, Math.min(b.maxX, topCam.target.x));
    topCam.target.z = Math.max(b.minZ, Math.min(b.maxZ, topCam.target.z));
    topCam.target.y = (floorView - 1) * SCALING_STD.floorHeightM;
  }
  function panTop(dx, dy) {
    var wpp = 2 * topCam.dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / window.innerHeight;
    var fwd = new THREE.Vector3(); camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
    var right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    topCam.target.addScaledVector(right, -dx * wpp);
    topCam.target.addScaledVector(fwd, dy * wpp);
    clampTopTarget();
    topFitted = false;
  }

  var raycaster = new THREE.Raycaster();
  function isShown(o) {
    while (o) { if (!o.visible) return false; o = o.parent; }
    return true;
  }
  function pickAgent(cx, cy) {
    var ndc = new THREE.Vector2((cx / window.innerWidth) * 2 - 1, -(cy / window.innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    var hits = raycaster.intersectObjects(clickTargets.concat(windowHitTargets), false).filter(function (h) { return isShown(h.object); });
    if (hits.length && hits[0].object.userData.coffeeMachine) {
      startCoffeeService('tap'); return;
    }
    if (hits.length && hits[0].object.userData.windowName) {
      toggleOwnerWindow(hits[0].object.userData.windowName); return;
    }
    if (hits.length && hits[0].object.userData.cameraGrid) { openCameraGrid(); return; }
    if (hits.length && hits[0].object.userData.agentId) {
      var tappedId = hits[0].object.userData.agentId;
      if (viewMode === 'walk' && tappedId !== 'owner') {
        var tappedAn = null;
        animatedAgents.forEach(function (an) { if (an.agent.id === tappedId) tappedAn = an; });
        if (tappedAn && tappedAn.greeting &&
            sameFloorProximity(player, agentWorldPos(tappedAn),
              BUBBLE_RULES.proximityRadius)) { openTalk(tappedAn); return; }
      }
      openDetail(tappedId);
    }
  }

  /* joystick */
  var joy = document.getElementById('joystick'), knob = document.getElementById('knob');
  var joyDrag = null;
  function setKnob(dx, dy) {
    knob.style.transform = 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px))';
  }
  joy.addEventListener('pointerdown', function (e) {
    if (joyDrag && e.pointerId !== joyDrag.id) {
      /* second finger on the joystick itself: sprint hold, and it
         must not replace joyDrag (that would jump the knob) */
      if (sprintTouch.sprintStart(e.pointerId)) syncSprintUI();
      try { joy.setPointerCapture(e.pointerId); } catch (err) {}
      e.preventDefault();
      return;
    }
    joyDrag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: 0, t: Date.now() };
    sprintTouch.moveStart(e.pointerId);
    joy.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  joy.addEventListener('pointermove', function (e) {
    if (!joyDrag || e.pointerId !== joyDrag.id) return;
    var rect = joy.getBoundingClientRect();
    var cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
    var dx = e.clientX - cx, dy = e.clientY - cy;
    var len = Math.hypot(dx, dy), max = 42;
    if (len > max) { dx = dx / len * max; dy = dy / len * max; len = max; }
    joyDrag.moved = Math.max(joyDrag.moved, Math.hypot(e.clientX - joyDrag.sx, e.clientY - joyDrag.sy));
    joyVec.x = dx / max; joyVec.y = dy / max; joyVec.active = len > 6;
    if (joyVec.active && autoWalk) setAutoWalk(false);
    setKnob(dx, dy);
  });
  function joyEnd(e) {
    if (sprintTouch.isSprint(e.pointerId)) {
      sprintTouch.end(e.pointerId); syncSprintUI(); return;
    }
    if (!joyDrag || e.pointerId !== joyDrag.id) return;
    sprintTouch.end(e.pointerId); syncSprintUI();
    var wasTap = joyDrag.moved < 9 && Date.now() - joyDrag.t < 450;
    joyDrag = null; joyVec.active = false; joyVec.x = 0; joyVec.y = 0;
    if (wasTap) {
      setAutoWalk(!autoWalk);
      showToast(autoWalk ? 'Auto-walking — tap the joystick again to stop' : 'Stopped');
    }
    if (!autoWalk) setKnob(0, 0);
  }
  joy.addEventListener('pointerup', joyEnd);
  joy.addEventListener('pointercancel', joyEnd);
  function setAutoWalk(on) {
    autoWalk = on;
    joy.classList.toggle('auto', on);
    if (on) setKnob(0, -34); else if (!joyDrag) setKnob(0, 0);
  }

  /* look buttons: hold to turn, tap turns 30 degrees */
  var lookHold = 0;
  function bindLook(id, dir) {
    var btn = document.getElementById(id), downAt = 0;
    btn.addEventListener('pointerdown', function (e) { e.preventDefault(); lookHold = dir; downAt = Date.now(); });
    function end() {
      if (lookHold === dir) lookHold = 0;
      if (Date.now() - downAt < 260) {
        player.targetYaw = player.yaw + dir * Math.PI / 6;
      }
    }
    btn.addEventListener('pointerup', end);
    btn.addEventListener('pointercancel', function () { lookHold = 0; });
    btn.addEventListener('pointerleave', function () { if (lookHold === dir) lookHold = 0; });
  }
  bindLook('lookLeft', 1);
  bindLook('lookRight', -1);

  /* ================= UI: rooms, detail, toast ================= */
  var roomsPanel = document.getElementById('roomsPanel');
  var roomsList = document.getElementById('roomsList');
  var detail = document.getElementById('detail');
  var currentAgent = null;
  var toast = document.getElementById('toast'), toastTimer = null;
  function showToast(msg) {
    toast.textContent = msg; toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.classList.remove('show'); }, 2600);
  }
  function teleport(x, z, yaw, label, y) {
    player.x = x; player.z = z; player.y = y || 0;
    player.yaw = yaw; player.pitch = -0.1; player.targetYaw = null;
    setAutoWalk(false);
    closeRooms();
    if (label) showToast(label);
  }
  function goToAgent(a) {
    if (viewMode === 'top') { closeRooms(); focusTop(a.cx, a.side * 7, a.project + ' room', a.y); return; }
    teleport(a.cx, a.side * 4.4, a.side < 0 ? 0 : Math.PI, a.project + ' room', a.y);
  }
  function goToPlace(name, cx, side, walkX, walkZ, walkYaw) {
    if (viewMode === 'top') { closeRooms(); focusTop(cx, side * 7, name); return; }
    teleport(walkX, walkZ, walkYaw, name);
  }
  function buildRoomsList() {
    roomsList.innerHTML = '';
    AGENTS.forEach(function (a) {
      var row = document.createElement('div'); row.className = 'roomRow';
      var go = document.createElement('button'); go.className = 'roomGo';
      go.setAttribute('aria-label', 'Go to ' + a.project + ' room');
      go.innerHTML = '<span class="roomSwatch" style="background:' + a.accent + '"></span>' +
        '<span><span class="roomName">' + a.project + '</span>' +
        '<span class="roomMeta" style="display:block"><span style="color:' + stateDotColor(a) + '">\u25cf</span> ' +
        stateLabel(a) + ' \u00b7 <span data-runtime="' + a.id + '">' + fmtRuntime(a) + '</span></span></span>';
      go.addEventListener('click', function () { goToAgent(a); });
      var info = document.createElement('button'); info.className = 'infoBtn'; info.textContent = '\u24d8';
      info.setAttribute('aria-label', 'Details for ' + a.project);
      info.addEventListener('click', function () { closeRooms(); openDetail(a.id); });
      row.appendChild(go); row.appendChild(info);
      roomsList.appendChild(row);
    });
    function placeRow(name, meta, color, fn) {
      var row = document.createElement('div'); row.className = 'roomRow';
      var btn = document.createElement('button'); btn.className = 'roomGo';
      btn.setAttribute('aria-label', 'Go to ' + name);
      btn.innerHTML = '<span class="roomSwatch" style="background:' + color + '"></span>' +
        '<span><span class="roomName">' + name + '</span>' +
        '<span class="roomMeta" style="display:block">' + meta + '</span></span>';
      btn.addEventListener('click', fn);
      row.appendChild(btn);
      roomsList.appendChild(row);
    }
    placeRow(OWNER_OFFICE_LABEL, 'Permissions \u00b7 ' + (counts().permission ? counts().permission + ' waiting' : 'No requests waiting'), '#f5b93f', function () {
      goToPlace(OWNER_OFFICE_LABEL + ' \u2014 Permissions', OWNER_OFFICE.cx, 1, OWNER_OFFICE.cx, 4.4, Math.PI);
    });
    placeRow('Rest Room', 'Done \u00b7 Idle \u00b7 Breaks', '#4d7c6f', function () {
      goToPlace('Rest Room', LOUNGE.cx, 1, LOUNGE.cx, 4.4, Math.PI);
    });
    placeRow('Canteen', 'Tables \u00b7 Vending machine', '#c2703d', function () {
      if (viewMode === 'top') { closeRooms(); focusTop(-18, -8, 'Canteen'); }
      else teleport(-18, -1.4, 0, 'Canteen');
    });
    placeRow('Research Room', 'Whiteboard \u00b7 Books \u00b7 Monitors', '#2a7f8f', function () {
      if (viewMode === 'top') { closeRooms(); focusTop(-18, 8, 'Research Room'); }
      else teleport(-18, 1.4, Math.PI, 'Research Room');
    });
    placeRow('Meeting Room', 'Reviews \u00b7 Decisions', '#51606f', function () {
      if (viewMode === 'top') { closeRooms(); focusTop(24.89, 0, 'Meeting Room'); }
      else teleport(21.2, 0, 0, 'Meeting Room');
    });
    placeRow('Lobby', 'Reception', '#f5b93f', function () {
      if (viewMode === 'top') { closeRooms(); focusTop(-18, 0, 'Lobby'); }
      else teleport(-18, 0, -Math.PI / 2, 'Lobby');
    });
  }
  buildRoomsList();

  function closeRooms() { roomsPanel.classList.remove('open'); }
  document.getElementById('roomsBtn').addEventListener('click', function () {
    roomsPanel.classList.toggle('open');
    if (roomsPanel.classList.contains('open')) detail.classList.remove('open');
  });

  var detailPlace = null;
  var SPECIAL_PEOPLE = {
    owner: { project: OWNER.name + ' \u2014 ' + OWNER.title,
      sub: 'Private cabin \u00b7 ' + OWNER_OFFICE_LABEL, accent: '#b8860b',
      status: OWNER.title, task: OWNER.name + ' \u2014 ' + OWNER.title + '. Approvals and final decisions.',
      fact1Label: 'Data', fact1: DATA_LABEL, fact2Label: 'Requests',
      fact2: counts().permission ? counts().permission + ' waiting' : 'None waiting',
      box: '<b>Permissions:</b> agents walk to this cabin desk and wait here when they need a decision.' },
    assistant: { project: ASSISTANT.name + ' \u2014 Assistant',
      sub: 'Assistant to ' + OWNER.name + ' \u00b7 Cabin entrance', accent: '#b8860b',
      status: 'Working', task: ASSISTANT.name + ' \u2014 coordinating ' + AGENTS.length + ' agents.',
      fact1Label: 'Data', fact1: DATA_LABEL, fact2Label: 'Agents',
      fact2: counts().working + ' working \u00b7 ' + counts().quiet + ' quiet',
      box: '<b>Coordinating:</b> ' + AGENTS.map(function (a) { return a.project; }).join(', ') +
        '. ' + ASSISTANT.name + ' receives agents at the cabin door when they come for permission.' },
    reception: { project: RECEPTIONIST_CFG.name + ' \u2014 Reception',
      sub: 'Reception desk \u00b7 Lobby', accent: '#c2185b',
      status: 'Greeting guests', task: RECEPTIONIST_CFG.name + ' welcomes everyone at the main entrance and directs them to the right room.',
      fact1Label: 'Data', fact1: DATA_LABEL, fact2Label: 'Desk',
      fact2: 'Main entrance',
      place: { name: 'Lobby \u2014 Reception', cx: -20, side: 1, walkX: -22.5, walkZ: 2.55, walkYaw: -Math.PI / 2 },
      box: '<b>Reception:</b> walk in through the main entrance or approach the desk and ' + RECEPTIONIST_CFG.name + ' will stand, wave and greet you.' }
  };
  function openDetail(id) {
    if (SPECIAL_PEOPLE[id]) {
      var sp = SPECIAL_PEOPLE[id];
      currentAgent = null;
      detailPlace = sp.place || { name: OWNER_OFFICE_LABEL, cx: OWNER_OFFICE.cx, side: 1, walkX: OWNER_OFFICE.cx, walkZ: 4.4, walkYaw: Math.PI };
      setAutoWalk(false);
      document.getElementById('detailAccent').style.background = sp.accent;
      document.getElementById('detailProject').textContent = sp.project;
      document.getElementById('detailSub').textContent = sp.sub;
      var pill = document.getElementById('detailStatusPill');
      pill.className = 'statusPill';
      document.getElementById('detailStatusText').textContent = sp.status;
      document.getElementById('detailTask').textContent = sp.task;
      document.querySelectorAll('.factLabel')[0].textContent = sp.fact1Label;
      document.querySelectorAll('.factLabel')[1].textContent = sp.fact2Label;
      document.getElementById('detailRuntime').textContent = sp.fact1;
      document.getElementById('detailLast').textContent = sp.fact2;
      document.getElementById('detailGithub').innerHTML = sp.box;
      var goBtn2 = document.getElementById('goRoomBtn');
      goBtn2.style.background = sp.accent;
      goBtn2.textContent = viewMode === 'top' ? 'Focus ' + OWNER.name + '\u2019s cabin' : 'Go to ' + OWNER.name + '\u2019s cabin';
      detail.classList.add('open');
      return;
    }
    detailPlace = null;
    document.querySelectorAll('.factLabel')[0].textContent = 'Running for';
    document.querySelectorAll('.factLabel')[1].textContent = 'Last activity';
    var a = null;
    AGENTS.forEach(function (x) { if (x.id === id) a = x; });
    if (!a) return;
    currentAgent = a;
    setAutoWalk(false);
    document.getElementById('detailAccent').style.background = a.accent;
    document.getElementById('detailProject').textContent = a.project;
    document.getElementById('detailSub').textContent = a.sub + (a.state === 'quiet'
      ? ' \u00b7 Agent seated, no recent activity' : ' \u00b7 Agent at work in this room');
    refreshDetailStatus();
    document.getElementById('detailTask').textContent = a.task;
    document.getElementById('detailRuntime').textContent = fmtRuntime(a);
    document.getElementById('detailLast').textContent = a.last;
    document.getElementById('detailGithub').innerHTML = a.github +
      (a.credits != null
        ? '<br><b>Credits used:</b> ' + exactCredits(a.credits) + ' tokens' +
          (a.creditsIn != null ? ' (input ' + exactCredits(a.creditsIn) + ' + output ' + exactCredits(a.creditsOut) + ')' : '') +
          ' \u00b7 as of ' + CREDITS_AS_OF
        : '');
    var goBtn = document.getElementById('goRoomBtn');
    goBtn.style.background = a.accent;
    goBtn.textContent = viewMode === 'top' ? 'Focus the ' + a.project + ' room' : 'Go to the ' + a.project + ' room';
    detail.classList.add('open');
  }
  function refreshDetailStatus() {
    if (!currentAgent) return;
    var pill = document.getElementById('detailStatusPill');
    var a = currentAgent;
    pill.className = 'statusPill' + (permissionWalk && permissionWalk.agent === a ? ' amber'
      : a.state === 'quiet' ? ' quiet' : a.state === 'permission' ? ' amber' : '');
    document.getElementById('detailStatusText').textContent =
      (permissionWalk && permissionWalk.agent === a)
        ? stateLabel(a) + ' (demo preview, not a real request)'
        : a.state === 'quiet' ? 'Quiet \u00b7 last activity ' + a.last.toLowerCase() : stateLabel(a);
  }
  function closeDetail() { detail.classList.remove('open'); currentAgent = null; detailPlace = null; }
  document.getElementById('detailClose').addEventListener('click', closeDetail);
  document.getElementById('goRoomBtn').addEventListener('click', function () {
    if (currentAgent) { var a = currentAgent; closeDetail(); goToAgent(a); }
    else if (detailPlace) {
      var pl = detailPlace; closeDetail();
      goToPlace(pl.name, pl.cx, pl.side, pl.walkX, pl.walkZ, pl.walkYaw);
    }
  });

  /* Walk-mode greeting + short conversation, from config data only */
  var talkBtn = document.getElementById('talkBtn');
  var talkPanel = document.getElementById('talkPanel');
  var talkTarget = null, currentTalk = null;
  function openTalk(an) {
    if (!an) return;
    currentTalk = an;
    document.getElementById('talkName').textContent = an.agent.project;
    document.getElementById('talkReply').textContent = an.greeting;
    talkPanel.classList.add('open');
    detail.classList.remove('open');
    lifeBubble(an, an.greeting, an.agent.id === 'owner'
      ? OWNER_BUBBLE_LAYOUT.talkShowSec : BUBBLE_RULES.showSec, 'talk');
  }
  function closeTalk() { talkPanel.classList.remove('open'); currentTalk = null; }
  document.getElementById('talkClose').addEventListener('click', closeTalk);
  talkBtn.addEventListener('click', function () { openTalk(talkTarget); });
  document.querySelectorAll('#talkChoices button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (!currentTalk) return;
      var a = currentTalk.agent;
      var reply = document.getElementById('talkReply');
      var kind = btn.getAttribute('data-talk');
      if (kind === 'status') {
        reply.textContent = a.id === 'assistant'
          ? 'Coordinating ' + AGENTS.length + ' agents: ' + counts().working + ' working, ' + counts().quiet +
            ' quiet, ' + counts().permission + ' needing permission. ' + DATA_LABEL + '.'
          : stateLabel(a) + ' \u00b7 Running for ' + fmtRuntime(a) + ' \u00b7 Last activity: ' + a.last.toLowerCase() +
            (a.credits != null ? ' \u00b7 Credits used: ' + exactCredits(a.credits) + ' tokens as of ' + CREDITS_AS_OF + '.' : '.') +
            ' ' + a.task;
      } else if (kind === 'blocker') {
        reply.textContent = a.id === 'assistant'
          ? (counts().permission ? counts().permission + ' permission request(s) waiting at ' + OWNER.name + '\u2019s desk.'
              : 'No permission requests waiting. ' + counts().quiet + ' agent(s) quiet right now.')
          : a.state === 'quiet'
            ? 'Quiet right now \u2014 last activity ' + a.last.toLowerCase() + '. My last task was: ' + a.task
            : a.state === 'permission'
              ? 'I need a decision: ' + (a.permissionRequest || a.task)
              : 'No blocker right now. I\u2019m working on: ' + a.task;
      } else {
        reply.textContent = 'Yes ' + OWNER.name + ', back to work.';
        currentTalk.greetUntil = 0;
        setTimeout(closeTalk, 850);
      }
    });
  });
  function updateGreeting(t) {
    if (viewMode !== 'walk' || camAnim) { talkBtn.style.display = 'none'; return; }
    /* cross-floor: an open talk panel closes, no Talk prompt through slab */
    if (currentTalk && !sameFloorProximity(player,
        agentWorldPos(currentTalk), BUBBLE_RULES.proximityRadius)) closeTalk();
    var nearest = null, nearestDist = 3.4;
    animatedAgents.forEach(function (an) {
      if (!an.greeting || an.mode !== 'seated' || an.agent.id === 'reception') return;
      var wp = agentWorldPos(an);
      var d = sameFloorProximity(player, wp, nearestDist)
        ? Math.hypot(player.x - wp.x, (player.y || 0) - (wp.y || 0), player.z - wp.z)
        : Infinity;
      if (d < nearestDist) { nearestDist = d; nearest = an; }
      /* wave only when the player newly comes close, then cooldown */
      var close = sameFloorProximity(player, wp, BUBBLE_RULES.greetingRadius);
      if (edgeEntered(an.wasClose, close) && t > an.greetCooldownUntil &&
          !talkPanel.classList.contains('open')) {
        an.greetUntil = t + 3.8;
        an.greetCooldownUntil = t + BUBBLE_RULES.cooldownSec;
      }
      an.wasClose = close;
    });
    talkTarget = nearest;
    if (nearest && !talkPanel.classList.contains('open')) {
      talkBtn.textContent = 'Talk to ' + nearest.agent.project;
      talkBtn.style.display = 'block';
    } else {
      talkBtn.style.display = 'none';
    }
  }

  /* Live speech/think bubbles are event-driven only (bubble gate in
     office-life.js): proximity entry in Walk view, talk, arrival,
     activity change with an audience, review, tour stop, permission.
     No rotating/ambient bubbles, nothing constant in Top View. */
  var bubbleGate = createBubbleGate();
  function audienceFor(an, allowAgents) {
    var wp = agentWorldPos(an);
    var others = animatedAgents.filter(function (o) { return o !== an; })
      .map(function (o) { return agentWorldPos(o); });
    return bubbleAudience(wp, others, player, viewMode,
      BUBBLE_RULES.audienceRadius, { allowAgents: !!allowAgents });
  }
  function eventBubble(an, text, kind, event, seconds, opts) {
    if (!an || !text) return false;
    var now = performance.now() / 1000;
    var directed = event === 'talk' || event === 'review' || event === 'tour' ||
      event === 'permission' || event === 'coffee';
    if (!bubbleGate.trigger(an.agent.id, event, now, {
      audience: directed || audienceFor(an, opts && opts.allowAgents),
      duration: seconds || BUBBLE_RULES.showSec,
      cooldown: event === 'activity-change' || event === 'arrival'
        ? BUBBLE_RULES.eventCooldownSec : BUBBLE_RULES.cooldownSec,
      force: directed })) return false;
    an.lifeBubble = { text: cleanBubbleText(text), kind: kind || 'speech', event: event,
      startedAt: now, until: now + (seconds || BUBBLE_RULES.showSec) };
    return true;
  }
  /* Top-view task/activity sprite: same gate, same audience rule.
     No audience (incl. idle top view at load) -> stays hidden. */
  function topEventBubble(an, event, seconds) {
    if (!an || !an.bubble) return false;
    var now = performance.now() / 1000;
    if (!bubbleGate.trigger(an.agent.id, event, now, {
      audience: audienceFor(an), duration: seconds || 6,
      cooldown: BUBBLE_RULES.cooldownSec })) {
      an.bubble.userData.eventBubbleUntil = 0;
      an.bubble.visible = false; an.bubble.material.opacity = 0;
      return false;
    }
    an.bubble.userData.eventBubbleUntil = now + (seconds || 6);
    return true;
  }
  /* Owner-cabin bubble clearance: while the owner is in the desk
     zone, label/speech/top sprites use the audited west-offset
     layout (OWNER_BUBBLE_LAYOUT) so their whole rectangle ends
     before the full-wall paintings begin. Away from the cabin
     (director tour) the normal centred layout returns. World
     dimensions are converted through the agent-group scale and
     yaw, so Top/Walk sizes are the audited world sizes. CCTV
     renderCameraView hides every label/bubble sprite. */
  function ownerInDeskZone(an) {
    if (!an || an.agent.id !== 'owner') return false;
    var wp = agentWorldPos(an);
    return wp.x >= 15.5 && wp.x <= 19.5 && wp.z >= 8 && wp.z <= 11.5;
  }
  function placeCabinSprite(an, sp, kind) {
    if (!sp) return;
    var layout = ownerBubbleLayout(kind, topBlend);
    var wp = agentWorldPos(an);
    var s = an.group.scale.x || 1;
    var yaw = an.yawWorld == null
      ? (an.agent.parentTransform ? an.agent.parentTransform.yaw
        : an.agent.side < 0 ? 0 : Math.PI) : an.yawWorld;
    /* Message-sized within the audited clearance rectangle: smaller
       messages shrink (right edge fixed, clear of paintings), taller
       wrapped messages rise instead of covering the label below. */
    var desired = sp.userData.bubbleSize;
    var w = desired ? Math.min(desired.w, layout.w) : layout.w;
    var maxH = (kind === 'speech' || kind === 'permission') ? 1.15 : layout.h;
    var h = desired ? Math.min(desired.h, maxH) : layout.h;
    var centreX = layout.centreX + (layout.w - w) / 2;
    var y = layout.y;
    if (kind === 'speech' || kind === 'permission')
      y = Math.min(3.05, Math.max(layout.y, 2.48 + h / 2));
    else if (h > layout.h) y = layout.y + (h - layout.h) / 2;
    var dx = centreX - wp.x, dz = 0;
    sp.position.set((dx * Math.cos(yaw) - dz * Math.sin(yaw)) / s,
      y / s, (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / s);
    sp.scale.set(w / s, h / s, 1);
    return Object.assign({}, layout, { centreX: centreX, y: y, w: w, h: h });
  }
  function layoutOwnerBubbles(an) {
    if (!an || an.agent.id !== 'owner') return;
    if (!ownerInDeskZone(an)) {
      an.label.position.x = 0; an.label.position.z = 0;
      if (an.speechBubble) {
        an.speechBubble.position.x = 0; an.speechBubble.position.z = 0;
      }
      if (an.bubble) { an.bubble.position.x = 0; an.bubble.position.z = 0; }
      return;
    }
    var labelLayout = placeCabinSprite(an, an.label, 'label');
    /* Dim the name label while a speech bubble is up so the two
       never stack into one opaque block beside the gallery. */
    var speechUp = !!(an.speechBubble && an.speechBubble.visible &&
      an.speechBubble.material.opacity > 0.02);
    var zoomFade = topBlend > 0.04 && topCam.dist < 9
      ? Math.max(0, (topCam.dist - 4.2) / 4.8) : 1;
    an.label.material.opacity = zoomFade * labelLayout.opacity *
      (speechUp ? 0.3 : 1);
    if (topBlend < 0.5) an.label.visible = true;
    placeCabinSprite(an, an.speechBubble, 'speech');
    placeCabinSprite(an, an.bubble, 'top');
  }
  function layoutPermissionBubble(an) {
    /* Permission bubble waiting at the owner desk: same west-offset
       clearance layout, fixed centre clear of the paintings
       whichever queue spot the agent stands on. */
    var wp = agentWorldPos(an);
    if (!(wp.z >= 7.5 && wp.x >= 13 && wp.x <= 22)) return false;
    placeCabinSprite(an, an.permBubble, 'permission');
    return true;
  }
  function setSpeech(an, text, kind) {
    text = cleanBubbleText(text); /* never render a literal unicode escape */
    if (!an.speechBubble) return;
    var tailRight = ownerInDeskZone(an);
    if (an.speechLine === text && an.speechKind === kind &&
        an.speechTailRight === tailRight) return;
    an.speechLine = text; an.speechKind = kind;
    an.speechTailRight = tailRight;
    /* Sized from the message itself; owner-cabin width is capped to
       the painting-clearance rectangle so text wraps taller instead
       of being squashed. Canvas pixels follow the bubble size, so
       short text is never stretched over a fixed wide texture. */
    var size = bubbleSizeForMessage(text, { kind: kind === 'think' ? 'think' : 'speech',
      maxW: tailRight ? OWNER_BUBBLE_LAYOUT.speech.top.w : undefined });
    an.speechSize = size;
    an.speechBubble.userData.bubbleSize = size;
    var px = 200, w = Math.round(size.w * px), h = Math.round(size.h * px);
    if (an.speechCanvas.width !== w || an.speechCanvas.height !== h) {
      an.speechCanvas.width = w; an.speechCanvas.height = h;
    }
    var ctx = an.speechCanvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var think = kind === 'think';
    var tailH = 34, bodyH = h - tailH;
    ctx.fillStyle = think ? 'rgba(235,245,255,0.97)' : 'rgba(255,255,255,0.97)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(5, 5, w - 10, bodyH - 8, think ? 42 : 28);
    else ctx.rect(5, 5, w - 10, bodyH - 8);
    ctx.fill();
    ctx.strokeStyle = think ? '#7fb6dd' : an.agent.accent; ctx.lineWidth = 5; ctx.stroke();
    ctx.fillStyle = think ? 'rgba(235,245,255,0.97)' : 'rgba(255,255,255,0.97)';
    if (think) {
      var tx = tailRight ? w - 62 : w / 2 - 18;
      ctx.beginPath(); ctx.arc(tx, h - 24, 12, 0, 7); ctx.fill();
      ctx.strokeStyle = '#7fb6dd'; ctx.lineWidth = 4; ctx.stroke();
      ctx.beginPath(); ctx.arc(tx + 15, h - 8, 7, 0, 7); ctx.fill(); ctx.stroke();
    } else if (tailRight) {
      ctx.beginPath(); ctx.moveTo(w - 104, bodyH - 4); ctx.lineTo(w - 48, bodyH - 4);
      ctx.lineTo(w - 20, h - 5); ctx.closePath(); ctx.fill();
    } else {
      ctx.beginPath(); ctx.moveTo(w / 2 - 21, bodyH - 4); ctx.lineTo(w / 2 + 21, bodyH - 4);
      ctx.lineTo(w / 2, h - 5); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = think ? '#33506b' : '#17202c';
    ctx.font = (think ? 'italic 600 ' : '600 ') + '30px Arial';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    var lineH = 0.21 * px;
    var y0 = bodyH / 2 - (size.lineTexts.length - 1) * lineH / 2;
    size.lineTexts.forEach(function (line, i) { ctx.fillText(line, w / 2, y0 + i * lineH); });
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    an.speechTex.needsUpdate = true;
  }
  function showSpeech(an, text, kind, opacity) {
    setSpeech(an, text, kind);
    var top = viewMode === 'top';
    var op = opacity == null ? 1 : opacity;
    if (ownerInDeskZone(an)) {
      var layout = placeCabinSprite(an, an.speechBubble, 'speech');
      op = Math.min(op, layout.opacity);
    } else {
      var size = an.speechSize || bubbleSizeForMessage(text, { kind: kind });
      var factor = top ? 1.55 : 1;
      an.speechBubble.position.x = 0; an.speechBubble.position.z = 0;
      an.speechBubble.position.y = 2.25 + size.h * factor / 2;
      an.speechBubble.scale.set(size.w * factor, size.h * factor, 1);
    }
    an.speechBubble.visible = true;
    an.speechBubble.material.opacity = op;
  }
  function hideSpeech(an) {
    if (an.speechBubble) { an.speechBubble.visible = false; an.speechBubble.material.opacity = 0; }
  }
  /* Receptionist behaviour: notices the walk player / director /
     agents entering or approaching her desk -> stands, waves, warm
     one greeting bubble for that arrival, then sits back to typing/phone. */
  var receptionState = { greetIdx: 0, until: 0, cooldownUntil: 0, lastT: 0 };
  function receptionAnim() {
    var found = null;
    animatedAgents.forEach(function (an) { if (an.agent.id === 'reception') found = an; });
    return found;
  }
  function greetReceptionist(t, force) {
    if (t == null) t = receptionState.lastT;
    var an = receptionAnim();
    if (!an || an.coffeeService ||
        (!force && t < receptionState.cooldownUntil)) return false;
    var lines = receptionGreetings(CFG.company, OWNER.name, OWNER.title,
      new Date().getHours());
    var text = lines[receptionState.greetIdx % lines.length];
    receptionState.greetIdx++;
    receptionState.until = t + 6;
    receptionState.cooldownUntil = t + 20;
    an.mode = 'standing';
    an.greetUntil = t + 4.5; /* wave */
    /* greeting bubble only for this arrival/talk/tour event, then hides */
    an.lifeBubble = null;
    eventBubble(an, text, 'speech', force ? 'talk' : 'greeting', 6, { allowAgents: true });
    return true;
  }
  function updateReceptionist(dt, t) {
    receptionState.lastT = t;
    var an = receptionAnim();
    if (!an) return;
    if (an.coffeeService) { /* away making coffee: no greeting/sit override */
      receptionState.playerWasNear = false;
      receptionState.agentWasNear = false;
      return;
    }
    /* greet only when someone newly comes to her: the walk-view player
       entering reception range, or another agent arriving at her desk.
       Standing nearby / passing in Top View does not retrigger her. */
    var playerNear = viewMode === 'walk' &&
      sameFloorProximity(player,
        { x: RECEPTIONIST.deskX, z: RECEPTIONIST.deskZ, y: 0 },
        BUBBLE_RULES.receptionRadius);
    var agentNear = false;
    animatedAgents.forEach(function (other) {
      if (other === an || other.mode === 'seated') return;
      var wp = agentWorldPos(other);
      if (sameFloorProximity(wp,
          { x: RECEPTIONIST.deskX, z: RECEPTIONIST.deskZ, y: 0 },
          BUBBLE_RULES.receptionAgentRadius)) agentNear = true;
    });
    if (edgeEntered(receptionState.playerWasNear, playerNear) ||
        edgeEntered(receptionState.agentWasNear, agentNear))
      greetReceptionist(t, false);
    receptionState.playerWasNear = playerNear;
    receptionState.agentWasNear = agentNear;
    if (t < receptionState.until) {
      an.mode = 'standing';
      an.stand = Math.min(1, an.stand + dt / 0.55);
    } else if (an.mode === 'standing') {
      an.stand = Math.max(0, an.stand - dt / 0.55);
      if (an.stand <= 0) an.mode = 'seated';
    }
  }
  function updateSpeech(t) {
    var nowS = performance.now() / 1000;
    if (directorTour) { /* tour bubbles are set by tour phases; reception
         greeting (tour start event) renders while its timer runs */
      animatedAgents.forEach(function (an) {
        if (an.agent.id === 'reception' && an.lifeBubble && nowS < an.lifeBubble.until)
          showSpeech(an, an.lifeBubble.text, 'speech',
            bubbleFadeOpacity(an.lifeBubble.startedAt, an.lifeBubble.until, nowS, 1));
        else if (an.agent.id === 'reception' && an.lifeBubble) {
          an.lifeBubble = null; hideSpeech(an);
        }
      });
      return;
    }
    /* proximity entry (Walk view): nearest agent says ONE contextual
       line — gaming invite, greeting, canteen/research line — only
       when the player newly comes around them. Staying nearby does
       not rotate lines; leaving and returning after cooldown may. */
    if (viewMode === 'walk' && !camAnim && !talkPanel.classList.contains('open')) {
      var nearest = null, nearestDist = BUBBLE_RULES.proximityRadius;
      animatedAgents.forEach(function (an) {
        if (an.agent.id === 'reception' || permWalkFor(an.agent)) return;
        var wp = agentWorldPos(an);
        var d = sameFloorProximity(player, wp, nearestDist)
          ? Math.hypot(player.x - wp.x, (player.y || 0) - (wp.y || 0), player.z - wp.z)
          : Infinity;
        if (d < nearestDist) { nearestDist = d; nearest = an; }
      });
      animatedAgents.forEach(function (an) {
        var isNear = an === nearest;
        if (edgeEntered(an.wasNearPlayer, isNear)) {
          var line = speechLines(an.agent, an.activity)[0];
          if (line) eventBubble(an, line.text, line.kind, 'proximity',
            an.agent.id === 'owner' ? OWNER_BUBBLE_LAYOUT.proximityShowSec
              : BUBBLE_RULES.showSec);
          if (an.mode === 'seated') an.greetUntil = t + 3.8; /* wave */
        }
        an.wasNearPlayer = isNear;
      });
    } else {
      animatedAgents.forEach(function (an) { an.wasNearPlayer = false; });
    }
    /* gaming invite also when another agent newly comes around a
       gaming agent, even without the player (someone is around).
       First sample only records the audience, so office load with
       neighbours already seated does not fire invites. */
    animatedAgents.forEach(function (an) {
      if (an.activity !== 'gaming' && an.activity !== 'rest') { an.hadAudience = false; return; }
      var aud = audienceFor(an, true);
      if (edgeEntered(an.hadAudience, aud)) {
        var line = speechLines(an.agent, an.activity)[0];
        if (line) eventBubble(an, line.text, line.kind, 'proximity',
          BUBBLE_RULES.showSec, { allowAgents: true });
      }
      an.hadAudience = aud;
    });
    /* render only bubbles whose event timer is still running */
    animatedAgents.forEach(function (an) {
      if (an.lifeBubble && (an.lifeBubble.event === 'proximity' ||
            an.lifeBubble.event === 'greeting') &&
          !sameFloorProximity(player, agentWorldPos(an),
            BUBBLE_RULES.proximityRadius + 1.5)) {
        an.lifeBubble = null; hideSpeech(an); return;
      }
      if (an.lifeBubble && nowS < an.lifeBubble.until) {
        showSpeech(an, an.lifeBubble.text, an.lifeBubble.kind || 'speech',
          bubbleFadeOpacity(an.lifeBubble.startedAt, an.lifeBubble.until, nowS, 1));
      } else if (an.lifeBubble) { an.lifeBubble = null; hideSpeech(an); }
    });
  }
  /* Activity feed: config agent states */
  var feedGrid = document.getElementById('feedGrid');
  var previewBtn = document.getElementById('previewBtn');
  function buildFeed() {
    feedGrid.innerHTML = '';
    AGENTS.forEach(function (a) {
      var chip = document.createElement('button');
      chip.className = 'feedChip';
      chip.setAttribute('aria-label', 'Details for ' + a.project);
      chip.innerHTML = '<div class="feedName">' + a.project + '</div>' +
        '<div class="feedState"><span class="dot" style="background:' + stateDotColor(a) + '"></span>' +
        stateLabel(a) + ' \u00b7 <span data-feed-runtime="' + a.id + '">' + fmtRuntime(a) + '</span></div>';
      chip.addEventListener('click', function () { openDetail(a.id); });
      feedGrid.appendChild(chip);
    });
  }
  buildFeed();
  function refreshActivityUI() {
    buildFeed();
    buildRoomsList();
    refreshDetailStatus();
    var waitingPw = permissionWalks.filter(function (pw) { return pw.phase === 'waiting'; });
    if (!permissionWalks.length) {
      previewBtn.disabled = false;
      previewBtn.className = '';
      previewBtn.textContent = 'Permission walk (demo)';
    } else if (waitingPw.length) {
      previewBtn.disabled = false;
      previewBtn.className = 'approve';
      previewBtn.textContent = (waitingPw[0].demo ? 'Approve (demo) \u2014 send ' : 'Approve \u2014 send ') +
        waitingPw[0].agent.project + ' back' +
        (permissionWalks.length > 1 ? ' (' + permissionWalks.length + ' in queue)' : '');
    } else {
      previewBtn.disabled = true;
      previewBtn.className = '';
      previewBtn.textContent = stateLabel(permissionWalk.agent) + ': ' + permissionWalk.agent.project + '\u2026';
    }
  }
  var feedToggle = document.getElementById('feedToggle');
  feedToggle.addEventListener('click', function () {
    var panel = document.getElementById('activityPanel');
    var open = panel.classList.toggle('open');
    feedToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    feedToggle.textContent = 'Activity \u00b7 ' + counts().working + ' working ' + (open ? '\u25be' : '\u25b8');
    if (viewMode === 'top' && topFitted) resetTopView(true);
  });
  previewBtn.addEventListener('click', function () {
    if (permissionWalks.some(function (pw) { return pw.phase === 'waiting'; })) approvePermission();
    else if (!permissionWalks.length) startPermissionPreview();
  });

  /* View toggle */
  var topViewBtn = document.getElementById('topViewBtn');
  var walkViewBtn = document.getElementById('walkViewBtn');
  var hintEl = document.getElementById('hint');
  topViewBtn.addEventListener('click', function () { setView('top'); });
  walkViewBtn.addEventListener('click', function () { setView('walk'); });
  document.getElementById('wholeBtn').addEventListener('click', function () { resetTopView(true); });
  document.getElementById('zoomInBtn').addEventListener('click', function () { zoomTopStep(0.55); });
  document.getElementById('zoomOutBtn').addEventListener('click', function () { zoomTopStep(1.8); });
  document.getElementById('rotateLeftBtn').addEventListener('click', function () { rotateTop(Math.PI / 4); });
  document.getElementById('rotateRightBtn').addEventListener('click', function () { rotateTop(-Math.PI / 4); });

  setInterval(function () {
    if (currentAgent && detail.classList.contains('open')) {
      document.getElementById('detailRuntime').textContent = fmtRuntime(currentAgent);
    }
    AGENTS.forEach(function (a) {
      var el = roomsList.querySelector('[data-runtime="' + a.id + '"]');
      if (el) el.textContent = fmtRuntime(a);
      var fe = feedGrid.querySelector('[data-feed-runtime="' + a.id + '"]');
      if (fe) fe.textContent = fmtRuntime(a);
    });
  }, 1000);

  /* current room pill */
  var whereText = document.getElementById('whereText'), whereDot = document.getElementById('whereDot');
  function updateWhere() {
    var name = 'Hallway', color = '#93a3ba';
    if (player.x < -14) {
      if (player.z < -4) { name = 'Canteen'; color = '#e0a458'; }
      else if (player.z > 4) { name = 'Research Room'; color = '#2a7f8f'; }
      else { name = 'Lobby'; color = '#f5b93f'; }
    }
    else if (player.z < -2 || player.z > 2) {
      var side = player.z < 0 ? -1 : 1;
      var found = null;
      AGENTS.forEach(function (a) {
        if (a.side === side && player.x >= a.cx - 4.5 && player.x < a.cx + 4.5) found = a;
      });
      if (found) { name = found.project; color = found.accent; }
      else if (side > 0 && player.x >= LOUNGE.cx - 4.5 && player.x < LOUNGE.cx + 4.5) { name = 'Rest Room'; color = '#7fb069'; }
      else if (side > 0 && player.x >= OWNER_OFFICE.cx - 4.5) { name = OWNER_OFFICE_LABEL; color = '#f5b93f'; }
    }
    if (whereText.textContent !== name) { whereText.textContent = name; whereDot.style.background = color; }
  }

  setTimeout(function () {
    var hint = document.getElementById('hint');
    if (hint) hint.style.opacity = '0';
  }, 9000);
  


  /* ================= Top View camera + dollhouse walls ================= */
  function topInsets() {
    var bar = document.getElementById('viewBar');
    var panel = document.getElementById('activityPanel');
    var top = bar ? bar.getBoundingClientRect().bottom + 8 : 160;
    if (viewMode === 'top' && panel && window.innerWidth > 900) {
      return { top: top, bottom: 12, left: panel.offsetWidth + 26, right: 10 };
    }
    var bottom = (viewMode === 'top' && panel) ? panel.offsetHeight + 16 : 12;
    return { top: top, bottom: bottom, left: 12, right: 12 };
  }
  function topCameraPose() {
    var ce = Math.cos(topCam.elevation);
    var pos = new THREE.Vector3(
      topCam.target.x + topCam.dist * ce * Math.sin(topCam.azimuth),
      topCam.target.y + topCam.dist * Math.sin(topCam.elevation),
      topCam.target.z + topCam.dist * ce * Math.cos(topCam.azimuth));
    var m = new THREE.Matrix4().lookAt(pos, topCam.target, new THREE.Vector3(0, 1, 0));
    return { pos: pos, quat: new THREE.Quaternion().setFromRotationMatrix(m) };
  }
  function walkCameraPose() {
    var e = new THREE.Euler(player.pitch, player.yaw, 0, 'YXZ');
    return { pos: new THREE.Vector3(player.x,
             stairEyeY(player.x, player.z, player.y || 0, SCALING.floors), player.z),
             quat: new THREE.Quaternion().setFromEuler(e) };
  }
  function walkFov() { return window.innerWidth < window.innerHeight ? 74 : 66; }
  function startCamAnim(pose, toFov, toBlend, dur) {
    camAnim = {
      t: 0, dur: reducedMotion ? 0.01 : dur,
      fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone(),
      fromFov: camera.fov, fromBlend: topBlend,
      toPos: pose.pos, toQuat: pose.quat, toFov: toFov, toBlend: toBlend
    };
  }
  function applyCenterShift(dist) {
    var ins = topInsets();
    var dxPx = (ins.left - ins.right) / 2;   /* scene centre should move right by this */
    var dyPx = (ins.top - ins.bottom) / 2;   /* scene centre should move down by this */
    if (!dxPx && !dyPx) return;
    var pose = topCameraPose();
    var right = new THREE.Vector3(1, 0, 0).applyQuaternion(pose.quat); right.y = 0;
    var up = new THREE.Vector3(0, 1, 0).applyQuaternion(pose.quat); up.y = 0;
    if (right.lengthSq() < 0.001 || up.lengthSq() < 0.001) return;
    right.normalize(); up.normalize();
    var wpp = 2 * dist * Math.tan(THREE.MathUtils.degToRad(23)) / window.innerHeight;
    /* Move the camera target opposite the desired scene shift. */
    topCam.target.addScaledVector(right, -dxPx * wpp);
    topCam.target.addScaledVector(up, dyPx * wpp);
    topCam.target.y = 0;
  }
  var lastFitDist = 62, lastFitAz = -99, lastFitEl = -99;
  function fitTopDist() {
    var w = window.innerWidth, h = window.innerHeight, ins = topInsets();
    var left = -1 + 2 * ins.left / w, right = 1 - 2 * ins.right / w;
    var bottom = -1 + 2 * ins.bottom / h, top = 1 - 2 * ins.top / h;
    var corners = [];
    var fb = CITY_PLAN.fitBounds;
    [fb.minX, fb.maxX].forEach(function (x) { [fb.minZ, fb.maxZ].forEach(function (z) {
      corners.push(new THREE.Vector3(x, 0, z));
      corners.push(new THREE.Vector3(x, TOP_WALL_HEIGHT, z));
    }); });
    var tmp = new THREE.PerspectiveCamera(46, w / h, 0.1, 300);
    function fits(dist) {
      var saved = topCam.dist; topCam.dist = dist;
      var pose = topCameraPose();
      tmp.position.copy(pose.pos); tmp.quaternion.copy(pose.quat);
      tmp.updateMatrixWorld(true);
      topCam.dist = saved;
      for (var i = 0; i < corners.length; i++) {
        var v = corners[i].clone().project(tmp);
        if (v.x < left || v.x > right || v.y < bottom || v.y > top) return false;
      }
      return true;
    }
    var lo = 18, hi = 320;
    if (fits(lo)) return lo;
    for (var i = 0; i < 26; i++) {
      var mid = (lo + hi) / 2;
      if (fits(mid)) hi = mid; else lo = mid;
    }
    return hi;
  }
  function resetTopView(animateIt) {
    var portrait = window.innerHeight >= window.innerWidth;
    topCam.azimuth = portrait ? Math.PI / 2 : 0.42;
    topCam.elevation = portrait ? 1.0 : 0.92;
    topCam.target.set(SCALING.campus ? (SCALING.campus.bounds.maxX - 22) / 2 : 2.4, 0, 0);
    topCam.dist = 62;
    applyCenterShift(62);
    topCam.dist = fitTopDist();
    topCam.target.set(SCALING.campus ? (SCALING.campus.bounds.maxX - 22) / 2 : 2.4, 0, 0);
    applyCenterShift(topCam.dist);
    topCam.dist = fitTopDist();
    lastFitDist = topCam.dist;
    lastFitAz = topCam.azimuth; lastFitEl = topCam.elevation;
    topFitted = true;
    if (animateIt && viewMode === 'top') startCamAnim(topCameraPose(), 46, 1, 0.9);
  }
  function rotateTop(step) {
    if (viewMode !== 'top') return;
    topVel.az = 0; topVel.el = 0;
    topCam.azimuth += step;
    if (topFitted) {
      topCam.target.set(SCALING.campus ? (SCALING.campus.bounds.maxX - 22) / 2 : 2.4, 0, 0);
      applyCenterShift(topCam.dist);
      topCam.dist = fitTopDist();
      lastFitDist = topCam.dist;
    }
    startCamAnim(topCameraPose(), 46, 1, 0.8);
  }
  function focusTop(x, z, label, y) {
    topFitted = false;
    topCam.target.set(x, y || 0, z);
    topCam.dist = Math.max(16, Math.min(36, lastFitDist * 0.44));
    applyCenterShift(topCam.dist);
    startCamAnim(topCameraPose(), 46, 1, 0.9);
    if (label) showToast(label + ' \u00b7 Reset view shows the whole office');
  }
  function setView(mode) {
    if (mode === viewMode && !camAnim) return;
    viewMode = mode;
    setFloorView(floorView);
    document.body.setAttribute('data-view', mode);
    topViewBtn.classList.toggle('active', mode === 'top');
    walkViewBtn.classList.toggle('active', mode === 'walk');
    topViewBtn.setAttribute('aria-pressed', mode === 'top' ? 'true' : 'false');
    walkViewBtn.setAttribute('aria-pressed', mode === 'walk' ? 'true' : 'false');
    hintEl.textContent = mode === 'top'
      ? 'Drag to move the map \u00b7 Pinch to zoom \u00b7 Rotate buttons turn 360\u00b0'
      : 'Drag to look \u00b7 Joystick/WASD walk \u00b7 Hold 2nd finger or Shift to sprint';
    hintEl.style.opacity = '1';
    setAutoWalk(false);
    if (currentAgent) {
      document.getElementById('goRoomBtn').textContent = mode === 'top'
        ? 'Focus the ' + currentAgent.project + ' room'
        : 'Go to the ' + currentAgent.project + ' room';
    } else if (detailPlace) {
      document.getElementById('goRoomBtn').textContent = mode === 'top' ? 'Focus ' + OWNER.name + '\u2019s cabin' : 'Go to ' + OWNER.name + '\u2019s cabin';
    }
    /* Walk load guard: cap pixel ratio while walking (still >2x, no visible
       blur) and restore full DPR in Top View. Camera-tile readbacks and
       laptop-screen redraws also slow down in Walk (see main loop). */
    /* Pixel ratio is stable across Top/Walk: changing it reallocates
       the drawing buffer and flashed a blank frame on every toggle.
       Adaptive step-down (monotonic, main loop) is the only change. */
    if (mode === 'top') {
      if (topFitted) resetTopView(false);
      startCamAnim(topCameraPose(), 46, 1, 1.15);
      showToast('Top View \u00b7 Whole office');
    } else {
      startCamAnim(walkCameraPose(), walkFov(), 0, 1.15);
      showToast('Walk \u00b7 Joystick or drag to look');
    }
  }
  function collectTopMeshes() {
    scene.updateMatrixWorld(true);
    var box3 = new THREE.Box3();
    scene.traverse(function (o) {
      if (!o.isMesh || o.userData.topCollected) return;
      o.userData.topCollected = true;
      var dyn = false, n = o;
      while (n) { if (n.userData && n.userData.dynamic) { dyn = true; break; } n = n.parent; }
      if (dyn) return;
      /* Neighbour buildings / city dressing are NEVER top-scaled or
         hidden: scaling them turned finished towers into unfinished
         2.5m square blocks beside the office (user feedback). */
      if (o.userData.topKeep || o.userData.neighbour) return;
      if (o.userData.topWindow) {
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        box3.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
        var wBase = (o.userData.topWindow - 1) * SCALING_STD.floorHeightM;
        var wH = Math.max(0.05, box3.max.y - box3.min.y);
        topWindowMeshes.push({ o: o, origY: o.position.y, floor: o.userData.topWindow,
          baseY: o.position.y - wH / 2,
          low: Math.max(0.03, (TOP_WALL_HEIGHT - (box3.min.y - wBase)) / wH) });
        return;
      }
      if (o.userData.topHide) { topHideMeshes.push({ o: o, vis: o.visible }); return; }
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      box3.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      if (!isFinite(box3.max.y)) return;
      /* Floor-aware local height: upper-floor furniture sits at y>=3.6
         and must be judged against ITS floor, not the ground — the
         old absolute test hid/scaled almost everything on floor 2. */
      var floorBase = box3.min.y > 1.8
        ? Math.round(box3.min.y / SCALING_STD.floorHeightM) * SCALING_STD.floorHeightM : 0;
      var localMin = box3.min.y - floorBase, localMax = box3.max.y - floorBase;
      var height = Math.max(0.1, box3.max.y - box3.min.y);
      /* Only OFFICE walls/panels cut down to top-view height; headers
         wholly above the cut line hide instead of floating. */
      /* Cut any wall mesh that STARTS below the cut line (incl. door
         lintels y2.42-3.40, previously hidden, leaving an empty
         see-through strip above every door/banner) down to exactly
         TOP_WALL_HEIGHT so the band packs shut. Meshes wholly above
         the cut (window headers y2.80+, facade bands) still hide;
         the window frame header packs that strip (see realWindow). */
      if (o.userData.wallKind && localMax > TOP_WALL_HEIGHT + 0.05 && localMin < TOP_WALL_HEIGHT) {
        topWallMeshes.push({ o: o, origY: o.position.y,
          baseY: o.position.y - height / 2,
          floor: Math.round(floorBase / SCALING_STD.floorHeightM) + 1,
          low: Math.max(0.03, (TOP_WALL_HEIGHT - localMin) / height) });
      } else if (localMax > 3.0 || (o.userData.wallKind && localMin >= TOP_WALL_HEIGHT && localMax > TOP_WALL_HEIGHT)) {
        /* ceiling / parapet / headers above the cut wall line */
        topHideMeshes.push({ o: o, vis: o.visible });
      }
    });
  }
  var bgWalk = new THREE.Color(0xbfd4e6), bgTop = new THREE.Color(0xa9bfd4);
  function updateLabelScale() {
    var f = Math.max(0.34, Math.min(1.12, topCam.dist / 62));
    var signFade = topCam.dist < 15 ? Math.max(0, (topCam.dist - 7) / 8) : 1;
    var labelFade = topCam.dist < 9 ? Math.max(0, (topCam.dist - 4.2) / 4.8) : 1;
    topOnlySprites.forEach(function (sp) {
      if (!sp.userData.baseScale) sp.userData.baseScale = { x: sp.scale.x, y: sp.scale.y };
      var ownerTopBubble = sp.userData.agentId === 'owner' &&
        sp.userData.messageBubble;
      if (!ownerTopBubble)
        sp.scale.set(sp.userData.baseScale.x * f, sp.userData.baseScale.y * f, 1);
      var distOk = !sp.userData.showBelowDist || topCam.dist < sp.userData.showBelowDist;
      var eventOk = sp.userData.eventBubbleUntil == null ||
        performance.now() / 1000 < sp.userData.eventBubbleUntil;
      sp.material.opacity = topBlend * signFade *
        (ownerTopBubble ? OWNER_BUBBLE_LAYOUT.top.top.opacity : 1);
      sp.visible = topBlend > 0.04 && signFade > 0.02 && distOk && eventOk;
    });
    animatedAgents.forEach(function (an) {
      if (ownerInDeskZone(an)) {
        /* Audited west-offset label: never grows with zoom over
           the paintings, and dims while speech is showing. */
        var layout = placeCabinSprite(an, an.label, 'label');
        var speechUp = !!(an.speechBubble && an.speechBubble.visible &&
          an.speechBubble.material.opacity > 0.02);
        an.label.material.opacity = labelFade * layout.opacity *
          (speechUp ? 0.3 : 1);
      } else {
        var ls = an.label.userData.bubbleSize || { w: 1.85, h: 0.435 };
        var grow = 1 + topBlend * 2.1;
        an.label.scale.set(ls.w * grow * f, ls.h * grow * f, 1);
        an.label.material.opacity = labelFade;
      }
      an.label.visible = labelFade > 0.02 &&
        (topBlend < 0.5 || topCam.dist < 38 || an.agent.id === 'assistant');
    });
  }
  function applyTopBlend(b) {
    topBlend = b;
    /* Packed dollhouse: only the OPEN floor's walls cut down; floors
       below keep full-height packed walls under the opaque slab. */
    var layers = floorLayerPlan(floorView, SCALING.floors || 1);
    var openFloor = (layers.find(function (l) { return l.topOpen; }) || {}).floor || 1;
    topWallMeshes.forEach(function (rec) {
      var cut = (rec.floor || 1) === openFloor;
      var f = cut ? 1 - b + b * rec.low : 1;
      rec.o.scale.y = f;
      rec.o.position.y = (rec.baseY || 0) + (rec.origY - (rec.baseY || 0)) * f;
    });
    topWindowMeshes.forEach(function (rec) {
      var f = rec.floor === openFloor ? 1 - b + b * Math.min(1, rec.low) : 1;
      rec.o.scale.y = f;
      rec.o.position.y = rec.baseY + (rec.origY - rec.baseY) * f;
      rec.o.visible = !(rec.floor === openFloor && b >= 0.35 && rec.low <= 0.05);
    });
    topHideMeshes.forEach(function (rec) { rec.o.visible = b < 0.35 ? rec.vis : false; });
    topGrowMeshes.forEach(function (rec) {
      rec.o.visible = b > 0.03;
      rec.o.scale.y = Math.max(0.001, b);
      rec.o.position.y = rec.origY * b;
    });
    topOnlySprites.forEach(function (sp) {
      var eventOk = sp.userData.eventBubbleUntil == null ||
        performance.now() / 1000 < sp.userData.eventBubbleUntil;
      sp.visible = b > 0.04 && eventOk;
      sp.material.opacity = b;
    });
    animatedAgents.forEach(function (an) {
      var sc = 1.12 + b * 0.33;
      an.group.scale.setScalar(sc);
      if (an.chair) an.chair.scale.setScalar(1 + b * 0.22);
      var ls2 = an.label.userData.bubbleSize || { w: 1.85, h: 0.435 };
      an.label.scale.set(ls2.w * (1 + b * 2.1), ls2.h * (1 + b * 2.1), 1);
    });
    animatedAgents.forEach(layoutOwnerBubbles);
    topScaleObjects.forEach(function (o) { o.scale.setScalar(1 + b * 0.45); });
    animatedDoors.forEach(function (d) {
      var dFloor = Math.round((d.y || 0) / SCALING_STD.floorHeightM) + 1;
      d.pivot.scale.y = dFloor === openFloor
        ? 1 - b + b * (TOP_DOOR_HEIGHT / DOOR_PANEL_HEIGHT) : 1;
    });
    windowGroups.forEach(function (g) {
      g.scale.y = openFloor === 1 ? 1 - b + b * (TOP_WALL_HEIGHT / 2.88) : 1;
    });
    if (permissionRing) permissionRing.material.opacity = 0.35 + b * 0.55;
    scene.background.copy(bgWalk).lerp(bgTop, b);
    if (b > 0) updateLabelScale();
  }

  /* ================= Permission walk (state-driven) ================= */
  function agentAnimFor(a) {
    var found = null;
    animatedAgents.forEach(function (an) { if (an.agent === a) found = an; });
    return found;
  }
  function agentWorldPos(an) {
    var a = an.agent;
    var y = (an.baseY || 0) + an.group.position.y;
    var lx = an.group.position.x, lz = an.group.position.z;
    if (a.parentTransform) { /* receptionist: rotated lobby group */
      var pt = a.parentTransform, c = Math.cos(pt.yaw), sn = Math.sin(pt.yaw);
      return { x: pt.x + lx * c + lz * sn, z: pt.z - lx * sn + lz * c, y: y };
    }
    return a.side < 0 ? { x: a.cx + lx, z: -7 + lz, y: y } : { x: a.cx - lx, z: 7 - lz, y: y };
  }
  function setAgentWorld(an, wx, wz, wy) {
    var a = an.agent;
    if (a.parentTransform) {
      var pt = a.parentTransform, dx = wx - pt.x, dz = wz - pt.z;
      var c = Math.cos(pt.yaw), sn = Math.sin(pt.yaw);
      an.group.position.x = dx * c - dz * sn;
      an.group.position.z = dx * sn + dz * c;
    }
    else if (a.side < 0) { an.group.position.x = wx - a.cx; an.group.position.z = wz + 7; }
    else { an.group.position.x = a.cx - wx; an.group.position.z = 7 - wz; }
    if (wy != null) an.group.position.y = wy - (an.baseY || 0);
  }
  function setAgentYawWorld(an, yaw) {
    an.yawWorld = yaw;
    an.group.rotation.y = yaw - (an.agent.parentTransform
      ? an.agent.parentTransform.yaw : an.agent.side > 0 ? Math.PI : 0);
  }
  function turnAgentToward(an, targetYaw, dt) {
    var cur = an.yawWorld == null
      ? (an.agent.parentTransform ? an.agent.parentTransform.yaw
        : an.agent.side < 0 ? 0 : Math.PI) : an.yawWorld;
    var diff = targetYaw - cur;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    setAgentYawWorld(an, cur + diff * Math.min(1, dt * 7));
  }
  function homeWorld(a) {
    var an = agentAnimFor(a);
    var lx = an ? an.homeLocal.x : 0, lz = an ? an.homeLocal.z : -3.55;
    var p;
    if (a.parentTransform) {
      var pt = a.parentTransform, c = Math.cos(pt.yaw), sn = Math.sin(pt.yaw);
      p = { x: pt.x + lx * c + lz * sn, z: pt.z - lx * sn + lz * c };
    } else p = a.side < 0 ? { x: a.cx + lx, z: -7 + lz } : { x: a.cx - lx, z: 7 - lz };
    p.y = a.y || 0;
    return p;
  }
  function deskExitPath(a) {
    var home = homeWorld(a), y = a.y || 0;
    var stepX = a.cx + (a.side < 0 ? 2.35 : -2.35);
    return [home, { x: stepX, z: home.z, y: y }, { x: stepX, z: a.side * 4.7, y: y },
            { x: a.cx, z: a.side * 2.7, y: y }, { x: a.cx, z: 0, y: y }];
  }
  /* Corridor -> main hallway (courtyard path / staircase), and back. */
  function toMainHallPath(a) {
    return routeToMainHall(SCALING, a.placement || SLOTS[a.roomSlot]).slice(1);
  }
  function fromMainHallPath(a) {
    return routeFromMainHall(SCALING, a.placement || SLOTS[a.roomSlot]);
  }
  function deskEntryPath(a) { return deskExitPath(a).slice().reverse(); }
  var PERMISSION_SPOTS = [17.5, 15.9, 19.1, 14.6, 20.4];
  function permissionPath(a, spotX) {
    return deskExitPath(a).concat(toMainHallPath(a), [
      { x: OWNER_OFFICE.cx, z: 0, y: 0 }, { x: OWNER_OFFICE.cx, z: 2.7, y: 0 },
      { x: spotX, z: 8.0, y: 0 }]);
  }
  function permissionReturnPath(a, spotX) {
    return [{ x: spotX, z: 8.0, y: 0 }, { x: OWNER_OFFICE.cx, z: 2.7, y: 0 },
      { x: OWNER_OFFICE.cx, z: 0, y: 0 }]
      .concat(fromMainHallPath(a).slice(1), deskEntryPath(a).slice(1));
  }
  function syncPermissionWalk() {
    permissionWalk = permissionWalks.length ? permissionWalks[0] : null;
  }
  function startPermissionWalk(a, demo) {
    if (permWalkFor(a)) return;
    var an = agentAnimFor(a);
    if (!an) return;
    releaseSeat(a); /* freeing its seat may promote a waiting agent */
    if (an.activityWalk) { /* cancel any activity walk */
      var ix = activityWalks.indexOf(an.activityWalk);
      if (ix >= 0) activityWalks.splice(ix, 1);
      an.activityWalk = null;
    }
    var used = permissionWalks.map(function (pw) { return pw.spotX; });
    var spotX = PERMISSION_SPOTS.filter(function (x) { return used.indexOf(x) < 0; })[0];
    if (spotX == null) spotX = PERMISSION_SPOTS[permissionWalks.length % PERMISSION_SPOTS.length];
    an.mode = 'standing'; an.atHome = false;
    if (an.controller) an.controller.visible = false;
    an.permBubble.visible = false; /* shown only at the desk, gated below */
    an.permBubble.material.opacity = 0;
    an.permBubbleUntil = 0; an.permBubbleCooldownUntil = 0;
    var path = permissionPath(a, spotX);
    /* If the agent is not at its desk, walk from where it actually is. */
    var pos = agentWorldPos(an), home = homeWorld(a);
    if (Math.hypot(pos.x - home.x, pos.z - home.z) > 0.4 ||
        Math.abs((pos.y || 0) - (home.y || 0)) > 0.4)
      path = exitRoute(a).concat([
        { x: OWNER_OFFICE.cx, z: 0, y: 0 }, { x: OWNER_OFFICE.cx, z: 2.7, y: 0 },
        { x: spotX, z: 8.0, y: 0 }]);
    permissionWalks.push({ agent: a, an: an, demo: demo, phase: 'standing',
      path: path, returnPath: permissionReturnPath(a, spotX),
      idx: 1, wait: 0, spotX: spotX });
    syncPermissionWalk();
    refreshActivityUI();
    showToast(demo
      ? 'Demo preview \u2014 ' + a.project + ' walks to ' + OWNER_OFFICE_LABEL + ' (not a real request)'
      : a.project + ' needs your permission \u2014 walking to ' + OWNER_OFFICE_LABEL +
        (permissionWalks.length > 1 ? ' (' + permissionWalks.length + ' in the permission queue)' : ''));
  }
  function startPermissionPreview() {
    var a = (currentAgent && currentAgent.state === 'working' && !agentAnimFor(currentAgent).activityWalk)
      ? currentAgent : AGENTS.filter(function (x) { return x.state === 'working'; })[0] || AGENTS[0];
    if (!a) { showToast('No agents in this office yet'); return; }
    startPermissionWalk(a, true);
  }
  function approvePermission(agentId) {
    var pw = null;
    permissionWalks.forEach(function (x) {
      if (!pw && x.phase === 'waiting' && (!agentId || x.agent.id === agentId)) pw = x;
    });
    if (!pw) return;
    pw.phase = 'returning';
    pw.an.mode = 'returning';
    pw.path = pw.returnPath;
    pw.idx = 1;
    refreshActivityUI();
    showToast((pw.demo ? 'Approved (demo) \u2014 ' : 'Approved \u2014 ') + pw.agent.project + ' walks back to its desk');
  }
  function moveAlongPath(pw, dt) {
    var an = pw.an;
    var pos = agentWorldPos(an);
    var target = pw.path[pw.idx];
    if (!target) return true;
    var dx = target.x - pos.x, dz = target.z - pos.z;
    var dy = (target.y != null ? target.y : (pos.y || 0)) - (pos.y || 0);
    var dist = Math.hypot(dx, dz);
    if (dist < 0.05 && Math.abs(dy) < 0.05) { pw.idx++; return pw.idx >= pw.path.length; }
    if (dist > 0.01) turnAgentToward(an, Math.atan2(dx, dz), dt);
    var step = Math.min(dist, 3.8 * dt);
    var frac = dist > 0.001 ? step / dist : 1;
    setAgentWorld(an, pos.x + dx * frac, pos.z + dz * frac, (pos.y || 0) + dy * frac);
    an.walkPhase += step * 2.55;
    if (step >= dist - 0.001) { pw.idx++; return pw.idx >= pw.path.length; }
    return false;
  }
  var assistantState = { mode: 'seated' };
  function moveAnToward(an, target, dt, speed) {
    var pos = agentWorldPos(an);
    var dx = target.x - pos.x, dz = target.z - pos.z;
    var dy = (target.y != null ? target.y : (pos.y || 0)) - (pos.y || 0);
    var dist = Math.hypot(dx, dz);
    if (dist < 0.06 && Math.abs(dy) < 0.06) return true;
    if (dist > 0.01) turnAgentToward(an, Math.atan2(dx, dz), dt);
    var step = Math.min(dist, speed * dt);
    var frac = dist > 0.001 ? step / dist : 1;
    setAgentWorld(an, pos.x + dx * frac, pos.z + dz * frac, (pos.y || 0) + dy * frac);
    an.walkPhase += step * 2.55;
    return step >= dist - 0.001;
  }
  function updateAssistant(dt) {
    var an = null;
    animatedAgents.forEach(function (x) { if (x.agent.id === 'assistant') an = x; });
    if (!an || an.coffeeService) return; /* coffee service owns the assistant */
    var home = { x: OWNER_OFFICE.cx - an.homeLocal.x, z: 7 - an.homeLocal.z };
    var doorPoint = { x: 16.25, z: 3.55 };
    if (assistantState.mode === 'seated') {
      if (permissionWalk && permissionWalk.phase === 'walking' && permissionWalk.idx >= 5) {
        assistantState.mode = 'toDoor'; an.mode = 'standing';
      }
    } else if (assistantState.mode === 'toDoor') {
      an.stand = Math.min(1, an.stand + dt / 0.6);
      if (an.stand >= 1) {
        an.mode = 'walking';
        if (moveAnToward(an, doorPoint, dt, 2.7)) { assistantState.mode = 'atDoor'; an.mode = 'waiting'; }
      }
    } else if (assistantState.mode === 'atDoor') {
      turnAgentToward(an, 0.27, dt); /* face the agent at the owner desk */
      var pw = permissionWalk;
      var agentGone = !pw || (pw.phase === 'returning' && agentWorldPos(pw.an).z < 2.7);
      if (agentGone) { assistantState.mode = 'returning'; an.mode = 'walking'; }
    } else if (assistantState.mode === 'returning') {
      if (moveAnToward(an, home, dt, 2.7)) { assistantState.mode = 'sitting'; an.mode = 'sitting'; }
    } else if (assistantState.mode === 'sitting') {
      turnAgentToward(an, Math.PI, dt);
      an.stand = Math.max(0, an.stand - dt / 0.6);
      if (an.stand <= 0) { assistantState.mode = 'seated'; an.mode = 'seated'; }
    }
  }
  /* ===== State-driven agent actions (config-driven agent activity) =====
     Research task -> Research Room · quiet -> Rest Room gaming ·
     building/coding -> own desk · meeting only for a real review gate
     (demo preview is labelled demo). */
  var activityWalks = [];
  function setActivityLabel(an, text) {
    if (an.activitySprite) {
      an.group.remove(an.activitySprite);
      var ix = topOnlySprites.indexOf(an.activitySprite);
      if (ix >= 0) topOnlySprites.splice(ix, 1);
    }
    /* Activity label is a message bubble: default hidden, shown only
       for this activity-change event with the walk player nearby,
       expiring after 6s with the shared gate cooldown. Scheduler /
       config / load-time activity changes in top view show nothing. */
    an.activitySprite = null;
    var now = performance.now() / 1000;
    if (!bubbleGate.trigger(an.agent.id, 'activity-change', now, {
      audience: audienceFor(an), duration: 6,
      cooldown: BUBBLE_RULES.cooldownSec })) return;
    var sp = messageSprite(text, an.agent.accent, 'activity');
    sp.userData.eventBubbleUntil = now + 6;
    sp.position.set(0, 2.65 + sp.userData.bubbleSize.h / 2, 0);
    sp.userData.agentId = an.agent.id;
    an.group.add(sp);
    an.activitySprite = sp;
  }
  function startActivity(a, dest) {
    var an = agentAnimFor(a);
    if (!an) return null;
    if (an.activityWalk) { /* new instruction replaces the old walk */
      var ix = activityWalks.indexOf(an.activityWalk);
      if (ix >= 0) activityWalks.splice(ix, 1);
      an.activityWalk = null;
    }
    if (dest.activity !== 'research') {
      an.researchToken = (an.researchToken || 0) + 1;
      an.researchPose = null;
      if (an.book) an.book.visible = false;
    }
    an.activity = dest.activity;
    an.hasController = !!dest.controller;
    an.faceYawWorld = null; /* new walk: facing set again on arrival */
    an.mode = 'standing';
    an.atHome = false;
    setActivityLabel(an, dest.label);
    if (dest.activity === 'gaming' && dest.controller && !an.controller) {
      var ctrl = new THREE.Group(); ctrl.position.set(0, 0.8, 0.5); ctrl.rotation.x = -0.32; an.group.add(ctrl);
      rbox(ctrl, 0.36, 0.08, 0.22, 0.03, mat(0xf8fafc, 0.4), 0, 0, 0);
      rbox(ctrl, 0.2, 0.05, 0.13, 0.02, mat(0x111827, 0.4), 0, 0.05, 0);
      sph(ctrl, 0.03, mat(0x374151, 0.5), -0.08, 0.07, 0.02);
      sph(ctrl, 0.03, mat(0x374151, 0.5), 0.08, 0.07, 0.02);
      an.controller = ctrl;
    }
    if (an.controller) an.controller.visible = false; /* shown only once seated in the gaming seat */
    var walk = { an: an, agent: a, dest: dest, phase: 'standing',
      path: dest.path, idx: 0, dwell: 0, onArrive: dest.onArrive || null };
    an.activityWalk = walk;
    activityWalks.push(walk);
    return walk;
  }
  function updateActivities(dt) {
    for (var i = activityWalks.length - 1; i >= 0; i--) {
      var w = activityWalks[i], an = w.an;
      if (w.phase === 'standing') {
        an.stand = Math.min(1, an.stand + dt / 0.7);
        if (an.stand >= 1) { w.phase = 'walking'; an.mode = 'walking'; }
      } else if (w.phase === 'walking') {
        if (moveAlongPath(w, dt)) {
          if (w.dest.standing) { /* standing spot: face its yaw (e.g.
               squarely at the bookshelf front) and hold that facing */
            an.mode = 'waiting'; an.stand = 1;
            an.faceYawWorld = w.dest.seatYaw;
            if (w.dest.seatYaw != null) turnAgentToward(an, w.dest.seatYaw, 1);
            activityWalks.splice(i, 1); an.activityWalk = null;
            if (w.onArrive) w.onArrive();
          } else { w.phase = 'sitting'; an.mode = 'sitting'; }
        }
      } else if (w.phase === 'sitting') {
        turnAgentToward(an, w.dest.seatYaw, dt);
        an.stand = Math.max(0, an.stand - dt / 0.7);
        if (an.stand <= 0) {
          an.mode = 'seated';
          if (an.controller) an.controller.visible = controllerVisible(
            { activity: w.dest.activity, mode: an.mode, hasController: w.dest.controller });
          if (w.dest.activity === 'desk') an.atHome = true;
          activityWalks.splice(i, 1);
          an.activityWalk = null;
          if (w.onArrive) w.onArrive();
        }
      }
    }
    if (previewSeq && !previewSeq.busy) {
      previewSeq.timer -= dt;
      if (previewSeq.timer <= 0) nextPreviewLeg();
    }
    lifeTick(dt);
  }
  /* ===== Coffee service: assistant / receptionist makes coffee
     for the owner/director (generic config names). Scheduled,
     activity (owner back from tour) or tap-the-machine trigger;
     one at a time via the reserved coffee-brew seat; event bubble
     only; returns to assistant desk / reception seat. ===== */
  var coffeeScheduler = createCoffeeScheduler();
  var coffeeService = null, coffeeActivityDue = false;
  var coffeeProps = null, coffeeCupStayUntil = 0;
  function coffeeActorAnim(id) {
    var found = null;
    animatedAgents.forEach(function (an) { if (an.agent.id === id) found = an; });
    return found;
  }
  function ensureCoffeeProps() {
    if (coffeeProps) return coffeeProps;
    var cup = new THREE.Group(); cup.visible = false; scene.add(cup);
    cyl(cup, 0.085, 0.07, 0.016, mat(WHITE, 0.4), 0, 0.008, 0); /* saucer */
    cyl(cup, 0.058, 0.045, 0.1, mat(WHITE, 0.4), 0, 0.066, 0);  /* cup */
    var coffeeTop = cyl(cup, 0.05, 0.05, 0.012, mat(0x4a2c14, 0.55), 0, 0.112, 0);
    var handle = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.009, 8, 18),
      mat(WHITE, 0.4));
    handle.position.set(0.062, 0.066, 0); cup.add(handle);
    cup.traverse(function (o) { o.userData.topKeep = true; });
    var steam = [];
    for (var i = 0; i < 5; i++) {
      var puff = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8),
        new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true,
          opacity: 0, depthWrite: false }));
      puff.renderOrder = 6; puff.userData.topKeep = true;
      puff.visible = false; scene.add(puff); steam.push(puff);
    }
    var status = sph(scene, 0.038, new THREE.MeshLambertMaterial({
      color: 0x2ee06f, emissive: 0x2ee06f, emissiveIntensity: 1.4 }),
      COFFEE_SERVICE.statusLight.x, COFFEE_SERVICE.statusLight.y,
      COFFEE_SERVICE.statusLight.z);
    status.userData.topKeep = true;
    /* tap target over the machine/counter (invisible, raycastable) */
    var tap = box(scene, 1.0, 1.7, 1.8, new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0, depthWrite: false }), 13.38, 1.05, 8.02);
    tap.userData.coffeeMachine = true; tap.userData.topKeep = true;
    tap.renderOrder = -1; clickTargets.push(tap);
    coffeeProps = { cup: cup, coffeeTop: coffeeTop, steam: steam, status: status };
    return coffeeProps;
  }
  function coffeeContext(forcedActor) {
    var owner = coffeeActorAnim('owner');
    var asst = coffeeActorAnim('assistant');
    var rec = coffeeActorAnim('reception');
    return {
      busy: !!coffeeService || seatAlloc.freeCount('coffee') < 1,
      ownerPresent: !!owner && owner.mode === 'seated' && !directorTour,
      tourActive: !!directorTour,
      permissionActive: permissionWalks.length > 0,
      previewActive: !!previewSeq,
      assistantAvailable: !!asst && asst.mode === 'seated' &&
        assistantState.mode === 'seated' && !asst.activityWalk &&
        (!forcedActor || forcedActor === 'assistant'),
      receptionAvailable: !!rec && rec.mode === 'seated' &&
        clock.elapsedTime >= receptionState.until &&
        (!forcedActor || forcedActor === 'reception'),
    };
  }
  function startCoffeeService(trigger, forcedActor) {
    ensureCoffeeProps();
    var now = clock.elapsedTime;
    var actorId = coffeeScheduler.tap(now, coffeeContext(forcedActor));
    if (!actorId) {
      if (trigger === 'tap')
        showToast(coffeeService
          ? 'Coffee is already being made'
          : 'Coffee service is busy right now — try again in a moment');
      return false;
    }
    return beginCoffeeService(actorId, trigger);
  }
  function beginCoffeeService(actorId, trigger) {
    ensureCoffeeProps();
    var an = coffeeActorAnim(actorId);
    var owner = coffeeActorAnim('owner');
    if (!an || !owner) return false;
    var reserved = seatAlloc.reserve(actorId, 'coffee');
    if (!reserved || reserved.kind !== 'seat') return false;
    var actorName = actorId === 'assistant' ? ASSISTANT.name : RECEPTIONIST_CFG.name;
    var ownerPos = agentWorldPos(owner);
    var plan = coffeeServicePlan({ actorId: actorId, actorName: actorName,
      ownerName: OWNER.name, ownerAt: ownerPos.x < 15.5 ? 'sofa' : 'desk' });
    coffeeService = { actorId: actorId, an: an, plan: plan, phase: 'walk-to-counter',
      timer: 0, trigger: trigger, thanked: false };
    an.coffeeService = true; an.coffeePose = null; owner.coffeePose = null;
    coffeeProps.cup.visible = false;
    eventBubble(an, plan.bubbles.start, 'speech', 'coffee', 4.5);
    showToast(actorName + ' is making coffee for ' + OWNER.name +
      (trigger === 'tap' ? '' : ' (' + trigger + ')'));
    startActivity(an.agent, { activity: 'coffee',
      label: 'Making coffee for ' + OWNER.name, path: plan.toCounter,
      standing: true, seatYaw: plan.brewSpot.yaw,
      onArrive: function () {
        if (!coffeeService || coffeeService.an !== an) return;
        coffeeService.phase = 'brew'; coffeeService.timer = 0;
        an.coffeePose = 'brew';
        coffeeProps.cup.position.set(COFFEE_SERVICE.cupBrew.x,
          COFFEE_SERVICE.cupBrew.y, COFFEE_SERVICE.cupBrew.z);
        coffeeProps.cup.visible = true;
        eventBubble(an, plan.bubbles.brew, 'speech', 'coffee', 4.5);
      } });
    refreshActivityUI();
    return true;
  }
  function finishCoffeeService() {
    var svc = coffeeService; if (!svc) return;
    var an = svc.an;
    an.coffeeService = false; an.coffeePose = null; an.atHome = true;
    var ownerDone = coffeeActorAnim('owner'); if (ownerDone) ownerDone.coffeePose = null;
    an.activity = svc.actorId === 'assistant' ? 'desk' : 'reception';
    var rel = seatAlloc.release(svc.actorId);
    handlePromotions(rel.promotions);
    coffeeScheduler.finish(clock.elapsedTime);
    coffeeCupStayUntil = clock.elapsedTime + COFFEE_SERVICE.cupStaySec;
    coffeeService = null;
    refreshActivityUI();
  }
  function updateCoffeeService(dt, t) {
    ensureCoffeeProps();
    var props = coffeeProps;
    /* scheduled + activity triggers (capped in the scheduler) */
    if (!coffeeService) {
      var actorId = null, trigger = 'scheduled';
      if (coffeeActivityDue) {
        actorId = coffeeScheduler.tap(t, coffeeContext(null));
        if (actorId) { trigger = 'activity'; coffeeActivityDue = false; }
      }
      if (!actorId) actorId = coffeeScheduler.tick(t, coffeeContext(null));
      if (actorId) beginCoffeeService(actorId, trigger);
    }
    var svc = coffeeService;
    /* served cup rests on desk/coffee table, steam fading, then clears */
    if (!svc && props.cup.visible && t > coffeeCupStayUntil) {
      props.cup.visible = false;
      props.steam.forEach(function (p) { p.visible = false; });
      props.status.material.color.setHex(0x2ee06f);
      props.status.material.emissive.setHex(0x2ee06f);
    }
    if (!svc) return;
    var an = svc.an, plan = svc.plan;
    if (svc.phase === 'brew') {
      svc.timer += dt;
      var brew = coffeeBrewState(svc.timer / plan.brewSec);
      props.status.material.color.setHex(brew.light === 'amber' ? 0xf5b93f : 0x2ee06f);
      props.status.material.emissive.setHex(brew.light === 'amber' ? 0xf5b93f : 0x2ee06f);
      props.coffeeTop.visible = brew.fill > 0.05;
      props.coffeeTop.scale.set(0.4 + brew.fill * 0.6, 1, 0.4 + brew.fill * 0.6);
      updateCoffeeSteam(props, COFFEE_SERVICE.cupBrew, brew.steam, t);
      if (svc.timer >= plan.brewSec) {
        svc.phase = 'carry-to-owner'; an.coffeePose = 'carry';
        props.steam.forEach(function (p) { p.visible = false; });
        startActivity(an.agent, { activity: 'coffee',
          label: 'Serving coffee to ' + OWNER.name, path: plan.toServe,
          standing: true, seatYaw: plan.serveSpot.yaw,
          onArrive: function () {
            if (!coffeeService || coffeeService.an !== an) return;
            coffeeService.phase = 'handover'; coffeeService.timer = 0;
            coffeeService.cupFrom = { x: props.cup.position.x,
              y: props.cup.position.y, z: props.cup.position.z };
            an.coffeePose = 'handover';
            var ownerH = coffeeActorAnim('owner');
            if (ownerH) ownerH.coffeePose = 'accept';
            eventBubble(an, plan.bubbles.serve, 'speech', 'coffee', 5);
          } });
      }
    } else if (svc.phase === 'carry-to-owner') {
      var wp = agentWorldPos(an);
      var yaw = an.yawWorld == null ? 0 : an.yawWorld;
      props.cup.position.set(wp.x + Math.sin(yaw) * 0.44, 1.08,
        wp.z + Math.cos(yaw) * 0.44);
      props.cup.visible = true;
      updateCoffeeSteam(props, { x: props.cup.position.x, y: 1.2,
        z: props.cup.position.z }, 0.45, t);
    } else if (svc.phase === 'handover' || svc.phase === 'owner-drink') {
      /* Hand-to-hand: cup travels server hands -> meeting point ->
         owner hand -> owner mouth -> desk/coffee table. It never
         teleports, and the holder flips only at the meeting point. */
      svc.timer += dt;
      var total = plan.handoverSec + plan.drinkSec;
      var hs = coffeeHandoverState(svc.timer / total);
      svc.cupHolder = hs.cupHolder; svc.handoverPhase = hs.phase;
      var owner = coffeeActorAnim('owner');
      if (owner) owner.coffeePose = hs.phase === 'drink' ? 'drink' : 'accept';
      an.coffeePose = hs.phase === 'extend' || hs.phase === 'transfer'
        ? 'handover' : 'serve';
      var from = svc.cupFrom || plan.handoverCup;
      var lerp3 = function (a, b, k) { return {
        x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k,
        z: a.z + (b.z - a.z) * k }; };
      var cupAt;
      if (hs.phase === 'extend')
        cupAt = lerp3(from, plan.handoverCup, hs.serverReach);
      else if (hs.phase === 'transfer')
        cupAt = plan.handoverCup;
      else if (hs.phase === 'drink')
        cupAt = lerp3(plan.handoverCup, plan.drinkCup, hs.drinkLift);
      else
        cupAt = lerp3(plan.drinkCup, plan.serveCup, 1 - hs.ownerReach);
      props.cup.position.set(cupAt.x, cupAt.y, cupAt.z);
      props.cup.visible = true;
      updateCoffeeSteam(props, { x: cupAt.x, y: cupAt.y + 0.12, z: cupAt.z },
        0.55, t);
      if (!svc.thanked && hs.cupHolder === 'owner') {
        svc.thanked = true;
        if (owner) eventBubble(owner, plan.bubbles.thanks, 'speech', 'coffee', 4);
      }
      if (svc.phase === 'handover' && hs.phase === 'drink')
        svc.phase = 'owner-drink';
      if (svc.timer >= total) {
        svc.phase = 'return'; an.coffeePose = null;
        if (owner) owner.coffeePose = null;
        props.cup.position.set(plan.serveCup.x, plan.serveCup.y, plan.serveCup.z);
        props.steam.forEach(function (p) { p.visible = false; });
        startActivity(an.agent, { activity: 'desk',
          label: svc.actorId === 'assistant' ? 'Back to desk' : 'Back to reception',
          path: plan.toHome, standing: false, seatYaw: plan.home.yaw,
          onArrive: finishCoffeeService });
      }
    }
  }
  function updateCoffeeSteam(props, at, strength, t) {
    props.steam.forEach(function (puff, i) {
      if (strength <= 0.02) { puff.visible = false; return; }
      var ph = (t * 0.55 + i / props.steam.length) % 1;
      puff.visible = true;
      puff.position.set(at.x + Math.sin(t * 2.1 + i * 2.4) * 0.03 * ph,
        at.y + 0.06 + ph * 0.34, at.z + Math.cos(t * 1.7 + i) * 0.02 * ph);
      var sc = 0.6 + ph * 1.5;
      puff.scale.set(sc, sc, sc);
      puff.material.opacity = strength * 0.4 * (1 - ph);
    });
  }
  /* Route from wherever the agent is now back to the hallway. */
  function exitRoute(a) {
    var an = agentAnimFor(a);
    if (!an) return [{ x: a.cx, z: 0 }];
    var pos = agentWorldPos(an), home = homeWorld(a);
    if (Math.hypot(pos.x - home.x, pos.z - home.z) < 0.4 &&
        Math.abs((pos.y || 0) - (home.y || 0)) < 0.4)
      return deskExitPath(a).slice(1).concat(toMainHallPath(a));
    /* annex / upper-floor room or corridor: out the door, then the
       courtyard path or staircase down to the main hallway */
    if ((pos.y || 0) > 0.4 || pos.x > 27.4)
      return [{ x: a.cx, z: a.side * 2.7, y: a.y || 0 }, { x: a.cx, z: 0, y: a.y || 0 }]
        .concat(toMainHallPath(a));
    if (an.activity === 'canteen') {
      var lane = pos.z < -8.5 ? (pos.x < -19.6 ? [{ x: -21.55, z: -9.7 }, { x: -21.55, z: -5.6 }]
        : [{ x: -18.9, z: -9.7 }, { x: -18.9, z: -5.6 }]) : [{ x: pos.x, z: -5.6 }];
      return lane.concat([{ x: -15.55, z: -5.6 }, { x: -15.55, z: 0 }, { x: -14, z: 0 }]);
    }
    if (an.activity === 'research') return [{ x: -15.6, z: 5.8 }, { x: -18, z: 5.2 },
      { x: -18, z: 2.7 }, { x: -16.2, z: 1.55 }, { x: -14, z: 0 }];
    if (an.activity === 'meeting') {
      /* out through the animated door: behind-chair lane to the west
         corridor, doorway centre, hallway */
      var laneZ = pos.z < 0 ? -1.62 : 1.62;
      return [{ x: pos.x, z: laneZ }, { x: 23.0, z: laneZ },
        { x: 23.0, z: 0 }, { x: 21.6, z: 0 }];
    }
    if (pos.x < -14) return [{ x: -16.2, z: 1.55 }, { x: -14, z: 0 }];
    var cxs = [-9.5, -0.5, 8.5, 17.5];
    var doorX = cxs.reduce(function (best, cx) {
      return Math.abs(cx - pos.x) < Math.abs(best - pos.x) ? cx : best;
    }, cxs[0]);
    return [{ x: doorX, z: pos.z > 0 ? 2.7 : -2.7 }, { x: doorX, z: 0 }];
  }
  function zoneEntry(zone, seat) {
    var end = { x: seat.x, z: seat.z };
    if (zone === 'gaming') {
      if (seat.id.indexOf('rest-sofa2') === 0)
        return [{ x: 8.5, z: 0 }, { x: 6.1, z: 2.7 }, { x: 6.1, z: 6.75 }, { x: seat.x, z: 6.75 }, end];
      return [{ x: 8.5, z: 0 }, { x: 6.1, z: 2.7 }, { x: 6.1, z: 8.75 }, { x: seat.x, z: 8.75 }, end];
    }
    if (zone === 'canteen') {
      /* in through the right-side door, west along the clear z=-5.6
         lane, then to the seat without crossing any table */
      var approach = seat.z < -8.5
        ? (seat.x < -19.6 ? [{ x: -21.55, z: -5.6 }, { x: -21.55, z: -9.7 }]
                          : [{ x: -18.9, z: -5.6 }, { x: -18.9, z: -9.7 }])
        : [{ x: seat.x, z: -5.6 }];
      return [{ x: -14, z: 0 }, { x: -15.55, z: 0 }, { x: -15.55, z: -5.6 }]
        .concat(approach, [end]);
    }
    if (zone === 'research')
      return [{ x: -14, z: 0 }, { x: -16.2, z: 1.55 }, { x: -18, z: 2.7 }, { x: -18, z: 5.2 },
              { x: -15.6, z: 5.8 }, { x: -15.6, z: seat.z }, end];
    if (zone === 'meeting') {
      /* hallway east -> animated door -> west corridor -> behind-chair
         lane, never across the table, never through reception */
      var laneZ = seat.z < 0 ? -1.62 : 1.62;
      return [{ x: 21.6, z: 0 }, { x: 23.0, z: 0 }, { x: 23.0, z: laneZ },
              { x: seat.x, z: laneZ }, end];
    }
    if (zone === 'play' && PLAY_SLOT != null) {
      var pcx = SLOTS[PLAY_SLOT].cx, pside = SLOTS[PLAY_SLOT].side;
      return [{ x: pcx, z: 0 }, { x: pcx, z: pside * 2.7 },
        { x: seat.x, z: pside * 4.6 }, end];
    }
    /* lobby sofa: around the coffee table, never through it */
    var aroundX = seat.x < -15.5 ? -17.0 : -14.45;
    return [{ x: -14, z: 0 }, { x: -15.5, z: 1.35 }, { x: aroundX, z: 1.35 },
            { x: aroundX, z: 2.6 }, end];
  }
  var ZONE_LABEL = { gaming: 'Rest room', canteen: 'Canteen', research: 'Research room',
                     meeting: 'Meeting room', lobby: 'Lobby sofa', play: 'Play area' };
  /* ===== Research-room randomised behaviour (every mode) =====
     Triggered purely by activity state: any agent arriving at a
     reserved research seat (demo, repo docs room, owner break,
     .clan3d.json, live provider event) runs a randomised visit —
     bookshelf scan/pull/read-standing/put-back x1-3, best book to
     the desk, or laptop, or whiteboard. Book prop only while
     carrying/reading; returned after. Seat stays reserved. */
  function ensureBook(an) {
    if (an.book) return an.book;
    var bk = new THREE.Group(); bk.position.set(0, 0.98, 0.44);
    bk.rotation.x = -0.55; bk.visible = false; an.group.add(bk);
    var coverM = mat(0x2a7f8f, 0.7), pageM = mat(0xf7f2e4, 0.95);
    [-1, 1].forEach(function (s) {
      var half = new THREE.Group(); half.rotation.y = s * 0.32; bk.add(half);
      rbox(half, 0.26, 0.36, 0.025, 0.01, coverM, s * 0.13, 0, -0.012);
      rbox(half, 0.24, 0.34, 0.018, 0.008, pageM, s * 0.12, 0, 0.004);
    });
    /* Flipping page pivots on its TOP edge: pivot group sits at the
       top of the right page, page body hangs below it, and the flip
       rotates about x so the bottom edge lifts up and over the top. */
    var page = new THREE.Group();
    page.position.set(0.115, BOOK_PAGE.pivotY, 0.016); bk.add(page);
    rbox(page, BOOK_PAGE.width, BOOK_PAGE.height, 0.006, 0.004, pageM,
      0, BOOK_PAGE.meshOffsetY, 0);
    an.book = bk; an.bookPage = page;
    return bk;
  }
  function setBook(an, mode) { /* mode: hidden|carry|desk */
    var bk = ensureBook(an);
    bk.visible = mode !== 'hidden';
    an.bookMode = mode;
    if (mode === 'desk') { bk.position.set(0, 0.66, 0.58); bk.rotation.x = -1.25; }
    else { bk.position.set(0, 0.98, 0.44); bk.rotation.x = -0.55; }
  }
  function researchPath(from, to) {
    /* already at the shelf (next book): stay put facing the shelf,
       never walk away south and turn back to it */
    if (Math.hypot(from.x - to.x, from.z - to.z) < 0.12) return [to];
    var laneZ = RESEARCH_SPOTS.laneZ, eastX = RESEARCH_SPOTS.eastLaneX;
    if (to.z > 9.5) { /* to a shelf */
      return from.z > 8 ? [{ x: from.x, z: laneZ }, { x: to.x, z: laneZ }, to]
        : [{ x: eastX, z: from.z }, { x: eastX, z: laneZ }, { x: to.x, z: laneZ }, to];
    }
    if (from.z > 9.5) { /* shelf back to seat */
      return to.z > 8 ? [{ x: from.x, z: laneZ }, { x: to.x, z: laneZ }, to]
        : [{ x: from.x, z: laneZ }, { x: eastX, z: laneZ }, { x: eastX, z: to.z }, to];
    }
    /* seat <-> whiteboard via east lane */
    return from.z > 8
      ? [{ x: from.x, z: laneZ }, { x: eastX, z: laneZ }, { x: eastX, z: to.z }, to]
      : [{ x: eastX, z: from.z }, { x: eastX, z: to.z }, to];
  }
  function startResearchRoutine(a, seat) {
    var an = agentAnimFor(a);
    if (!an || an.activity !== 'research') return;
    var token = (an.researchToken = (an.researchToken || 0) + 1);
    var plan = planResearchVisit();
    an.researchPlan = plan;
    var alive = function () {
      return an.researchToken === token && an.activity === 'research' && !permWalkFor(a);
    };
    var later = function (sec, fn) {
      setTimeout(function () { if (alive()) fn(); }, sec * 1000);
    };
    var walk = function (to, standing, yaw, next) {
      var pos = agentWorldPos(an);
      startActivity(a, { activity: 'research', standing: standing,
        label: 'Research room \u00b7 ' + a.project, seatYaw: yaw,
        path: researchPath(pos, to), onArrive: function () { if (alive()) next(); } });
    };
    var bubble = function (step, sec) { lifeBubble(an, researchBubble(step, a.project), sec || 6); };
    if (plan.kind === 'laptop') {
      an.researchPose = 'laptop'; bubble('laptop', 8);
      later(plan.readDeskSec, function () { an.researchPose = null; });
      return;
    }
    if (plan.kind === 'whiteboard') {
      var wb = RESEARCH_SPOTS.whiteboard;
      walk({ x: wb.x, z: wb.z }, true, wb.yaw, function () {
        an.researchPose = 'whiteboard'; bubble('whiteboard', 8);
        later(plan.whiteboardSec, function () {
          an.researchPose = null;
          walk({ x: seat.x, z: seat.z }, false, seat.yaw, function () {});
        });
      });
      return;
    }
    var shelfBase = RESEARCH_SPOTS.shelves[plan.shelf];
    var offset = ((Math.abs(an.seed || 0) % 3) - 1) * 0.45; /* no shelf overlap */
    var shelf = { x: shelfBase.x + offset, z: shelfBase.z };
    /* face the shelf FRONT squarely while scanning/pulling/reading/
       returning — exact yaw from this spot to the shelf face centre */
    var shelfYaw = researchShelfYaw(shelf, plan.shelf);
    var bookNo = 0;
    var browse = function () {
      walk(shelf, true, shelfYaw, function () {
        an.researchPose = 'scan'; bubble('scan');
        later(plan.scanSec, function () {
          setBook(an, 'carry'); an.researchPose = 'read-stand'; bubble('pull', 4);
          later(1.6, function () {
            bubble('read-stand', plan.readStandSec);
            later(plan.readStandSec, function () {
              bookNo++;
              if (bookNo < plan.books) {
                setBook(an, 'hidden'); an.researchPose = 'scan'; bubble('put-back', 4);
                later(1.8, browse);
              } else {
                bubble('carry-best', 5); an.researchPose = 'carry';
                walk({ x: seat.x, z: seat.z }, false, seat.yaw, function () {
                  setBook(an, 'desk'); an.researchPose = 'read-desk';
                  bubble('read-desk', 9);
                  later(plan.readDeskSec, function () {
                    bubble('return-book', 5); setBook(an, 'carry');
                    an.researchPose = 'carry';
                    walk(shelf, true, shelfYaw, function () {
                      setBook(an, 'hidden'); an.researchPose = null;
                      walk({ x: seat.x, z: seat.z }, false, seat.yaw, function () {});
                    });
                  });
                });
              }
            });
          });
        });
      });
    };
    browse();
  }
  function walkToSeat(a, seat, zone, label, onArrive) {
    return startActivity(a, {
      activity: zone === 'lobby' ? 'rest' : zone,
      label: label, seatYaw: seat.yaw, controller: !!seat.controller,
      path: exitRoute(a).concat(zoneEntry(zone, seat)),
      onArrive: function () {
        if (zone === 'research') startResearchRoutine(a, seat);
        if (onArrive) onArrive();
      } });
  }
  function handlePromotions(promotions) {
    (promotions || []).forEach(function (pr) {
      var pa = null;
      AGENTS.forEach(function (x) { if (x.id === pr.agentId) pa = x; });
      if (pa) walkToSeat(pa, pr.seat, pr.zone,
        'Seat free \u2014 ' + (ZONE_LABEL[pr.zone] || pr.zone));
    });
  }
  function releaseSeat(a) {
    var r = seatAlloc.release(a.id);
    handlePromotions(r.promotions);
    return r;
  }
  /* Reserve-before-walk: beside each other, overflow zones in order
     (rest, then canteen, research/learning, lobby, waiting queue). */
  function goActivity(a, activity, label, onArrive) {
    var res = seatAlloc.reserve(a.id, activity);
    if (res) handlePromotions(res.promotions);
    if (!res) {
      showToast('Every seat and waiting spot is full \u2014 ' + a.project + ' stays at its desk');
      if (onArrive) onArrive();
      return null;
    }
    if (res.kind === 'waiting') {
      return startActivity(a, { activity: activity, standing: true,
        label: 'Waiting for a free seat (#' + res.queuePosition + ')',
        seatYaw: res.spot.yaw,
        path: exitRoute(a).concat([{ x: 9.7, z: 2.7 }, { x: res.spot.x, z: res.spot.z }]),
        onArrive: onArrive });
    }
    var text = label;
    if (res.overflowed) text += ' \u00b7 ' + ZONE_LABEL[res.zone] + ' (overflow)';
    if (res.zone === 'gaming' && !res.seat.controller) text += ' \u00b7 watching';
    return walkToSeat(a, res.seat, res.zone, text, onArrive);
  }
  function returnToDesk(a, label, onArrive) {
    var an = agentAnimFor(a);
    releaseSeat(a);
    if (!an) return null;
    var pos = agentWorldPos(an), home = homeWorld(a);
    if (an.atHome && Math.hypot(pos.x - home.x, pos.z - home.z) < 0.4 &&
        Math.abs((pos.y || 0) - (home.y || 0)) < 0.4 && !an.activityWalk) {
      setActivityLabel(an, label || a.project);
      an.activity = 'desk';
      if (onArrive) onArrive();
      return null;
    }
    return startActivity(a, { activity: 'desk', label: label || a.project,
      seatYaw: a.side < 0 ? 0 : Math.PI,
      path: exitRoute(a).concat(fromMainHallPath(a).slice(1), deskEntryPath(a).slice(1)),
      onArrive: onArrive });
  }

  /* ===== Balanced office life: breaks, reviews, idle distribution =====
     Working agents mostly at desk; breaks rotate canteen/research/
     lobby/review/gaming (capped). Idle/done distribute across gaming,
     canteen, research, lobby — never all in the game room. */
  var lifeScheduler = createActivityScheduler();
  var lifeTimer = 5, lifeReturns = [];
  function zoneOccupancy() {
    var occ = {};
    seatAlloc.occupancy().forEach(function (o) { occ[o.zone] = (occ[o.zone] || 0) + 1; });
    return occ;
  }
  function lifeBubble(an, text, seconds, event) {
    return eventBubble(an, text, 'speech', event || 'activity-change', seconds || 6);
  }
  function goIdleDistributed(a, label) {
    var dest = lifeScheduler.pickIdle(a, zoneOccupancy()) || 'canteen';
    var labels = { gaming: 'Rest room gaming', canteen: 'Canteen break',
      research: 'Research / learning', lobby: 'Lobby chat' };
    return goActivity(a, dest, label || (a.project + ' \u00b7 ' + (labels[dest] || dest)));
  }
  function scheduleReturn(a, seconds) {
    lifeReturns = lifeReturns.filter(function (r) { return r.agent.id !== a.id; });
    lifeReturns.push({ agent: a, at: performance.now() / 1000 + seconds });
  }
  function startReview(a, kind) {
    var lines = reviewLines(a, OWNER.name);
    var an = agentAnimFor(a);
    if (kind === 'review-director') {
      releaseSeat(a);
      var walk = startActivity(a, { activity: 'review', standing: true,
        label: 'Review with ' + OWNER.name, seatYaw: 0,
        path: exitRoute(a).concat([{ x: OWNER_OFFICE.cx, z: 0 },
          { x: OWNER_OFFICE.cx, z: 2.7 }, { x: 16.4, z: 8.0 }]),
        onArrive: function () {
          lifeBubble(an, lines.ask, 7, 'review');
          var ownerAn = null;
          animatedAgents.forEach(function (x) { if (x.agent.id === 'owner') ownerAn = x; });
          setTimeout(function () { lifeBubble(ownerAn, lines.reply, 6, 'review'); }, 3200);
          scheduleReturn(a, 8);
        } });
      return walk;
    }
    /* peer review in the meeting room, with another working agent */
    var peer = AGENTS.filter(function (x) {
      var pan = agentAnimFor(x);
      return x.id !== a.id && x.state === 'working' && pan && !pan.activityWalk && !permWalkFor(x);
    })[0];
    var walk2 = goActivity(a, 'meeting', 'Peer review \u2014 ' + a.project, function () {
      lifeBubble(an, lines.peerAsk, 7, 'review');
      if (peer) setTimeout(function () {
        lifeBubble(agentAnimFor(peer), lines.peerReply, 6, 'review');
      }, 3200);
    });
    if (peer) {
      goActivity(peer, 'meeting', 'Reviewing with ' + a.project);
      scheduleReturn(peer, 30);
    }
    scheduleReturn(a, 30);
    return walk2;
  }
  function lifeTick(dt) {
    var now = performance.now() / 1000;
    lifeReturns = lifeReturns.filter(function (r) {
      if (now < r.at) return true;
      var an = agentAnimFor(r.agent);
      if (an && !an.activityWalk && !permWalkFor(r.agent) && r.agent.state === 'working')
        returnToDesk(r.agent, 'Back to desk');
      return false;
    });
    lifeTimer -= dt;
    if (lifeTimer > 0 || directorTour || previewSeq) return;
    lifeTimer = 6;
    var candidates = AGENTS.filter(function (a) {
      var an = agentAnimFor(a);
      return an && !an.activityWalk && !permWalkFor(a) && an.mode === 'seated';
    });
    if (!candidates.length) return;
    var a = candidates[Math.floor(Math.random() * candidates.length)];
    var an = agentAnimFor(a);
    if (a.state === 'working' && an.atHome) {
      if (Math.random() > 0.4) return; /* mostly at desk */
      var dest = lifeScheduler.pickBreak(a, zoneOccupancy());
      if (!dest) return;
      if (dest === 'review-peer' || dest === 'review-director') { startReview(a, dest); return; }
      if (dest === 'gaming' && PLAY_SLOT != null && Math.random() < 0.5) dest = 'play';
      var labels = { canteen: 'Coffee break', research: 'Research / learning',
        lobby: 'Lobby chat', gaming: 'Short game break', play: 'Play area break' };
      goActivity(a, dest, labels[dest] || dest, function () {
        if (dest === 'canteen') lifeBubble(an, 'Coffee time \u2014 back to ' + a.project + ' soon.', 6);
        if (dest === 'lobby') lifeBubble(an, 'Quick chat break. How is your project going?', 6);
        if (dest === 'research') lifeBubble(an, 'Learning something new for ' + a.project + '.', 6);
      });
      scheduleReturn(a, 26 + Math.random() * 18);
    } else if ((a.state === 'done' || a.state === 'quiet') && Math.random() < 0.3) {
      goIdleDistributed(a); /* rotate rooms, stay distributed */
    }
  }
  function startConfigActivities() {
    AGENTS.forEach(function (a) {
      if (a.activity === 'research') goActivity(a, 'research', 'Researching \u2014 ' + a.project);
      else if (a.activity === 'gaming' || a.activity === 'rest')
        goIdleDistributed(a);
      else if (a.activity === 'meeting') goActivity(a, 'meeting', 'In meeting \u2014 ' + a.project);
      else if (a.activity === 'canteen') goActivity(a, 'canteen', 'Canteen break');
    });
  }
  /* Labelled demo cycle through the shared rooms (seat-reserved). */
  var previewSeq = null;
  function nextPreviewLeg() {
    if (!previewSeq) return;
    var previewAgent = previewSeq.agent;
    var legs = previewSeq.legs;
    if (previewSeq.i >= legs.length) {
      previewSeq = null;
      showToast('Demo actions finished \u2014 ' + previewAgent.project + ' back at its desk');
      return;
    }
    var leg = legs[previewSeq.i++];
    previewSeq.busy = true;
    var arrived = function () {
      if (previewSeq) { previewSeq.busy = false; previewSeq.timer = 4.5; }
    };
    if (leg.activity === 'desk') returnToDesk(previewAgent, 'Back to desk (demo)', arrived);
    else goActivity(previewAgent, leg.activity, leg.label + ' (demo)', arrived);
    if (leg.activity === 'meeting') {
      var assistantAn = null;
      animatedAgents.forEach(function (x) { if (x.agent.id === 'assistant') assistantAn = x; });
      if (assistantAn && !assistantAn.activityWalk) {
        var res = seatAlloc.reserve('assistant', 'meeting');
        if (res && res.kind === 'seat') {
          walkToSeat(assistantAn.agent, res.seat, res.zone, 'In meeting (demo)');
          setTimeout(function () {
            releaseSeat(assistantAn.agent);
            if (!assistantAn.activityWalk) startActivity(assistantAn.agent, {
              activity: 'desk', label: ASSISTANT.name + ' \u00b7 Assistant', seatYaw: Math.PI,
              path: exitRoute(assistantAn.agent).concat(
                [{ x: 17.5, z: 0 }, { x: 17.5, z: 2.7 }, { x: 16.25, z: 3.55 }, { x: 14.45, z: 3.93 }]) });
          }, 9000);
        }
      }
    }
    showToast('Demo preview \u2014 ' + previewAgent.project + ': ' + leg.label);
  }
  function startPreviewActions() {
    if (previewSeq) return;
    var previewAgent = AGENTS[AGENTS.length - 1];
    if (!previewAgent) { showToast('No agents in this office yet'); return; }
    previewSeq = { i: 0, busy: false, timer: 0, agent: previewAgent, legs: [
      { activity: 'research', label: 'Researching' },
      { activity: 'meeting', label: 'In meeting \u2014 review' },
      { activity: 'canteen', label: 'Canteen break' },
      { activity: 'gaming', label: 'Rest room gaming' },
      { activity: 'desk', label: 'Back to desk' }
    ] };
    nextPreviewLeg();
  }
  document.getElementById('previewActionsBtn').addEventListener('click', startPreviewActions);

  function updatePermissionWalk(dt) {
    permissionWalks.slice().forEach(function (pw) {
      var an = pw.an;
      if (pw.phase === 'standing') {
        an.stand = Math.min(1, an.stand + dt / 0.7);
        if (an.stand >= 1) { pw.phase = 'walking'; an.mode = 'walking'; refreshActivityUI(); }
      } else if (pw.phase === 'walking') {
        if (moveAlongPath(pw, dt)) {
          pw.phase = 'waiting'; an.mode = 'waiting'; pw.wait = 0;
          refreshActivityUI();
          showToast(pw.demo
            ? 'Demo preview \u2014 ' + pw.agent.project + ' waits at ' + OWNER.name + '\u2019s desk (not a real request)'
            : pw.agent.project + ' is waiting at ' + OWNER.name + '\u2019s desk: ' + (pw.agent.permissionRequest || 'decision needed'));
        }
      } else if (pw.phase === 'waiting') {
        turnAgentToward(an, 0, dt); /* face the owner desk */
        pw.wait += dt;
        /* Permission bubble: event at the owner desk, 6s expiry,
           25s cooldown, only with owner/player nearby. West-offset
           clearance layout + fade so it never covers the gallery. */
        var nowS = performance.now() / 1000;
        layoutPermissionBubble(an);
        if (nowS < (an.permBubbleUntil || 0)) {
          an.permBubble.visible = true;
          an.permBubble.material.opacity = bubbleFadeOpacity(
            an.permBubbleStartedAt, an.permBubbleUntil, nowS,
            ownerBubbleLayout('permission', topBlend).opacity);
        } else {
          an.permBubble.visible = false; an.permBubble.material.opacity = 0;
          if (nowS >= (an.permBubbleCooldownUntil || 0) &&
              (audienceFor(an) || audienceFor(an, true))) {
            an.permBubbleStartedAt = nowS;
            an.permBubbleUntil = nowS + 6;
            an.permBubbleCooldownUntil = nowS + 6 + BUBBLE_RULES.cooldownSec;
          }
        }
        if (pw.demo && pw.wait > 8) approvePermission(pw.agent.id);
      } else if (pw.phase === 'returning') {
        if (moveAlongPath(pw, dt)) { pw.phase = 'sitting'; an.mode = 'sitting'; refreshActivityUI(); }
      } else if (pw.phase === 'sitting') {
        turnAgentToward(an, pw.agent.side < 0 ? 0 : Math.PI, dt);
        an.stand = Math.max(0, an.stand - dt / 0.7);
        if (an.stand <= 0) {
          var a = pw.agent, wasDemo = pw.demo;
          an.mode = 'seated'; an.atHome = true;
          an.permBubble.visible = false;
          an.permBubble.material.opacity = 0;
          if (!wasDemo && a.state === 'permission') a.state = 'working';
          permissionWalks.splice(permissionWalks.indexOf(pw), 1);
          syncPermissionWalk();
          refreshActivityUI();
          showToast(a.project + (a.state === 'quiet' ? ' is back at its desk' : ' is back at its laptop, working'));
        }
      }
    });
  }
  function updateAgents(dt, t) {
    animatedAgents.forEach(function (an) {
      var a = an.agent;
      var walking = an.mode === 'walking' || an.mode === 'returning';
      var waiting = an.mode === 'waiting';
      /* standing at a spot (bookshelf/whiteboard/queue): keep facing
         its yaw the whole time, never drift or turn away */
      if (waiting && an.faceYawWorld != null)
        turnAgentToward(an, an.faceYawWorld, dt);
      if (an.mode === 'seated') an.stand = Math.max(0, an.stand - dt / 0.5);
      var stand = an.stand;
      an.legs.forEach(function (leg) {
        var swing = walking ? Math.sin(an.walkPhase + leg.phase) * 0.55 : 0;
        var kneeBend = walking ? Math.max(0, -Math.sin(an.walkPhase + leg.phase)) * 0.75 + 0.08 : 0.05;
        leg.hip.rotation.x = -1.42 * (1 - stand) + swing * stand;
        leg.knee.rotation.x = 1.42 * (1 - stand) + kneeBend * stand;
        leg.hip.position.y = 0.56 + stand * 0.38;
      });
      an.body.position.y = stand * 0.42 + (walking ? Math.abs(Math.sin(an.walkPhase)) * 0.045 : 0)
        + (an.mode === 'seated' ? Math.sin(t * 1.8 + an.seed) * 0.008 : 0);
      /* slight lean into the game while playing, upright otherwise */
      an.body.rotation.x = (an.activity === 'gaming' && an.mode === 'seated')
        ? 0.055 + Math.sin(t * 1.7 + an.seed) * 0.028 : 0;
      var greeting = t < an.greetUntil;
      if (an.greetBubble) { /* speech bubble is the one message bubble */
        an.greetBubble.visible = false;
        an.greetBubble.material.opacity = 0;
      }
      /* natural work cycle, varied per agent so nobody moves in sync */
      var behavior = 'typing';
      if (an.mode === 'seated' && a.state === 'working') {
        var cycle = 16 + Math.abs(an.seed % 7);
        var ph = (t * 0.85 + Math.abs(an.seed) * 3.1) % cycle;
        if (ph > cycle - 1.7) behavior = 'stretch';
        else if (ph > cycle - 3.4) behavior = 'sip';
        else if (ph > cycle - 5.2) behavior = 'mouse';
        else if (ph > cycle - 7.2) behavior = 'read';
        else if (ph > cycle - 8.6) behavior = 'monitor';
      }
      an.behavior = behavior;
      an.arms.forEach(function (arm) {
        var sx, ex;
        if (greeting && !an.coffeePose && arm.sideSign > 0) {
          sx = -2.5 + Math.sin(t * 6) * 0.22; ex = -0.35; /* wave hello */
        } else if (waiting && !an.coffeePose && arm.sideSign > 0) {
          sx = -2.45 + Math.sin(t * 3.2) * 0.13; ex = -0.28; /* raised hand asking */
        } else if (an.researchPose === 'scan' && arm.sideSign > 0) {
          sx = -1.35 + Math.sin(t * 1.4 + an.seed) * 0.3; ex = -0.35; /* scanning shelf */
        } else if (an.researchPose === 'whiteboard' && arm.sideSign > 0) {
          sx = -1.25 + Math.sin(t * 2.6 + an.seed) * 0.22; ex = -0.3; /* writing */
        } else if (an.researchPose === 'read-stand' || an.researchPose === 'carry') {
          sx = -0.55; ex = -1.05; /* holding book in both hands */
        } else if (an.researchPose === 'read-desk') {
          sx = -0.5; ex = arm.sideSign > 0
            ? -0.75 + Math.max(0, Math.sin(t * 0.9 + an.seed)) * 0.35 : -0.75; /* page turns */
        } else if (an.coffeePose === 'handover') {
          sx = -1.08; ex = -0.28; /* both hands extend the cup to the owner */
        } else if (an.coffeePose === 'accept' && arm.sideSign > 0) {
          sx = -1.02; ex = -0.32; /* owner reaches out and takes the cup */
        } else if (an.coffeePose === 'accept') {
          sx = -0.38; ex = -0.55;
        } else if (an.coffeePose === 'drink' && arm.sideSign > 0) {
          sx = -1.85; ex = -1.65; /* owner raises the cup and drinks */
        } else if (an.coffeePose === 'drink') {
          sx = -0.38; ex = -0.55;
        } else if (an.coffeePose === 'carry' || an.coffeePose === 'serve') {
          sx = -0.62; ex = -0.95; /* both hands carry the cup + saucer */
        } else if (an.coffeePose === 'brew' && arm.sideSign > 0) {
          sx = -0.95 + Math.sin(t * 2.2) * 0.06; ex = -0.35; /* press/hold at machine */
        } else if (an.coffeePose === 'brew') {
          sx = -0.45; ex = -0.7; /* steadying the cup */
        } else if (walking) {
          sx = Math.sin(an.walkPhase + arm.phase) * 0.5; ex = -0.42;
        } else if (stand > 0.05) {
          sx = -0.08; ex = -0.18;
        } else if (an.activity === 'gaming' && an.hasController && an.mode === 'seated') {
          sx = -0.58 + Math.sin(t * 3.1 + arm.phase) * 0.05; ex = -0.95; /* holding controller */
        } else if (an.activity === 'meeting' && an.mode === 'seated') {
          sx = -0.72 + Math.sin(t * 2.3 + arm.phase + an.seed) * 0.28; ex = -0.62; /* talk gestures */
        } else if (an.activity === 'canteen' && an.mode === 'seated') {
          sx = arm.sideSign > 0 ? -1.5 + Math.sin(t * 0.9 + an.seed) * 0.35 : -0.4; ex = -1.1; /* coffee */
        } else if (behavior === 'stretch') {
          sx = -2.75; ex = -0.15;
        } else if (behavior === 'sip' && arm.sideSign > 0 && a.id === 'reception') {
          sx = -2.15; ex = -2.45; /* answering the desk phone */
        } else if (behavior === 'sip' && arm.sideSign > 0) {
          sx = -1.85; ex = -1.65; /* coffee sip */
        } else if (behavior === 'mouse' && arm.sideSign > 0) {
          sx = -0.52 + Math.sin(t * 2.2 + an.seed) * 0.05; ex = -0.62;
        } else if (behavior === 'read') {
          sx = -0.38; ex = -0.5; /* hands still, reading */
        } else if (a.state === 'working') {
          var typeSpeed = a.id === 'owner' ? 7 : a.id === 'assistant' ? 9 : 11;
          sx = -0.62 + Math.sin(t * typeSpeed + arm.phase + an.seed + 0.7) * 0.03;
          ex = -0.85 + Math.sin(t * typeSpeed + arm.phase + an.seed) * 0.09;
        } else {
          sx = -0.32; ex = -0.42; /* quiet: hands resting, no typing */
        }
        arm.shoulder.rotation.x = sx;
        arm.shoulder.rotation.z = arm.sideSign *
          ((waiting || greeting) && arm.sideSign > 0 ? 0.3
            : (an.activity === 'gaming' && an.mode === 'seated') ? 0.03
            : behavior === 'mouse' && arm.sideSign > 0 ? 0.42 : 0.14);
        arm.elbow.rotation.x = ex;
        arm.fingers.forEach(function (finger) {
          finger.group.rotation.x = (behavior === 'typing' && an.mode === 'seated' && a.state === 'working')
            ? -0.55 + Math.sin(t * 13 + finger.phase + an.seed) * 0.38
          : (an.activity === 'gaming' && an.hasController && an.mode === 'seated')
            ? -0.6 + Math.sin(t * 9 + finger.phase) * 0.4 /* thumbs on controller */
            : -0.35;
        });
      });
      /* blinking + pupils following the screen */
      var blink = ((t + Math.abs(an.seed)) % 3.7) < 0.12;
      an.eyes.forEach(function (eye) {
        eye.mesh.scale.y = (a.state === 'quiet' && an.mode === 'seated' && an.activity !== 'gaming') ? 0.45 : (blink ? 0.12 : 1);
        eye.mesh.position.x = eye.baseX + Math.sin(t * 0.7 + an.seed) * 0.009;
        eye.mesh.position.y = eye.baseY + Math.cos(t * 0.55 + an.seed) * 0.006;
      });
      if (greeting) {
        var wp = agentWorldPos(an);
        var wantYaw = Math.atan2(player.x - wp.x, player.z - wp.z) - (a.side > 0 ? Math.PI : 0);
        while (wantYaw > Math.PI) wantYaw -= Math.PI * 2;
        while (wantYaw < -Math.PI) wantYaw += Math.PI * 2;
        wantYaw = Math.max(-0.75, Math.min(0.75, wantYaw));
        an.head.rotation.y += (wantYaw - an.head.rotation.y) * Math.min(1, dt * 6);
        an.head.rotation.x = -0.03;
      } else if (an.mode === 'seated' && an.activity === 'gaming') {
        an.head.rotation.x = -0.05 + Math.sin(t * 1.3 + an.seed) * 0.025; /* eyes on the TV */
        an.head.rotation.y = Math.sin(t * 0.9 + an.seed) * 0.1; /* following the game */
      } else if (an.mode === 'seated' && (an.activity === 'meeting' || an.activity === 'canteen')) {
        an.head.rotation.x = 0.04 + Math.sin(t * 1.3 + an.seed) * 0.03; /* eyes on partner */
        an.head.rotation.y = Math.sin(t * 0.6 + an.seed) * 0.12;
      } else if (an.researchPose === 'read-stand' || an.researchPose === 'read-desk') {
        an.head.rotation.x = 0.38; an.head.rotation.y = Math.sin(t * 0.8 + an.seed) * 0.08;
      } else if (an.coffeePose === 'drink') {
        an.head.rotation.x = -0.1; an.head.rotation.y = 0; /* drinking */
      } else if (an.coffeePose === 'accept') {
        an.head.rotation.x = 0.05; an.head.rotation.y = 0;
      } else if (an.mode === 'seated' && a.state === 'working') {
        an.head.rotation.x = behavior === 'sip' ? -0.08
          : behavior === 'stretch' ? -0.14
          : 0.16 + Math.sin(t * 1.1 + an.seed) * 0.035; /* gaze on the screen */
        an.head.rotation.y = behavior === 'monitor' ? 0.34
          : Math.sin(t * 0.5 + an.seed * 2) * 0.09;
      } else if (an.mode === 'seated') {
        an.head.rotation.x = 0.4; an.head.rotation.y = 0.1; /* quiet, head resting */
      } else if (waiting) {
        an.head.rotation.x = 0.02 + Math.sin(t * 1.6) * 0.04; an.head.rotation.y = 0;
      } else {
        an.head.rotation.x = 0.03; an.head.rotation.y = 0;
      }
      if (an.book && an.book.visible && an.bookPage &&
          (an.researchPose === 'read-stand' || an.researchPose === 'read-desk')) {
        /* page flips over its TOP edge (pivot at top, rotation.x),
           bottom edge lifting up and over — never from the bottom */
        var turn = (t * 0.45 + Math.abs(an.seed)) % 1;
        an.bookPage.rotation.x = turn < 0.22 ? bookPageFlipAngle(turn / 0.22) : 0;
        an.bookPage.rotation.y = 0;
      } else if (an.bookPage) {
        an.bookPage.rotation.x = 0; an.bookPage.rotation.y = 0;
      }
      var labelY = 1.98 + topBlend * 1.12 + stand * 0.38 + Math.sin(t * 2 + an.seed) * 0.02;
      an.label.position.y = labelY;
      an.bubble.position.y = labelY + 1.22;
      an.permBubble.position.y = labelY + 1.5;
      if (an.speechBubble) an.speechBubble.position.y = 2.55 + stand * 0.38 + topBlend * 0.7;
      /* Owner-cabin sprites: west-offset clearance layout overrides
         the centred positions above so paintings stay visible. */
      layoutOwnerBubbles(an);
      if (waiting) layoutPermissionBubble(an);
    });
    camDotMat.emissiveIntensity = (Math.floor(t * 1.6) % 2 === 0) ? 1.9 : 0.25;
    if (permissionRing) {
      var pulse = 1 + Math.sin(t * 2.6) * 0.07;
      permissionRing.scale.set(pulse, pulse, 1);
    }
  }



  /* ================= Director review tour =================
     The owner/director leaves the cabin, walks room to room through
     doors/hallway, asks each project agent for an update (speech
     bubble), hears the real task/status reply, nods, moves on, and
     returns to the cabin. A waiting permission request pauses the
     tour politely. Works in Top and Walk view; Follow keeps the
     camera with the director. */
  function ownerAnim() {
    var found = null;
    animatedAgents.forEach(function (an) { if (an.agent.id === 'owner') found = an; });
    return found;
  }
  function followEnabled() {
    var el = document.getElementById('tourFollow');
    return !el || el.checked;
  }
  function startFollowCam(owner) {
    var wp = agentWorldPos(owner);
    var pose = followCamPose(wp, owner.yawWorld || 0, { phase: 'walking' });
    var pos = clampFollowPos(wp, pose.pos, collides);
    followCam.active = true;
    followCam.pos = { x: pos.x, y: pos.y, z: pos.z };
    followCam.look = { x: pose.look.x, y: pose.look.y, z: pose.look.z };
    followCam.yawOffset = 0; followCam.pitchOffset = 0;
    followCam.roomsVisited = [];
  }
  function stopFollowCam(backToCabin) {
    if (!followCam.active) return;
    followCam.active = false;
    if (viewMode === 'walk') {
      if (backToCabin) {
        /* Tour over: hand control back at the cabin entrance,
           looking in at the director's desk. */
        player.x = 17.5; player.z = 4.6;
        player.yaw = Math.PI; player.pitch = -0.06; player.targetYaw = null;
      } else if (followCam.pos) {
        /* Follow toggled off mid-tour: keep standing where the
           camera is, looking at the director. */
        player.x = followCam.pos.x; player.z = followCam.pos.z;
        var wp = directorTour ? agentWorldPos(directorTour.owner) : followCam.look;
        player.yaw = Math.atan2(-(wp.x - player.x), -(wp.z - player.z));
        player.pitch = -0.08; player.targetYaw = null;
      }
    }
    followCam.pos = null; followCam.look = null;
  }
  /* Damped, collision-aware third-person follow. Runs every frame
     of the tour (including permission pause) in walk view. */
  function updateFollowCam(dt) {
    if (!directorTour || viewMode !== 'walk' || camAnim) return;
    if (!followEnabled()) { if (followCam.active) stopFollowCam(false); return; }
    var owner = directorTour.owner;
    if (!followCam.active) startFollowCam(owner);
    var wp = agentWorldPos(owner);
    var agentPos = null;
    if (directorTour.stop) {
      var agent = findAgent(directorTour.stop.agentId);
      var an = agent ? agentAnimFor(agent) : null;
      if (an) agentPos = agentWorldPos(an);
      if (followCam.roomsVisited.indexOf(directorTour.stop.project) < 0)
        followCam.roomsVisited.push(directorTour.stop.project);
    }
    var pose = followCamPose(wp, owner.yawWorld || 0, {
      phase: directorTour.phase, agent: agentPos,
      yawOffset: followCam.yawOffset, pitchOffset: followCam.pitchOffset });
    var want = clampFollowPos(wp, pose.pos, function (x, z) { return collides(x, z, wp.y); });
    want.x = Math.max(-26.5, Math.min(SCALING.campus ? SCALING.campus.bounds.maxX - 0.4 : 21.55, want.x));
    want.z = Math.max(-11.55, Math.min(SCALING.campus ? 15.4 : 11.55, want.z));
    var k = 1 - Math.exp(-4.2 * dt); /* smooth damping, frame-rate independent */
    followCam.pos.x += (want.x - followCam.pos.x) * k;
    followCam.pos.y += (want.y - followCam.pos.y) * k;
    followCam.pos.z += (want.z - followCam.pos.z) * k;
    /* Never let damping swing the camera through a wall: if the
       damped spot is inside a collider, pull it back toward the
       director until it is clear (guaranteed non-colliding after
       every update, so no wall-clipping black frames). */
    if (collides(followCam.pos.x, followCam.pos.z, wp.y)) {
      var pulled = clampFollowPos(wp, followCam.pos, function (x, z) { return collides(x, z, wp.y); });
      followCam.pos.x = pulled.x; followCam.pos.y = pulled.y;
      followCam.pos.z = pulled.z;
      if (collides(followCam.pos.x, followCam.pos.z, wp.y)) {
        followCam.pos.x = want.x; followCam.pos.y = want.y;
        followCam.pos.z = want.z;
      }
    }
    var lk = 1 - Math.exp(-5.5 * dt);
    followCam.look.x += (pose.look.x - followCam.look.x) * lk;
    followCam.look.y += (pose.look.y - followCam.look.y) * lk;
    followCam.look.z += (pose.look.z - followCam.look.z) * lk;
  }
  function startDirectorTour(demo) {
    if (directorTour) { showToast('Director tour already running'); return; }
    var owner = ownerAnim();
    if (!owner) return;
    /* Walk view: follow is default ON when the tour starts. */
    if (viewMode === 'walk') {
      var followEl = document.getElementById('tourFollow');
      if (followEl) followEl.checked = true;
    }
    var stops = tourStops(AGENTS, SLOTS);
    if (!stops.length) { showToast('No project rooms to tour yet'); return; }
    var legs = [];
    legs.push({ path: [{ x: 17.5, z: 8.2, y: 0 }, { x: 17.5, z: 2.7, y: 0 }, { x: 17.5, z: 0, y: 0 }] });
    var curPlace = { buildingId: 'main', floor: 1, cx: 17.5, side: 1, y: 0,
      corridor: { x: 17.5, z: 0, y: 0 } };
    stops.forEach(function (stop) {
      legs.push({ stop: stop, path: routeBetweenRooms(SCALING, curPlace, stop.placement)
        .concat([stop.door, stop.inside]) });
      legs.push({ path: [stop.door, stop.placement.corridor] });
      curPlace = stop.placement;
    });
    legs.push({ path: routeToMainHall(SCALING, curPlace).concat([
      { x: 17.5, z: 0, y: 0 }, { x: 17.5, z: 2.7, y: 0 }, { x: 17.5, z: 8.2, y: 0 },
      { x: 17.5, z: 10.95, y: 0 }]), final: true });
    owner.mode = 'standing'; owner.atHome = false;
    /* No welcome bubble at tour start: welcome is reception-entry only. */
    directorTour = { owner: owner, legs: legs, legIdx: 0, phase: 'standing',
      path: null, idx: 0, timer: 0, stop: null, demo: !!demo, paused: false };
    var btn = document.getElementById('tourBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Director tour running\u2026'; }
    showToast((demo ? 'Director tour (demo) \u2014 ' : 'Director tour \u2014 ') +
      OWNER.name + ' is reviewing every project room');
  }
  function endDirectorTour() {
    var owner = directorTour.owner;
    animatedAgents.forEach(hideSpeech);
    owner.mode = 'seated'; owner.atHome = true;
    setAgentYawWorld(owner, Math.PI);
    stopFollowCam(true); /* camera control back, cabin view */
    directorTour = null;
    var btn = document.getElementById('tourBtn');
    if (btn) { btn.disabled = false; btn.textContent = 'Director tour'; }
    showToast(OWNER.name + ' finished the review tour and is back in the cabin');
    coffeeActivityDue = true; /* activity trigger: coffee after the tour */
  }
  function updateDirectorTour(dt, t) {
    if (!directorTour) return;
    var tour = directorTour, owner = tour.owner;
    updateFollowCam(dt); /* keeps framing even during a pause */
    /* permission queue pauses the tour politely */
    var waiting = permissionWalks.some(function (pw) { return pw.phase === 'waiting'; });
    if (waiting && tour.phase !== 'ask' && tour.phase !== 'reply') {
      if (!tour.paused) {
        tour.paused = true;
        showSpeech(owner, 'One moment \u2014 a permission request comes first.', 'speech', 1);
        showToast('Director tour paused \u2014 permission request waiting');
      }
      owner.mode = 'waiting';
      return;
    }
    if (tour.paused) { tour.paused = false; hideSpeech(owner); owner.mode = 'walking'; }
    if (viewMode === 'top' && followEnabled()) {
      var wp0 = agentWorldPos(owner);
      topCam.target.x += (wp0.x - topCam.target.x) * Math.min(1, dt * 3);
      topCam.target.z += (wp0.z - topCam.target.z) * Math.min(1, dt * 3);
      if (topCam.dist > 30) topCam.dist = 30;
    }
    if (tour.phase === 'standing') {
      owner.stand = Math.min(1, owner.stand + dt / 0.7);
      if (owner.stand >= 1) { tour.phase = 'nextLeg'; }
      return;
    }
    if (tour.phase === 'nextLeg') {
      var leg = tour.legs[tour.legIdx];
      if (!leg) { tour.phase = 'sitting'; return; }
      tour.leg = leg; tour.path = leg.path; tour.idx = 0;
      tour.phase = 'walking'; owner.mode = 'walking';
      return;
    }
    if (tour.phase === 'walking') {
      var holder = { an: owner, path: tour.path, idx: tour.idx };
      var done = moveAlongPath(holder, dt);
      tour.idx = holder.idx;
      if (done) {
        if (tour.leg.stop) {
          tour.stop = tour.leg.stop;
          tour.phase = 'ask'; tour.timer = 2.4; owner.mode = 'waiting';
          turnAgentToward(owner, tour.stop.side < 0 ? Math.PI : 0, 1);
          showSpeech(owner, 'Update please \u2014 where are we on ' + tour.stop.project + '?', 'speech', 1);
        } else if (tour.leg.final) {
          tour.phase = 'sitting'; owner.mode = 'sitting';
        } else {
          tour.legIdx++; tour.phase = 'nextLeg';
        }
      }
      return;
    }
    if (tour.phase === 'ask' || tour.phase === 'reply') {
      var agent = findAgent(tour.stop.agentId);
      var an = agent ? agentAnimFor(agent) : null;
      tour.timer -= dt;
      if (tour.phase === 'reply') {
        owner.head.rotation.x = Math.abs(Math.sin(t * 3.2)) * 0.16; /* nodding */
      }
      if (tour.timer > 0) return;
      if (tour.phase === 'ask') {
        hideSpeech(owner);
        tour.phase = 'reply'; tour.timer = 3.6;
        if (an && agent) {
          an.greetUntil = t + 2.5; /* wave while replying */
          showSpeech(an, tourReply(agent), 'speech', 1);
        }
      } else {
        if (an) hideSpeech(an);
        owner.head.rotation.x = 0.03;
        showSpeech(owner, 'Good. Keep going \u2014 tell me if you get blocked.', 'speech', 1);
        tour.legIdx++;
        tour.phase = 'thanks'; tour.timer = 1.4;
      }
      return;
    }
    if (tour.phase === 'thanks') {
      tour.timer -= dt;
      if (tour.timer <= 0) { hideSpeech(owner); tour.phase = 'nextLeg'; }
      return;
    }
    if (tour.phase === 'sitting') {
      turnAgentToward(owner, Math.PI, dt);
      owner.stand = Math.max(0, owner.stand - dt / 0.7);
      if (owner.stand <= 0) endDirectorTour();
    }
  }
  var tourBtnEl = document.getElementById('tourBtn');
  if (tourBtnEl) tourBtnEl.addEventListener('click', function () { startDirectorTour(false); });
  if (CFG.demoTour) setTimeout(function () { startDirectorTour(true); }, 9000);

  /* ================= CCTV cameras + owner big screen =================
     Real rendered views of the 3D scene from each room camera.
     Big-screen tiles update in rotation (one tile at a time) so the
     grid never tanks the frame rate; the full-screen camera updates
     a few times per second. */
  /* Packed-room CCTV: camera inside the room, tight FOV, far plane
     clipped just past the back wall (cctvFrame in office-life.js), and
     the render temporarily restores full-height opaque walls/ceiling
     (top view shrinks them) + hides exterior cars/sky, so a feed can
     never show through the room to the road or neighbours. */
  var CAMERAS = [];
  AGENTS.filter(function (a) { return !a.deskIndex; }).forEach(function (a) {
    CAMERAS.push(Object.assign({ name: a.project, agentId: a.id },
      cctvFrame('project', { cx: a.cx, side: a.side, y: a.y })));
  });
  SLOTS.forEach(function (pl, slot) {
    if (!emptyRoomSlots[slot]) return;
    CAMERAS.push(Object.assign({
      name: (pl.buildingId === 'main' ? 'Floor ' + pl.floor : 'Annex') + ' Room ' + (slot - 5),
      desc: 'Empty agent room, ready.' },
      cctvFrame('project', { cx: pl.cx, side: pl.side, y: pl.y })));
  });
  SCALING.buildings.slice(1).forEach(function (bld, bi) {
    CAMERAS.push({ name: 'Annex ' + (bi + 1) + ' Lobby',
      desc: 'Annex entrance and lobby.',
      pos: { x: bld.rect.minX + 0.7, y: 2.85, z: 3.5 },
      look: { x: bld.rect.minX + 4.4, y: 0.85, z: 0 }, fov: 52, near: 0.1, far: 14,
      bounds: { minX: bld.rect.minX, maxX: bld.rect.minX + 4.8, minZ: -4, maxZ: 4 } });
  });
  for (var cf = 2; cf <= SCALING.floors; cf++) {
    CAMERAS.push({ name: 'Floor ' + cf + ' Corridor',
      desc: 'Upper-floor corridor and staircase landing.',
      pos: { x: -20.5, y: (cf - 1) * 3.6 + 2.85, z: 1.4 },
      look: { x: 4, y: (cf - 1) * 3.6 + 1.0, z: 0 }, fov: 48, near: 0.1, far: 30,
      bounds: { minX: -22, maxX: 22, minZ: -2, maxZ: 2 } });
    CAMERAS.push(Object.assign({ name: 'Staircase \u00b7 Floor ' + cf,
      desc: 'Staircase flight and landing to Floor ' + cf + '.' },
      staircaseCctvFrame(cf)));
  }
  CAMERAS.push(Object.assign({ name: OWNER_OFFICE_LABEL, special: 'owner' },
    cctvFrame('owner', { cx: OWNER_OFFICE.cx, side: 1 })));
  CAMERAS.push(Object.assign({ name: 'Rest Room', desc: 'Done and idle agents rest and game here.' },
    cctvFrame('rest', { cx: LOUNGE.cx, side: 1 })));
  CAMERAS.push(Object.assign({ name: 'Canteen', desc: 'Tables, counter and vending machine.' },
    cctvFrame('canteen')));
  CAMERAS.push(Object.assign({ name: 'Research Room', desc: 'Whiteboard, books and monitors ready.' },
    cctvFrame('research')));
  CAMERAS.push(Object.assign({ name: 'Meeting Room', desc: 'Reviews, gates and decisions.' },
    cctvFrame('meeting')));
  CAMERAS.push(Object.assign({ name: 'Lobby', desc: 'Reception at ' + CFG.company + '.' },
    cctvFrame('lobby')));
  CAMERAS.push(Object.assign({ name: 'Hallway', desc: 'Hallway to every project room and the owner cabin.' },
    cctvFrame('hallway')));
  var camRT = new THREE.WebGLRenderTarget(RENDER_STABILITY.cctvTargetW, RENDER_STABILITY.cctvTargetH);
  var camView = new THREE.PerspectiveCamera(50, RENDER_STABILITY.cctvTargetW / RENDER_STABILITY.cctvTargetH, 0.1, 16);
  var camTileCanvas = document.createElement('canvas');
  camTileCanvas.width = RENDER_STABILITY.cctvTargetW; camTileCanvas.height = RENDER_STABILITY.cctvTargetH;
  var camPixels = new Uint8Array(RENDER_STABILITY.cctvTargetW * RENDER_STABILITY.cctvTargetH * 4);
  var camImageData = null; /* reused: no per-tile allocation */
  function renderCameraView(cam, targetCanvas) {
    var hidden = [];
    topOnlySprites.forEach(function (sp) { if (sp.visible) { sp.visible = false; hidden.push(sp); } });
    animatedAgents.forEach(function (an) {
      [an.label, an.bubble, an.permBubble, an.greetBubble, an.speechBubble].forEach(function (sp) {
        if (sp && sp.visible) { sp.visible = false; hidden.push(sp); }
      });
    });
    /* packed room: full opaque walls/ceiling for the feed, exterior hidden */
    var savedBlend = topBlend;
    if (savedBlend !== 0) applyTopBlend(0);
    var savedFloorVis = [];
    Object.keys(floorGroups).forEach(function (f) {
      savedFloorVis.push([floorGroups[f], floorGroups[f].visible]);
      floorGroups[f].visible = true;
    });
    Object.keys(roomGroups).forEach(function (slot) {
      savedFloorVis.push([roomGroups[slot], roomGroups[slot].visible]);
      roomGroups[slot].visible = true;
    });
    if (skyDome.visible) { skyDome.visible = false; hidden.push(skyDome); }
    movingCars.forEach(function (car) {
      if (car.g.visible) { car.g.visible = false; hidden.push(car.g); }
    });
    camView.fov = cam.fov || 50;
    camView.near = cam.near || 0.1;
    camView.far = cam.far || 16;
    camView.updateProjectionMatrix();
    camView.position.set(cam.pos.x, cam.pos.y, cam.pos.z);
    camView.lookAt(cam.look.x, cam.look.y, cam.look.z);
    var prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(camRT);
    /* No camera body/mount/red dot/CAM label in any feed — the feed
       camera sits right at its own unit, which otherwise shows as a
       red/black dot drifting through the picture. */
    withCctvUnitsHidden(cctvUnits, function () {
      renderer.render(scene, camView);
    });
    renderer.readRenderTargetPixels(camRT, 0, 0, RENDER_STABILITY.cctvTargetW, RENDER_STABILITY.cctvTargetH, camPixels);
    renderer.setRenderTarget(prevTarget);
    hidden.forEach(function (sp) { sp.visible = true; });
    savedFloorVis.forEach(function (pair) { pair[0].visible = pair[1]; });
    if (savedBlend !== 0) applyTopBlend(savedBlend);
    var ctx = camTileCanvas.getContext('2d');
    if (!camImageData) camImageData = ctx.createImageData(RENDER_STABILITY.cctvTargetW, RENDER_STABILITY.cctvTargetH);
    var img = camImageData;
    var rowBytes = RENDER_STABILITY.cctvTargetW * 4;
    for (var y = 0; y < RENDER_STABILITY.cctvTargetH; y++) {
      img.data.set(camPixels.subarray((RENDER_STABILITY.cctvTargetH - 1 - y) * rowBytes, (RENDER_STABILITY.cctvTargetH - y) * rowBytes), y * rowBytes);
    }
    ctx.putImageData(img, 0, 0);
    if (targetCanvas) {
      var tctx = targetCanvas.getContext('2d');
      tctx.drawImage(camTileCanvas, 0, 0, targetCanvas.width, targetCanvas.height);
    }
    return camTileCanvas;
  }
  function cameraStatusText(cam) {
    if (cam.agentId) {
      var a = null;
      AGENTS.forEach(function (x) { if (x.id === cam.agentId) a = x; });
      if (a) return stateLabel(a) + ' \u00b7 ' + a.task;
    }
    if (cam.special === 'owner') return OWNER.name + ' \u2014 ' + OWNER.title + ' at the desk \u00b7 ' + ASSISTANT.name + ', the assistant, at the cabin entrance \u00b7 ' + (counts().permission ? counts().permission + ' permission request(s) waiting' : 'No permission requests waiting');
    return cam.desc || '';
  }
  var camTileIdx = 0, camTileTimer = -6; /* first tile ~9s in: no startup readback spike */
  function updateBigScreenTile() {
    var i = camTileIdx % Math.min(12, CAMERAS.length);
    camTileIdx++;
    var tile = renderCameraView(CAMERAS[i], null);
    var tx = (i % 3) * 296, ty = Math.floor(i / 3) * 164;
    bigScreenCtx.drawImage(tile, tx + 3, ty + 3, 290, 158);
    bigScreenCtx.fillStyle = 'rgba(5,8,13,0.82)';
    bigScreenCtx.fillRect(tx + 3, ty + 140, 290, 34);
    var a = null;
    AGENTS.forEach(function (x) { if (x.id === CAMERAS[i].agentId) a = x; });
    bigScreenCtx.fillStyle = a ? stateDotColor(a) : '#ff2a2a';
    bigScreenCtx.beginPath(); bigScreenCtx.arc(tx + 22, ty + 141, 7, 0, 7); bigScreenCtx.fill();
    bigScreenCtx.fillStyle = '#ffffff'; bigScreenCtx.font = '700 20px Arial';
    bigScreenCtx.fillText(CAMERAS[i].name, tx + 40, ty + 149);
    bigScreenCtx.fillStyle = '#93a3ba'; bigScreenCtx.font = '600 16px Arial';
    bigScreenCtx.fillText(CFG.camTimeLabel || '', tx + 196, ty + 149);
    liveFeedIdx++;
    drawLiveFeed();
    bigScreenTex.needsUpdate = true;
  }
  var cameraOverlay = document.getElementById('cameraOverlay');
  var camCanvas = document.getElementById('camCanvas');
  var camMode = 'grid', camIndex = 0, camOverlayTimer = 0;
  function openCameraGrid() {
    camMode = 'grid';
    document.getElementById('camTitle').textContent = 'Office Cameras';
    document.getElementById('camSub').textContent = CFG.company + ' \u00b7 ' + DATA_LABEL + ' \u00b7 Tap a camera';
    document.getElementById('camStatus').textContent = 'Camera grid from the cabin big screen \u00b7 Tiles update in rotation';
    cameraOverlay.classList.add('open');
    drawCameraGridOverlay();
  }
  function drawCameraGridOverlay() {
    var ctx = camCanvas.getContext('2d');
    ctx.drawImage(bigScreenCanvas, 0, 0, camCanvas.width, camCanvas.height);
  }
  function openCamera(i) {
    camMode = 'single';
    camIndex = (i + CAMERAS.length) % CAMERAS.length;
    var cam = CAMERAS[camIndex];
    document.getElementById('camTitle').textContent = 'CAM \u00b7 ' + cam.name;
    document.getElementById('camSub').textContent = CFG.company + ' \u00b7 ' + DATA_LABEL + ' \u00b7 Camera ' + (camIndex + 1) + ' of ' + CAMERAS.length;
    document.getElementById('camStatus').textContent = cameraStatusText(cam);
    cameraOverlay.classList.add('open');
    renderCameraView(cam, camCanvas);
  }
  function closeCameras() { cameraOverlay.classList.remove('open'); }
  document.getElementById('camerasBtn').addEventListener('click', openCameraGrid);
  document.getElementById('camClose').addEventListener('click', closeCameras);
  document.getElementById('camPrev').addEventListener('click', function () {
    openCamera(camMode === 'grid' ? CAMERAS.length - 1 : camIndex - 1);
  });
  document.getElementById('camNext').addEventListener('click', function () {
    openCamera(camMode === 'grid' ? 0 : camIndex + 1);
  });
  camCanvas.addEventListener('click', function (e) {
    if (camMode !== 'grid') return;
    var rect = camCanvas.getBoundingClientRect();
    var x = (e.clientX - rect.left) / rect.width, y = (e.clientY - rect.top) / rect.height;
    var col = Math.min(2, Math.floor(x * 3)), row = Math.min(3, Math.floor(y * 4));
    openCamera(row * 3 + col);
  });

  /* Merge static geometry by material + 16m spatial cell +
     visibility root (room/floor group), so merged buckets keep
     floor-view hiding and frustum-cull properly. CRASH ROOT
     CAUSE: the old eligibility test rejected every plain
     material — MeshLambertMaterial defaults emissiveIntensity=1
     with BLACK emissive, so !(intensity > 0.05) was false for
     nearly every mesh and the merge silently never ran:
     thousands of meshes/draw calls on iPhone. Emissive-black
     is not emissive. */
  var mergeStats = { before: 0, mergedMeshes: 0, buckets: 0 };
  (function mergeStatic() {
    if (!THREE.BufferGeometryUtils || !THREE.BufferGeometryUtils.mergeGeometries) return;
    scene.updateMatrixWorld(true);
    var clickSet = {};
    clickTargets.forEach(function (o) { clickSet[o.uuid] = true; });
    var visRoots = {};
    Object.keys(roomGroups).forEach(function (k) { visRoots[roomGroups[k].uuid] = roomGroups[k]; });
    Object.keys(floorGroups).forEach(function (k) { visRoots[floorGroups[k].uuid] = floorGroups[k]; });
    var buckets = {}, order = [];
    var wp = new THREE.Vector3();
    function walk(o, inDynamic, root) {
      var dyn = inDynamic || o.userData.dynamic || o.userData.cctvUnit;
      var myRoot = visRoots[o.uuid] || root;
      if (o.isMesh) mergeStats.before++;
      var tall = o.geometry && o.geometry.parameters && (o.geometry.parameters.height || 0) > 2.2;
      var bigRound = o.geometry && o.geometry.parameters &&
        Math.max(o.geometry.parameters.radius || 0, o.geometry.parameters.radiusTop || 0) > 0.6;
      var emissiveLit = o.material && o.material.emissive &&
        o.material.emissive.getHex() !== 0 && o.material.emissiveIntensity > 0.05;
      if (!dyn && o.isMesh && !clickSet[o.uuid] && !o.userData.topHide &&
          !o.userData.topKeep && !o.userData.topGrow && !o.userData.topWindow &&
          !o.userData.wallKind && !tall && !bigRound &&
          o.geometry && o.material && !Array.isArray(o.material) &&
          !o.material.transparent && !emissiveLit &&
          ['BoxGeometry', 'PlaneGeometry', 'CylinderGeometry', 'SphereGeometry',
           'CapsuleGeometry', 'TorusGeometry', 'RoundedBoxGeometry']
            .indexOf(o.geometry.type) >= 0) {
        o.getWorldPosition(wp);
        var cell = Math.floor(wp.x / MEMORY_BUDGET.mergeCellM) + ',' +
          Math.floor(wp.z / MEMORY_BUDGET.mergeCellM) + ',' +
          Math.floor(wp.y / 3.6);
        var key = myRoot.uuid + '|' + o.material.uuid + '|' +
          (o.geometry.index ? 'i' : 'n') + '|' + cell;
        if (!buckets[key]) {
          buckets[key] = { material: o.material, meshes: [], root: myRoot };
          order.push(key);
        }
        buckets[key].meshes.push(o);
      }
      o.children.slice().forEach(function (c) { walk(c, dyn, myRoot); });
    }
    walk(scene, false, scene);
    var rootInv = new THREE.Matrix4(), tmp = new THREE.Matrix4();
    order.forEach(function (key) {
      var bucket = buckets[key];
      if (bucket.meshes.length < MEMORY_BUDGET.mergeMinBucket) return;
      rootInv.copy(bucket.root.matrixWorld).invert();
      var geos = bucket.meshes.map(function (o) {
        var geo = o.geometry.clone();
        geo.applyMatrix4(tmp.multiplyMatrices(rootInv, o.matrixWorld));
        return geo;
      });
      var merged = THREE.BufferGeometryUtils.mergeGeometries(geos, false);
      geos.forEach(function (g) { g.dispose(); });
      if (!merged) return;
      bucket.meshes.forEach(function (o) { if (o.parent) o.parent.remove(o); });
      var mesh = new THREE.Mesh(merged, bucket.material);
      mesh.castShadow = false; mesh.receiveShadow = true;
      mesh.userData.mergedBucket = true;
      bucket.root.add(mesh);
      mergeStats.mergedMeshes += bucket.meshes.length;
      mergeStats.buckets++;
    });
  })();

  /* Staged opening (crash-on-open fix): first frames render the
     office only. Neighbour towers / far city / moving cars reveal
     over the next ~45 frames, first shadow pass at frame 24,
     first CCTV tile ~9s in — no single frame uploads/compiles/
     shadow-renders the whole campus at once. */
  var startupReveal = [];
  (function stageStartup() {
    var wp = new THREE.Vector3();
    var roomRootSet = {};
    Object.keys(roomGroups).forEach(function (k) { roomRootSet[roomGroups[k].uuid] = true; });
    scene.traverse(function (o) {
      if (!o.isMesh || o.userData.mergedBucket) return;
      var n = o, inRoom = false;
      while (n) { if (roomRootSet[n.uuid]) { inRoom = true; break; } n = n.parent; }
      o.getWorldPosition(wp);
      var far = Math.abs(wp.x) > 34 || Math.abs(wp.z) > 20;
      if (!inRoom && (o.userData.neighbour || far) && o.visible) {
        o.visible = false;
        startupReveal.push(o);
      }
    });
    movingCars.forEach(function (car) {
      if (car.g.visible) { car.g.visible = false; startupReveal.push(car.g); }
    });
  })();
  function updateStartupReveal(frame) {
    if (!startupReveal.length) return;
    var revealUntil = frame < 15 ? 0
      : Math.min(startupReveal.length,
          Math.ceil(startupReveal.length * Math.min(1, (frame - 15) / 30)));
    for (var i = 0; i < revealUntil; i++)
      if (startupReveal[i]) { startupReveal[i].visible = true; startupReveal[i] = null; }
    if (frame >= 45) startupReveal.length = 0;
  }

  /* Software GL (no GPU): cheaper shading, fewer lights, tiny props hidden,
     so the page stays responsive. Real devices render the full scene. */
  if (isSoftwareGL) {
    var lambertCache = {};
    scene.traverse(function (o) {
      if (o.isPointLight) o.visible = false;
      if (o.isMesh && o.geometry && o.geometry.parameters) {
        var p = o.geometry.parameters;
        var maxDim = Math.max(p.width || 0, p.height || 0, p.depth || 0,
          (p.radius || 0) * 2, (p.radiusTop || 0) * 2, (p.length || 0) + (p.radius || 0) * 2);
        if (maxDim > 0 && maxDim < 0.95) o.visible = false;
      }
      if (o.isMesh && o.material && o.material.isMeshStandardMaterial) {
        var m = o.material;
        if (!lambertCache[m.uuid]) {
          lambertCache[m.uuid] = new THREE.MeshLambertMaterial({
            color: m.color, map: m.map || null,
            emissive: m.emissive, emissiveMap: m.emissiveMap || null,
            emissiveIntensity: m.emissiveIntensity,
            transparent: m.transparent, opacity: m.opacity
          });
        }
        o.material = lambertCache[m.uuid];
      }
    });
  }

  /* Transparent sorting: every transparent mesh gets an explicit
     renderOrder (glass 4, streaks 5, other panes/rings 6, sprites
     20+) and depthWrite:false, so overlapping panes cannot flip
     draw order as the camera moves. */
  function applyTransparentOrder() {
    scene.traverse(function (o) {
      if (!o.isMesh || !o.material || Array.isArray(o.material)) return;
      if (!o.material.transparent) return;
      o.material.depthWrite = false;
      if (!o.renderOrder) o.renderOrder = 6;
    });
  }
  applyTransparentOrder();

  /* Opening view: Top View of the whole office */
  collectTopMeshes();
  resetTopView(false);
  applyTopBlend(1);
  (function () {
    var pose = topCameraPose();
    camera.position.copy(pose.pos);
    camera.quaternion.copy(pose.quat);
    camera.fov = 46;
    camera.updateProjectionMatrix();
    /* Real needs-permission states start their walk here. */
    AGENTS.forEach(function (a) { if (a.state === 'permission') startPermissionWalk(a, false); });
    startConfigActivities();
  })();

  /* ================= Resize + main loop ================= */
  var lastResizeW = 0, lastResizeH = 0, resizeTimer = null;
  function resize() {
    var w = window.innerWidth, h = window.innerHeight;
    /* iOS toolbar show/hide fires resize bursts; reallocating the
       canvas for a <2px change flashed the whole scene. */
    if (Math.abs(w - lastResizeW) < 2 && Math.abs(h - lastResizeH) < 2 && lastResizeW) return;
    lastResizeW = w; lastResizeH = h;
    renderer.setSize(w, h, false);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    camera.aspect = w / h;
    if (!camAnim) camera.fov = viewMode === 'top' ? 46 : walkFov();
    camera.updateProjectionMatrix();
    if (viewMode === 'top' && topFitted && !camAnim) resetTopView(false);
  }
  window.addEventListener('resize', function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 120);
  });
  resize();

  var clock = new THREE.Clock(); var gameTimer = -0.5;
  var frameCount = 0, renderErrors = 0, degraded = false;
  var bobPhase = 0, lastRender = 0, screenTimer = -1, screenIdx = 0;
  function animate() {
    requestAnimationFrame(animate);
    if (isSoftwareGL && performance.now() - lastRender < 1200) return;
    lastRender = performance.now();
    var rawDt = clock.getDelta();
    var dt = Math.min(rawDt, 0.05);
    var animDt = Math.min(rawDt, 0.3);
    var t = clock.elapsedTime;
    try {
      updateDoors(animDt);
      updateWindows(animDt);
      updatePermissionWalk(animDt);
      updateActivities(animDt);
      updateCoffeeService(animDt, t);
      updateDirectorTour(animDt, t);
      updateAssistant(animDt);
      if (camAnim) {
        camAnim.t += animDt;
        var k = Math.min(1, camAnim.t / camAnim.dur);
        var e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        camera.position.lerpVectors(camAnim.fromPos, camAnim.toPos, e);
        camera.quaternion.slerpQuaternions(camAnim.fromQuat, camAnim.toQuat, e);
        camera.fov = camAnim.fromFov + (camAnim.toFov - camAnim.fromFov) * e;
        camera.updateProjectionMatrix();
        applyTopBlend(camAnim.fromBlend + (camAnim.toBlend - camAnim.fromBlend) * e);
        if (k >= 1) { applyTopBlend(camAnim.toBlend); camAnim = null; }
      } else if (viewMode === 'top') {
        /* arrow keys / WASD pan, Q/E orbit the dollhouse view */
        var panX = (keys['d'] || keys['arrowright'] ? 1 : 0) - (keys['a'] || keys['arrowleft'] ? 1 : 0);
        var panY = (keys['s'] || keys['arrowdown'] ? 1 : 0) - (keys['w'] || keys['arrowup'] ? 1 : 0);
        if (panX || panY) panTop(-panX * dt * 420, panY * dt * 420);
        if (keys['q']) topCam.azimuth += animDt * 1.5;
        if (keys['e']) topCam.azimuth -= animDt * 1.5;
        if (pointerCount() === 0 && (Math.abs(topVel.az) > 0.002 || Math.abs(topVel.el) > 0.002)) {
          topCam.azimuth += topVel.az * animDt;
          topCam.elevation = Math.max(0.55, Math.min(1.25, topCam.elevation + topVel.el * animDt));
          var decay = Math.exp(-2.6 * animDt);
          topVel.az *= decay; topVel.el *= decay;
        }
        if (pointerCount() === 0 && Math.abs(topZoomVel) > 0.01) {
          topCam.dist = Math.max(3.2, Math.min(340, topCam.dist * Math.exp(topZoomVel * animDt)));
          topZoomVel *= Math.exp(-3.2 * animDt);
        }
        if (topFitted && (Math.abs(topCam.azimuth - lastFitAz) > 0.002 || Math.abs(topCam.elevation - lastFitEl) > 0.002)) {
          lastFitAz = topCam.azimuth; lastFitEl = topCam.elevation;
          topCam.target.set(SCALING.campus ? (SCALING.campus.bounds.maxX - 22) / 2 : 2.4, 0, 0);
          applyCenterShift(topCam.dist);
          topCam.dist = fitTopDist();
          lastFitDist = topCam.dist;
        }
        var pose = topCameraPose();
        camera.position.copy(pose.pos);
        camera.quaternion.copy(pose.quat);
        /* FIXED near/far: mutating them with zoom changed depth
           precision continuously and flipped near-coplanar winners
           mid-zoom. Set once per mode, never per frame. */
        if (camera.fov !== 46 || camera.near !== RENDER_STABILITY.topNearM || camera.far !== RENDER_STABILITY.topFarM) {
          camera.fov = 46; camera.near = RENDER_STABILITY.topNearM; camera.far = RENDER_STABILITY.topFarM;
          camera.updateProjectionMatrix();
        }
        updateLabelScale();
      } else {
        /* turning */
        if (lookHold !== 0) { player.yaw += lookHold * 1.9 * dt; player.targetYaw = null; }
        if (player.targetYaw != null) {
          var diff = player.targetYaw - player.yaw;
          player.yaw += diff * Math.min(1, dt * 7);
          if (Math.abs(diff) < 0.004) { player.yaw = player.targetYaw; player.targetYaw = null; }
        }
        if (keys['q']) player.yaw += 1.9 * dt;
        if (keys['e']) player.yaw -= 1.9 * dt;
        /* movement input */
        var fwd = 0, strafe = 0;
        if (keys['w'] || keys['arrowup']) fwd += 1;
        if (keys['s'] || keys['arrowdown']) fwd -= 1;
        if (keys['a'] || keys['arrowleft']) strafe -= 1;
        if (keys['d'] || keys['arrowright']) strafe += 1;
        if (joyVec.active) { fwd += -joyVec.y; strafe += joyVec.x; }
        if (autoWalk) fwd += 1;
        var mag = Math.hypot(fwd, strafe);
        var moving = mag > 0.05;
        if (moving) {
          if (mag > 1) { fwd /= mag; strafe /= mag; }
          var sprinting = sprintTouch.active() || !!keys['shift'];
          var speed = walkSpeedMps(sprinting) * dt;
          var sin = Math.sin(player.yaw), cos = Math.cos(player.yaw);
          var dx = (-sin * fwd + cos * strafe) * speed;
          var dz = (-cos * fwd - sin * strafe) * speed;
          movePlayer(dx, dz);
          bobPhase += dt * (sprinting ? 13 : 9);
        }
        if (camera.near !== RENDER_STABILITY.walkNearM || camera.far !== RENDER_STABILITY.walkFarM) {
          camera.near = RENDER_STABILITY.walkNearM;
          camera.far = RENDER_STABILITY.walkFarM;
          camera.updateProjectionMatrix();
        }
        var bob = (!reducedMotion && moving) ? Math.sin(bobPhase) * 0.028 : 0;
        /* eye height from the actual height under the player,
           recomputed every frame (flight/landing/floor), so the
           camera rises and falls with the steps and never sits at
           a fixed middle height on the staircase */
        player.y = playerGroundY(player.x, player.z);
        var eyeY = stairEyeY(player.x, player.z, player.y, SCALING.floors) + bob;
        if (followCam.active && followCam.pos) {
          /* Director follow cam: behind/above, damped, collision-
             aware (see updateFollowCam). Movement input hands
             control back to the player. */
          if (moving) {
            stopFollowCam(false);
            camera.position.set(player.x, eyeY, player.z);
            camera.rotation.order = 'YXZ';
            camera.rotation.y = player.yaw;
            camera.rotation.x = player.pitch;
            camera.rotation.z = 0;
          } else {
            camera.position.set(followCam.pos.x, followCam.pos.y, followCam.pos.z);
            camera.lookAt(followCam.look.x, followCam.look.y, followCam.look.z);
          }
        } else {
          camera.position.set(player.x, eyeY, player.z);
          camera.rotation.order = 'YXZ';
          camera.rotation.y = player.yaw;
          camera.rotation.x = player.pitch;
          camera.rotation.z = 0;
        }
      }
      updateAgents(dt, t);
      updateGreeting(t);
      updateReceptionist(animDt, t);
      updateSpeech(t);
      /* crossroads lights: 10s cycle, EW green -> amber -> NS green -> amber */
      var lightPhase = t % 10;
      var ewState = lightPhase < 4 ? 2 : lightPhase < 4.8 ? 1 : 0;
      var nsState = lightPhase >= 5.3 && lightPhase < 9.3 ? 2 : lightPhase >= 9.3 ? 1 : 0;
      (window.__lightsEW || []).forEach(function (mats) {
        mats.forEach(function (m, i) { m.emissiveIntensity = i === ewState ? 1.7 : 0.12; });
      });
      (window.__lightsNS || []).forEach(function (mats) {
        mats.forEach(function (m, i) { m.emissiveIntensity = i === nsState ? 1.7 : 0.12; });
      });
      if (window.__turnCars) {
        window.__turnCars.forEach(function (tc, tci) {
          var ahead = window.__turnCars[(tci + 1) % window.__turnCars.length];
          var gap = (ahead.s - tc.s + tc.total) % tc.total;
          var distToStop = (tc.stopS - tc.s + tc.total) % tc.total;
          var mustStop = ewState !== 2 && distToStop < 7 && distToStop > 0.4;
          var v = tc.speed;
          if (mustStop) v = Math.min(v, Math.max(0, (distToStop - 0.6) * 1.4));
          if (gap < 9) v = Math.min(v, Math.max(0, (gap - 6.5) * 1.6));
          tc.s = (tc.s + v * animDt) % tc.total;
          var idx = 0;
          while (idx < tc.cum.length - 2 && tc.cum[idx + 1] < tc.s) idx++;
          var segLen = Math.max(0.001, tc.cum[idx + 1] - tc.cum[idx]);
          var f = (tc.s - tc.cum[idx]) / segLen;
          var p0 = tc.pts[idx], p1 = tc.pts[idx + 1];
          tc.g.position.set(p0.x + (p1.x - p0.x) * f, -0.16, p0.z + (p1.z - p0.z) * f);
          tc.g.rotation.y = Math.atan2(-(p1.z - p0.z), p1.x - p0.x);
          tc.g.userData.wheels.forEach(function (wg) { wg.rotation.z -= v * animDt / 0.35; });
        });
      }
      if (!(viewMode === 'top' && topCam.dist < 18)) {
        movingCars.forEach(function (car) {
          if (car.axis === 'turn') return;
          var span = car.max - car.min;
          if (car.axis === 'z') {
            car.g.position.z += car.dir * car.speed * animDt;
            if (car.g.position.z > car.max) car.g.position.z -= span;
            if (car.g.position.z < car.min) car.g.position.z += span;
          } else {
            car.g.position.x += car.dir * car.speed * animDt;
            if (car.g.position.x > car.max) car.g.position.x -= span;
            if (car.g.position.x < car.min) car.g.position.x += span;
          }
          car.g.userData.wheels.forEach(function (wg) {
            wg.rotation.z -= car.dir * car.speed * animDt / 0.35;
          });
        });
      }
      camTileTimer += animDt;
      /* Walk: only refresh tiles when the cabin big screen can
         actually be seen (near cabin) or the grid overlay is open;
         elsewhere the readback hitch bought nothing visible. */
      var cctvWanted = viewMode !== 'walk' || cameraOverlay.classList.contains('open') ||
        Math.hypot(player.x - OWNER_OFFICE.cx, player.z - 7) < 20;
      var didCctvWork = false;
      if (!isSoftwareGL && !degraded && cctvWanted && camTileTimer > (viewMode === 'walk' ? RENDER_STABILITY.cctvTileWalkSec : RENDER_STABILITY.cctvTileSec) && !document.hidden &&
          !(cameraOverlay.classList.contains('open') && camMode === 'single')) {
        camTileTimer = 0; didCctvWork = true;
        updateBigScreenTile();
        if (cameraOverlay.classList.contains('open') && camMode === 'grid') drawCameraGridOverlay();
      }
      if (cameraOverlay.classList.contains('open') && camMode === 'single') {
        camOverlayTimer += animDt;
        if (!isSoftwareGL && !degraded && camOverlayTimer > RENDER_STABILITY.cctvOverlaySec) { didCctvWork = true;
          camOverlayTimer = 0;
          renderCameraView(CAMERAS[camIndex], camCanvas);
          document.getElementById('camStatus').textContent = cameraStatusText(CAMERAS[camIndex]);
        }
      }
      /* Never stack texture uploads on a CCTV readback frame:
         that frame already re-rendered the scene + stalled on
         readRenderTargetPixels. Game/laptop wait one frame. */
      gameTimer += animDt;
      if (!didCctvWork && !degraded && gameTimer > (isSoftwareGL ? 2 : RENDER_STABILITY.gameTexSec)) { gameTimer = 0; drawGame(t); gameTex.needsUpdate = true; }
      screenTimer += animDt;
      if (!didCctvWork && !degraded && !isSoftwareGL && screenTimer > (viewMode === 'walk' ? RENDER_STABILITY.laptopTexWalkSec : RENDER_STABILITY.laptopTexSec) && laptopScreens.length) {
        screenTimer = 0;
        var rec = laptopScreens[screenIdx % laptopScreens.length];
        screenIdx++;
        drawLaptopScreen(rec, t);
        rec.tex.needsUpdate = true;
      }
      if (viewMode === 'walk') updateWhere();
      frameCount++;
      updateStartupReveal(frameCount);
      if (!isSoftwareGL && !degraded && frameCount >= 24 &&
          frameCount % RENDER_STABILITY.shadowUpdateEveryFrames === 0)
        renderer.shadowMap.needsUpdate = true;
      renderer.render(scene, camera);
      /* No adaptive quality: pixel ratio is fixed for the session
         (see RENDER_STABILITY). Nothing in this loop may mutate
         renderer size/ratio/shadow type or camera near/far. */
    } catch (err) {
      renderErrors++;
      if (renderErrors >= 5 && !degraded) {
        /* Crash guard: shed the expensive extras (shadows, CCTV
           readback, dynamic uploads) instead of error-looping
           into a tab kill. Core office keeps rendering. */
        degraded = true;
        renderer.shadowMap.enabled = false;
        if (camRT) camRT.dispose();
      }
      errBox.style.display = 'block';
      errBox.textContent = 'Render error: ' + err.message +
        (degraded ? ' (reduced-effects mode)' : '');
    }
  }
  /* HUD from config */
  document.getElementById('conceptBadge').textContent = CFG.badge;
  document.querySelector('#statusLine span:last-child').textContent = CFG.statusLine;
  document.getElementById('dataLine').innerHTML = '';
  document.getElementById('dataLine').appendChild(document.createTextNode(DATA_LABEL + ' \u00b7 '));
  var creditsSpan = document.createElement('span'); creditsSpan.id = 'statusCredits';
  creditsSpan.textContent = CFG.showCredits ? 'Credits ' + fmtCredits(CREDITS_TOTAL) : '';
  document.getElementById('dataLine').appendChild(creditsSpan);
  document.getElementById('activityNote').textContent = CFG.activityNote || '';
  document.getElementById('feedToggle').textContent = 'Activity \u00b7 ' + counts().working + ' working \u25b8';
  document.getElementById('camSub').textContent = CFG.company + ' \u00b7 ' + DATA_LABEL + ' \u00b7 Tap a camera';

  /* Live-update API for demo cycling / event adapters */
  function findAgent(id) {
    var found = null;
    AGENTS.forEach(function (x) { if (x.id === id) found = x; });
    return found;
  }
  /* Live growth: a new project beyond the current plan extends the
     office (next annex building / upper floor) on demand. */
  function ensurePlacement(slot) {
    if (slot < SLOTS.length) return;
    var strategy = SCALING.strategy;
    SCALING = planOffice({ roomsNeeded: slot + 1, strategy: strategy });
    SLOTS = SCALING.placements;
    if (SCALING.campus) {
      SCALING.buildings.slice(1).forEach(buildAnnexBuilding);
      buildCampusPaths();
    }
    if (strategy === 'floor')
      for (var f = 2; f <= SCALING.floors; f++) buildUpperFloor(f);
    SLOTS.forEach(function (pl, s2) {
      if (s2 < 6 || roomGroups[s2]) return;
      var label = (pl.buildingId === 'main' ? 'Floor ' + pl.floor : 'Annex') +
        ' Room ' + (s2 - 5);
      roomGroups[s2] = buildRoom({ id: 'empty-' + s2, project: label,
        sub: 'Empty \u00b7 ready for an agent', accent: '#64748b', accentHex: 0x64748b,
        state: 'quiet', task: 'No agent assigned yet.', last: '—', credits: null,
        theme: 'code', boardTitle: label, boardLines: [['Ready for an agent', '#374151']],
        cx: pl.cx, side: pl.side, y: pl.y, roomSlot: s2, deskIndex: 0 }, { empty: true });
      emptyRoomSlots[s2] = true;
      CAMERAS.push(Object.assign({ name: label, desc: 'Empty agent room, ready.' },
        cctvFrame('project', { cx: pl.cx, side: pl.side, y: pl.y })));
      CAMERA_NAMES.push(label);
    });
    if (window.Clan3DEngine) window.Clan3DEngine.scaling = SCALING;
    applyTransparentOrder(); collectTopMeshes(); applyTopBlend(topBlend);
  }
  window.Clan3DEngine = {
    agents: AGENTS,
    seats: seatAlloc,
    permissionQueue: function () {
      return permissionWalks.map(function (pw) {
        return { agentId: pw.agent.id, project: pw.agent.project, phase: pw.phase,
                 request: pw.agent.permissionRequest || pw.agent.task };
      });
    },
    /* Dynamic multi-project agents: a new project builds its room, a new
       agent in an existing project takes a free team desk beside its
       parent. Allocation (rooms/desks/caps) is decided by the caller
       (src/workflow.js); the engine renders exactly what it is given. */
    addAgent: function (unit) {
      var existing = findAgent(unit.id);
      if (existing) return existing;
      var slot = Math.max(0, Math.min(unit.roomSlot != null ? unit.roomSlot : 0, 23));
      ensurePlacement(slot);
      var pl = SLOTS[slot];
      var a = Object.assign({}, unit, { cx: pl.cx, side: pl.side, y: pl.y,
        buildingId: pl.buildingId, floor: pl.floor, placement: pl,
        roomSlot: slot, deskIndex: unit.deskIndex || 0 });
      AGENTS.push(a);
      if (!a.deskIndex && emptyRoomSlots[slot]) {
        /* furnished empty overflow room: seat the agent at its desk */
        delete emptyRoomSlots[slot];
        buildAgent(a, roomGroups[slot], 0, -3.55);
        roomCollider(a, 0, -3.55, 0.95, 0.95);
        CAMERAS.forEach(function (cam) {
          if (cam.pos && Math.abs(cam.pos.x - (pl.cx + (pl.side < 0 ? 3.7 : -3.7))) < 0.01 &&
              Math.abs(cam.pos.y - (pl.y + 2.85)) < 0.01) {
            cam.name = a.project; cam.agentId = a.id;
          }
        });
        drawBigScreenBase(); bigScreenTex.needsUpdate = true;
      } else if (!a.deskIndex && !roomGroups[slot]) {
        roomGroups[slot] = buildRoom(a);
        CAMERAS.splice(AGENTS.filter(function (x) { return !x.deskIndex; }).length - 1, 0,
          Object.assign({ name: a.project, agentId: a.id },
            cctvFrame('project', { cx: a.cx, side: a.side, y: a.y })));
        CAMERA_NAMES.splice(AGENTS.filter(function (x) { return !x.deskIndex; }).length - 1, 0, a.project);
        drawBigScreenBase(); bigScreenTex.needsUpdate = true;
      } else if (a.deskIndex > 0) {
        if (!roomGroups[slot]) { /* team desk first: furnish the room */
          roomGroups[slot] = buildRoom(Object.assign({}, a, { deskIndex: 0 }), { empty: true });
          emptyRoomSlots[slot] = true;
        }
        buildTeamAgent(a);
      }
      applyTransparentOrder(); collectTopMeshes();
      applyTopBlend(topBlend);
      refreshActivityUI();
      var newAn = agentAnimFor(a);
      if (newAn) topEventBubble(newAn, 'arrival', 6);
      if (a.activity && a.activity !== 'desk')
        goActivity(a, a.activity, a.bubble || a.project);
      if (a.state === 'permission') startPermissionWalk(a, false);
      return a;
    },
    removeAgent: function (id) {
      var a = findAgent(id);
      if (!a) return false;
      releaseSeat(a);
      var an = agentAnimFor(a);
      if (an) {
        if (an.group.parent) an.group.parent.remove(an.group);
        if (an.chair && an.chair.parent) an.chair.parent.remove(an.chair);
        animatedAgents.splice(animatedAgents.indexOf(an), 1);
      }
      AGENTS.splice(AGENTS.indexOf(a), 1);
      refreshActivityUI();
      return true;
    },
    applyAgentUpdate: function (id, patch) {
      var a = findAgent(id);
      if (!a) return false;
      var an = agentAnimFor(a);
      if (an && an.group) { an.offlineHidden = false; an.group.visible = true; }
      if (patch.task != null) { a.task = patch.task; a.bubble = String(patch.task).slice(0, 42);
        if (an) topEventBubble(an, 'activity-change', 6); }
      if (patch.credits != null) {
        a.credits = (a.credits || 0) + patch.credits;
        CREDITS_TOTAL = AGENTS.reduce(function (s2, x) { return s2 + (x.credits || 0); }, 0);
        CFG.showCredits = true;
        var el = document.getElementById('statusCredits');
        if (el) el.textContent = 'Credits ' + fmtCredits(CREDITS_TOTAL);
        drawCreditsBoard(); drawLiveFeed(); bigScreenTex.needsUpdate = true;
      }
      if (patch.state) a.state = patch.state;
      var stalePw = permWalkFor(a);
      if (stalePw && patch.activity !== 'permission' && patch.state !== 'permission') {
        /* resolved elsewhere / done / offline: leave the permission queue */
        permissionWalks.splice(permissionWalks.indexOf(stalePw), 1);
        syncPermissionWalk();
        if (an) { an.permBubble.visible = false; an.permBubble.material.opacity = 0; }
      }
      if (patch.offline) {
        a.state = 'quiet';
        returnToDesk(a, a.project + ' offline', function () {
          if (an && an.group) { an.offlineHidden = true; an.group.visible = false; }
        });
      } else if (patch.activity === 'permission' || patch.state === 'permission') {
        a.state = 'permission';
        a.permissionRequest = patch.permissionRequest || patch.task || a.task;
        startPermissionWalk(a, false);
      } else if (patch.activity === 'desk') {
        returnToDesk(a, patch.label || a.project);
      } else if (!patch.activity && (patch.state === 'quiet' || patch.state === 'done')) {
        /* stopped/done: distributed across rest/canteen/research/lobby,
           never seated typing at the desk, never all in the game room */
        goIdleDistributed(a, patch.label);
      } else if (patch.activity) {
        goActivity(a, patch.activity, patch.label || a.project);
      }
      refreshActivityUI();
      return true;
    },
    setFloorView: function (floor) {
      setFloorView(floor);
      showToast(floorViewLabel(floor, SCALING.floors) + ' view \u00b7 ' +
        SCALING.rooms + ' rooms');
      return floorView;
    },
    scaling: SCALING, playSlot: PLAY_SLOT, campusGroup: campusGroup,
    approvePermission: approvePermission,
    refresh: refreshActivityUI
  };
  /* Probe/debug hook (verification only, no UI): CCTV unit visibility
     during a feed render + director follow-cam tracking. */
  window.__clan3dProbe = {
    scalingState: function () {
      return { strategy: SCALING.strategy, rooms: SCALING.rooms,
        floors: SCALING.floors, buildings: SCALING.buildings.map(function (b) {
          return { id: b.id, rooms: b.rooms }; }),
        doors: animatedDoors.length, cameras: CAMERAS.length,
        emptyRooms: Object.keys(emptyRoomSlots).length,
        agents: AGENTS.map(function (a) {
          var an = agentAnimFor(a), pos = an ? agentWorldPos(an) : null;
          return { id: a.id, roomSlot: a.roomSlot, deskIndex: a.deskIndex,
            buildingId: a.buildingId, floor: a.floor, pos: pos,
            activity: an ? an.activity : null, mode: an ? an.mode : null };
        }),
        floorView: floorView,
        topTarget: { x: topCam.target.x, z: topCam.target.z, dist: topCam.dist },
        panBounds: CITY_PLAN.panBounds,
        player: { x: player.x, y: player.y || 0, z: player.z } };
    },
    flickerState: function () {
      return { nearCoplanar: nearCoplanarPairs(), issues: flickerAuditIssues(),
        pixelRatio: currentRatio, adaptiveQuality: RENDER_STABILITY.adaptiveQuality,
        fixedPixelRatio: RENDER_STABILITY.fixedPixelRatio,
        logarithmicDepthBuffer: RENDER_STABILITY.logarithmicDepthBuffer,
        shadowMapPx: RENDER_STABILITY.shadowMapPx,
        shadowNormalBias: RENDER_STABILITY.shadowNormalBias,
        cameraNear: camera.near, cameraFar: camera.far };
    },
    memoryState: function () {
      var meshes = 0;
      scene.traverse(function (o) { if (o.isMesh) meshes++; });
      return { meshes: meshes, merge: mergeStats,
        estimate: memoryEstimate({ rooms: SLOTS.length, agents: AGENTS.length }),
        texLoadScale: TEX_LOAD_SCALE, degraded: degraded,
        rendererInfo: renderer.info.render,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures };
    },
    walkState: function () {
      return { sprint: sprintTouch.active(), shift: !!keys['shift'],
        speedMps: walkSpeedMps(sprintTouch.active() || !!keys['shift']),
        normalMps: WALK_SPEED.normalMps, sprintMps: WALK_SPEED.sprintMps,
        substepM: WALK_SPEED.substepM,
        player: { x: player.x, y: player.y || 0, z: player.z },
        eyeY: stairEyeY(player.x, player.z, player.y || 0, SCALING.floors),
        staircaseCams: CAMERAS.filter(function (c) {
          return c.name.indexOf('Staircase') === 0; }).length };
    },
    cctvUnitCount: function () { return cctvUnits.length; },
    cctvUnitsVisible: function () {
      return cctvUnits.filter(function (u) { return u.visible; }).length;
    },
    renderFeedAndCheckUnits: function (i) {
      var during = -1;
      var origRender = renderer.render.bind(renderer);
      renderer.render = function (s, c) {
        during = cctvUnits.filter(function (u) { return u.visible; }).length;
        return origRender(s, c);
      };
      try { renderCameraView(CAMERAS[i || 0], null); }
      finally { renderer.render = origRender; }
      return { visibleDuringFeed: during,
        visibleAfterFeed: cctvUnits.filter(function (u) { return u.visible; }).length,
        totalUnits: cctvUnits.length };
    },
    ownerCabinState: function () {
      return { bounds: OWNER_CABIN.bounds, walkway: OWNER_CABIN.walkway,
        sofaSideTable: OWNER_CABIN.sofaSideTable,
        coffeeCounter: OWNER_CABIN.coffeeCounter,
        bookshelf: OWNER_CABIN.bookshelf,
        flooring: OWNER_CABIN.flooring,
        wallPaintings: OWNER_CABIN.wallPaintings,
        bubbleLayout: OWNER_BUBBLE_LAYOUT,
        bubbleIssues: ownerBubbleIssues(),
        topViewPacking: TOP_VIEW_PACKING,
        topViewPackingIssues: topViewPackingIssues(),
        windows: operableWindows.map(function (w) {
          return { name: w.name, at: w.at, open: w.machine.open,
            state: w.machine.state, angle: w.machine.angle,
            sashAngles: w.sashes.map(function (x) { return x.pivot.rotation.y; }) };
        }) };
    },
    toggleOwnerWindow: toggleOwnerWindow,
    coffeeState: function () {
      return { active: coffeeService ? { actorId: coffeeService.actorId,
          phase: coffeeService.phase, trigger: coffeeService.trigger,
          cupHolder: coffeeService.cupHolder || null,
          handoverPhase: coffeeService.handoverPhase || null,
          ownerAt: coffeeService.plan.ownerAt } : null,
        scheduler: coffeeScheduler.state(),
        brewSeatFree: seatAlloc.freeCount('coffee'),
        cupVisible: !!(coffeeProps && coffeeProps.cup.visible) };
    },
    startCoffeeService: function (actorId) {
      return startCoffeeService('tap', actorId || null);
    },
    windowsState: function () {
      return { count: windowGroups.length,
        groups: windowGroups.map(function (g) {
          return { x: g.position.x, z: g.position.z, scaleY: g.scale.y };
        }) };
    },
    bubbleState: function () {
      var now = performance.now() / 1000;
      return animatedAgents.map(function (an) {
        return { id: an.agent.id, activity: an.activity,
          speechVisible: !!(an.speechBubble && an.speechBubble.visible),
          speechText: an.lifeBubble ? an.lifeBubble.text : null,
          greetVisible: !!(an.greetBubble && an.greetBubble.visible),
          permVisible: !!(an.permBubble && an.permBubble.visible &&
            an.permBubble.material.opacity > 0),
          activityVisible: !!(an.activitySprite && an.activitySprite.visible &&
            an.activitySprite.material.opacity > 0),
          topBubbleVisible: !!(an.bubble && an.bubble.visible &&
            an.bubble.material.opacity > 0),
          topBubbleUntil: an.bubble ? an.bubble.userData.eventBubbleUntil : null,
          topBubbleActive: !!(an.bubble && now < an.bubble.userData.eventBubbleUntil),
          labelOpacity: an.label ? an.label.material.opacity : null,
          speechOpacity: an.speechBubble ? an.speechBubble.material.opacity : null,
          speechScale: an.speechBubble ? { x: an.speechBubble.scale.x,
            y: an.speechBubble.scale.y } : null,
          ownerInDeskZone: ownerInDeskZone(an) };
      });
    },
    receptionistState: function () {
      var an = receptionAnim();
      return an ? { mode: an.mode, stand: an.stand,
        bubble: an.lifeBubble ? an.lifeBubble.text : null,
        pos: agentWorldPos(an) } : null;
    },
    greetReceptionist: function () {
      return greetReceptionist(null, true);
    },
    doorsState: function () {
      return animatedDoors.map(function (d) {
        return { name: d.name, state: d.state || d.machine.state,
          angle: d.machine.angle, cx: d.cx, z: d.z };
      });
    },
    setView: setView,
    teleportPlayer: function (x, z) { player.x = x; player.z = z; },
    agentPositions: function () {
      return animatedAgents.map(function (an) {
        var wp = agentWorldPos(an);
        return { id: an.agent.id, activity: an.activity, mode: an.mode, x: wp.x, z: wp.z };
      });
    },
    sendAgentTo: function (id, activity) {
      var a = findAgent(id); if (!a) return false;
      if (activity === 'desk') returnToDesk(a, 'Back to desk');
      else goActivity(a, activity, 'Probe \u2014 ' + activity);
      return true;
    },
    startTour: function () { startDirectorTour(false); },
    tourState: function () {
      var owner = ownerAnim();
      return {
        touring: !!directorTour,
        phase: directorTour ? directorTour.phase : null,
        stop: directorTour && directorTour.stop ? directorTour.stop.project : null,
        followActive: followCam.active,
        followChecked: followEnabled(),
        camPos: followCam.pos ? { x: followCam.pos.x, y: followCam.pos.y, z: followCam.pos.z } : null,
        camCollides: followCam.pos ? collides(followCam.pos.x, followCam.pos.z) : null,
        directorPos: owner ? agentWorldPos(owner) : null,
        roomsVisited: followCam.roomsVisited.slice(),
        player: { x: player.x, z: player.z, yaw: player.yaw },
        viewMode: viewMode,
      };
    },
  };
  animate();
}