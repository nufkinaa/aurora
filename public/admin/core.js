// The admin's shared pieces: talking to the server, painting without flicker,
// words for numbers and times, messages, dialogs.

// ---------- html ----------
class Html { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const put = (v) => (v == null || v === false || v === true ? "" : v instanceof Html ? v.s : Array.isArray(v) ? v.map(put).join("") : esc(v));
// h`<b>${text}</b>`: everything put in is escaped, except other h`` pieces
export const h = (parts, ...vals) => new Html(parts.reduce((out, p, i) => out + put(vals[i - 1]) + p));
export const raw = (s) => new Html(s);
// a name or a title may be Hebrew in an English line: it keeps its own direction
export const nm = (s) => h`<bdi>${s}</bdi>`;

// Make `el` look like `html` by changing only what differs, so nothing blinks,
// scrolls away or loses its focus. A row that moves keeps itself through data-k.
export const paint = (el, html) => {
  const t = document.createElement("template");
  t.innerHTML = String(html);
  children(el, t.content);
};
const keyOf = (n) => (n.nodeType === 1 ? n.getAttribute("data-k") : null);
const alike = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && keyOf(a) === keyOf(b);
const children = (from, to) => {
  const keyed = new Map();
  for (const c of from.childNodes) if (keyOf(c)) keyed.set(keyOf(c), c);
  let at = from.firstChild;
  for (const want of [...to.childNodes]) {
    const k = keyOf(want);
    const have = k ? keyed.get(k) : at;
    if (!have || !alike(have, want)) { from.insertBefore(want, at); continue; }
    if (have === at) at = at.nextSibling;
    else from.insertBefore(have, at);
    same(have, want);
  }
  while (at) { const next = at.nextSibling; at.remove(); at = next; }
};
const same = (a, b) => {
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  if (a.hasAttribute("data-own")) return; // its module draws it
  const field = /^(INPUT|SELECT|TEXTAREA)$/.test(a.nodeName);
  for (const { name, value } of b.attributes) {
    if (a.getAttribute(name) === value) continue;
    a.setAttribute(name, value);
    if (field && a !== document.activeElement && name === "value") a.value = value;
  }
  for (const { name } of [...a.attributes]) if (!b.hasAttribute(name) && name !== "open") a.removeAttribute(name);
  if (field && a.type === "checkbox") a.checked = b.hasAttribute("checked");
  if (a.nodeName === "SELECT" && a !== document.activeElement) { children(a, b); a.value = b.value; return; }
  children(a, b);
};

// ---------- the server ----------
let password = null; // in this page's memory only: a reload asks again
export const signedIn = () => password != null;
export const usePassword = (pw) => { password = pw; };
export const subscribe = (ws) => ws.send(JSON.stringify({ type: "admin_subscribe", pw: password }));
export const line = { down: 0, watch: () => {} }; // since when the server has not answered

export class Fail extends Error {
  constructor(message, status, data) { super(message); this.status = status; this.data = data || {}; }
}
export const call = async (path, { method = "GET", body, blob, signal, keepalive = false, raw: asIs = false } = {}) => {
  const headers = { "X-Admin-Password": password };
  if (body !== undefined || blob) headers["Content-Type"] = blob ? "application/octet-stream" : "application/json";
  let res;
  try {
    res = await fetch(path, { method, headers, keepalive, signal, cache: "no-store", body: blob || (body === undefined ? undefined : JSON.stringify(body)) });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    if (!line.down) { line.down = Date.now(); line.watch(); }
    throw new Fail("Aurora is not answering.", 0);
  }
  if (line.down) { line.down = 0; line.watch(); }
  if (asIs) return res;
  const data = await res.json().catch(() => ({}));
  if (!res.ok || (data.error && method !== "GET")) throw new Fail(data.error || "That did not work.", res.status, data);
  return data;
};
export const post = (path, body = {}) => call(path, { method: "POST", body });
export const del = (path) => call(path, { method: "DELETE" });

// One answer shared by the screens that need it, asked again after `ms`.
const kept = new Map();
export const shared = (path, ms = 20000) => {
  const k = kept.get(path);
  if (k && Date.now() - k.at < ms) return k.answer;
  const answer = call(path);
  kept.set(path, { at: Date.now(), answer });
  answer.catch(() => kept.delete(path));
  return answer;
};
export const forget = (part = "") => { for (const k of kept.keys()) if (k.includes(part)) kept.delete(k); };

// ---------- words ----------
export const n = (count, one, many = one + "s") => `${count.toLocaleString("en")}\u00a0${count === 1 ? one : many}`;
export const bytes = (b) => {
  if (!(b > 0)) return "0 GB";
  if (b >= 995e9) return `${(b / 1e12).toFixed(b < 9.95e12 ? 1 : 0)}\u00a0TB`;
  if (b >= 995e6) return `${(b / 1e9).toFixed(b < 9.95e9 ? 1 : 0)}\u00a0GB`;
  return b >= 995e3 ? `${Math.round(b / 1e6)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`;
};
export const dur = (sec) => {
  const m = Math.round(sec / 60);
  if (sec > 0 && m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const hours = Math.floor(m / 60);
  return hours >= 24 ? `${hours} h` : m % 60 ? `${hours} h ${m % 60} min` : `${hours} h`;
};
export const ms = (t) => (t == null || t === "" ? null : typeof t === "number" ? t : Date.parse(t) || null);
export const ago = (t) => {
  t = ms(t);
  if (!t) return "never";
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return n(Math.floor(s / 3600), "hour") + " ago";
  const d = Math.floor(s / 86400);
  return d === 1 ? "yesterday" : d < 14 ? `${d} days ago` : d < 60 ? `${Math.floor(d / 7)} weeks ago` : d < 365 ? `${Math.floor(d / 30)} months ago` : "over a year ago";
};
// Days and hours on the house's clock, not this phone's.
let clock = {};
export const useClock = (c) => { if (c) clock = c; };
export const clockZone = () => clock.tz;
export const when = (t, withTime = true) => {
  t = ms(t);
  if (!t) return "";
  const at = new Date(t);
  const f = (o) => new Intl.DateTimeFormat("en", { timeZone: clock.tz || undefined, ...o }).format(at);
  const day = (x) => new Intl.DateTimeFormat("en-CA", { timeZone: clock.tz || undefined }).format(x);
  const time = withTime ? f({ hour: "2-digit", minute: "2-digit", hourCycle: clock.hourCycle || "h23" }) : "";
  if (withTime && day(at) === day(new Date())) return `today ${time}`;
  const date = f({ month: "short", day: "numeric", ...(day(at).slice(0, 4) === day(new Date()).slice(0, 4) ? {} : { year: "numeric" }) });
  return time ? `${date}, ${time}` : date;
};
export const list = (names, most = 3) => {
  const a = names.slice(0, most);
  if (names.length > most) return `${a.join(", ")} and ${names.length - most} more`;
  return a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`;
};

// ---------- drawings ----------
const DRAWN = {
  home: "M10.7 3.5a2 2 0 0 1 2.6 0l6.6 5.7a2 2 0 0 1 .7 1.5v7.8a2 2 0 0 1-2 2H5.4a2 2 0 0 1-2-2v-7.8a2 2 0 0 1 .7-1.5z",
  people: "M9 11.5a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4M2.5 20c0-3.3 2.9-5.5 6.5-5.5s6.5 2.2 6.5 5.5M16 4.7a3.5 3.5 0 0 1 0 6.6M18 14.9c2.1.7 3.5 2.6 3.5 5.1",
  library: "M4.5 4.5v15M9.5 4.5v15M14.2 5.1l4.7 14.2",
  activity: "M5 20v-6.5M12 20V4.5M19 20v-10",
  server: "M5 4h14a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 19 11H5a1.5 1.5 0 0 1-1.5-1.5v-4A1.5 1.5 0 0 1 5 4zM5 13.5h14a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19v-4A1.5 1.5 0 0 1 5 13.5zM7.5 7.5h.01M7.5 17h.01",
  find: "M11 17.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13M16 16l4.5 4.5",
  back: "m15 5.5-6.5 6.5L15 18.5",
  next: "m9 5.5 6.5 6.5L9 18.5",
  check: "m5 12.5 4.6 4.6L19 7.5",
  close: "m6 6 12 12M18 6 6 18",
  copy: "M8.5 8.5h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1zM15.5 5V4.5a1 1 0 0 0-1-1h-10a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1H5",
};
export const icon = (name) => raw(`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${DRAWN[name]}"/></svg>`);

// The horizon: bare, or lit from edge to edge.
export const arc = (state = "") => raw(`<div class="arc ${state}" aria-hidden="true"><svg viewBox="0 0 1000 120" preserveAspectRatio="none"><path d="M0 74Q500 6 1000 74"/></svg><svg viewBox="0 0 1000 120" preserveAspectRatio="none"><path d="M0 74Q500 6 1000 74"/></svg><svg viewBox="0 0 1000 120" preserveAspectRatio="none"><path d="M0 74Q500 6 1000 74"/></svg></div>`);
export const track = (part, still = false) => h`<i class="${still ? "track held" : "track"}"><i style="${`--p:${Math.max(0, Math.min(1, part || 0)).toFixed(4)}`}"></i></i>`;
export const face = (p) => h`<span class="face">${p.avatarImage ? h`<img src="${p.avatarImage}" alt="">` : p.avatar || (p.name || "?").slice(0, 1).toUpperCase()}</span>`;

// ---------- pieces ----------
// A line of a list. `to` makes the whole line lead somewhere; `act` puts buttons at its end.
export const row = ({ k, to, lead, name, note, value, act, more, cls = "" }) => {
  const inside = h`${lead}<span class="grow"><b>${name}</b>${note ? h`<small>${note}</small>` : ""}${more}</span>${value != null && value !== "" ? h`<span class="val">${value}</span>` : ""}`;
  return to
    ? h`<div class="row ${cls}" data-k="${k || to}"><a class="into" href="#/${to}">${inside}${act ? "" : h`<span class="chev">${icon("next")}</span>`}</a>${act}</div>`
    : h`<div class="row ${cls}" data-k="${k || name}">${inside}${act}</div>`;
};
export const btn = (act, label, { id, cls = "", off = false, ...data } = {}) =>
  h`<button type="button" class="btn ${cls}" data-do="${act}" data-id="${id}"${raw(Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join(""))}${off ? raw(" disabled") : ""}>${label}</button>`;
export const toggle = (act, on, label, id) =>
  h`<button type="button" class="sw" role="switch" aria-checked="${on ? "true" : "false"}" aria-label="${label}" data-do="${act}" data-id="${id}"></button>`;
export const words = (act, chosen, options) =>
  h`<div class="words" role="tablist">${options.map(([id, label]) => h`<button type="button" role="tab" aria-selected="${id === chosen ? "true" : "false"}" data-do="${act}" data-id="${id}">${label}</button>`)}</div>`;
export const section = (title, inside, side = "") => h`<section data-k="${title}"><header><h2>${title}</h2>${side}</header>${inside}</section>`;
export const empty = (text, act = "") => h`<div class="empty">${arc()}<p>${text}</p>${act}</div>`;
export const waiting = (rows = 4) => h`<div class="hold" aria-label="Loading">${Array.from({ length: rows }, () => h`<i></i>`)}</div>`;

// ---------- a message at the bottom ----------
let toastTimer = null;
export const toast = (text, undo = null) => {
  const box = document.getElementById("toast");
  clearTimeout(toastTimer);
  box.innerHTML = String(h`<span>${text}</span>${undo ? h`<button type="button">Undo</button>` : ""}`);
  if (box.showPopover) { if (box.matches(":popover-open")) box.hidePopover(); box.showPopover(); } // (above an open panel)
  box.classList.add("on");
  const b = box.querySelector("button");
  if (b) b.onclick = () => { box.classList.remove("on"); undo(); };
  toastTimer = setTimeout(() => box.classList.remove("on"), undo ? 5200 : 3600);
};

// Something that is hard to take back waits five seconds, with Undo; the page
// going away sends it at once.
const holds = new Set();
export const later = (text, send, back) => new Promise((done) => {
  const go = async (keepalive = false) => {
    if (!holds.delete(go)) return;
    clearTimeout(t);
    try { await send(keepalive); done(true); } catch (e) { toast(e.message); back(); done(false); }
  };
  const t = setTimeout(go, 5000);
  holds.add(go);
  toast(text, () => { if (holds.delete(go)) { clearTimeout(t); back(); done(false); } });
});
addEventListener("pagehide", () => { for (const go of [...holds]) go(true); });

export const copy = async (text, said = "Copied") => {
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    (document.querySelector("dialog[open]") || document.body).append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  toast(said);
};

// ---------- a panel over the page ----------
// A sheet from below on a phone, in the middle on a desktop. draw() gives the
// inside; on{} are its buttons, each handed { el, sheet }. close(value) ends it.
export const sheet = (draw, on = {}, { start } = {}) => {
  const box = document.createElement("dialog");
  box.className = "sheet";
  let out;
  const s = {
    el: box,
    paint: () => paint(box.firstChild, draw(s)),
    close: (value) => { out = value; box.classList.add("off"); setTimeout(() => box.close(), 160); },
  };
  box.innerHTML = '<div class="inside"></div>';
  s.paint();
  const act = async (el, name) => {
    if (name === "close") return s.close();
    if (!on[name] || el.hasAttribute("aria-busy")) return;
    el.setAttribute("aria-busy", "true");
    try { await on[name]({ el, id: el.dataset.id, sheet: s }); } catch (e) { toast(e.message); }
    el.removeAttribute("aria-busy");
  };
  box.addEventListener("click", (e) => {
    if (e.target === box) return s.close();
    const el = e.target.closest("[data-do]");
    if (el) act(el, el.dataset.do);
  });
  box.addEventListener("submit", (e) => { e.preventDefault(); const b = box.querySelector(".btn.white"); if (b && !b.disabled) act(b, b.dataset.do); });
  box.addEventListener("cancel", (e) => { e.preventDefault(); s.close(); });
  document.body.append(box);
  box.showModal();
  if (start) start(s);
  s.done = new Promise((r) => box.addEventListener("close", () => { box.remove(); r(out); }));
  return s;
};
export const buttons = (...b) => h`<div class="ends">${b}</div>`;
export const cancel = (label = "Cancel") => btn("close", label);

// A question with a yes. `word`: what must be typed first (for the few things nothing brings back).
export const ask = ({ title, text, yes, danger = false, word = null }) => sheet(
  () => h`<form><h2>${title}</h2>${text ? h`<p>${text}</p>` : ""}${word ? h`<label class="field"><span>Type ${word} to go ahead</span><input name="word" autocomplete="off" autocapitalize="characters"></label>` : ""}${buttons(cancel(), btn("yes", yes, { cls: danger ? "red" : "white" }))}</form>`,
  { yes: ({ sheet: s }) => {
    if (word && s.el.querySelector("input").value.trim().toUpperCase() !== word) return toast(`Type ${word} first`);
    s.close(true);
  } },
).done;
