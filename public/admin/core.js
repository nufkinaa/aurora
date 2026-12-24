// The admin's shared pieces: talking to the server, painting without flicker,
// words for numbers and times, messages, dialogs.

import { FACES, FACES_V } from "/js/facelist.js";
import "/js/keyboard.js"; // (a panel stands on an iPhone's keyboard, not behind it)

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
const unanswered = () => {
  if (!line.down) { line.down = Date.now(); line.watch(); }
  return new Fail("Aurora is not answering.", 0);
};
export const call = async (path, { method = "GET", body, blob, signal, keepalive = false, raw: asIs = false } = {}) => {
  const headers = { "X-Admin-Password": password };
  if (body !== undefined || blob) headers["Content-Type"] = blob ? "application/octet-stream" : "application/json";
  let res;
  try {
    res = await fetch(path, { method, headers, keepalive, signal, cache: "no-store", body: blob || (body === undefined ? undefined : JSON.stringify(body)) });
  } catch (e) {
    if (e.name === "AbortError") throw e;
    throw unanswered();
  }
  // (or the proxy in front says so, without a word of Aurora's)
  if (!asIs && res.status >= 502 && res.status <= 504 && !/json/i.test(res.headers.get("content-type") || "")) throw unanswered();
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

// A screen opens with what is quick (`d`); each of `late` (name → promise) takes its place
// when it comes. Until then the screen shows what it knew before, or leaves it open.
export const fillIn = (s, d, late) => {
  const all = { ...s.data, ...d };
  for (const [k, p] of Object.entries(late)) p.then((v) => { all[k] = v; if (s.data === all && s.live) s.draw(); }).catch(() => {});
  return all;
};
// (an answer the screen can do without)
export const soft = (path, fallback = null) => call(path).catch(() => fallback);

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
// 0:42:05, or 42:05 for something shorter than an hour
export const clockOf = (sec, long = sec >= 3600) => {
  const s = Math.max(0, Math.floor(sec));
  const two = (x) => String(x).padStart(2, "0");
  return long ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
};
export const ago = (t) => {
  t = ms(t);
  if (!t) return "never";
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return n(Math.floor(s / 3600), "hour") + " ago";
  // (days on the house's clock: Saturday evening is not "yesterday" on Monday morning)
  const d = Math.max(1, Math.round((Date.parse(dayOf(Date.now())) - Date.parse(dayOf(t))) / 864e5));
  return d === 1 ? "yesterday" : d < 14 ? `${d} days ago` : d < 60 ? `${Math.floor(d / 7)} weeks ago` : d < 365 ? `${Math.floor(d / 30)} months ago` : "over a year ago";
};
// Days and hours on the house's clock, not this phone's.
let clock = {};
export const useClock = (c) => { if (c) clock = c; };
export const clockZone = () => clock.tz;
const dayOf = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: clock.tz || undefined }).format(t);
export const timeOf = (t) => new Intl.DateTimeFormat("en", { timeZone: clock.tz || undefined, hour: "2-digit", minute: "2-digit", hourCycle: clock.hourCycle || "h23" }).format(t);
export const when = (t, withTime = true) => {
  t = ms(t);
  if (!t) return "";
  const at = new Date(t);
  const f = (o) => new Intl.DateTimeFormat("en", { timeZone: clock.tz || undefined, ...o }).format(at);
  const time = withTime ? f({ hour: "2-digit", minute: "2-digit", hourCycle: clock.hourCycle || "h23" }) : "";
  if (withTime && dayOf(at) === dayOf(new Date())) return `today ${time}`;
  const date = f({ month: "short", day: "numeric", ...(dayOf(at).slice(0, 4) === dayOf(new Date()).slice(0, 4) ? {} : { year: "numeric" }) });
  return time ? `${date}, ${time}` : date;
};
export const list = (names, most = 3) => {
  const a = names.slice(0, most);
  if (names.length > most) return `${a.join(", ")} and ${names.length - most} more`;
  return a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a.at(-1)}`;
};

// ---------- drawings ----------
const RING = "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z";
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
  // the pages
  flag: "M5 21.5v-18M5 4.5c4.5-2.2 7.5 2.2 14 0v10c-6.5 2.2-9.5-2.2-14 0",
  wish: "M18.5 21 12 16.8 5.5 21V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2zM12 7v5M9.5 9.5h5",
  key: "M15 14.5a5.7 5.7 0 1 0-5.4-3.9L3.5 16.7v3.8h3.8v-2.3h2.3v-2.3h1.8l1.5-1.7a5.7 5.7 0 0 0 2.1.3zM16.4 7.6h.01",
  block: `${RING}M5.7 5.7l12.6 12.6`,
  down: "M12 3.5v11.5M7 10.5l5 5 5-5M4 20.5h16",
  up: "M12 15.5V4M7 9l5-5 5 5M4 20.5h16",
  moon: "M20 14.2A8.3 8.3 0 0 1 9.8 4a8.3 8.3 0 1 0 10.2 10.2z",
  add: `${RING}M12 8v8M8 12h8`,
  bin: "M4 6.5h16M9 6.5V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v1.5M6 6.5l.8 12.1a2 2 0 0 0 2 1.9h6.4a2 2 0 0 0 2-1.9L18 6.5M10 11v5M14 11v5",
  drive: "M3 13.5h18M5.7 5.7 3 13.5v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4l-2.7-7.8a2 2 0 0 0-1.9-1.2H7.6a2 2 0 0 0-1.9 1.2zM7 16.5h.01M11 16.5h.01",
  rules: "M4 7.5h8M17 7.5h3M4 16.5h3M12 16.5h8M14.5 10a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM9.5 19a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  clock: `${RING}M12 7v5l3.3 2`,
  gauge: "M12 14.5l3.8-4.3M4.7 18.5a9 9 0 1 1 14.6 0",
  press: "m9.5 9.5 4.3 11.3 2-4.9 4.9-2zM4 9.5h1.5M9.5 4v1.5M5.6 5.6l1.1 1.1M13.4 5.6l-1.1 1.1M5.6 13.4l1.1-1.1",
  pulse: "M3 12.5h3.8l2.7-7.5 4.7 14 2.7-6.5H21",
  past: "M3.3 8.5A9 9 0 1 1 3 12M3 3.5v5h5M12 7.5V12l3.3 2",
  wrench: "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.7-3.7a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z",
  chip: "M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM9.5 9.5h5v5h-5zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3",
  globe: `${RING}M3.3 12h17.4M12 3.3c2.3 2.5 3.4 5.4 3.4 8.7s-1.1 6.2-3.4 8.7c-2.3-2.5-3.4-5.4-3.4-8.7s1.1-6.2 3.4-8.7`,
  apps: "M9.5 17H4.5A1.5 1.5 0 0 1 3 15.5v-9A1.5 1.5 0 0 1 4.5 5h13A1.5 1.5 0 0 1 19 6.5V7M6.5 20.5h3M15 10.5h4.5A1.5 1.5 0 0 1 21 12v7a1.5 1.5 0 0 1-1.5 1.5H15a1.5 1.5 0 0 1-1.5-1.5v-7a1.5 1.5 0 0 1 1.5-1.5z",
  link: "M10 13.5a4.5 4.5 0 0 0 6.6.4l3-3a4.6 4.6 0 0 0-6.5-6.5L11.5 6M14 10.5a4.5 4.5 0 0 0-6.6-.4l-3 3a4.6 4.6 0 0 0 6.5 6.5l1.6-1.6",
  lines: "m5 7 4.5 4.5L5 16M12.5 17.5H19",
  // devices and states
  tv: "M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM8 20.5h8",
  phone: "M8.5 2.5h7a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM11 18.3h2",
  tablet: "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM11 17.8h2",
  desk: "M5.5 4.5h13a1.5 1.5 0 0 1 1.5 1.5v9H4V6a1.5 1.5 0 0 1 1.5-1.5zM2 19h20",
  play: "M8 5.3v13.4L18.7 12z",
  pause: "M8.5 5.5v13M15.5 5.5v13",
  wait: "M12 3.5a8.5 8.5 0 1 1-8.5 8.5",
  film: "M5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-13A1.5 1.5 0 0 1 5.5 4zM8.5 4v16M15.5 4v16M4 12h16",
  subs: "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM7 11.5h4M14.5 11.5H17M7 15.3h2M12.5 15.3H17",
  person: "M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5c0-3.7 3.3-6 7.5-6s7.5 2.3 7.5 6",
  warn: "M12 4 2.8 19.8h18.4zM12 10v4.5M12 17.2h.01",
  note: `${RING}M12 11.5V16M12 8h.01`,
  again: "M20 11a8 8 0 0 0-14.3-3.9L3.5 9.5M3.5 4.5v5h5M4 13a8 8 0 0 0 14.3 3.9l2.2-2.4M20.5 19.5v-5h-5",
  tell: "M3.5 10v4l3.5.5L18.5 19V5L7 9.5zM7.5 14.8l1.3 4.7h2.7l-.8-3.7M21 10.3v3.4",
  pen: "M4 20l1-4.5L16.5 4a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L8.5 19z",
};
export const icon = (name) => raw(`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${DRAWN[name]}"/></svg>`);

