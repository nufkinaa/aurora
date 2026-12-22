// Home: is everything all right, the house in numbers, what waits for you, who is watching.
import { h, nm, call, shared, useClock, row, section, arc, numbers, n, bytes, dur, ago, list, line } from "/admin/core.js";
import { answers, open, joinRow, resetRow, downloadRow, problems, fixing } from "/admin/waits.js";
import { stamp, nowList, screenButtons, hearLive, liveNews } from "/admin/live.js";
import { jobRow, hearJobs, stop, speed, underway } from "/admin/downloads.js";
import { fill, tiles } from "/admin/places.js";

const verdict = (d, waits) => {
  if (line.down) return { cls: "bad", head: "Aurora is not answering", say: `Nobody can watch. It stopped ${ago(line.down)}.` };
  const bad = d.summary.needs;
  const w = d.counts.watching;
  const who = w ? `${n(w, "person is", "people are")} watching.` : "Nobody is watching right now.";
  if (bad.length) return { cls: "bad", head: bad.length > 1 ? `${bad.length} things are wrong` : bad[0].title, say: who };
  return waits ? { cls: "asks", head: waits > 1 ? `${waits} things wait for you` : "One thing waits for you", say: `Aurora works. ${who}` }
    : { cls: "good", head: "Everything works", say: `${who} Nothing waits for you.` };
};
const up = (sec) => (sec < 5400 ? n(Math.max(1, Math.round(sec / 60)), "minute") : sec < 2 * 86400 ? `${Math.round(sec / 3600)} hours` : n(Math.floor(sec / 86400), "day"));
const house = (d) => {
  const { today, jobs, summary: s } = d;
  const { disk, startMs, converting } = s.numbers;
  const coming = jobs.filter((j) => j.status === "downloading");
  const fast = coming.reduce((t, j) => t + (j.downloadSpeed || 0), 0);
  return numbers([
    { to: "activity/time", of: 3, ic: "clock", value: today.watchSec >= 60 ? dur(today.watchSec) : "0 min", label: "watched today", note: today.people ? `by ${n(today.people, "person", "people")}` : "" },
    { to: "activity/play", of: 3, ic: "gauge", value: startMs ? `${(startMs / 1000).toFixed(1)} s` : "–", label: "until a film starts", cls: startMs > 6000 ? "slow" : "" },
    { to: "library/downloads", of: 2, ic: "down", value: jobs.length, label: "on the way", note: fast ? speed(fast) : "" },
    disk ? { to: "library/room", of: 2, ic: "drive", value: bytes(disk.free), label: "free", note: `of ${bytes(disk.total)}`, cls: disk.free / disk.total < 0.08 ? "slow" : "" } : null,
    converting ? { to: "server/video", of: 4, ic: "chip", value: converting.now, label: "converting", note: converting.most ? `room for ${converting.most}` : "" } : null,
    { to: "server", of: 4, ic: "server", value: up(s.uptimeSec), label: "running", note: `version ${s.version}` },
  ].filter(Boolean));
};

const view = (d) => {
  d.jobs = d.jobs.filter(underway); // (one that finished drops out)
  const s = d.summary;
  const reports = d.reports.length;
  const asked = d.requests.length;
  const upd = s.waiting.update;
  const all = [
    ...open(s.waiting.people).map(joinRow), ...open(s.waiting.resets).map(resetRow), ...open(s.waiting.downloads).map(downloadRow),
    reports ? row({ to: reports === 1 ? `reports/${d.reports[0].id}` : "reports", ic: "flag", cls: "asks", name: reports === 1 ? "Somebody reported a problem" : `${reports} problems were reported`, note: nm(d.reports[0].text || "") }) : null,
    asked ? row({ to: "requests", ic: "wish", cls: "asks", name: asked === 1 ? h`${nm(d.requests[0].profile || "Somebody")} asks for ${nm(d.requests[0].title)}` : `${asked} films and shows are asked for`, note: asked > 1 ? nm(list(d.requests.map((r) => r.title), 2)) : `Asked ${ago(d.requests[0].at)}` }) : null,
    upd ? row({ k: "update", to: "server", ic: "again", cls: "plain", name: upd.available ? "A new version is ready" : "Restart to finish the update", note: `You have ${s.version}` }) : null,
  ].filter(Boolean);
  const v = verdict(d, all.length);
  const { counts: c } = d;
  const screens = c.screens + c.away;
  return h`
    <div class="verdict ${v.cls}" data-k="verdict"><h1>${v.head}</h1><p>${v.say}</p>${arc(v.cls)}</div>
    ${s.needs.length ? section("Fix now", problems(s.needs)) : ""}
    <div class="two mix">
      ${house(d)}
      <div data-k="now">${section("Watching now", nowList(d), h`<a href="#/activity">${n(screens, "screen")} open</a>`)}</div>
      <div data-k="waits">
        ${all.length ? section("Waiting for you", h`<div class="rows">${all}</div>`) : ""}
        ${d.jobs.length ? section("On the way", h`<div class="rows">${d.jobs.slice(0, 5).map(jobRow)}</div>`, h`<a href="#/library/downloads">All downloads</a>`) : ""}
        ${s.minor.length ? section("Good to know", h`<div class="rows">${s.minor.slice(0, 3).map((m) => row({ k: m.id, ic: "note", cls: "plain", name: m.title, note: m.why }))}</div>`, h`<a href="#/server/checks">All checks</a>`) : ""}
        ${all.length || d.jobs.length || s.minor.length ? "" : h`<p class="still calm">Nothing waits for you. People, reports and downloads that need an answer show up here.</p>`}
      </div>
    </div>
    ${tiles("")}`;
};

export default {
  home: {
    title: "Home", bare: true, view,
    load: async (s) => {
      const d = await (s.data ? call("/api/admin/home") : shared("/api/admin/home", 5000));
      useClock(d.summary.clock);
      fill(d);
      return stamp(d);
    },
    on: { ...answers, ...fixing, ...screenButtons, stop },
    every: 15,
    tick: (s) => { if (s.data.now.length) s.draw(); },
    heard: (m, s) => { hearLive(m, s); hearJobs(m, s); },
    news: [...liveNews, "request_new", "request_update", "profile_request_new", "password_reset_request", "report_new", "download_new", "healer_update"],
  },
};
