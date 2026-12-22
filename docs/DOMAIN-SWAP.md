# Domain swap — github.dev / gitdiagram.com style

Clan3D works like `github.dev` (VS Code) and `gitdiagram.com` (repo diagram):
**change `github.com` to the Clan3D host in any repository URL and the repo
opens as a live 3D office.** The path is kept exactly as GitHub wrote it.

```
github.com/facebook                              ->  <clan3d-host>/facebook
github.com/facebook/react                        ->  <clan3d-host>/facebook/react
github.com/facebook/react/tree/main/packages     ->  <clan3d-host>/facebook/react/tree/main/packages
github.com/facebook/react/blob/main/README.md    ->  <clan3d-host>/facebook/react/blob/main/README.md
github.com/facebook/react/issues/123             ->  <clan3d-host>/facebook/react/issues/123
github.com/facebook/react/pull/45                ->  <clan3d-host>/facebook/react/pull/45
github.com/facebook/react/actions                ->  <clan3d-host>/facebook/react/actions
github.com/facebook/react/releases/tag/v19.0.0   ->  <clan3d-host>/facebook/react/releases/tag/v19.0.0
```

What each deep link does after the office loads:

| Swapped path | Behaviour |
|---|---|
| `/owner` | **Owner office**: all that user/org's public repos in one office, each repo a room (24 most recently active rendered; Repos panel lists/searches all, tap to open that repo's office). ~4 API requests, session-cached; private repos only with the owner's own token |
| `/owner/repo` | Scan the default branch, build the office |
| `/owner/repo/tree/<branch>/<folder>` | Scan **that branch**; Files explorer opens filtered to the folder, its room named |
| `/owner/repo/blob/<branch>/<file>` | Scan that branch; Files explorer opens focused/highlighted on the file and its office room |
| `/owner/repo/issues[/<n>]` | Office + issues panel, `#n` highlighted |
| `/owner/repo/pull[/<n>]` | Office + pull-requests panel, `#n` highlighted |
| `/owner/repo/actions[/runs/<id>]` | Office + scan panel with recent Actions runs |
| `/owner/repo/releases[/tag/<tag>]` | Office + scan panel with latest release (linked tag noted) |
| `/owner/repo/commits/<branch>` | Scan that branch |
| anything else under `/owner/repo/…` | Office (unknown sub-paths are ignored, never an error) |

Branch names with slashes (`feature/foo`) are resolved against the repo's
real branch list. A branch that does not exist falls back to the default
branch with a visible notice. Trailing `.git`, query strings and hashes are
handled. Pasting any of these URLs (or `git@github.com:owner/repo.git`)
into the HUD **Search** panel works too, and the **Help** panel offers a
**bookmarklet** — drag "Open in Clan3D" to your bookmarks bar and click it
on any GitHub repo page to swap the host in one click.

## Where it works today

The public deployment is on GitHub Pages, which mounts project sites under
a subpath, so today the swap carries one extra segment:

```
https://vipirates.github.io/clan3d/facebook/react
https://vipirates.github.io/clan3d/facebook/react/blob/main/README.md
```

Deep paths hit `404.html`, which redirects to the app with the route in the
query string; the app then rewrites the address bar back to the clean
swapped URL. Everything above works on this host right now.

## Getting the pure swap (no extra segment)

A pure `github.com` → `<your-host>` swap needs the app at a **domain
root**. Two ways, both supported by this repo with zero code changes
(the app detects its base path from the hostname):

### Option A — free subdomain (no purchase)

Deploy this repo to any static host that gives a root subdomain; the
included `_redirects` (Cloudflare Pages / Netlify) and `vercel.json`
(Vercel) already provide the SPA fallback deep links need:

- Cloudflare Pages → `clan3d.pages.dev/facebook/react`
- Vercel → `clan3d.vercel.app/facebook/react`
- Netlify → `clan3d.netlify.app/facebook/react`

(Subdomain availability is first-come; the exact name may differ.)
Creating the hosting account is the owner's step — Clan3D itself needs no
account, keys or build step: connect the repo, framework preset "None",
output directory = repo root.

### Option B — custom domain (owner buys the domain)

A short domain (for example `clan3d.dev` or similar) must be **bought and
owned by the project owner** — that purchase and the registrar account are
deliberately not automated here. Once owned, point it at either host:

**GitHub Pages** (keeps the current deployment):
1. Repo → Settings → Pages → Custom domain → enter the domain, Save
   (this commits a `CNAME` file).
2. At the registrar/DNS provider add, for an apex domain, four `A` records
   to `185.199.108.153`, `185.199.109.153`, `185.199.110.153`,
   `185.199.111.153` (and `AAAA` `2606:50c0:8000::153` … `8003::153` if
   desired); for a subdomain (e.g. `app.example.com`) one `CNAME` record to
   `<owner>.github.io`.
3. Wait for DNS, then enable "Enforce HTTPS" in Pages settings.
   Deep links keep working via `404.html`; the app detects the root base
   automatically once the hostname is no longer `*.github.io`.

**Cloudflare Pages** (cleaner deep links — real SPA rewrite, no 404 hop):
1. Pages project → Custom domains → add the domain; Cloudflare creates the
   DNS record (apex via CNAME flattening) when the zone is on Cloudflare,
   otherwise add the `CNAME` it shows at your DNS provider.
2. `_redirects` in this repo makes every deep swapped path serve the app
   directly with the clean URL preserved.

Either way the result is the pure swap:

```
github.com/facebook/react  ->  clan3d.<tld>/facebook/react
```

## How it is implemented

- `src/route.js` — pure parser for every swapped URL shape, base-path
  detection (Pages subpath vs domain root), branch/path resolution,
  bookmarklet generation. Fully unit-tested (`tests/clan3d.test.js`).
- `404.html` — fallback redirect for hosts without rewrites (GitHub Pages),
  preserving branch/file/view/number through the query string.
- `_redirects`, `vercel.json` — SPA fallback for Cloudflare/Netlify/Vercel.
- `index.html` pins asset URLs to the detected base, so the app loads
  identically at `/`, `/clan3d/`, or a deep swapped path.
