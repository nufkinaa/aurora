// Make room: one list of what can go, ticked by hand or up to a size.
import { h, nm, raw, call, post, forget, btn, section, toggle, row, ask, sheet, buttons, words, toast, empty, n, bytes } from "/admin/core.js";
import { FREEUP, roomLeft, canGo, size } from "/admin/library.js";
import { pick } from "/admin/downloads.js";

const GB = 1e9;
const GROUPS = [["safe", "Everybody finished it"], ["duplicates", "A second copy"], ["idle", "Not watched for long"], ["never", "Nobody ever watched it"]];
const total = (rows) => rows.reduce((a, r) => a + size(r), 0);
const why = (r) => String(r.why || "").replace(/ [·—] /g, ", ").replace(/, nobody's My List/g, "").replace(/^\w/, (c) => c.toUpperCase());

// The safest first, until there is enough.
const reach = (d, want) => {
  const out = new Set();
  let sum = 0;
  for (const r of canGo(d)) { if (sum >= want) break; out.add(r.key); sum += size(r); }
  return out;
};
const ticked = (s) => canGo(s.data).filter((r) => s.ui.on && s.ui.on.has(r.key));

const line = (r, s) => h`<label class="row" data-k="${r.key}"><input type="checkbox" class="tick" data-change="tick" value="${r.key}"${raw(s.ui.on && s.ui.on.has(r.key) ? " checked" : "")}>
  <span class="grow"><b>${nm(r.name)}</b><small>${nm(why(r))}</small></span><span class="val">${bytes(size(r))}</span></label>`;
const view = (d, s) => {
  const all = canGo(d);
  const on = ticked(s);
  const sum = total(all);
  const away = d.away || [];
  const rule = d.untouched.settings;
  return h`<div class="room" data-k="fact">${roomLeft(d)}</div>
    ${all.length ? h`
      <section data-k="how"><header><h2>Give me</h2></header>
        ${words("want", s.ui.want || "", [...[20, 50, 100, 250].filter((x) => x * GB < sum).map((x) => [x, `${x} GB`]), ["all", `All ${bytes(sum)}`]])}
        <p class="still">It ticks the safest first. Nothing goes before you say so.</p></section>
      ${GROUPS.map(([g, title]) => {
        const list = all.filter((r) => r.from === g);
        const show = (s.ui.open && s.ui.open[g]) || 10;
        return list.length ? section(title, h`<div class="rows">${list.slice(0, show).map((r) => line(r, s))}</div>${list.length > show ? btn("more", `Show all ${list.length}`, { id: g, cls: "more" }) : ""}`, h`<span class="val">${bytes(total(list))}</span>`) : "";
      })}` : empty("Everything here was watched lately, or is too new to let go.")}
    ${section("What is offered", h`<div class="rows">
      ${row({ ic: "clock", name: "When nobody watched it for", act: pick("days", rule.untouchedDays, [...new Set([30, 45, 60, 90, 180, 365, rule.untouchedDays])].sort((a, b) => a - b).map((x) => [x, n(x, "day")]), "When nobody watched it for") })}
      ${row({ ic: "add", name: "Files I added myself", act: toggle("uploads", rule.untouchedUploads, "Offer files I added myself") })}
      ${row({ ic: "wish", name: "What is on somebody's list", act: toggle("mylist", !rule.untouchedKeepMyList, "Offer what is on somebody's list") })}</div>
      ${away.length ? h`<details data-k="away"><summary>Kept for people who are away<span class="val">${away.length}</span></summary><div class="rows">${away.slice(0, 60).map((r) => row({ k: r.key, name: nm(r.name), note: nm(why(r)), value: bytes(size(r)), act: btn("away", "Delete", { id: r.key, cls: "small quiet red", name: r.name }) }))}</div></details>` : ""}
      ${d.removed.length ? h`<details data-k="gone"><summary>Deleted lately<span class="val">${d.removed.length}</span></summary><div class="rows">${d.removed.slice(0, 30).map((r, i) => row({ k: `${r.at}-${i}`, name: nm(r.name), value: bytes(r.sizeBytes || 0) }))}</div></details>` : ""}`)}
    ${on.length ? h`<div class="bar" data-k="bar"><span class="grow"><b>${bytes(total(on))}</b><small>${n(on.length, "title")}</small></span>${btn("none", "None", { cls: "quiet" })}${btn("delete", "Delete", { cls: "white" })}</div>` : ""}`;
};

// A part at a time: a big library has thousands of episodes nobody watched, and the server takes
// neither 2,000 of them in one request nor one longer than 100 kB. (Second copies go first: once
// the file they are a copy of is gone they are none, and stay.)
const PART = 250;
const send = async (s, { keys, ...body }) => {
  const all = [...keys].sort((a, b) => b.startsWith("c:") - a.startsWith("c:"));
  const r = { freedBytes: 0, skipped: [] };
  while (all.length) {
    const done = await post("/api/admin/library/freeup/delete", { days: 60, keys: all.splice(0, PART), ...body });
    r.freedBytes += done.freedBytes;
    r.skipped.push(...done.skipped);
  }
  forget("titles"); forget("freeup");
  s.ui.on = new Set(); s.ui.want = "";
  const freed = `${bytes(r.freedBytes)} is free again`;
  if (r.skipped.length) sheet(() => h`<h2>${freed}</h2><p>${n(r.skipped.length, "title")} stayed:</p><dl>${r.skipped.slice(0, 20).map((x) => h`<div><dt>${nm(x.name || "A title")}</dt><dd>${x.why}</dd></div>`)}</dl>${buttons(btn("close", "Done", { cls: "white" }))}`);
  else toast(freed);
  return s.load({ quiet: true });
};
const save = async (s, patch) => { Object.assign(s.data.untouched.settings, patch); s.draw(); await post("/api/admin/library/freeup/settings", patch); forget("freeup"); return s.load({ quiet: true }); };
export default {
  room: {
    title: "Make room", up: "library", view, rows: 8, news: ["library_updated"],
    load: () => call(FREEUP),
    on: {
      want: (id, s) => { s.ui.want = id === "all" ? id : +id; s.ui.on = reach(s.data, id === "all" ? Infinity : id * GB); s.draw(); },
      none: (_, s) => { s.ui.want = ""; s.ui.on = new Set(); s.draw(); },
      tick: (on, s, el) => { s.ui.on = s.ui.on || new Set(); s.ui.want = ""; s.ui.on[on ? "add" : "delete"](el.value); s.draw(); },
      more: (id, s) => { s.ui.open = { ...s.ui.open, [id]: 1e4 }; s.draw(); },
      delete: async (_, s) => {
        const on = ticked(s);
        if (await ask({ title: `Delete ${n(on.length, "title")}?`, text: `${bytes(total(on))} comes back. The files are gone for good.`, yes: "Delete", danger: true })) return send(s, { keys: on.map((r) => r.key) });
      },
      away: async (id, s, el) => {
        if (await ask({ title: `Delete ${el.dataset.name}?`, text: "It is kept for somebody who has not been here lately and may come back to it.", yes: "Delete anyway", danger: true })) return send(s, { keys: [id], confirmAway: true });
      },
      days: (v, s) => save(s, { untouchedDays: +v }),
      uploads: (_, s) => save(s, { untouchedUploads: !s.data.untouched.settings.untouchedUploads }),
      mylist: (_, s) => save(s, { untouchedKeepMyList: !s.data.untouched.settings.untouchedKeepMyList }),
    },
  },
};
