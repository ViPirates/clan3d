// Clan3D domain-swap routing (github.dev / gitdiagram.com style).
//
// The whole trick: take any github.com repo URL, swap the host for the
// Clan3D host, keep the path — the repo opens as a 3D office:
//
//   github.com/facebook/react                  -> <clan3d-host>/facebook/react
//   github.com/facebook/react/tree/main/packages -> .../facebook/react/tree/main/packages
//   github.com/facebook/react/blob/main/README.md
//   github.com/facebook/react/issues/123       -> office + issues panel
//
// This module is pure (no DOM) so every URL shape is unit-tested. It parses:
//   /owner/repo[/tree/<branch>[/<folder...>]]
//              [/blob/<branch>/<file...>]     [/issues[/<n>]]  [/pull[/<n>]]
//              [/actions[/runs/<id>]]         [/releases[/tag/<tag>]]
//              [/commits[/<branch>]]          [/branches] [/wiki] [/discussions]
// plus trailing ".git", query strings and hashes (ignored, except our own
// ?repo=&branch=&file=&view= fallback params used by the 404 redirect).
//
// Branch names may contain slashes (feature/foo), so tree/blob paths keep
// every segment after tree/blob as `refSegments`; resolveRefSegments()
// splits branch vs path once the repo's real branch list is known.

export const SWAP_MARKER = "clan3d-domain-swap-v3";
export const ENTRY_MARKER = "clan3d-direct-office-v5";

// First path segments that are GitHub site pages, never repo owners.
const RESERVED_OWNERS = new Set([
  "settings", "login", "logout", "explore", "marketplace", "notifications",
  "search", "topics", "trending", "collections", "events", "sponsors",
  "about", "features", "pricing", "orgs", "users", "new", "join", "apps",
  "codespaces", "dashboard", "pulls", "issues", "gists", "stars", "watching",
  "demo", "settings", "login", "admin", "api", "assets", "static",
]);
// First segments that are Clan3D's own static files (domain-root hosting):
// /src/main.js must never be read as owner=src repo=main.js.
const APP_SEGMENTS = new Set([
  "src", "docs", "examples", "sdk", "server", "tests", "assets", "static",
  "index.html", "404.html", "favicon.ico", "robots.txt", "vercel.json",
]);

const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const REPO_RE = /^[\w.-]+$/;

export function isValidOwner(s) {
  return typeof s === "string" && OWNER_RE.test(s) && !RESERVED_OWNERS.has(s.toLowerCase());
}
export function isValidRepo(s) {
  return typeof s === "string" && REPO_RE.test(s) && s !== "." && s !== ".." &&
    !/^\.+$/.test(s);
}

