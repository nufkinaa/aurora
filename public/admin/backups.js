// Backups: are there copies, do they work, and putting one back.
import { h, call, post, row, btn, section, toggle, ask, sheet, buttons, toast, Fail, n, bytes, ago, when } from "/admin/core.js";
import { run } from "/admin/actions.js";

const DRIVES = "/api/admin/backups/drives";
const nap = (t) => new Promise((r) => setTimeout(r, t));
// Every copy there is: the daily ones, and those on the other drives.
const copies = (d) => [
  ...d.main.snapshots.map((b) => ({ place: "main", where: "", name: b.name, at: b.createdAt, size: b.size, bad: b.verified === false })),
  ...d.drives.drives.filter((x) => !x.covered).flatMap((x) => (x.copies || []).map((c) => ({ place: x.id, where: x.name, name: c.name, at: c.createdAt, size: c.size, bad: c.ok === false }))),
].sort((a, b) => b.at - a.at);
const LAST = { done: "The household is back to that copy", expired: "It was not put back", failed: "It could not be put back", applying: "It is being put back" };

const view = ({ main: m, drives: c }, s) => {
  const all = copies({ main: m, drives: c });
  const newest = all[0];
  const old = newest && Date.now() - newest.at > 2 * 86400e3;
  const show = s.ui.show || 8;
  const { drill } = m;
  const lr = c.lastRestore;
  const others = c.drives.filter((x) => !x.covered);
  return h`<div class="room" data-k="fact"><p class="fact">${m.running ? "Copying now" : newest ? `Last copy ${ago(newest.at)}` : "No copy yet"}</p>
      <p class="still">People, what they watched, lists and settings. The movies themselves are not in it.${m.dir ? h` The copies are in ${m.dir}.` : ""}</p>
      ${old ? h`<p class="alarm">It should be younger than two days.</p>` : ""}
      <div class="ends start">${btn("make", "Make a copy now", { cls: "white", off: m.running })}</div></div>
    ${lr && Date.now() - (lr.at || lr.endedAt || 0) < 7 * 86400e3 ? h`<p class="${lr.status === "done" || lr.status === "applying" ? "lead" : "alarm"}" data-k="lr">${LAST[lr.status] || ""}${lr.createdAt ? `, made ${when(lr.createdAt)}` : ""}.${lr.error ? ` ${lr.error}` : ""}</p>` : ""}
    ${section("Is it safe?", h`<div class="rows">
      ${row({ ic: "pulse", name: drill ? (drill.ok ? "A copy was tried and works" : "The last try did not work") : "No copy was tried yet", note: drill ? `${ago(drill.at)}${drill.ok && drill.profiles != null ? `. ${n(drill.profiles, "profile")} and ${n(drill.historyRows || 0, "watched title")} came back` : drill.error ? `. ${drill.error}` : ""}` : "It puts a copy back in an empty folder, looks, and throws it away.", act: btn("run", "Try one", { id: "backup-drill", cls: "small glass" }) })}
      ${row({ ic: "drive", name: "Copies on the other drives too", note: c.enabled ? `Every day at ${c.time}${c.nextAt ? `, next ${when(c.nextAt)}` : ""}` : m.sameDiskAsData && !m.offDisk ? "Now all copies are on one disk. If it breaks, they are gone with it." : "Keeps them when one disk breaks.", act: toggle("spread", c.enabled, "Copies on the other drives too") })}
      ${c.enabled ? h`${row({ ic: "clock", name: "At what time", act: h`<span class="times"><input type="time" value="${c.time}" data-change="time" aria-label="At"></span>` })}${others.map((x) => row({ k: x.id, ic: "drive", name: x.name, note: x.error || x.why || (x.lastOkAt ? `Last copy ${ago(x.lastOkAt)}` : "No copy yet"), value: x.lastSize ? bytes(x.lastSize) : "" }))}` : ""}</div>`)}
    ${section("Put one back", all.length ? h`<div class="rows">${all.slice(0, show).map((x) => row({ k: `${x.place}/${x.name}`, name: when(x.at).replace("today", "Today"), note: [x.where && `On ${x.where}`, bytes(x.size), x.bad && "damaged"].filter(Boolean).join(", "), act: btn("look", "Look", { id: x.name, place: x.place, cls: "small word", off: x.bad }) }))}</div>${all.length > show ? btn("more", `Show all ${all.length}`, { cls: "more" }) : ""}` : h`<p class="still">The first copy is made tonight.</p>`)}`;
};

