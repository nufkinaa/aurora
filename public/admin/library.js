// Library: how much room is left, what is on its way, and every film and show.
import { h, nm, call, shared, forget, row, section, words, icon, cover, btn, empty, n, bytes, ago } from "/admin/core.js";
import { tiles } from "/admin/places.js";
import { jobRow, underway, hearJobs, stop } from "/admin/downloads.js";
import { answers, downloadRow, open } from "/admin/waits.js";

export const FREEUP = "/api/admin/library/freeup?days=60";
const SORTS = {
  newest: ["Newest", (a, b) => b.addedAt - a.addedAt],
  biggest: ["Biggest", (a, b) => b.sizeBytes - a.sizeBytes],
  unwatched: ["Nobody watched", (a, b) => a.addedAt - b.addedAt, (t) => !t.watched && !t.midway],
  az: ["A to Z", (a, b) => a.title.localeCompare(b.title)],
};
const about = (t) => {
  const seen = t.playing ? "being watched now"
    : t.watched ? `${n(t.watched, "person", "people")} watched it${t.lastWatched ? `, last ${ago(t.lastWatched)}` : ""}`
      : t.midway ? "somebody is in the middle of it" : `nobody watched it, added ${ago(t.addedAt)}`;
  return `${t.kind === "show" ? n(t.episodes, "episode") : t.year || "Film"}, ${seen}`;
};
const titleRow = (t) => row({ to: `library/title/${t.id}`, lead: cover(t.cover), name: nm(t.title), note: about(t), value: bytes(t.sizeBytes) });

export const roomLeft = (f) => {
  const { free, total } = f.disk || {};
  if (free == null) return h`<p class="still">The free room could not be measured.</p>`;
  const days = f.forecast.daysLeft;
  return h`<p class="fact">${bytes(free)} free</p><i class="gauge ${free / total < 0.08 ? "low" : ""}"><i style="${`--p:${(1 - free / total).toFixed(3)}`}"></i></i>
    <p class="still">of ${bytes(total)}${days != null && days < 400 ? `. Full in about ${n(Math.max(1, Math.round(days)), "day")} at this pace` : ""}</p>`;
};
export const size = (r) => r.fileBytes || r.sizeBytes || 0;
export const canGo = (f) => ["safe", "duplicates", "idle", "never"].flatMap((from) => (f[from] || []).map((r) => ({ ...r, from }))).filter((r) => !r.inUse);

const view = (d, s) => {
  const { sort = "newest", show = 40, room: f } = s.ui;
  const q = (s.ui.q || "").trim().toLowerCase();
  const [, by, only] = SORTS[sort];
  const all = d.titles.filter((t) => (q ? t.title.toLowerCase().includes(q) : !only || only(t))).sort(by);
  const now = d.jobs.filter(underway);
  const asks = open(d.jobs.filter((j) => j.status === "pending"));
  const failed = d.jobs.filter((j) => j.status === "error" && Date.now() - new Date(j.resolvedAt || j.at) < 3 * 86400e3).length;
  const spare = f ? canGo(f).reduce((a, r) => a + size(r), 0) : 0;
  return h`<div class="two flip">
    <div data-k="room">
      <div data-k="fact" class="room">${f ? roomLeft(f) : h`<p class="fact">&nbsp;</p><i class="gauge"></i><p class="still">&nbsp;</p>`}</div>
      ${spare ? h`<div class="rows desk" data-k="spare">${row({ to: "library/room", ic: "bin", name: `${bytes(spare)} could go`, note: "Watched, doubled or never touched" })}</div>` : ""}
      ${tiles("library", { "library/room": spare ? `${bytes(spare)} could go` : "" })}
      ${section("Downloads", h`<div class="rows">${asks.map(downloadRow)}${now.slice(0, 4).map(jobRow)}
        ${row({ to: "library/downloads", ic: "down", name: now.length > 4 ? `All ${now.length} on the way` : now.length || asks.length ? "All downloads" : "Nothing is downloading", note: failed ? `${n(failed, "download")} failed lately` : now.length || asks.length ? "" : "See what came before" })}</div>`)}
    </div>
    <section data-k="titles"><header><h2>${n(d.titles.length, "title")}</h2></header>
      ${d.titles.length ? h`<label class="seek"><span class="sr">Find a title</span>${icon("find")}<input type="search" placeholder="Find a title" data-input="q" autocomplete="off" enterkeyhint="search"></label>
      ${q ? "" : words("sort", sort, Object.entries(SORTS).map(([k, v]) => [k, v[0]]))}
      ${all.length ? h`<div class="rows">${all.slice(0, show).map(titleRow)}</div>` : h`<p class="still">${q ? "No title by that name." : "Somebody watched everything here."}</p>`}
      ${all.length > show ? btn("more", `Show more of ${all.length}`, { cls: "more" }) : ""}` : empty("The library is empty. Films and shows land here when they finish downloading, or when you add a file.")}
    </section></div>`;
};

export default {
  library: {
    title: "Library", view, rows: 7, every: 30,
    load: async (s) => {
      if (!s.ui.room) shared(FREEUP, 60000).then((f) => { s.ui.room = f; if (s.live && s.data) s.draw(); }).catch(() => {});
      const [{ titles }, jobs] = await Promise.all([shared("/api/admin/titles", 60000), call("/api/downloads")]);
      return { titles, jobs };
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