// The horizon: bare, or lit from edge to edge.
export const arc = (state = "") => raw(`<div class="arc ${state}" aria-hidden="true"><svg viewBox="0 0 1000 120" preserveAspectRatio="none"><path d="M0 74Q500 6 1000 74"/></svg><svg viewBox="0 0 1000 120" preserveAspectRatio="none"><path d="M0 74Q500 6 1000 74"/></svg><svg viewBox="0 0 1000 120" preserveAspectRatio="none"><path d="M0 74Q500 6 1000 74"/></svg></div>`);
export const track = (part, still = false) => h`<i class="${still ? "track held" : "track"}"><i style="${`--p:${Math.max(0, Math.min(1, part || 0)).toFixed(4)}`}"></i></i>`;
// A picture of the server's, asked for with the password: on a server where everybody
// signs in, a plain <img> is refused in a browser nobody signed in with.
const pics = new Map();
export const pic = (src) => {
  if (!pics.has(src)) {
    pics.set(src, "");
    call(`${src}${src.startsWith("/img/") ? "?w=256" : ""}`, { raw: true }).then((r) => (r.ok ? r.blob() : null)).then((b) => {
      if (!b) return;
      pics.set(src, URL.createObjectURL(b));
      for (const i of document.querySelectorAll("img[data-pic]")) if (i.dataset.pic === src) i.src = pics.get(src);
    }).catch(() => pics.delete(src));
  }
  return h`<img alt="" data-pic="${src}"${pics.get(src) ? h` src="${pics.get(src)}"` : ""}>`;
};
export const cover = (src) => h`<span class="cover">${icon("film")}${src ? pic(src) : ""}</span>`;
// (the characters are the website's own: public/js/facelist.js)
const plain = (s) => String(s || "").replace(/\uFE0F/g, "");
export const face = (p) => {
  const art = !p.avatarImage && FACES.find((f) => plain(f.id) === plain(p.avatar));
  const inside = p.avatarImage ? pic(p.avatarImage) : art ? h`<img alt="" src="/faces/${art.name}-s.webp?v=${FACES_V}">` : p.avatar || (p.name || "?").slice(0, 1).toUpperCase();
  return h`<span class="face" ${art ? h`style="background:${p.color || art.colour}"` : ""}>${inside}</span>`;
};

