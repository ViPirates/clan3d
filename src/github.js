// GitHub public API -> Clan3D state mapping. Pure mapping functions are unit-tested;
// fetch helpers run in the browser (token, if any, stays in localStorage and is
// only ever sent to api.github.com).
const PALETTE = ["#f59e0b","#38bdf8","#a78bfa","#34d399","#fb7185","#facc15","#60a5fa","#f472b6"];

export function parseRepoInput(input) {
  if (!input || typeof input !== "string") return null;
  let s = input.trim().replace(/\.git$/, "");
  const url = s.match(/github\.com[/:]([\w.-]+)\/([\w.-]+)/i);
  if (url) return { owner: url[1], repo: url[2].replace(/\/$/, "") };
  const plain = s.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (plain) return { owner: plain[1], repo: plain[2] };
  return null;
}

export function workflowStatus(run) {
  if (!run) return "quiet";
  if (run.status === "in_progress" || run.status === "queued" || run.status === "waiting") return "working";
  if (run.conclusion === "failure" || run.conclusion === "timed_out" || run.conclusion === "action_required") return "needs_permission";
  if (run.conclusion === "success") return "done";
  return "quiet";
}

export function mapGitHubToClan({ repo, contributors = [], pulls = [], issues = [], runs = [], commits = [] }) {
  const people = contributors.slice(0, 8);
  const tasks = [
    ...pulls.map(p => ({ title: `PR #${p.number}: ${p.title}`, kind: "meeting" })),
    ...issues.filter(i => !i.pull_request).map(i => ({ title: `Issue #${i.number}: ${i.title}`, kind: "research" })),
  ];
  const latestRunByActor = {};
  for (const run of runs) {
    const actor = run.actor?.login;
    if (actor && !latestRunByActor[actor]) latestRunByActor[actor] = run;
  }
  const agents = people.map((c, i) => {
    const run = latestRunByActor[c.login];
    const status = run ? workflowStatus(run) : (tasks[i] ? "working" : "quiet");
    return {
      id: c.login,
      name: c.login,
      role: i === 0 ? "Lead contributor" : "Contributor",
      room: "desk",
      provider: "GitHub",
      color: PALETTE[i % PALETTE.length],
      status,
      activity: status === "needs_permission" ? "needs_permission"
        : status === "done" ? "rest"
        : status === "quiet" ? "quiet"
        : tasks[i]?.kind === "research" ? "research" : "working",
      task: run && run.status === "in_progress" ? `CI: ${run.name || "workflow"} running`
        : tasks[i]?.title || `${c.contributions ?? 0} contributions`,
      credits: null,
      avatar: c.avatar_url || "",
      url: c.html_url || "",
    };
  });
  const feed = [
    ...runs.slice(0, 6).map(r => ({ text: `Workflow "${r.name}" ${r.status === "completed" ? r.conclusion : r.status} (${r.actor?.login || "?"})`, at: r.updated_at || r.created_at })),
    ...commits.slice(0, 6).map(c => ({ text: `${c.author?.login || c.commit?.author?.name || "?"}: ${(c.commit?.message || "").split("\n")[0]}`, at: c.commit?.author?.date })),
  ].filter(f => f.text).sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0)).slice(0, 20);

  return {
    company: repo?.full_name || "GitHub Clan",
    owner: { name: repo?.owner?.login || "Owner", title: "Repository owner" },
    workflow: ["Issues", "Build", "Review", "Merge"],
    agents,
    feed,
    repoUrl: repo?.html_url || "",
    description: repo?.description || "",
    stars: repo?.stargazers_count ?? null,
  };
}

async function gh(path, token) {
  const headers = { Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`https://api.github.com${path}`, { headers });
  if (res.status === 403 || res.status === 429) {
    const reset = res.headers.get("x-ratelimit-reset");
    throw new Error(`GitHub API rate limit reached${reset ? ` — resets ${new Date(+reset * 1000).toLocaleTimeString()}` : ""}. Add a GitHub token in Settings to raise the limit.`);
  }
  if (res.status === 404) throw new Error("Repository not found. It may be private — add a GitHub token in Settings, or check the owner/name.");
  if (!res.ok) throw new Error(`GitHub API error ${res.status}.`);
  return res.json();
}

export async function fetchRepoClan(owner, repo, token) {
  const base = `/repos/${owner}/${repo}`;
  const [repoInfo, contributors, pulls, issues, runsRes, commits] = await Promise.all([
    gh(base, token),
    gh(`${base}/contributors?per_page=8`, token).catch(() => []),
    gh(`${base}/pulls?state=open&per_page=10`, token).catch(() => []),
    gh(`${base}/issues?state=open&per_page=10`, token).catch(() => []),
    gh(`${base}/actions/runs?per_page=10`, token).catch(() => ({ workflow_runs: [] })),
    gh(`${base}/commits?per_page=8`, token).catch(() => []),
  ]);
  return mapGitHubToClan({ repo: repoInfo, contributors, pulls, issues, runs: runsRes.workflow_runs || [], commits });
}

export async function fetchRepoConfig(owner, repo) {
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/HEAD/.clan3d.json`);
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}
