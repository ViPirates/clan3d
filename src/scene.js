// Clan3D 3D office scene (Three.js). Coordinate-plan layout: every room, desk,
// seat and door is defined once below; nothing is hand-scattered, so furniture
// does not overlap. Floors/rugs/markings sit at separated heights (no z-fighting).
import * as THREE from "three";

export const PLAN = {
  floor: { x: 34, z: 22 },
  rooms: {
    owner:    { x1: -17, z1: -11, x2: -10, z2: -4, label: "Owner Cabin", door: [-10, -7.5] },
    research: { x1: 10,  z1: -11, x2: 17,  z2: -4, label: "Research Room", door: [10, -7.5] },
    canteen:  { x1: -17, z1: 4,   x2: -10, z2: 11, label: "Canteen", door: [-10, 7.5] },
    rest:     { x1: -5,  z1: 4,   x2: 5,   z2: 11, label: "Rest Room", door: [0, 4] },
    meeting:  { x1: 10,  z1: 4,   x2: 17,  z2: 11, label: "Meeting Room", door: [10, 7.5] },
  },
  desks: [-7.5, -2.5, 2.5, 7.5].flatMap(x => [{ x, z: -1.9 }, { x, z: 1.9 }]),
  seats: {
    research: [[12.2, -7.6], [14.8, -7.6], [12.2, -5.6], [14.8, -5.6]],
    meeting:  [[12.2, 6.6], [14.8, 6.6], [12.2, 8.8], [14.8, 8.8]],
    canteen:  [[-14.6, 6.4], [-12.2, 6.4], [-14.6, 9.2], [-12.2, 9.2]],
    rest:     [[-1.6, 8.6], [0, 8.6], [1.6, 8.6], [3.4, 8.2]],
    owner:    [[-12.4, -6.2], [-11.2, -6.2]],
  },
};
const ACTIVITY_ROOM = { research: "research", meeting: "meeting", canteen: "canteen", rest: "rest", needs_permission: "owner" };
const STATUS_COLOR = { working: "#22c55e", needs_permission: "#f59e0b", quiet: "#94a3b8", done: "#38bdf8" };

function canvasTexture(w, h, draw) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const tex = new THREE.CanvasTexture(c); tex.anisotropy = 4; tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, redraw: () => { draw(c.getContext("2d"), w, h); tex.needsUpdate = true; } };
}
function labelSprite(text, sub, color) {
  const { tex, redraw } = canvasTexture(512, 150, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = "rgba(10,14,24,0.82)";
    g.beginPath(); g.roundRect(56, 18, w - 112, 104, 26); g.fill();
    g.fillStyle = color; g.beginPath(); g.arc(104, 70, 17, 0, 7); g.fill();
    g.fillStyle = "#fff"; g.font = "700 52px system-ui,sans-serif"; g.textAlign = "center";
    g.fillText(text.slice(0, 18), w / 2 + 22, 82);
    if (sub) { g.fillStyle = "#cbd5e1"; g.font = "400 34px system-ui,sans-serif"; g.fillText(sub.slice(0, 26), w / 2 + 22, 122); }
  });
  redraw();
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sp.scale.set(3.4, 1.0, 1);
  return sp;
}
function signTexture(text) {
  const { tex, redraw } = canvasTexture(1024, 160, (g, w, h) => {
    g.fillStyle = "#111827"; g.fillRect(0, 0, w, h);
    g.fillStyle = "#f8fafc"; g.font = "700 84px system-ui,sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text.toUpperCase(), w / 2, h / 2 + 4);
  });
  redraw(); return tex;
}

export class ClanScene {
  constructor(container, { onSelectAgent } = {}) {
    this.container = container; this.onSelectAgent = onSelectAgent;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#0b1220");
    this.scene.fog = new THREE.Fog("#0b1220", 70, 140);
    this.camera = new THREE.PerspectiveCamera(46, 1, 0.1, 300);
    this.orbit = { theta: 0, phi: 0.92, radius: 38, target: new THREE.Vector3(0, 0, 0) };

    this.scene.add(new THREE.HemisphereLight("#dbeafe", "#334155", 1.15));
    const sun = new THREE.DirectionalLight("#fff7ed", 2.2);
    sun.position.set(24, 34, 14); sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -26; sun.shadow.camera.right = 26;
    sun.shadow.camera.top = 20; sun.shadow.camera.bottom = -20;
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
    this.scene.add(sun);

    this.people = new Map(); this.pickables = [];
    this.buildOffice();
    this.bindControls();
    this.resize(); window.addEventListener("resize", () => this.resize());
    this.clock = new THREE.Clock(); this.frameAcc = 0; this.frameCount = 0; this.slowWindows = 0;
    this.screenTimer = 0; this.state = null;
    this.renderer.setAnimationLoop(() => this.tick());
  }

