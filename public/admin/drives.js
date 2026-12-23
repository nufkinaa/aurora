// The drives Aurora keeps films on, and the ones it could use.
import { h, nm, call, post, forget, row, btn, section, toggle, ask, sheet, buttons, copy, toast, empty, n, bytes, ago, when, Fail } from "/admin/core.js";

const name = (d) => d.name || d.mount;
const titles = (d) => n(d.titles || 0, "title");
const state = (d) => {
  if (d.tune && d.tune.running) return "Being tuned. Nobody can watch from it for about three minutes";
  if (d.inUse && (!d.answering || d.gone)) return `Not answering${d.downSince ? ` since ${when(d.downSince)}` : ""}. ${titles(d)} cannot play`;
  if (d.evacuating) return `Moving its titles away${d.evacuating.left != null ? `, ${d.evacuating.left} to go` : ""}`;
  if (!d.inUse) return d.readOnly ? "Aurora cannot write to it" : "Not used by Aurora";
  return `${titles(d)}${d.newDownloads ? "" : ", no new downloads"}`;
};
const bad = (d) => d.inUse && (!d.answering || d.gone);
const gauge = (d) => (d.total ? h`<i class="gauge ${d.free / d.total < 0.05 ? "low" : ""}"><i style="${`--p:${(1 - d.free / d.total).toFixed(3)}`}"></i></i>` : "");
const driveRow = (d) => row({ to: `library/drives/${encodeURIComponent(d.id)}`, lead: h`<i class="dot ${bad(d) ? "bad" : d.inUse ? "good" : ""}"></i>`, name: nm(name(d)), note: state(d), value: d.total ? `${bytes(d.free)} free` : "" });

const drivesView = (d) => {
  const used = d.drives.filter((x) => x.inUse);
  const rest = d.drives.filter((x) => !x.inUse);
  const m = d.moves || {};
  const c = m.current;
  return h`
    ${used.length ? h`<div class="rows" data-k="used">${used.map(driveRow)}</div>` : empty("Aurora has no drive yet.")}
    ${rest.length ? section("Could be used too", h`<div class="rows">${rest.map(driveRow)}</div>`) : ""}
    ${used.length > 1 ? section("Which goes where", h`<div class="rows">${row({ ic: "gauge", name: "Keep the fast drive for new and 4K movies", note: "Movies nobody has played for 60 days move to a slower one, never while somebody is watching.", act: toggle("fast", d.keepFast !== false, "Keep the fast drive for new and 4K movies") })}</div>`) : ""}
    ${c ? h`<p class="still" data-k="moving">${c.paused ? "Paused" : "Moving"}: ${nm(c.title)}, from ${c.from} to ${c.to}${c.bytes ? `, ${Math.round((c.copied / c.bytes) * 100)}%` : ""}.</p>` : ""}
    ${m.recent && m.recent.length ? h`<section data-k="moved"><details><summary>Moved lately<span class="val">${m.recent.length}</span></summary><div class="rows">${m.recent.slice(0, 20).map((x, i) => row({ k: `${x.at}-${i}`, name: nm(x.title), note: `${x.result === "moved" ? `to ${x.to}` : x.result}, ${ago(x.at)}` }))}</div></details></section>` : ""}`;
};