const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
export const pathSegments = (pathname) =>
  String(pathname || "").split(/[?#]/)[0].split("/").filter(Boolean).map(dec);

// Parse the GitHub-style part of a path (already stripped of any app base
// path). Returns null when it is not a repo path.
// Result: { owner, repo, view, number, refSegments, branch, filePath, folderPath }
// view: "office" | "tree" | "blob" | "issues" | "pull" | "actions" |
//       "releases" | "commits" | "branches" | "wiki" | "discussions"
// For tree/blob, branch/filePath/folderPath are a first guess (first segment
// = branch); call resolveRefSegments() with real branch names to correct
// slashy branch names.
export function parseGitHubPath(pathname) {
  const seg = pathSegments(pathname);
  if (seg.length === 1) {
    // Owner view: /owner — one office with all that user/org's repos.
    const owner = seg[0];
    if (APP_SEGMENTS.has(owner.toLowerCase()) || !isValidOwner(owner)) return null;
    return { owner, repo: null, view: "owner", number: null, refSegments: [],
      branch: null, filePath: null, folderPath: null, tag: null, runId: null };
  }
  if (seg.length < 2) return null;
  const [ownerRaw, repoRaw, ...rest] = seg;
  if (APP_SEGMENTS.has(ownerRaw.toLowerCase())) return null;
  const repo = repoRaw.replace(/\.git$/i, "");
  if (!isValidOwner(ownerRaw) || !isValidRepo(repo)) return null;
  const owner = ownerRaw;
  const out = { owner, repo, view: "office", number: null, refSegments: [],
    branch: null, filePath: null, folderPath: null, tag: null, runId: null };
  if (!rest.length) return out;

  const [head, ...tail] = rest;
  switch (head.toLowerCase()) {
    case "tree":
    case "blob": {
      if (!tail.length) return out; // /owner/repo/tree with no ref -> office
      out.view = head.toLowerCase();
      out.refSegments = tail;
      out.branch = tail[0];
      const p = tail.slice(1).join("/");
      if (out.view === "blob") out.filePath = p || null;
      else out.folderPath = p || null;
      return out;
    }
    case "issues":
    case "pull":
    case "pulls": {
      out.view = head.toLowerCase() === "issues" ? "issues" : "pull";
      if (tail.length && /^\d+$/.test(tail[0])) out.number = +tail[0];
      return out;
    }
    case "actions": {
      out.view = "actions";
      if (tail[0] === "runs" && /^\d+$/.test(tail[1] || "")) out.runId = tail[1];
      return out;
    }
    case "releases": {
      out.view = "releases";
      if (tail[0] === "tag" && tail[1]) out.tag = tail.slice(1).join("/");
      return out;
    }
    case "commits":
    case "commit": {
      out.view = "commits";
      if (tail.length) { out.refSegments = tail; out.branch = tail.join("/"); }
      return out;
    }
    case "branches": out.view = "branches"; return out;
    case "wiki": out.view = "wiki"; return out;
    case "discussions": out.view = "discussions"; return out;
    default:
      // Unknown sub-path (settings, graphs, security, ...): still a repo
      // URL — open the office, ignore the rest. That is the swap promise:
      // ANY github.com/<owner>/<repo>/... URL lands in the office.
      return out;
  }
}

// Split tree/blob refSegments into branch + path using the repo's real
// branch names (longest matching prefix wins, so feature/foo works).
// Returns { branch, path } — branch null when nothing matches.
export function resolveRefSegments(refSegments, branchNames) {
  const segs = refSegments || [];
  if (!segs.length) return { branch: null, path: "" };
  const names = new Set(branchNames || []);
  for (let n = segs.length; n >= 1; n--) {
    const candidate = segs.slice(0, n).join("/");
    if (names.has(candidate)) return { branch: candidate, path: segs.slice(n).join("/") };
  }
  return { branch: null, path: segs.join("/") };
}

// Where is the app mounted? GitHub Pages project sites live under
// /<repo-name>/ (vipirates.github.io/clan3d/...); a custom domain,
// pages.dev / vercel.app / netlify.app subdomain, or localhost serves the
// app at the domain root — which is what makes the pure swap work:
// <host>/owner/repo with nothing in between.
export function detectBasePath(hostname, pathname) {
  const host = String(hostname || "").toLowerCase();
  if (host.endsWith(".github.io")) {
    const seg = pathSegments(pathname);
    return seg.length ? `/${seg[0]}/` : "/";
  }
  return "/";
}

// Full boot routing for a page load: query fallback params (written by
// 404.html on hosts without SPA rewrites) win, then the swapped path.
// loc: { hostname, pathname, search }
// Returns { route|null, basePath }.
export function parseLocationRoute(loc) {
  const { hostname = "", pathname = "/", search = "" } = loc || {};
  const basePath = detectBasePath(hostname, pathname);
  const params = new URLSearchParams(search || "");
  const qOwner = params.get("owner");
  if (qOwner && isValidOwner(qOwner) && !params.get("repo")) {
    return { basePath, route: { owner: qOwner, repo: null, view: "owner",
      number: null, refSegments: [], branch: null, filePath: null,
      folderPath: null, tag: null, runId: null } };
  }
  const qRepo = params.get("repo");
  if (qRepo) {
    const [owner, repoRaw] = qRepo.split("/");
    const repo = (repoRaw || "").replace(/\.git$/i, "");
    if (isValidOwner(owner) && isValidRepo(repo)) {
      const view = params.get("view") || "office";
      return {
        basePath,
        route: {
          owner, repo, view,
          number: params.get("n") ? +params.get("n") : null,
          branch: params.get("branch") || null,
          refSegments: params.get("ref") ? params.get("ref").split("/") : [],
          filePath: params.get("file") || null,
          folderPath: params.get("folder") || null,
          tag: params.get("tag") || null,
          runId: params.get("run") || null,
        },
      };
    }
  }
  const rest = basePath === "/" ? pathname
    : pathname.startsWith(basePath) ? "/" + pathname.slice(basePath.length)
    : pathname;
  return { basePath, route: parseGitHubPath(rest) };
}

// Parse anything a user pastes: full github.com URL (any deep path),
// swapped-host URL, git@github.com:owner/repo.git, or plain owner/repo.
// Returns the same shape as parseGitHubPath, or null.
export function parseSwapInput(input) {
  if (!input || typeof input !== "string") return null;
  const s = input.trim();
  if (!s) return null;
  const ssh = s.match(/^git@github\.com:([^/]+)\/(.+?)(?:\.git)?$/i);
  if (ssh) {
    const repo = ssh[2].replace(/\.git$/i, "");
    return isValidOwner(ssh[1]) && isValidRepo(repo)
      ? { owner: ssh[1], repo, view: "office", number: null, refSegments: [],
          branch: null, filePath: null, folderPath: null, tag: null, runId: null }
      : null;
  }
  // URL-ish: strip scheme + host, keep the path (query/hash ignored).
  const url = s.match(/^(?:https?:\/\/)?(?:www\.)?([^/\s]+)\/(\S*)$/i);
  if (url && (s.includes("://") || /^[\w.-]+\.[a-z]{2,}\//i.test(s))) {
    const host = url[1].toLowerCase();
    const path = "/" + url[2].split(/[?#]/)[0];
    // Swapped URL on a Pages project subpath: /clan3d/owner/repo —
    // the first segment is the app base, not the owner. /clan3d/owner
    // (owner view) drops the base the same way.
    if (host.endsWith(".github.io")) {
      const seg = pathSegments(path);
      if (seg.length >= 2) return parseGitHubPath("/" + seg.slice(1).join("/"));
      return null;
    }
    return parseGitHubPath(path);
  }
  // Plain owner/repo, deep path, or a bare username/org (owner view).
  return parseGitHubPath("/" + s.split(/[?#]/)[0]);
}

// The URL a swapped visit should show / a bookmarklet should build:
// origin + basePath + owner/repo (+ deep path when known).
export function swapUrlFor(origin, basePath, route) {
  if (!route) return origin + basePath;
  if (route.view === "owner" || !route.repo)
    return origin + basePath + encodeURIComponent(route.owner);
  let p = `${route.owner}/${route.repo}`;
  if ((route.view === "tree" || route.view === "blob") && route.refSegments?.length)
    p += `/${route.view}/${route.refSegments.map(encodeURIComponent).join("/")}`;
  else if (route.view === "issues" || route.view === "pull")
    p += `/${route.view}${route.number ? "/" + route.number : ""}`;
  else if (route.view === "actions")
    p += `/actions${route.runId ? "/runs/" + route.runId : ""}`;
  else if (route.view === "releases")
    p += `/releases${route.tag ? "/tag/" + route.tag.split("/").map(encodeURIComponent).join("/") : ""}`;
  return origin + basePath + p;
}

// Query-string form (404.html redirect target / hosts without rewrites).
export function routeToQuery(route) {
  if (route.view === "owner" || !route.repo)
    return "?" + new URLSearchParams({ owner: route.owner }).toString();
  const q = new URLSearchParams({ repo: `${route.owner}/${route.repo}` });
  if (route.view && route.view !== "office") q.set("view", route.view);
  if (route.number) q.set("n", String(route.number));
  if (route.refSegments?.length) q.set("ref", route.refSegments.join("/"));
  else if (route.branch) q.set("branch", route.branch);
  if (route.filePath) q.set("file", route.filePath);
  if (route.folderPath) q.set("folder", route.folderPath);
  if (route.tag) q.set("tag", route.tag);
  if (route.runId) q.set("run", route.runId);
  return "?" + q.toString();
}

// Bookmarklet: run it on any github.com repo page and it swaps the host
// to this Clan3D deployment, keeping the full path. On the Pages subpath
// deployment it prefixes the base path; on a root domain it is a pure
// host swap, exactly like github.dev.
export function bookmarkletCode(origin, basePath) {
  const target = origin + basePath.replace(/\/$/, "");
  return `javascript:(function(){if(location.hostname==='github.com'||location.hostname==='www.github.com'){location.href='${target}'+location.pathname+location.search+location.hash;}else{alert('Open a github.com repository page first, then use the Clan3D bookmarklet.');}})();`;
}

// ---------- Direct entry (no landing form) ----------
// Opening any Clan3D link goes straight into the live office:
//   /owner[/repo[/deep...]]  -> that office (route from the URL)
//   /  with a stored selection -> reopen that owner/repo office
//   /  with nothing stored (or demo chosen) -> demo clan office
// The stored selection is the last owner/repo the user opened, kept in
// localStorage by main.js as JSON: a route object, or { demo: true }.
const ENTRY_VIEWS = new Set(["office", "owner", "tree", "blob", "issues",
  "pull", "actions", "releases", "commits", "branches", "wiki", "discussions"]);

// Validate a stored selection (object or JSON string). Returns a clean
// route, { demo: true }, or null when missing/invalid — never throws.
export function parseStoredSelection(raw) {
  let v = raw;
  if (typeof raw === "string") {
    if (!raw.trim()) return null;
    try { v = JSON.parse(raw); } catch { return null; }
  }
  if (!v || typeof v !== "object") return null;
  if (v.demo === true) return { demo: true };
  if (!isValidOwner(v.owner)) return null;
  if (v.repo == null || v.view === "owner") {
    return { owner: v.owner, repo: null, view: "owner", number: null,
      refSegments: [], branch: null, filePath: null, folderPath: null,
      tag: null, runId: null };
  }
  const repo = String(v.repo).replace(/\.git$/i, "");
  if (!isValidRepo(repo)) return null;
  return {
    owner: v.owner, repo,
    view: ENTRY_VIEWS.has(v.view) ? v.view : "office",
    number: Number.isFinite(v.number) ? v.number : null,
    refSegments: Array.isArray(v.refSegments)
      ? v.refSegments.filter(s => typeof s === "string" && s) : [],
    branch: typeof v.branch === "string" && v.branch ? v.branch : null,
    filePath: typeof v.filePath === "string" && v.filePath ? v.filePath : null,
    folderPath: typeof v.folderPath === "string" && v.folderPath ? v.folderPath : null,
    tag: typeof v.tag === "string" && v.tag ? v.tag : null,
    runId: v.runId != null && String(v.runId) ? String(v.runId) : null,
  };
}

// What to remember for a route the user successfully opened.
export function selectionForRoute(route) {
  return parseStoredSelection(route);
}

// Decide the office for this page load. URL route always wins; then an
// explicit demo request; then the stored selection; demo last.
// Returns { kind: "route", route } or { kind: "demo", route: null }.
export function resolveEntry({ route = null, stored = null, forceDemo = false } = {}) {
  if (route) return { kind: "route", route };
  if (forceDemo) return { kind: "demo", route: null };
  const sel = parseStoredSelection(stored);
  if (sel && !sel.demo) return { kind: "route", route: sel };
  return { kind: "demo", route: null };
}