// What a copy holds, and the way back to it.
const lookSheet = async (place, name, s) => {
  const r = await post(`${DRIVES}/summary`, { location: place, name });
  const word = s.data.drives.confirmWord;
  const ready = !!s.data.drives.supervised;
  if (!r.ok) throw new Fail(r.error || "That copy could not be read.", 0);
  const c = r.summary || {};
  const yes = await sheet(() => h`<h2>The copy of ${when(r.createdAt || c.createdAt)}</h2>
    <dl>${[["People", c.profiles], ["Watched", c.historyRows != null ? n(c.historyRows, "title") : null], ["Newest change", c.newestChangeAt ? when(c.newestChangeAt) : null], ["Size", r.size ? bytes(r.size) : null]].filter(([, v]) => v != null).map(([k, v]) => h`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
    <p>${ready ? "Putting it back restarts Aurora, and people, progress and lists go back to that day. What is there now is kept aside first. Movies stay as they are." : "It cannot be put back from here: nothing on that computer would start Aurora again."}</p>
    ${buttons(place === "main" ? btn("save", "Save a copy", { cls: "quiet" }) : "", btn("close", "Close", { cls: "glass" }), ready ? btn("back", "Put it back", { cls: "red" }) : "")}`, { back: ({ sheet: x }) => x.close(true), save: () => save(name) }).done;
  if (!yes || !await ask({ title: "Put this copy back?", text: "Anyone watching stops for a minute. What people watched since that day is gone from their lists.", yes: "Put it back", danger: true, word })) return;
  const res = await post(`${DRIVES}/restore`, { location: place, name, confirm: word });
  await follow(res.requestedAt, s);
};
const save = async (name) => {
  const res = await call(`/api/admin/backups/${encodeURIComponent(name)}/download`, { raw: true });
  if (!res.ok) throw new Fail("That copy could not be fetched.", res.status);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await res.blob());
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};
const follow = async (asked, s) => {
  let text = "Aurora restarts and puts the copy back. This takes about a minute.";
  let end = false;
  const box = sheet(() => h`<h2>${end ? "Done" : "Putting it back"}</h2><p>${text}</p>${end ? buttons(btn("close", "Close", { cls: "white" })) : ""}`);
  for (const from = Date.now(); Date.now() - from < 240000 && !end;) {
    await nap(2500);
    try {
      const { lastRestore: lr } = await call(DRIVES);
      if (lr && lr.requestedAt === asked && lr.status !== "applying") { end = true; text = lr.status === "done" ? "The household is back to that copy." : `It was not put back. ${lr.error || ""}`; }
    } catch (e) { if (e.status === 403) throw e; }
  }
  if (!end) { end = true; text = "No answer yet. Look here again in a minute."; }
  if (box.el.isConnected) box.paint();
  await box.done;
  return s.load({ quiet: true });
};

export default {
  backups: {
    title: "Backups", up: "server", view, every: 30,
    load: async () => { const [main, drives] = await Promise.all([call("/api/admin/backups"), call(DRIVES)]); return { main, drives }; },
    on: {
      make: async (_, s) => { await post("/api/admin/backups"); if (s.data.drives.enabled) await post(`${DRIVES}/run`); toast("The copy is made"); return s.load({ quiet: true }); },
      run: (id, s) => run(id, s),
      spread: async (_, s) => { const c = s.data.drives; c.enabled = !c.enabled; s.draw(); try { await post(`${DRIVES}/settings`, { enabled: c.enabled, time: c.time }); } finally { s.load({ quiet: true }); } },
      time: async (v, s) => { if (!v) return; await post(`${DRIVES}/settings`, { enabled: true, time: v }); toast("Saved"); return s.load({ quiet: true }); },
      more: (_, s) => { s.ui.show = 200; s.draw(); },
      look: (name, s, el) => lookSheet(el.dataset.place, name, s),
    },
  },
};