// ---------- pieces ----------
// A line of a list. `to` makes the whole line lead somewhere; `act` puts buttons at its
// end; `ic` is its icon, in the colour of the place it belongs to (or of place `of`).
export const row = ({ k, to, ic, of, lead, name, note, value, act, more, cls = "" }) => {
  const inside = h`${ic ? h`<span class="ic ${of == null ? "" : `t${of}`}">${icon(ic)}</span>` : ""}${lead}<span class="grow"><b>${name}</b>${note ? h`<small>${note}</small>` : ""}${more}</span>${value != null && value !== "" ? h`<span class="val">${value}</span>` : ""}`;
  return to
    ? h`<div class="row ${cls}" data-k="${k || to}"><a class="into" href="#/${to}">${inside}${act ? "" : h`<span class="chev">${icon("next")}</span>`}</a>${act}</div>`
    : h`<div class="row ${cls}" data-k="${k || name}">${inside}${act}</div>`;
};
export const btn = (act, label, { id, ic, cls = "", off = false, ...data } = {}) =>
  h`<button type="button" class="btn ${cls}" data-do="${act}" data-id="${id}"${raw(Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join(""))}${off ? raw(" disabled") : ""}>${ic ? icon(ic) : ""}${label}</button>`;
export const toggle = (act, on, label, id) =>
  h`<button type="button" class="sw" role="switch" aria-checked="${on ? "true" : "false"}" aria-label="${label}" data-do="${act}" data-id="${id}"></button>`;
export const words = (act, chosen, options) =>
  h`<div class="words" role="tablist">${options.map(([id, label]) => h`<button type="button" role="tab" aria-selected="${id === chosen ? "true" : "false"}" data-do="${act}" data-id="${id}">${label}</button>`)}</div>`;
export const section = (title, inside, side = "") => h`<section data-k="${title}"><header><h2>${title}</h2>${side}</header>${inside}</section>`;
// The house in numbers: { to, of (its place), ic, value, label, note, cls }
const number = (x) => h`${icon(x.ic)}<b>${x.value}</b><span>${x.label}</span><small>${x.note || ""}</small>`;
export const numbers = (all) => h`<div class="numbers" data-k="numbers">${all.map((x) => (x.to ? h`<a href="#/${x.to}" class="t${x.of} ${x.cls || ""}" data-k="${x.label}">${number(x)}</a>` : h`<div class="t${x.of} ${x.cls || ""}" data-k="${x.label}">${number(x)}</div>`))}</div>`;
// The field that narrows a list (its word is kept in s.ui.q, as the list is).
export const seek = (s, label) => h`<label class="seek" data-k="seek"><span class="sr">${label}</span>${icon("find")}<input type="search" value="${s.ui.q || ""}" placeholder="${label}" data-input="q" enterkeyhint="search" autocomplete="off"></label>`;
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
    const done = document.execCommand("copy");
    ta.remove();
    if (!done) return toast("That could not be copied. Press once more.");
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
