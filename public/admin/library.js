// Library: how much room is left, what is on its way, and every film and show.
import { h, nm, call, fillIn, shared, forget, row, section, words, cover, btn, empty, waiting, seek, n, bytes, ago } from "/admin/core.js";
import { tiles } from "/admin/places.js";
import { jobRow, underway, hearJobs, stop } from "/admin/downloads.js";
import { answers, downloadRow, open } from "/admin/waits.js";

const FIRST = 40;
export const FREEUP = "/api/admin/library/freeup?days=60";
const SORTS = {
  newest: ["Newest", (a, b) => b.addedAt - a.addedAt],
  biggest: ["Biggest", (a, b) => b.sizeBytes - a.sizeBytes],
  unwatched: ["Unwatched", (a, b) => a.addedAt - b.addedAt, (t) => !t.watched && !t.midway],
  az: ["A to Z", (a, b) => a.title.localeCompare(b.title)],
};
const about = (t) => {
  const seen = t.playing ? "being watched now"
    : t.watched ? `${n(t.watched, "person", "people")} watched it${t.lastWatched ? `, last ${ago(t.lastWatched)}` : ""}`
      : t.midway ? "somebody is in the middle of it" : `nobody watched it, added ${ago(t.addedAt)}`;
  return `${t.kind === "show" ? n(t.episodes, "episode") : t.year || "Movie"}, ${seen}`;
};
const brokenRow = (t) => row({ k: `broken-${t.id}`, to: `library/title/${t.id}`, lead: cover(t.cover), name: nm(t.title), note: t.broken });
const titleRow = (t) => row({ to: `library/title/${t.id}`, lead: cover(t.cover), name: nm(t.title), note: about(t), value: bytes(t.sizeBytes) });

export const roomLeft = (f) => {
  const { free, total } = f.disk || {};
  if (free == null) return h`<p class="still">The free room could not be measured.</p>`;
  const days = f.forecast && f.forecast.daysLeft;
  return h`<p class="fact">${bytes(free)} free</p><i class="gauge ${free / total < 0.08 ? "low" : ""}"><i style="${`--p:${(1 - free / total).toFixed(3)}`}"></i></i>
    <p class="still">of ${bytes(total)}${days != null && days < 400 ? `. Full in about ${n(Math.max(1, Math.round(days)), "day")} at this pace` : ""}</p>`;
};
export const size = (r) => r.fileBytes || r.sizeBytes || 0;
export const canGo = (f) => ["safe", "duplicates", "idle", "never"].flatMap((from) => (f[from] || []).map((r) => ({ ...r, from }))).filter((r) => !r.inUse);

const view = (d, s) => {
  const { sort = "newest", show = FIRST, room: f } = s.ui;
  const whole = d.titles.length >= d.count;
  const jobs = d.jobs || [];
  const q = (s.ui.q || "").trim().toLowerCase();
  const [, by, only] = SORTS[sort];
  const all = d.titles.filter((t) => (q ? t.title.toLowerCase().includes(q) : !only || only(t))).sort(by);
  const now = jobs.filter(underway);
  const asks = open(jobs.filter((j) => j.status === "pending"));
  const failed = jobs.filter((j) => j.status === "error" && Date.now() - new Date(j.resolvedAt || j.at) < 3 * 86400e3).length;
  const broken = d.titles.filter((t) => t.broken);
  const spare = f ? canGo(f).reduce((a, r) => a + size(r), 0) : 0;
  return h`<div class="two flip">
    <div data-k="room">
      <div data-k="fact" class="room">${d.left ? roomLeft(d.left) : h`<p class="fact">&nbsp;</p><i class="gauge"></i><p class="still">&nbsp;</p>`}</div>
      ${spare ? h`<div class="rows desk" data-k="spare">${row({ to: "library/room", ic: "bin", name: `${bytes(spare)} could go`, note: "Watched, doubled or never touched" })}</div>` : ""}
      ${tiles("library", { "library/room": spare ? `${bytes(spare)} could go` : "" })}
      ${broken.length ? section("Broken parts", h`<p class="still">Aurora looked through the files at night. A fresh copy helps.</p><div class="rows">${broken.slice(0, 20).map(brokenRow)}</div>`) : ""}
      ${section("Downloads", h`<div class="rows">${asks.map(downloadRow)}${now.slice(0, 4).map(jobRow)}
        ${row({ to: "library/downloads", ic: "down", name: !d.jobs ? "All downloads" : now.length > 4 ? `All ${now.length} on the way` : now.length || asks.length ? "All downloads" : "Nothing is downloading", note: failed ? `${n(failed, "download")} failed lately` : now.length || asks.length ? "" : "See what came before" })}</div>`)}
    </div>
    <section data-k="titles"><header><h2>${n(d.count, "title")}</h2></header>
      ${d.titles.length ? h`${seek(s, "Find a title")}
      ${q ? "" : words("sort", sort, Object.entries(SORTS).map(([k, v]) => [k, v[0]]))}
      ${!whole && (q || sort !== "newest") ? waiting(6) : all.length ? h`<div class="rows">${all.slice(0, show).map(titleRow)}</div>` : h`<p class="still">${q ? "No title by that name." : "Somebody watched everything here."}</p>`}
      ${whole && all.length > show ? btn("more", `Show more of ${all.length}`, { cls: "more" }) : ""}` : empty("The library is empty. Movies and shows land here when they finish downloading, or when you add a file.")}
    </section></div>`;
};

export default {
  library: {
    title: "Library", view, rows: 7, every: 30,
    load: async (s) => {
      if (!s.ui.room) shared(FREEUP, 60000).then((f) => { s.ui.room = f; if (s.live && s.data) s.draw(); }).catch(() => {});
      // (thousands of titles take a while over a far line: the newest forty come first)
      const all = shared("/api/admin/titles", 60000);
      const jobs = call("/api/downloads");
      const { titles, count } = s.data || await Promise.race([all, call(`/api/admin/titles?first=${FIRST}`)]);
      const left = shared("/api/admin/home").then(({ summary: { numbers: x } }) => ({ disk: x.disk, forecast: { daysLeft: x.daysLeft } }));
      return fillIn(s, { titles, count }, { jobs, left, titles: all.then((d) => d.titles), count: all.then((d) => d.count) });
    },
    heard: (m, s) => {
      if (m.type !== "library_updated") return hearJobs(m, s);
      forget("freeup");
      s.ui.room = null;
      s.soon(800);
    },
    on: {
      ...answers, stop,
      sort: (id, s) => { s.ui.sort = id; s.ui.show = 40; s.draw(); },
      q: (v, s) => { s.ui.q = v; s.ui.show = 40; s.draw(); },
      more: (_, s) => { s.ui.show = (s.ui.show || 40) + 80; s.draw(); },
    },
  },
};
