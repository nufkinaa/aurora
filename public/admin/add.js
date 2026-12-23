// Add a film or an episode: from this device, or from a link the server fetches.
// A file goes up in pieces, and the server's count of what it has is the
// truth, so a lost line or a reload (choose the same file again) carries on.
import { h, nm, raw, call, post, row, btn, words, section, toggle, track, icon, ask, toast, bytes, dur, ago, Fail } from "/admin/core.js";
import { pick } from "/admin/downloads.js";

const VIDEO = /\.(mp4|mkv|webm|avi|mov|m4v)$/i;
const SUB = /\.(srt|vtt)$/i;
const hand = new Map(); // upload id → { files, stop, speed, note, error, done }: what this page is sending
const line = [];
let sending = null;
let screen = null;
const repaint = () => { if (screen && screen.live && screen.data) screen.draw(); };

// ---------- what is it called? ----------
// "My.Film.2021.1080p.mkv" → My Film, 2021. "Show.S01E02.mkv" → an episode of Show.
const tidy = (s) => s.replace(/[._]+/g, " ").replace(/[\s([-]+$/g, "").replace(/\s+/g, " ").trim();
export const guess = (name) => {
  const b = String(name).replace(/\.[^.]+$/, "");
  const ep = /^(.*?)[\s._-]*S(\d{1,2})[\s._-]*E(\d{1,3})/i.exec(b) || /^(.*?)[\s._-]+(\d{1,2})x(\d{1,3})\b/i.exec(b);
  const head = ep && ep[1] ? ep[1] : b;
  const y = /^(.*?)[\s._([-]+((?:19|20)\d{2})(?=[\s._)\]-]|$)/.exec(head);
  return {
    title: y && y[1] ? tidy(y[1]) : tidy(head.split(/[\s._-](?:2160p|1080p|720p|480p|4k|uhd|x264|x265|h\.?264|h\.?265|hevc|web(?:-?dl|rip)?|blu-?ray|bdrip|hdtv|dvdrip)\b/i)[0]),
    year: y && y[1] ? y[2] : "", show: !!(ep && ep[1]), season: ep ? String(+ep[2]) : "1", episode: ep ? String(+ep[3]) : "1", root: "0", lookup: true,
  };
};
const take = (files, s) => {
  const all = [...files];
  const videos = all.filter((f) => VIDEO.test(f.name));
  const stem = (x) => x.replace(/\.[^.]+$/, "").toLowerCase();
  const items = videos.map((video) => ({ ...guess(video.name), video, subs: [] }));
  for (const f of all.filter((x) => SUB.test(x.name))) {
    const it = items.find((i) => stem(f.name).startsWith(stem(i.video.name))) || (items.length === 1 ? items[0] : null);
    if (it) it.subs.push(f);
  }
  if (!items.length) return toast(all.some((f) => SUB.test(f.name)) ? "Choose the movie together with its subtitles" : "That is not a video file");
  s.ui.items = [...(s.ui.items || []), ...items];
  s.draw();
};

// ---------- sending ----------
const next = async () => {
  if (sending || !line.length) return;
  sending = line.shift();
  const it = hand.get(sending);
  try { await send(sending, it); } catch (e) { it.error = e.message; }
  sending = null;
  repaint();
  next();
};
const nap = (t) => new Promise((r) => setTimeout(r, t));
const merge = (job) => {
  if (!screen || !screen.data || !job) return;
  const { jobs } = screen.data;
  const i = jobs.findIndex((j) => j.id === job.id);
  if (i < 0) jobs.unshift(job);
  else if (jobs[i].updatedAt > job.updatedAt) return; // the live message can overtake the answer to a press
  else jobs[i] = job;
  repaint();
};
const send = async (id, it) => {
  it.error = it.note = null;
  it.stop = new AbortController();
  let { job } = await call(`/api/admin/uploads/${id}`);
  let piece = 8 << 20;
  let fails = 0;
  for (let i = 0; i < job.parts.length; i++) {
    const file = it.files[i];
    let at = job.parts[i].received;
    while (at < file.size) {
      if (it.stop.signal.aborted) return;
      const end = Math.min(file.size, at + piece);
      const t0 = performance.now();
      let r = null;
      let d = {};
      try {
        r = await call(`/api/admin/uploads/${id}/chunk?part=${i}&offset=${at}`, { method: "PUT", blob: file.slice(at, end), signal: it.stop.signal, raw: true });
        d = await r.json().catch(() => ({}));
      } catch { if (it.stop.signal.aborted) return; }
      if (r && r.ok) {
        const secs = Math.max(0.05, (performance.now() - t0) / 1000);
        const now = (end - at) / secs;
        it.speed = it.speed ? it.speed * 0.6 + now * 0.4 : now;
        it.note = null;
        // pieces of a few seconds up to half a minute: well inside the server's two minutes a request
        if (secs < 4 && piece < 32 << 20) piece *= 2;
        else if (secs > 30 && piece > 1 << 20) piece >>= 1;
        at = d.offset;
        fails = 0;
        merge(d.job);
      } else if (r && r.status === 413 && piece > 512 << 10) piece = Math.max(512 << 10, piece >> 2); // a proxy that takes smaller ones
      else if (r && (r.status === 409 || r.status === 400) && Number.isFinite(d.offset)) {
        if (d.offset === at) { piece = 1 << 20; await nap(4000); } // (it still holds the piece a dropped line cut off, until its time is up)
        at = d.offset;
      } else if (r && ((r.status < 500 && r.status !== 408) || r.status === 507)) { merge(d.job); throw new Fail(d.error || "The server refused the file.", r.status); }
      else {
        if (++fails > 30) throw new Fail("The connection keeps dropping. Press Go on to try again.", 0);
        it.note = "The connection dropped. Trying again…";
        repaint();
        await nap(Math.min(30000, 1000 * 2 ** Math.min(fails, 5)));
        try { ({ job } = await call(`/api/admin/uploads/${id}`)); at = job.parts[i].received; it.note = null; if (piece > 2 << 20) piece >>= 1; } catch {}
      }
    }
  }
  it.done = true;
};
addEventListener("beforeunload", (e) => { if (sending) e.preventDefault(); });

// ---------- the screen ----------
const field = (i, k, label, value, more = "") => h`<label class="field"><span>${label}</span><input data-input="field" data-i="${i}" data-field="${k}" value="${value}" autocomplete="off" ${raw(more)}></label>`;
const itemView = (it, i, roots) => {
  const folders = it.show ? roots.shows : roots.movies;
  return h`<div class="item" data-k="i${i}">
    ${it.video ? h`<p class="lead">${nm(it.video.name)}, ${bytes(it.video.size)}${it.subs.length ? `, with ${it.subs.length === 1 ? "its subtitles" : `${it.subs.length} subtitle files`}` : ""} ${btn("drop", "Leave out", { id: i, cls: "link" })}</p>` : ""}
    ${words(`kind${i}`, it.show ? "show" : "film", [["film", "A movie"], ["show", "An episode"]])}
    <div class="fields">${field(i, "title", it.show ? "Show" : "Title", it.title, 'maxlength="120"')}${field(i, "year", "Year", it.year, 'inputmode="numeric" maxlength="4"')}
    ${it.show ? h`${field(i, "season", "Season", it.season, 'inputmode="numeric" maxlength="2"')}${field(i, "episode", "Episode", it.episode, 'inputmode="numeric" maxlength="3"')}` : ""}</div>
    ${folders.length > 1 ? row({ ic: "drive", name: "Where", act: pick(`root${i}`, it.root, folders.map((f, x) => [x, f]), "Where") }) : ""}
    ${row({ ic: "find", name: "Find its poster and details", note: "Turn it off for a home video.", act: toggle("lookup", it.lookup, "Find its poster and details", i), cls: "last" })}</div>`;
};
const OVER = ["done", "error", "canceled"];
const jobView = (j) => {
  const it = hand.get(j.id);
  const part = j.size ? j.received / j.size : 0;
  const moving = j.status === "uploading" || j.status === "downloading";
  const rate = (it && !it.done && it.speed) || j.speed;
  const left = moving && rate > 0 && j.size ? (j.size - j.received) / rate : null;
  const lost = j.kind === "file" && ["waiting", "uploading"].includes(j.status) && sending !== j.id && !line.includes(j.id);
  const says = j.error || (it && (it.error || it.note)) || (lost ? "Waits for its file. Press Go on and choose the same file again"
    : { waiting: "Starting", queued: "In line", placing: "Putting it in the library", done: `In the library, ${ago(j.finishedAt)}`, canceled: "Stopped" }[j.status] || (j.size ? `${bytes(j.received)} of ${bytes(j.size)}` : "Looking at the link"));
  return h`<div class="row now" data-k="${j.id}"><span class="grow"><b>${nm(j.title)}${j.type === "show" ? h` <span class="dim">S${j.season} E${j.episode}</span>` : ""}</b><small>${says}</small></span>
    <span class="val">${left != null && !lost ? `${dur(Math.max(60, left))} left` : ""}</span>
    ${lost ? btn("goon", "Go on", { id: j.id, cls: "small glass" }) : ""}${j.status === "error" || j.status === "canceled" ? btn("retry", "Try again", { id: j.id, cls: "small glass" }) : ""}
    <button type="button" class="x" data-do="${OVER.includes(j.status) ? "dismiss" : "cancel"}" data-id="${j.id}" aria-label="${OVER.includes(j.status) ? "Take it off the list" : "Stop"}">${icon("close")}</button>
    ${OVER.includes(j.status) ? "" : track(j.status === "placing" ? 1 : part, lost)}</div>`;
};
const view = (d, s) => {
  const from = s.ui.from || "device";
  const items = s.ui.items || [];
  return h`${words("from", from, [["device", "From this device"], ["link", "From a link"]])}
    ${from === "link" ? h`<label class="field" data-k="url"><span>A Google Drive, Dropbox or web link</span><input data-input="url" type="url" inputmode="url" autocomplete="off" placeholder="https://"></label>`
      : h`<label class="drop ${items.length ? "small" : ""}" data-k="drop"><input type="file" class="sr" multiple accept="video/*,.mkv,.srt,.vtt" data-change="files"><span class="btn ${items.length ? "glass" : "white"}">${items.length ? "Choose more" : "Choose a file"}</span>${items.length ? "" : h`<small>Subtitles (.srt) can come along.</small>`}</label>`}
    ${items.map((it, i) => itemView(it, i, d.roots))}
    ${items.length ? h`<div class="ends start" data-k="go">${btn("go", from === "link" ? "Fetch it" : items.length > 1 ? `Add ${items.length} files` : "Add it", { cls: "white" })}</div>` : ""}
    ${d.jobs.length ? section("Added", h`<div class="rows">${d.jobs.slice(0, 30).map(jobView)}</div>${sending ? h`<p class="still">Keep this page open until it is done.</p>` : ""}`) : ""}
    <input type="file" class="sr" id="same" multiple data-change="same" data-k="same" tabindex="-1" aria-hidden="true">`;
};
const place = (it) => ({ title: it.title.trim(), year: it.year.trim(), root: it.root, lookup: it.lookup, episode: it.show ? { season: it.season, episode: it.episode } : null });
let same = null; // the upload whose file is being chosen again
const chooseAgain = (id, s) => { same = id; s.el.querySelector("#same").click(); };

const on = {
  from: (id, s) => { s.ui.from = id; s.ui.items = id === "link" ? [{ ...guess(""), video: null, subs: [] }] : []; s.draw(); },
  files: (_, s, el) => { take(el.files, s); el.value = ""; },
  url: (v, s) => { s.ui.url = v.trim(); },
  field: (v, s, el) => { s.ui.items[el.dataset.i][el.dataset.field] = v; },
  lookup: (i, s) => { s.ui.items[i].lookup = !s.ui.items[i].lookup; s.draw(); },
  drop: (i, s) => { s.ui.items.splice(+i, 1); s.draw(); },
  go: async (_, s) => {
    const link = s.ui.from === "link";
    if (link && !/^https?:\/\//.test(s.ui.url || "")) return toast("Paste the link first");
    for (const it of s.ui.items) {
      if (!it.title.trim()) return toast("Give it a title");
      if (it.year.trim() && !/^(18|19|20|21)\d{2}$/.test(it.year.trim())) return toast("A year has four digits, like 2024");
    }
    while (s.ui.items.length) {
      const it = s.ui.items[0];
      if (link) merge((await post("/api/admin/uploads/link", { ...place(it), url: s.ui.url })).job);
      else {
        const files = [it.video, ...it.subs];
        const { job } = await post("/api/admin/uploads", { ...place(it), files: files.map((f) => ({ name: f.name, size: f.size })) });
        hand.set(job.id, { files });
        line.push(job.id);
        merge(job);
      }
      s.ui.items.shift();
    }
    if (link) { s.ui.from = "device"; s.ui.url = ""; toast("Aurora fetches it by itself. You can close this page"); }
    s.draw();
    next();
  },
  goon: (id, s) => { const it = hand.get(id); if (it && it.files) { line.push(id); next(); s.draw(); } else chooseAgain(id, s); },
  same: (_, s, el) => {
    const picked = [...el.files];
    el.value = "";
    const job = s.data.jobs.find((j) => j.id === same);
    if (!job || !picked.length) return;
    const files = job.parts.map((p) => picked.find((f) => f.name === p.name && f.size === p.size));
    const missing = job.parts.find((p, i) => !files[i]);
    if (missing) return toast(`That is not the same file. Choose ${missing.name}`);
    hand.set(same, { files });
    line.push(same);
    next();
    s.draw();
  },
  cancel: async (id, s) => {
    if (!await ask({ title: "Stop this?", text: "What arrived so far is thrown away.", yes: "Stop it", danger: true })) return;
    const it = hand.get(id);
    if (it && it.stop) it.stop.abort();
    if (line.includes(id)) line.splice(line.indexOf(id), 1);
    merge((await post(`/api/admin/uploads/${id}/cancel`)).job);
    return s.load({ quiet: true });
  },
  retry: async (id, s) => {
    const { job } = await post(`/api/admin/uploads/${id}/retry`);
    merge(job);
    if (job && job.kind === "file" && job.status === "waiting") on.goon(id, s);
  },
  dismiss: async (id, s) => { await post(`/api/admin/uploads/${id}/dismiss`); hand.delete(id); s.data.jobs = s.data.jobs.filter((j) => j.id !== id); s.draw(); },
};
for (let i = 0; i < 40; i++) {
  on[`kind${i}`] = (id, s) => { const it = s.ui.items[i]; it.show = id === "show"; it.root = "0"; s.draw(); };
  on[`root${i}`] = (v, s) => { s.ui.items[i].root = v; };
}

export default {
  add: {
    title: "Add a title", up: "library", view, on,
    load: (s) => { screen = s; return call("/api/admin/uploads"); },
    heard: (m, s) => {
      if (m.type !== "upload_update") return;
      if (m.removed) { s.data.jobs = s.data.jobs.filter((j) => j.id !== m.removed); return s.draw(); }
      const was = s.data.jobs.find((j) => m.job && j.id === m.job.id);
      merge(m.job);
      if (m.job && m.job.status === "done" && was && was.status !== "done") toast(`${m.job.title} is in the library`);
    },
  },
};