  mat(color, rough = 0.85) { return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0.04 }); }
  box(w, h, d, color, x, y, z, parent = this.scene, rough) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.mat(color, rough));
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
  }
  cyl(rt, rb, h, color, x, y, z, parent = this.scene) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, 20), this.mat(color));
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
  }

  wall(x1, z1, x2, z2, h = 1.7) {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const m = this.box(len, h, 0.18, "#e7e2d9", (x1 + x2) / 2, h / 2, (z1 + z2) / 2);
    m.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
    return m;
  }
  wallWithDoor(x1, z1, x2, z2, doorAt, doorW = 1.6) {
    // Split a straight wall around a door gap centred at doorAt (distance along wall).
    const len = Math.hypot(x2 - x1, z2 - z1), ux = (x2 - x1) / len, uz = (z2 - z1) / len;
    const a = doorAt - doorW / 2, b = doorAt + doorW / 2;
    if (a > 0.1) this.wall(x1, z1, x1 + ux * a, z1 + uz * a);
    if (b < len - 0.1) this.wall(x1 + ux * b, z1 + uz * b, x2, z2);
    this.box(doorW, 0.14, 0.24, "#8a7a63", x1 + ux * doorAt, 1.76, z1 + uz * doorAt)
      .rotation.y = -Math.atan2(uz, ux);
  }

  screen(w, h, x, y, z, ry, draw) {
    // Flat, vertical, level big screen with bezel — never tilted.
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = ry; this.scene.add(g);
    this.box(w + 0.16, h + 0.16, 0.09, "#0f172a", 0, 0, -0.03, g, 0.4);
    const { tex, redraw } = canvasTexture(1024, Math.round(1024 * h / w), draw);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tex }));
    face.position.z = 0.025; g.add(face); redraw();
    return { redraw };
  }

  buildOffice() {
    const S = this.scene;
    // Ground + city hint (separated heights: ground -0.3, plot -0.18, floor 0)
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), this.mat("#14532d"));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.3; ground.receiveShadow = true; S.add(ground);
    this.box(40, 0.12, 28, "#9ca3af", 0, -0.12, 0);                    // plot slab
    this.box(PLAN.floor.x, 0.08, PLAN.floor.z, "#cbb99b", 0, -0.02, 0); // office floor
    // road in front + lane dashes (markings above asphalt)
    this.box(64, 0.06, 6, "#1f2937", 0, -0.16, 17.5);
    for (let x = -30; x <= 30; x += 4) this.box(2, 0.02, 0.22, "#f8fafc", x, -0.11, 17.5);
    // neighbouring buildings, own plots, balanced windows
    const neighbours = [[-30, -8, 9, 12, "#64748b"], [30, -6, 10, 15, "#78716c"], [-29, 10, 8, 8, "#5b6b7f"], [30, 9, 9, 10, "#6d7c8c"], [0, -24, 16, 13, "#5f6f83"]];
    for (const [x, z, w, hgt, c] of neighbours) {
      this.box(w, hgt, w * 0.8, c, x, hgt / 2 - 0.2, z);
      const winMat = new THREE.MeshBasicMaterial({ color: "#bae6fd" });
      for (let fy = 1.6; fy < hgt - 0.8; fy += 1.7)
        for (let fx = -w / 2 + 1.1; fx < w / 2 - 0.6; fx += 1.6) {
          if ((fx * 7 + fy * 13) % 3 === 0) continue;
          const win = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 1.05), winMat);
          win.position.set(x + fx, fy, z + w * 0.4 + 0.02); S.add(win);
        }
    }
    // trees: trunk + layered canopy
    for (const [x, z] of [[-20, 13], [-12, 13], [12, 13], [20, 13], [-20, -13], [20, -13], [-21, 0], [21, 0]]) {
      this.cyl(0.14, 0.2, 1.6, "#6b4f35", x, 0.6, z);
      const greens = ["#166534", "#15803d", "#22c55e"];
      greens.forEach((g, i) => {
        const s = new THREE.Mesh(new THREE.IcosahedronGeometry(1.15 - i * 0.22, 1), this.mat(g));
        s.position.set(x + (i - 1) * 0.35, 2.0 + i * 0.55, z + (i % 2) * 0.3);
        s.castShadow = true; S.add(s);
      });
    }

    // Perimeter walls (solid, grouped windows) + room dividers with doors
    this.wall(-17, -11, 17, -11); this.wall(-17, 11, 17, 11);
    this.wall(-17, -11, -17, 11); this.wall(17, -11, 17, 11);
    this.wallWithDoor(-10, -11, -10, -4, 3.5);   // owner door z=-7.5
    this.wall(-17, -4, -10, -4);
    this.wallWithDoor(10, -11, 10, -4, 3.5);     // research door
    this.wall(10, -4, 17, -4);
    this.wallWithDoor(-10, 4, -10, 11, 3.5);     // canteen door
    this.wall(-17, 4, -10, 4);
    this.wallWithDoor(-5, 4, 5, 4, 5);           // rest door x=0
    this.wall(-5, 4, -5, 11); this.wall(5, 4, 5, 11);
    this.wallWithDoor(10, 4, 10, 11, 3.5);       // meeting door
    this.wall(10, 4, 17, 4);
    // window bands on perimeter (framed glass, solid wall between groups)
    const glass = new THREE.MeshStandardMaterial({ color: "#7dd3fc", roughness: 0.15, metalness: 0.35, transparent: true, opacity: 0.75 });
    for (const x of [-14.5, -6, 0, 6, 14.5]) for (const z of [-10.98, 10.98]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.0, 0.06), glass);
      win.position.set(x, 1.05, z); S.add(win);
      this.box(3.56, 0.08, 0.1, "#475569", x, 1.58, z); this.box(3.56, 0.08, 0.1, "#475569", x, 0.52, z);
    }
    // room signs + rugs (rugs above floor)
    const rugColors = { owner: "#7c2d12", research: "#1e3a5f", canteen: "#713f12", rest: "#312e81", meeting: "#134e4a" };
    for (const [key, r] of Object.entries(PLAN.rooms)) {
      const rug = this.box(r.x2 - r.x1 - 0.7, 0.03, r.z2 - r.z1 - 0.7, rugColors[key],
        (r.x1 + r.x2) / 2, 0.035, (r.z1 + r.z2) / 2);
      rug.castShadow = false;
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 0.69),
        new THREE.MeshBasicMaterial({ map: signTexture(r.label), transparent: false }));
      sign.position.set((r.x1 + r.x2) / 2, 1.95, r.z1 < 0 ? r.z2 + 0.12 : r.z1 - 0.12);
      if (r.z1 >= 0) sign.rotation.y = Math.PI;
      S.add(sign);
    }
    this.companySign = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.4),
      new THREE.MeshBasicMaterial({ map: signTexture("Clan3D") }));
    this.companySign.position.set(0, 2.6, -11.15); this.companySign.rotation.y = Math.PI; S.add(this.companySign);

    this.buildDesks(); this.buildRooms(); this.buildScreens();
    this.ownerPerson = this.makePerson("#f8fafc", "Owner", "");
    this.ownerPerson.group.position.set(-13.5, 0, -8.6);
    this.ownerPerson.seated = true;
  }

  desk(x, z, ry = 0) {
    const g = new THREE.Group(); g.position.set(x, 0, z); g.rotation.y = ry; this.scene.add(g);
    this.box(2.4, 0.09, 1.05, "#8a6a4a", 0, 0.78, 0, g);                       // tabletop
    for (const [lx, lz] of [[-1.1, -0.42], [1.1, -0.42], [-1.1, 0.42], [1.1, 0.42]])
      this.box(0.08, 0.76, 0.08, "#334155", lx, 0.38, lz, g);                  // legs
    this.box(2.2, 0.4, 0.05, "#6b543d", 0, 0.5, -0.48, g);                     // modesty panel
    // main monitor squarely facing the agent (+z), on a stand
    this.box(0.34, 0.04, 0.26, "#111827", 0, 0.85, -0.3, g);
    this.box(0.08, 0.42, 0.06, "#111827", 0, 1.05, -0.32, g);
    const mon = this.box(1.15, 0.68, 0.05, "#0f172a", 0, 1.32, -0.3, g, 0.35);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 0.58),
      new THREE.MeshBasicMaterial({ color: "#123a5f" }));
    face.position.set(0, 1.32, -0.27); g.add(face);
    // laptop angled inward, keyboard centred, mouse on pad, PC tower clear of desk items
    const lap = new THREE.Group(); lap.position.set(-0.85, 0.83, 0.08); lap.rotation.y = 0.42; g.add(lap);
    this.box(0.62, 0.035, 0.44, "#1f2937", 0, 0, 0, lap);
    const lapScreen = this.box(0.62, 0.42, 0.03, "#111827", 0, 0.2, -0.21, lap);
    lapScreen.rotation.x = -0.28;
    this.box(0.95, 0.035, 0.34, "#1f2937", 0.05, 0.845, 0.28, g);              // keyboard
    this.box(0.42, 0.015, 0.34, "#111827", 0.82, 0.835, 0.28, g);              // mouse pad
    const mouse = this.cyl(0.07, 0.09, 0.05, "#374151", 0.82, 0.87, 0.28, g);
    mouse.scale.z = 1.5;
    this.box(0.34, 0.72, 0.7, "#111827", 1.45, 0.36, -0.1, g);                 // PC tower on floor
    this.box(0.05, 0.5, 0.05, "#22d3ee", 1.63, 0.4, -0.1, g);
    // chair centred behind desk
    this.box(0.62, 0.09, 0.58, "#1e293b", 0, 0.52, 0.95, g);
    this.box(0.6, 0.75, 0.09, "#1e293b", 0, 1.0, 1.22, g);
    this.cyl(0.05, 0.05, 0.5, "#475569", 0, 0.26, 0.95, g);
    return g;
  }
  buildDesks() { PLAN.desks.forEach(d => this.desk(d.x, d.z)); }

  buildRooms() {
    // Owner cabin: big desk + chair + sofa + shelf
    this.desk(-13.5, -9.4);
    this.box(2.6, 0.55, 0.95, "#44403c", -13.5, 0.3, -5.2);
    this.box(2.6, 0.7, 0.22, "#44403c", -13.5, 0.75, -4.85);
    for (let i = 0; i < 4; i++) this.box(0.18, 0.55, 0.4, ["#b91c1c", "#1d4ed8", "#047857", "#b45309"][i], -16.5 + i * 0.24, 1.0, -10.5);
    this.box(1.4, 0.06, 0.5, "#6b543d", -16.1, 0.68, -10.5); this.box(1.4, 0.06, 0.5, "#6b543d", -16.1, 1.34, -10.5);
    // Research: big table + whiteboard + shelves
    this.box(3.6, 0.09, 1.7, "#8a6a4a", 13.5, 0.78, -6.6);
    for (const [lx, lz] of [[-1.6, -0.7], [1.6, -0.7], [-1.6, 0.7], [1.6, 0.7]])
      this.box(0.09, 0.76, 0.09, "#334155", 13.5 + lx, 0.38, -6.6 + lz);
    PLAN.seats.research.forEach(([x, z]) => { this.box(0.55, 0.09, 0.52, "#1e3a5f", x, 0.52, z); });
    this.box(4.2, 1.5, 0.07, "#f8fafc", 13.5, 1.15, -10.82);
    for (let i = 0; i < 6; i++) this.box(0.34, 0.34, 0.02, ["#fde68a", "#fca5a5", "#86efac"][i % 3], 12 + i * 0.55, 1.25 - (i % 2) * 0.45, -10.77);
    // Meeting: table + chairs
    this.box(3.8, 0.09, 1.8, "#5f4a36", 13.5, 0.78, 7.7);
    PLAN.seats.meeting.forEach(([x, z]) => this.box(0.55, 0.09, 0.52, "#134e4a", x, 0.52, z));
    // Canteen: counter, tables, vending machine
    this.box(4.6, 1.0, 0.8, "#78716c", -13.5, 0.5, 10.4);
    for (const [x, z] of [[-13.4, 6.4], [-13.4, 9.2]]) {
      this.cyl(0.85, 0.85, 0.07, "#a8a29e", x, 0.76, z); this.cyl(0.07, 0.07, 0.74, "#57534e", x, 0.38, z);
    }
    PLAN.seats.canteen.forEach(([x, z]) => this.box(0.5, 0.09, 0.48, "#713f12", x, 0.52, z));
    const vend = this.box(1.1, 2.0, 0.75, "#b91c1c", -16.2, 1.0, 5.2);
    const vglass = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 1.5),
      new THREE.MeshStandardMaterial({ color: "#bae6fd", transparent: true, opacity: 0.55, roughness: 0.1 }));
    vglass.position.set(-16.2, 1.12, 5.6); this.scene.add(vglass);
    for (let r = 0; r < 4; r++) for (let cix = 0; cix < 3; cix++)
      this.box(0.16, 0.24, 0.1, ["#f59e0b", "#22c55e", "#38bdf8", "#fb7185"][(r + cix) % 4], -16.44 + cix * 0.24, 0.62 + r * 0.36, 5.52);
    // Rest: gaming sofa facing TV wall (z=11), media unit, console, beanbags
    this.box(4.4, 0.55, 1.15, "#312e81", 0, 0.32, 9.1);
    this.box(4.4, 0.85, 0.28, "#312e81", 0, 0.85, 9.62);
    for (const x of [-2.35, 2.35]) this.box(0.35, 0.75, 1.15, "#3730a3", x, 0.55, 9.1);
    this.box(4.6, 0.5, 0.55, "#1f2937", 0, 0.25, 10.55);                        // media unit
    this.box(0.32, 0.85, 0.24, "#f8fafc", -1.7, 0.92, 10.55);                   // console (generic, no logo)
    this.box(0.1, 0.7, 0.26, "#111827", -1.7, 0.92, 10.55);
    this.box(1.7, 0.13, 0.18, "#111827", 0.2, 0.58, 10.5);                      // soundbar
    for (const [x, z, c] of [[-3.6, 8.4, "#7c3aed"], [3.6, 8.4, "#0ea5e9"]]) {
      const bean = new THREE.Mesh(new THREE.SphereGeometry(0.62, 18, 14), this.mat(c));
      bean.scale.y = 0.62; bean.position.set(x, 0.36, z); bean.castShadow = true; this.scene.add(bean);
    }
    this.box(3.4, 0.03, 1.6, "#1e1b4b", 0, 0.05, 9.9);                          // rug (above room rug)
    // plants
    for (const [x, z] of [[-9.2, -3.4], [9.2, -3.4], [-9.2, 3.4], [9.2, 3.4], [0, -3.6]]) {
      this.cyl(0.3, 0.24, 0.5, "#92400e", x, 0.25, z);
      const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.55, 1), this.mat("#16a34a"));
      leaf.position.set(x, 1.05, z); leaf.castShadow = true; this.scene.add(leaf);
    }
  }

  buildScreens() {
    this.screens = {
      owner: this.screen(4.6, 2.0, -13.5, 1.55, -10.8, 0, (g, w, h) => this.drawBoard(g, w, h, "LIVE UPDATES")),
      research: this.screen(4.4, 1.7, 16.8, 1.45, -7.5, -Math.PI / 2, (g, w, h) => this.drawBoard(g, w, h, "RESEARCH")),
      meeting: this.screen(4.4, 1.7, 16.8, 1.45, 7.7, -Math.PI / 2, (g, w, h) => this.drawBoard(g, w, h, "MEETING")),
      canteen: this.screen(3.6, 1.4, -13.5, 1.6, 10.82, Math.PI, (g, w, h) => {
        g.fillStyle = "#1c1005"; g.fillRect(0, 0, w, h);
        g.fillStyle = "#fbbf24"; g.font = "700 64px system-ui"; g.textAlign = "center";
        g.fillText("CANTEEN MENU", w / 2, 90);
        g.fillStyle = "#fde68a"; g.font = "400 46px system-ui";
        ["Coffee · Tea · Juice", "Sandwich · Salad · Soup", "Snacks from the vending machine"].forEach((t, i) => g.fillText(t, w / 2, 175 + i * 68));
      }),
      gaming: this.screen(4.8, 2.15, 0, 1.75, 10.82, Math.PI, (g, w, h) => this.drawGame(g, w, h)),
    };
  }
  drawBoard(g, w, h, title) {
    g.fillStyle = "#0b1220"; g.fillRect(0, 0, w, h);
    g.fillStyle = "#38bdf8"; g.font = "700 56px system-ui"; g.textAlign = "left";
    g.fillText(title, 36, 72);
    const feed = this.state?.feed || [];
    g.font = "400 40px system-ui";
    feed.slice(0, 6).forEach((f, i) => {
      g.fillStyle = i === 0 ? "#f8fafc" : "#94a3b8";
      g.fillText(String(f.text).slice(0, 52), 36, 150 + i * 58);
    });
    const credits = this.state?.creditsTotal;
    if (credits != null) {
      g.fillStyle = "#f59e0b"; g.font = "700 48px system-ui"; g.textAlign = "right";
      g.fillText(`Credits ${(credits / 1e6).toFixed(2)}M`, w - 36, 72);
    }
  }
  drawGame(g, w, h) {
    const t = performance.now() / 1000;
    const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, "#1e1b4b"); sky.addColorStop(1, "#7c3aed");
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    g.fillStyle = "#111827";
    g.beginPath(); g.moveTo(w * 0.38, h); g.lineTo(w * 0.48, h * 0.42); g.lineTo(w * 0.52, h * 0.42); g.lineTo(w * 0.62, h); g.fill();
    g.fillStyle = "#f8fafc";
    for (let i = 0; i < 6; i++) {
      const p = ((t * 0.9 + i / 6) % 1), y = h * 0.44 + p * p * h * 0.54;
      g.fillRect(w / 2 - 3 - p * 8, y, 6 + p * 16, 8 + p * 30);
    }
    const carX = w / 2 + Math.sin(t * 1.7) * w * 0.07;
    g.fillStyle = "#ef4444"; g.beginPath(); g.roundRect(carX - 55, h - 105, 110, 52, 14); g.fill();
    g.fillStyle = "#111827"; g.beginPath(); g.roundRect(carX - 34, h - 138, 68, 42, 12); g.fill();
    g.fillStyle = "#fde047";
    for (let i = 0; i < 5; i++) { const p = ((t * 0.9 + i / 5) % 1); g.beginPath(); g.arc(w / 2 + Math.sin(i * 2.4) * w * 0.05, h * 0.46 + p * p * h * 0.5, 5 + p * 13, 0, 7); g.fill(); }
    g.fillStyle = "#fff"; g.font = "700 44px system-ui"; g.textAlign = "left";
    g.fillText(`SCORE ${Math.floor(t * 137) % 100000}`, 30, 58);
    g.textAlign = "right"; g.fillText(`${120 + Math.floor(Math.sin(t) * 28)} km/h`, w - 30, 58);
    g.fillStyle = "#22c55e"; g.fillRect(30, h - 42, 220, 16);
    g.fillStyle = "#f59e0b"; g.fillRect(30, h - 42, 220 * (0.5 + 0.5 * Math.sin(t * 2.3)), 16);
  }

  makePerson(color, name, sub) {
    const g = new THREE.Group(); this.scene.add(g);
    const skin = ["#f2c49b", "#c68863", "#8d5a3b", "#f7d7b5"][Math.abs(name.length) % 4];
    const body = this.cyl(0.24, 0.3, 0.72, color, 0, 0.95, 0, g);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 22, 18), this.mat(skin, 0.6));
    head.position.y = 1.58; head.castShadow = true; g.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.25, 22, 12, 0, Math.PI * 2, 0, 1.25), this.mat("#1f2937", 0.7));
    hair.position.y = 1.62; g.add(hair);
    for (const sx of [-0.09, 0.09]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), this.mat("#111827", 0.3));
      eye.position.set(sx, 1.6, 0.22); g.add(eye);
    }
    const arms = [], legs = [];
    for (const sx of [-0.34, 0.34]) {
      const arm = new THREE.Group(); arm.position.set(sx, 1.24, 0); g.add(arm);
      this.cyl(0.075, 0.065, 0.58, color, 0, -0.27, 0, arm);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), this.mat(skin, 0.6));
      hand.position.y = -0.58; arm.add(hand); arms.push(arm);
    }
    for (const sx of [-0.14, 0.14]) {
      const leg = new THREE.Group(); leg.position.set(sx, 0.62, 0); g.add(leg);
      this.cyl(0.09, 0.08, 0.6, "#1f2937", 0, -0.3, 0, leg); legs.push(leg);
    }
    const label = labelSprite(name, sub, "#22c55e"); label.position.y = 2.35; g.add(label);
    return { group: g, body, head, arms, legs, label, seated: false, phase: Math.random() * 9, path: [], targetRy: 0 };
  }

  setState(state) {
    this.state = state;
    this.companySign.material.map = signTexture(state.company || "Clan3D");
    // owner
    const o = this.ownerPerson;
    o.group.children = o.group.children.filter(c => c !== o.label);
    o.label = labelSprite(state.owner?.name || "Owner", state.owner?.title || "", "#f59e0b");
    o.label.position.y = 2.35; o.group.add(o.label);
    o.group.rotation.y = 0; // faces +z, toward cabin door / permission visitor

    const agents = state.agents.slice(0, 8);
    const seen = new Set();
    const seatCounters = {};
    agents.forEach((a, i) => {
      const room = ACTIVITY_ROOM[a.activity];
      const seatSlot = room ? (seatCounters[room] = (seatCounters[room] || 0) + 1) - 1 : i;
      seen.add(a.id);
      let p = this.people.get(a.id);
      if (!p) {
        p = this.makePerson(a.color, a.name, a.role);
        const d = PLAN.desks[i];
        p.group.position.set(d.x, 0, d.z + 0.95);
        p.deskIndex = i;
        p.group.traverse(m => { if (m.isMesh) { m.userData.agentId = a.id; this.pickables.push(m); } });
        this.people.set(a.id, p);
      }
      p.data = a;
      // refresh label (name + activity, status dot colour)
      p.group.remove(p.label);
      p.label = labelSprite(a.name, a.activity.replace("_", " "), STATUS_COLOR[a.status] || "#22c55e");
      p.label.position.y = 2.35; p.group.add(p.label);
      p.seatSlot = seatSlot;
      this.routeAgent(p, a);
    });
    for (const [id, p] of this.people) if (!seen.has(id)) { this.scene.remove(p.group); this.people.delete(id); }
    Object.values(this.screens).forEach(s => s.redraw());
  }

  seatFor(activity, deskIndex) {
    const room = ACTIVITY_ROOM[activity];
    if (!room) { const d = PLAN.desks[deskIndex]; return { pos: [d.x, d.z + 0.95], ry: Math.PI, room: null }; }
    const seats = PLAN.seats[room];
    const [x, z] = seats[deskIndex % seats.length];
    const ry = room === "rest" ? 0 : room === "owner" ? -Math.PI / 2 : (z < 0 ? Math.PI : 0);
    return { pos: [x, z], ry, room };
  }
  routeAgent(p, a) {
    const seat = this.seatFor(a.activity, p.seatSlot ?? p.deskIndex);
    const cur = p.group.position;
    if (Math.hypot(cur.x - seat.pos[0], cur.z - seat.pos[1]) < 0.15 && !p.path.length) { p.targetRy = seat.ry; p.seated = true; return; }
    const path = [];
    // exit to central aisle, travel, enter through the room door
    path.push([cur.x, Math.abs(cur.z) > 3.6 ? cur.z : 0]);
    if (seat.room) {
      const door = PLAN.rooms[seat.room].door;
      path.push([door[0] + (door[0] < 0 ? 1.4 : door[0] > 0 ? -1.4 : 0), door[1] === 4 ? 2.6 : 0]);
      path.push([door[0], door[1]]);
    } else {
      path.push([seat.pos[0], 0]);
    }
    path.push(seat.pos);
    p.path = path; p.targetRy = seat.ry; p.seated = false;
  }

  bindControls() {
    const el = this.renderer.domElement;
    el.style.touchAction = "none";
    const pointers = new Map(); let lastPinch = 0, downAt = 0, moved = 0;
    el.addEventListener("pointerdown", e => { pointers.set(e.pointerId, [e.clientX, e.clientY]); downAt = performance.now(); moved = 0; el.setPointerCapture(e.pointerId); });
    el.addEventListener("pointermove", e => {
      if (!pointers.has(e.pointerId)) return;
      const [px, py] = pointers.get(e.pointerId);
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size === 1) {
        const dx = e.clientX - px, dy = e.clientY - py; moved += Math.abs(dx) + Math.abs(dy);
        this.orbit.theta -= dx * 0.005;
        this.orbit.phi = THREE.MathUtils.clamp(this.orbit.phi - dy * 0.004, 0.18, 1.35);
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (lastPinch) this.zoomBy(lastPinch / d);
        lastPinch = d; moved += 10;
      }
    });
    const up = e => {
      const wasTap = pointers.size === 1 && moved < 8 && performance.now() - downAt < 350;
      pointers.delete(e.pointerId); lastPinch = 0;
      if (wasTap) this.pick(e);
    };
    el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", e => { e.preventDefault(); this.zoomBy(e.deltaY > 0 ? 1.1 : 0.9); }, { passive: false });
    el.addEventListener("dblclick", () => this.zoomBy(0.62));
  }
  zoomBy(f) { this.orbit.radius = THREE.MathUtils.clamp(this.orbit.radius * f, 11, 58); }
  resetView() { this.orbit = { theta: 0, phi: 0.92, radius: 38, target: new THREE.Vector3(0, 0, 0) }; }
  pick(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(mouse, this.camera);
    const hit = ray.intersectObjects(this.pickables, false)[0];
    if (hit?.object.userData.agentId) this.onSelectAgent?.(hit.object.userData.agentId);
  }
  resize() {
    const w = this.container.clientWidth || innerWidth, h = this.container.clientHeight || innerHeight;
    this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  tick() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    // adaptive quality: step DPR down only after sustained slow windows
    this.frameAcc += dt; this.frameCount++;
    if (this.frameCount >= 90) {
      const avg = this.frameAcc / this.frameCount;
      this.slowWindows = avg > 0.026 ? this.slowWindows + 1 : 0;
      if (this.slowWindows >= 3 && this.dpr > 1) {
        this.dpr = Math.max(1, this.dpr - 0.25);
        this.renderer.setPixelRatio(this.dpr); this.resize(); this.slowWindows = 0;
      }
      this.frameAcc = 0; this.frameCount = 0;
    }
    const { theta, phi, radius, target } = this.orbit;
    this.camera.position.set(
      target.x + radius * Math.sin(phi) * Math.sin(theta),
      target.y + radius * Math.cos(phi),
      target.z + radius * Math.sin(phi) * Math.cos(theta));
    this.camera.lookAt(target);

    for (const p of this.people.values()) this.animatePerson(p, dt, t);
    this.animatePerson(this.ownerPerson, dt, t, true);
    this.screenTimer += dt;
    if (this.screenTimer > 0.12) { this.screens.gaming.redraw(); this.screenTimer = 0; }
    this.renderer.render(this.scene, this.camera);
  }

  animatePerson(p, dt, t, isOwner = false) {
    const g = p.group;
    if (p.path?.length) {
      const [tx, tz] = p.path[0];
      const dx = tx - g.position.x, dz = tz - g.position.z, dist = Math.hypot(dx, dz);
      const step = 3.4 * dt;
      if (dist < step) { g.position.x = tx; g.position.z = tz; p.path.shift(); if (!p.path.length) p.seated = true; }
      else {
        g.position.x += dx / dist * step; g.position.z += dz / dist * step;
        g.rotation.y = Math.atan2(dx, dz);
      }
      const swing = Math.sin(t * 9 + p.phase) * 0.55;
      p.legs[0].rotation.x = swing; p.legs[1].rotation.x = -swing;
      p.arms[0].rotation.x = -swing * 0.8; p.arms[1].rotation.x = swing * 0.8;
      g.position.y = Math.abs(Math.sin(t * 9 + p.phase)) * 0.06;
      return;
    }
    g.position.y = 0;
    g.rotation.y += ((p.targetRy ?? g.rotation.y) - g.rotation.y) * Math.min(1, dt * 6);
    const activity = isOwner ? "working" : p.data?.activity;
    const quiet = p.data?.status === "quiet";
    // seated pose: hips lowered, thighs forward
    p.legs[0].rotation.x = p.legs[1].rotation.x = -1.35;
    g.children.forEach(() => {});
    p.body.position.y = 0.82; p.head.position.y = 1.45;
    const speed = quiet ? 0 : 1;
    if (activity === "rest") {           // gaming: controller in both hands, thumbs move
      p.arms[0].rotation.x = -0.85 + Math.sin(t * 7 + p.phase) * 0.08 * speed;
      p.arms[1].rotation.x = -0.85 + Math.cos(t * 8 + p.phase) * 0.08 * speed;
      p.arms[0].rotation.z = 0.35; p.arms[1].rotation.z = -0.35;
      g.rotation.z = Math.sin(t * 1.7 + p.phase) * 0.04;
    } else if (activity === "meeting" || activity === "needs_permission") {
      p.arms[0].rotation.x = -0.5 + Math.sin(t * 2.2 + p.phase) * 0.35 * speed;
      p.arms[1].rotation.x = -0.5 + Math.cos(t * 1.9 + p.phase) * 0.35 * speed;
      p.arms[0].rotation.z = 0.15; p.arms[1].rotation.z = -0.15; g.rotation.z = 0;
    } else if (activity === "canteen") {
      p.arms[0].rotation.x = -0.65 + Math.max(0, Math.sin(t * 1.4 + p.phase)) * -0.7 * speed; // sip
      p.arms[1].rotation.x = -0.4; p.arms[0].rotation.z = 0.1; p.arms[1].rotation.z = -0.1; g.rotation.z = 0;
    } else {                              // working / research: typing, eyes on screen
      p.arms[0].rotation.x = -0.95 + Math.sin(t * 11 + p.phase) * 0.13 * speed;
      p.arms[1].rotation.x = -0.95 + Math.cos(t * 12 + p.phase) * 0.13 * speed;
      p.arms[0].rotation.z = 0.12; p.arms[1].rotation.z = -0.12; g.rotation.z = 0;
    }
    p.head.rotation.x = activity === "rest" ? -0.05 : 0.14;   // gaze toward screen/desk
    p.head.rotation.y = Math.sin(t * 0.6 + p.phase) * 0.08 * speed;
  }
}