const speedLine = (d) => {
  if (d.testing === "running") return "Measuring now, about 20 seconds";
  if (d.testing) return "Will be measured soon";
  const s = d.score;
  if (!s) return d.scoreError || "Not measured yet";
  const m = s.measured || {};
  return [m.readMBps || m.parallelMBps ? `reads ${Math.round(m.parallelMBps || m.readMBps)} MB/s` : "", m.writeMBps ? `writes ${Math.round(m.writeMBps)} MB/s` : "", s.streams1080 ? `enough for about ${s.streams1080} people at once` : s.streams ? `enough for about ${s.streams} people in 4K at once` : ""].filter(Boolean).join(", ") || s.word || "Measured";
};
const driveView = (d) => {
  const busy = !!(d.tune && (d.tune.running || d.tune.elsewhere));
  const down = bad(d);
  const canTune = d.tune && d.tune.supported && d.inUse;
  const last = d.tune && d.tune.last;
  return h`<div class="room" data-k="fact">${d.total ? h`<p class="fact">${bytes(d.free)} free</p>${gauge(d)}<p class="still">of ${bytes(d.total)}${d.aurora && d.aurora.bytes ? `. Aurora has ${bytes(d.aurora.bytes)}` : ""}</p>` : ""}</div>
    <p class="${down ? "alarm" : "lead"}" data-k="state">${state(d)}. ${down ? "New downloads go to the other drives. Everything goes on by itself when it answers again." : ""}</p>
    ${d.inUse ? h`<div class="rows" data-k="acts">
      ${row({ ic: "down", name: "New downloads may land here", act: toggle("takes", d.newDownloads, "New downloads may land here") })}
      ${row({ ic: "gauge", name: "Speed", note: `${d.score && d.score.word ? `${d.score.word[0].toUpperCase()}${d.score.word.slice(1)}: ` : ""}${speedLine(d)}.`, act: btn("test", "Measure", { cls: "small glass", off: down || !!d.testing || busy }) })}
      ${canTune ? row({ ic: "rules", name: "Tune this network drive", note: last ? last.message : "Bigger reads, and it gives up sooner when the drive does not answer.", act: btn("tune", "Tune", { cls: "small glass", off: down || busy || !!d.evacuating }) }) : ""}
      ${d.evacuating ? row({ ic: "again", name: "Its titles are moving away", note: `${d.evacuating.moved || 0} moved${d.evacuating.why ? `. Waiting: ${d.evacuating.why}` : ""}. Aurora lets go of the drive when none is left.`, act: btn("stay", "Stop moving", { cls: "small glass" }) })
        : row({ ic: "block", name: "Stop using this drive", note: d.holds && d.holds.includes("data") ? "Aurora's own data is on it." : "Nothing on it is deleted.", act: btn("leave", "Stop", { cls: "small quiet red", off: busy || !!(d.holds && d.holds.includes("data")) }) })}</div>`
      : h`<div class="ends start" data-k="acts">${btn("use", "Use this drive too", { cls: "white", off: d.readOnly || !d.answering })}</div>`}
    ${section("Where", h`<dl>${[["Address", d.mount], ["Kind", `${d.network ? "network drive" : "in or on this computer"}, ${d.fstype || "?"}`], ...(d.folders || []).filter((f) => f.kind === "movies" || f.kind === "shows").map((f) => [f.kind === "movies" ? "Movies" : "Shows", f.dir])].map(([k, v]) => h`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`)}`;
};

const act = async (s, path, body, said) => { const r = await post(`/api/admin/drives/${path}`, { id: s.data.id, ...body }); toast(typeof said === "function" ? said(r) : said); forget("freeup"); return s.load({ quiet: true }); };
const tuneSheet = (d, p, s) => sheet(() => {
  if (p.installed === false || p.outdated) return h`<h2>Once, on the server</h2><p>Aurora may not change how a drive is connected by itself. Run these on the server once; after that this button does it.</p><pre>${p.setup.commands.join("\n")}</pre>${buttons(btn("close", "Close", { cls: "glass" }), btn("copy", "Copy", { cls: "white" }))}`;
  if (p.problem || p.watching) return h`<h2>Not now</h2><p>${p.problem || "Somebody is watching from this drive. Try again when nobody is."}</p>${buttons(btn("close", "Done", { cls: "white" }))}`;
  if (p.already) return h`<h2>It is tuned already</h2>${p.canRevert ? h`<p>Before: ${p.originalOptions}</p>` : ""}${buttons(p.canRevert ? btn("revert", "Put it back as it was", { cls: "glass" }) : "", btn("close", "Done", { cls: "white" }))}`;
  return h`<h2>Tune ${nm(name(d))}?</h2><p>Bigger reads and writes, four connections, and a drive that stops answering no longer holds everything up. Nobody can watch from it for about three minutes. Aurora measures it before and after.</p>
    <details><summary>What exactly changes</summary><pre>${[...(p.remove || []).map((x) => `- ${x}`), ...(p.add || []).map((x) => `+ ${x}`)].join("\n")}</pre></details>${buttons(btn("close", "Cancel", { cls: "quiet" }), btn("go", "Tune it", { cls: "white" }))}`;
}, {
  copy: () => copy(`${p.setup.commands.join("\n")}\n`),
  go: async ({ sheet: x }) => { await post("/api/admin/drives/tune", { id: d.id }); x.close(); toast("Tuning. About three minutes"); s.load({ quiet: true }); },
  revert: async ({ sheet: x }) => { await post("/api/admin/drives/tune/revert", { id: d.id }); x.close(); toast("Putting it back. About three minutes"); s.load({ quiet: true }); },
});

export default {
  drives: {
    title: "Drives", up: "library", view: drivesView, every: 20, load: () => call("/api/admin/drives"),
    on: { fast: async (_, s) => { const on = s.data.keepFast === false; s.data.keepFast = on; s.draw(); try { await post("/api/admin/drives/keep-fast", { on }); } finally { s.load({ quiet: true }); } } },
  },
  drive: {
    title: (s) => (s.data ? name(s.data) : ""), up: "library/drives", view: driveView, every: 5,
    load: async (s) => {
      const d = (await call("/api/admin/drives")).drives.find((x) => x.id === s.args[0]);
      if (!d) throw new Fail("That drive is not connected any more.", 404);
      return d;
    },
    on: {
      takes: (_, s) => { const on = !s.data.newDownloads; s.data.newDownloads = on; s.draw(); return act(s, "new-downloads", { on }, on ? "New downloads may land here" : "New downloads go to the other drives"); },
      test: (_, s) => act(s, "test", {}, (r) => (r.waiting ? "It is measured as soon as the drive is quiet" : "Measuring. About 20 seconds")),
      use: async (_, s) => {
        const d = s.data;
        if (await ask({ title: `Use ${name(d)} too?`, text: "Aurora makes a folder of its own there for movies and shows. What is already on the drive is not touched.", yes: "Use it" })) return act(s, "use", {}, `Aurora uses ${name(d)} now`);
      },
      leave: async (_, s) => {
        const d = s.data;
        const force = bad(d) && d.titles;
        const how = force ? "force" : d.titles ? "move" : "remove";
        const text = force ? `It is not answering, so its ${titles(d)} cannot be moved. They leave the library. If the drive comes back you can add it again, with everything on it.`
          : d.titles ? `Its ${titles(d)} move to the other drives first, one at a time and never while somebody is watching. Then Aurora lets go of it.` : "Aurora keeps no titles there. Nothing on the drive is deleted.";
        if (await ask({ title: `Stop using ${name(d)}?`, text, yes: force ? "Stop using it anyway" : d.titles ? "Move them and stop" : "Stop using it", danger: !!force })) return act(s, "stop-using", { how }, (r) => (r.moving ? `Moving ${n(r.titles, "title")}` : `Aurora no longer uses ${name(d)}`));
      },
      stay: (_, s) => act(s, "stop-using", { how: "cancel" }, "It stays in use"),
      tune: async (_, s) => { const p = await post("/api/admin/drives/tune/preview", { id: s.data.id }); tuneSheet(s.data, p, s); },
    },
  },
};
