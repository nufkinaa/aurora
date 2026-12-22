// Downloads: what is on its way, what waits, what came; and the rules they follow.
import { h, nm, raw, call, post, row, btn, words, section, toggle, track, icon, ask, toast, later, n, bytes, dur, when, ms } from "/admin/core.js";
import { answers, downloadRow, open } from "/admin/waits.js";

const OVER = new Set(["done", "error", "failed", "declined", "canceled", "cancelled", "removed"]);
export const underway = (j) => j.status !== "pending" && !OVER.has(j.status);
const failedOne = (j) => j.status === "error" || j.status === "failed";
const label = (j) => j.label || j.title || "A download";
export const speed = (b) => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB/s`;
const who = (j) => (j.autoFor === "next" ? h`The next episode for ${nm(j.by || "somebody")}` : j.autoFor ? h`A new episode for ${nm(j.by || "somebody")}` : j.by ? h`For ${nm(j.by)}` : "");

const state = (j) => {
  const st = j.health && j.health.state;
  if (j.replaceWait) return "Ready. Waits until nobody watches the old copy";
  if (j.heldBack) return `Lets ${j.heldBack.for || "a film somebody is watching"} go first`;
  if (st === "stalled" || st === "dead") return j.note || "Nobody is sharing this copy. Looking for another";
  if (j.status === "approved") return j.retryAt ? `No copy found yet. Tries again ${when(j.retryAt)}` : j.accountLimit ? "Waits for this person's other downloads" : "In line";
  if (j.phase === "copying") return "Putting it in the library";
  if (j.note) return j.note;
  if (st === "slow") return "Slow";
  return j.downloadSpeed ? speed(j.downloadSpeed) : "Starting";
};
export const jobRow = (j) => {
  const stuck = j.health && /stalled|dead/.test(j.health.state);
  const eta = j.etaSec != null ? j.etaSec : j.downloadSpeed > 2e5 ? ((j.sizeBytes || 0) * (1 - j.progress)) / j.downloadSpeed : null;
  const part = j.phase === "copying" && j.copyProgress != null ? j.copyProgress : j.progress;
  return h`<div class="row now" data-k="${j.id}"><span class="grow"><b>${nm(label(j))}</b><small>${who(j)}${who(j) ? ". " : ""}${state(j)}</small></span>
    <span class="val">${j.status === "downloading" ? (eta != null && !stuck && j.phase !== "copying" ? `${dur(Math.max(60, eta))} left` : `${Math.round((part || 0) * 100)}%`) : ""}</span>
    <button type="button" class="x" data-do="stop" data-id="${j.id}" aria-label="Stop ${label(j)}">${icon("close")}</button>
    ${j.status === "downloading" ? track(part, stuck) : ""}</div>`;
};
const END = { declined: "turned down", canceled: "stopped", cancelled: "stopped", removed: "removed" };
const overRow = (j) => {
  const note = h`${j.by ? h`${nm(j.by)}, ` : ""}${when(j.doneAt || j.resolvedAt || j.at)}${j.sizeBytes ? `, ${bytes(j.sizeBytes)}` : ""}${failedOne(j) && j.error ? h`. ${j.error}` : ""}`;
  const here = j.status === "done";
  return row({
    k: j.id, to: here && j.libraryId ? `library/title/${j.libraryId}` : null, name: nm(label(j)), note, value: END[j.status],
    act: here ? "" : h`${btn("clear", "Clear", { id: j.id, cls: "small quiet" })}${failedOne(j) ? btn("again", "Try again", { id: j.id, cls: "small glass" }) : ""}`,
  });
};
const newest = (a, b) => ms(b.doneAt || b.resolvedAt || b.at) - ms(a.doneAt || a.resolvedAt || a.at);

const gone = new Set(); // cleared rows, until the server has forgotten them too
const view = (d, s) => {
  const jobs = d.jobs.filter((j) => !gone.has(j.id));
  const asks = open(jobs.filter((j) => j.status === "pending"));
  const now = jobs.filter(underway).sort((a, b) => (b.status === "downloading") - (a.status === "downloading") || (b.progress || 0) - (a.progress || 0));
  const over = jobs.filter((j) => OVER.has(j.status)).sort(newest);
  const failed = over.filter(failedOne);
  const which = s.ui.which || (failed.length ? "failed" : "done");
  const q = (s.ui.q || "").toLowerCase();
  const rest = over.filter((j) => (which === "failed" ? failedOne(j) : which === "done" ? j.status === "done" : !failedOne(j) && j.status !== "done"))
    .filter((j) => !q || `${label(j)} ${j.by || ""}`.toLowerCase().includes(q));
  const show = s.ui.show || 30;
  return h`
    ${asks.length ? section("Waiting for you", h`<div class="rows">${asks.map(downloadRow)}</div>`) : ""}
    ${section("On the way", now.length ? h`<div class="rows">${now.map(jobRow)}</div>` : h`<p class="still">Nothing is downloading.</p>`)}
    <section data-k="over"><header><h2>Before</h2></header>
      ${words("which", which, [["done", "Came"], ...(failed.length ? [["failed", `Failed ${failed.length}`]] : []), ["other", "Stopped"]])}
      ${over.length > 12 ? h`<label class="seek" data-k="seek"><span class="sr">Find a title or a person</span>${icon("find")}<input type="search" placeholder="A title or a person" data-input="q" autocomplete="off"></label>` : ""}
      ${rest.length ? h`<div class="rows">${rest.slice(0, show).map(overRow)}</div>${rest.length > show ? btn("more", `Show more of ${rest.length}`, { cls: "more" }) : ""}` : h`<p class="still">Nothing here.</p>`}
      ${which === "failed" && failed.length > 1 ? btn("clearall", "Clear all failed", { cls: "more" }) : ""}
    </section>`;
};
const clear = (ids, s, said) => {
  for (const id of ids) gone.add(id);
  s.draw();
  later(said, (keepalive) => Promise.all(ids.map((id) => call(`/api/admin/downloads/${id}`, { method: "DELETE", keepalive }).catch(() => {}))), () => { for (const id of ids) gone.delete(id); if (s.live) s.draw(); });
};
const job = (s, id) => s.data.jobs.find((j) => j.id === id);

// The socket sends every change of a download whole: its row moves without asking the server again.
export const hearJobs = (m, s) => {
  if (!/^download_/.test(m.type) || !m.job) return;
  const i = s.data.jobs.findIndex((j) => j.id === m.job.id);
  if (i < 0) s.data.jobs.unshift(m.job); else s.data.jobs[i] = m.job;
  s.draw();
};
export const stop = async (id, s) => {
  const j = job(s, id);
  if (!await ask({ title: `Stop ${label(j)}?`, text: j.progress > 0.02 ? "What came so far is thrown away." : "", yes: "Stop it", danger: true })) return;
  await post(`/api/admin/downloads/${id}/cancel`);
  toast(`${label(j)} is stopped`);
  return s.load({ quiet: true });
};

// ---------- the rules ----------
// The server keeps a speed as 0 (no limit), 500K or 5M.
const inMb = (v) => {
  const m = /^(\d+(?:\.\d+)?)([KM]?)$/i.exec(String(v || "0"));
  return m ? +(m[1] * (/k/i.test(m[2]) ? 1 / 1024 : m[2] ? 1 : 1 / 1048576)).toFixed(2) : 0;
};
const asLimit = (v) => (+v ? (Number.isInteger(+v) ? `${v}M` : `${Math.round(v * 1024)}K`) : "0");
const SPEEDS = [0, 1, 2, 5, 10, 20, 50];
const range = (...a) => [...new Set(a)].sort((x, y) => x - y);
export const pick = (change, value, options, name) => h`<select class="pick" data-change="${change}" aria-label="${name}">${options.map(([v, l]) => h`<option value="${v}"${raw(String(v) === String(value) ? " selected" : "")}>${l}</option>`)}</select>`;
const speedPick = (change, v, name) => pick(change, inMb(v), range(...SPEEDS, inMb(v)).map((x) => [x, x ? `${x < 1 ? `${Math.round(x * 1024 / 50) * 50} KB/s` : `${x} MB/s`} at most` : "As fast as it can"]), name);

const rulesView = ({ limits: L, night }) => {
  const o = night.settings;
  return h`
    ${L.available ? section("Downloads", h`<div class="rows">
      ${L.slots ? row({ ic: "down", name: "At the same time", note: L.slots.holding ? "Fewer right now, because people are watching." : "", act: pick("maxActive", L.slots.maxActive, Array.from({ length: L.slots.max - L.slots.min + 1 }, (_, i) => [L.slots.min + i, `${L.slots.min + i}`]), "Downloads at the same time") }) : ""}
      ${row({ ic: "down", name: "Coming in", act: speedPick("download", L.saved.download, "Speed coming in") })}
      ${row({ ic: "up", name: "Going out", note: "What Aurora shares back while it downloads.", act: speedPick("upload", L.saved.upload, "Speed going out") })}</div>`)
      : h`<p class="lead">Downloads are switched off on this server.</p>`}
    ${section("At night", h`<div class="rows">
      ${row({ ic: "moon", name: "Get tomorrow's films ready", note: "While everybody sleeps, Aurora prepares what people will likely watch next, so it starts at once.", act: toggle("night", o.on, "Get tomorrow's films ready") })}
      ${o.on ? h`${row({ ic: "clock", name: "Between", act: h`<span class="times"><input type="time" value="${o.from}" data-change="from" aria-label="From"><span>and</span><input type="time" value="${o.to}" data-change="to" aria-label="To"></span>` })}
      ${row({ ic: "drive", name: "Room it may use", note: night.budget ? `${bytes(night.budget.usedBytes)} used now.` : "", act: pick("budgetPct", o.budgetPct, range(5, 10, 20, 30, o.budgetPct).map((x) => [x, `${x}% of what is free`]), "Room it may use") })}` : ""}
      ${row({ ic: "film", name: "Download the next episodes", note: "For shows people are in the middle of.", act: pick("aheadEpisodes", o.aheadEpisodes, [[0, "Off"], [1, "The next one"], [2, "The next two"]], "Download the next episodes") })}</div>
      ${o.on ? h`<p class="still">${night.making ? h`Now: ${nm(night.making.label)}, ${Math.round((night.making.progress || 0) * 100)}%${night.making.paused ? ", paused while somebody watches" : ""}.` : night.prepared.length ? `${n(night.prepared.length, "film or episode", "films and episodes")} ready.` : ""} ${night.nextRunAt ? `Next time: ${when(night.nextRunAt)}.` : ""}</p>${btn("run", "Do it now", { cls: "more" })}` : ""}`)}`;
};
const saveLimits = async (s, patch) => {
  const { download, upload } = s.data.limits.saved;
  await post("/api/admin/aria2-limits", { download, upload, ...patch });
  toast("Saved");
  return s.load({ quiet: true });
};
const saveNight = async (s, patch) => {
  Object.assign(s.data.night.settings, patch);
  s.draw();
  const { on, from, to, budgetPct, aheadEpisodes } = s.data.night.settings;
  try { await post("/api/admin/overnight/settings", { on, from, to, budgetPct, aheadEpisodes }); toast("Saved"); } finally { s.load({ quiet: true }); }
};

export default {
  downloads: {
    title: "Downloads", up: "library", view, every: 20, heard: hearJobs,
    load: async () => ({ jobs: await call("/api/downloads") }),
    on: {
      ...answers, stop,
      which: (id, s) => { s.ui.which = id; s.ui.show = 30; s.draw(); },
      q: (v, s) => { s.ui.q = v; s.draw(); },
      more: (_, s) => { s.ui.show = (s.ui.show || 30) + 60; s.draw(); },
      again: async (id, s) => { await post(`/api/admin/downloads/${id}/approve`); toast(`${label(job(s, id))} is in line again`); return s.load({ quiet: true }); },
      clear: (id, s) => clear([id], s, `${label(job(s, id))} is cleared`),
      clearall: (_, s) => { const ids = s.data.jobs.filter(failedOne).map((j) => j.id); clear(ids, s, `${n(ids.length, "failed download")} cleared`); },
    },
  },
  rules: {
    title: "Download rules", up: "library", view: rulesView,
    load: async () => { const [limits, night] = await Promise.all([call("/api/admin/aria2-limits"), call("/api/admin/overnight")]); return { limits, night }; },
    on: {
      maxActive: (v, s) => saveLimits(s, { maxActive: +v }), download: (v, s) => saveLimits(s, { download: asLimit(v) }), upload: (v, s) => saveLimits(s, { upload: asLimit(v) }),
      night: (_, s) => saveNight(s, { on: !s.data.night.settings.on }), from: (v, s) => v && saveNight(s, { from: v }), to: (v, s) => v && saveNight(s, { to: v }),
      budgetPct: (v, s) => saveNight(s, { budgetPct: +v }), aheadEpisodes: (v, s) => saveNight(s, { aheadEpisodes: +v }),
      run: async (_, s) => { const r = await post("/api/admin/overnight/run"); toast(r.waiting || "Started"); setTimeout(() => s.live && s.load({ quiet: true }), 1500); },
    },
  },
};
