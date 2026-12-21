# Project scan — how Clan3D reads your repo

Opening `…/owner/repo` (or `?repo=owner/repo`, or pasting a repo URL) runs a
zero-config **project scan** in your browser and builds the 3D office from the
project itself. Nothing is uploaded anywhere; the scan talks only to
`api.github.com` and `raw.githubusercontent.com`.

## What is read

| Data | Endpoint | Used for |
|---|---|---|
| Repo metadata | `GET /repos/{owner}/{repo}` | Company/building name, owner cabin, description, topics, stars/forks, licence, default branch |
| **Full file tree** | `GET /repos/{owner}/{repo}/git/trees/{branch}?recursive=1` | Rooms from folders, file explorer, counts, workflows, docs |
| Languages | `GET /repos/{owner}/{repo}/languages` | Languages board (bytes → %) |
| Contributors | `GET /repos/{owner}/{repo}/contributors` | The clan (top 8; 6 office slots) |
| Open PRs / issues | `GET …/pulls`, `GET …/issues` | Agent tasks, meeting board |
| Actions runs | `GET …/actions/runs` | Working / needs-you / done, CI board |
| Recent commits | `GET …/commits` + detail for latest 4 | Activity feed; contributor placement by touched files |
| Branches, latest release | `GET …/branches`, `GET …/releases/latest` | Scan summary board |
| README + manifests | `raw.githubusercontent.com` (no API quota) | Identity, dependencies/scripts boards |

Manifests parsed lightly (no eval): `package.json`, `composer.json`,
`pyproject.toml`, `requirements.txt`, `Cargo.toml`, `go.mod`, `pom.xml`,
`build.gradle(.kts)`, `*.csproj`/`*.fsproj`/`*.sln`, `Gemfile`, `Dockerfile`,
`docker-compose.yml`, `pubspec.yaml`, `mix.exs`. At most 6 manifests are
fetched, shallowest first.

## How the office is derived

- **Rooms** come from folders: recognised names map to Frontend, Backend,
  QA Lab, Research/Library, DevOps, Mobile, Design Studio, Data Room, Core
  Library, Tools, Database; other large folders become rooms named after the
  folder. Up to 6 rooms are rendered; remaining folders are listed honestly
  in the Scan panel. Small repos fill remaining slots with real project
  boards (Languages, Dependencies, Workflows/CI, README, Contributors).
- **Contributors** sit in the room their recent commits touched most. When
  there is no commit-file evidence, placement is labelled **inferred**.
- **Boards** show real scan data: room file counts and largest files,
  languages, dependencies/scripts, CI runs, README headings. Credits are
  shown only when a config or live events provide them — never invented.
- **Files** button: searchable explorer of every scanned file (path, size,
  language, room, GitHub link).

## API budget and limits

A scan uses about **14 GitHub API requests** (repo, tree, languages,
contributors, PRs, issues, runs, commits, branches, release, up to 4 commit
details). README/manifests use raw URLs and do not consume API quota.
Anonymous limit is 60 requests/hour per IP; the scan overlay shows requests
used and rate remaining. Results are cached in `sessionStorage` for 10
minutes (reopening the same repo costs 0 requests). A token in Settings
raises the limit to 5,000/hour and unlocks private repos; it is stored only
in your browser and sent only to `api.github.com`.

Huge repos: GitHub may return a **truncated** tree — Clan3D says so in the
office and counts are partial. The file explorer lists at most 5,000 files.
