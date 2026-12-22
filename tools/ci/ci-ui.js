#!/usr/bin/env node
// What GitHub's test runs (.github/workflows/ci.yml and ui.yml) said about a
// branch or a commit: each job, and every failing test with its error. From
// the public API: no sign-in, no gh. See tools/ci-ui.sh.
//
//   node tools/ci/ci-ui.js <branch> [--sha <commit>] [--wait] [--times]
//
// --wait polls every two minutes until both are complete, and exits 0 (green)
// or 1 (red). --times also prints the seconds each test file took.
// Without a token GitHub allows 60 calls an hour per address: a poll costs 3,
// plus one per job that is read at the end. GITHUB_TOKEN, if set, is sent
// (5000 an hour); it is never printed.
const REPO = process.env.AURORA_REPO || "nufkinaa/aurora";
const API = `https://api.github.com/repos/${REPO}`;

const args = process.argv.slice(2);
const opt = (n, d = null) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const branch = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--sha");
let sha = opt("--sha");
// (the API matches whole commit ids only: a short one is completed by git)
if (sha && sha.length < 40) {
  try { sha = require("child_process").execFileSync("git", ["rev-parse", sha], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch {}
}
const wait = args.includes("--wait");
const times = args.includes("--times");

const get = async (url) => {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "aurora-ci-ui" };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { headers });
  const left = res.headers.get("x-ratelimit-remaining");
  if (!res.ok) {
    const reset = res.headers.get("x-ratelimit-reset");
    throw new Error(`${res.status} from ${url}${left === "0" && reset ? ` (rate limit: free again at ${new Date(reset * 1000).toLocaleTimeString()})` : ""}`);
  }
  return { body: await res.json(), left };
};

const mins = (a, b) => (a && b ? `${Math.round((new Date(b) - new Date(a)) / 6000) / 10} min` : "");

const report = async (run) => {
  const { body: jobs } = await get(`${API}/actions/runs/${run.id}/jobs?per_page=50`);
  const done = run.status === "completed";
  console.log(`${run.name} · ${run.head_branch} @ ${run.head_sha.slice(0, 8)} · ${done ? run.conclusion : run.status} · ${mins(run.run_started_at || run.created_at, done ? run.updated_at : new Date().toISOString())} · ${run.html_url}`);
  const list = (jobs.jobs || []).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const j of list) console.log(`  ${j.name.padEnd(18)} ${String(j.status === "completed" ? j.conclusion : j.status).padEnd(11)} ${mins(j.started_at, j.completed_at)}`);
  for (const j of done ? list : []) {
    if (!times && ["success", "skipped"].includes(j.conclusion)) continue;
    const { body: notes } = await get(`${API}/check-runs/${j.id}/annotations?per_page=50`);
    for (const n of notes) {
      const seconds = /Seconds per file/.test(n.title || "");
      if (seconds ? times : n.annotation_level !== "notice") console.log(`  [${j.name}] ${n.title ? `${n.title}: ` : ""}${n.message}`);
    }
  }
  return { done, ok: run.conclusion === "success" };
};

const once = async () => {
  const q = new URLSearchParams({ per_page: "20", event: "push", ...(branch ? { branch } : {}), ...(sha ? { head_sha: sha } : {}) });
  const { body, left } = await get(`${API}/actions/runs?${q}`);
  const newest = (body.workflow_runs || [])[0];
  const runs = (body.workflow_runs || []).filter((r) => r.head_sha === newest.head_sha && /\/(ui|ci)\.yml$/.test(r.path));
  if (!runs.length) { console.log(`no run yet for ${branch || ""}${sha ? ` @ ${sha}` : ""}`); return { done: false, ok: false }; }
  const said = [];
  for (const run of runs) said.push(await report(run));
  console.log(`  (API calls left this hour: ${left})\n`);
  return { done: said.every((r) => r.done), ok: said.every((r) => r.ok) };
};

(async () => {
  if (!branch && !sha) { console.error("usage: tools/ci-ui.sh <branch> [--sha <commit>] [--wait] [--times]"); process.exit(2); }
  for (;;) {
    let r;
    try { r = await once(); } catch (e) { console.error(e.message); if (!wait) process.exit(2); r = { done: false }; }
    if (!wait) process.exit(r.done ? (r.ok ? 0 : 1) : 3);
    if (r.done) process.exit(r.ok ? 0 : 1);
    await new Promise((res) => setTimeout(res, 120000));
  }
})();
