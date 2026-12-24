// One film or show: its files, who watched it, keep it or let it go.
import { h, nm, raw, call, post, del, forget, row, btn, section, toggle, face, ask, toast, n, bytes, ago, dur } from "/admin/core.js";

const watchersView = (t) => (t.watchers.length ? h`<div class="rows">${t.watchers.slice(0, 40).map((w) => {
  const { last } = w;
  const place = t.kind === "show" ? `${last.finished ? "Finished" : "In"} ${last.episode}${w.finished > 1 ? `, ${n(w.finished, "episode")} in all` : ""}`
    : last.finished ? "Watched it" : `Stopped at ${dur(last.position)}${last.duration ? ` of ${dur(last.duration)}` : ""}`;
  return row({ to: `people/${w.id}`, lead: face(w), name: nm(w.name), note: `${place}, ${ago(last.at)}` });
})}</div>` : h`<p class="still">Nobody has watched it.</p>`);

const copiesView = (t) => t.copies.map((g) => section(g.season ? `Two copies of S${g.season} E${g.episode}` : "More than one copy", h`<div class="rows">${g.copies.map((c) => row({
  k: c.ref, ic: "film", name: `${c.quality || "A copy"}${c.plays ? ", the one that plays" : ""}`, note: nm(c.fileName), value: bytes(c.sizeBytes),
  act: btn("copy", "Delete", { id: c.ref, cls: "small quiet", off: c.playing, size: bytes(c.sizeBytes) }),
}))}</div>`));

const episodeRow = (t, e) => row({
  k: e.id, name: h`${e.episode}. ${nm(e.title || "Episode")}`,
  note: `${e.playing ? "Being watched now" : e.watched ? `${n(e.watched, "person", "people")} watched it` : e.midway ? "Somebody is in the middle" : "Nobody watched it"}, ${bytes(e.sizeBytes)}${e.broken ? `. ${e.broken}` : ""}`,
  act: btn("episode", "Delete", { id: e.id, cls: "small quiet", off: e.playing, name: `${t.title} S${e.season} E${e.episode}` }),
});
const seasonsView = (t) => h`<section data-k="episodes"><header><h2>Episodes</h2></header>${t.list.map((x) => h`<details data-k="s${x.season}"${raw(t.list.length === 1 ? " open" : "")}>
  <summary>Season ${x.season}<span class="val">${n(x.episodes.length, "episode")}, ${bytes(x.sizeBytes)}</span></summary>
  <div class="rows">${x.episodes.map((e) => episodeRow(t, e))}</div></details>`)}</section>`;

const view = (t) => h`<div class="two flip"><div data-k="facts">
  <p class="lead" data-k="lead">${[t.year, t.kind === "show" ? `${n(t.seasons, "season")}, ${n(t.episodes, "episode")}` : t.quality, bytes(t.sizeBytes), `added ${ago(t.addedAt)}`].filter(Boolean).join(", ")}${t.playing ? ". Somebody is watching it now" : ""}</p>
  ${t.fileName ? h`<p class="still" data-k="file">${nm(t.fileName)}</p>` : ""}
  ${t.broken ? h`<div class="rows" data-k="broken">${row({ ic: "warn", name: "Broken parts", note: `${t.broken} A fresh copy helps.` })}</div>` : ""}
  <div class="rows" data-k="keep">
    ${row({ ic: "wish", name: "Always keep it", note: "Never offered when you make room.", act: toggle("keep", t.keep, "Always keep it") })}
    ${row({ ic: "bin", name: t.kind === "show" ? "Delete the whole show" : "Delete this movie", note: t.playing ? "Not while somebody is watching it." : `Gives back ${bytes(t.sizeBytes)}.`, act: btn("remove", "Delete", { cls: "small quiet red", off: t.playing }) })}</div></div>
  <div data-k="rest">${t.list ? seasonsView(t) : ""}${section("Who watched it", watchersView(t))}${copiesView(t)}</div></div>`;

const stale = () => { forget("titles"); forget("freeup"); };
const after = (s, said) => { toast(said); stale(); return s.load({ quiet: true }); };
export default {
  title: {
    title: (s) => (s.data ? s.data.title : ""), up: "library", view, news: ["library_updated"],
    load: (s) => call(`/api/admin/titles/${encodeURIComponent(s.args[0])}`),
    on: {
      keep: async (_, s) => {
        const t = s.data;
        t.keep = !t.keep;
        s.draw();
        try { await post("/api/admin/library/keep", { id: t.id, on: t.keep }); stale(); } catch (e) { t.keep = !t.keep; s.draw(); throw e; }
      },
      remove: async (_, s) => {
        const t = s.data;
        if (!await ask({ title: `Delete ${t.title}?`, text: `The files are gone for good. ${bytes(t.sizeBytes)} comes back.${t.midway ? ` ${n(t.midway, "person is", "people are")} in the middle of it.` : ""}`, yes: "Delete", danger: true })) return;
        await del(`/api/admin/library/${t.kind}/${encodeURIComponent(t.id)}`);
        stale();
        toast(`${t.title} is deleted`);
        s.back();
      },
      episode: async (id, s, el) => {
        const { name } = el.dataset;
        if (!await ask({ title: `Delete ${name}?`, text: "The file is gone for good.", yes: "Delete", danger: true })) return;
        await del(`/api/admin/library/file/${encodeURIComponent(id)}`);
        return after(s, `${name} is deleted`);
      },
      copy: async (ref, s, el) => {
        if (!await ask({ title: "Delete this copy?", text: `${el.dataset.size} comes back. The other copy stays.`, yes: "Delete", danger: true })) return;
        await post("/api/admin/library/copies/delete", { ref });
        return after(s, "The copy is deleted");
      },
    },
  },
};
