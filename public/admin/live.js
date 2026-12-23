// Who is watching this second, to the second, and every screen that has Aurora open.
import { h, nm, paint, icon, row, btn, buttons, sheet, post, ask, toast, track, face, cover, n, dur, ago, clockOf, timeOf, ms } from "/admin/core.js";

// The answer says what time the server had: this device's clock may be off.
export const stamp = (d) => { d.off = Date.now() - d.at; return d; };
const since = (r, d) => Math.max(0, (Date.now() - d.off - (r.posAt || d.at)) / 1000);
const at = (r, d) => (r.position == null ? null : Math.min(r.duration || Infinity, r.position + (r.state === "playing" ? since(r, d) * (r.rate || 1) : 0)));

export const deviceKind = (d, app) => {
  const k = String((d && d.device) || app || "").toLowerCase();
  return /tv/.test(k) || /^tv/i.test(app || "") ? "tv" : k === "tablet" ? "tablet" : /phone|mobile/.test(k) ? "phone" : "desk";
};
const KIND = { tv: "TV", tablet: "Tablet", phone: "Phone", desk: "Computer" };
export const deviceName = (d, app) => {
  if (!d && !app) return "";
  const what = KIND[deviceKind(d, app)];
  // (our own apps say which set or handset; in a browser, its name says more)
  const more = !d ? "" : /^Aurora/.test(d.browser || "") ? (/^Android (TV|phone)$/.test(d.os || "") ? "" : d.os) : d.browser;
  return !more || /^(Unknown|Other)$/.test(more) ? what : `${what}, ${more}`;
};
const deviceFull = (g) => [KIND[deviceKind(g.device, g.app)], ...[g.device.browser, g.device.os].filter((x) => x && !/^(Unknown|Other)$/.test(x))].join(", ");

const STATE = { playing: ["play", "Playing"], paused: ["pause", "Paused"], buffering: ["wait", "Loading"], ended: ["check", "At the end"] };

const clock = (r, d) => {
  const pos = at(r, d);
  const left = r.duration && pos != null ? r.duration - pos : null;
  const on = r.state === "playing";
  const sat = r.sittingSec + (on ? Math.min(60, Math.max(0, (Date.now() - d.off - d.at) / 1000)) : 0);
  const long = (r.duration || pos || 0) >= 3600;
  return h`<span><b>${pos == null ? "–" : clockOf(pos, long)}</b>${r.duration ? ` / ${clockOf(r.duration, long)}` : ""}</span>
      <span class="sat">${sat >= 60 ? `${dur(sat)} this time` : ""}</span>
      <span>${left == null ? "" : on ? h`<span class="left">${dur(left)} left, </span>until ${timeOf(Date.now() + (left / (r.rate || 1)) * 1000)}` : `${dur(left)} left`}</span>`;
};
export const nowRow = (d) => (r) => {
  const pos = at(r, d);
  const [ic, word] = STATE[r.state] || STATE.paused;
  const on = r.state === "playing";
  const title = h`<b>${nm(r.title)}</b>${r.episode ? h`<span class="dim">${r.episode}</span>` : ""}`;
  const who = h`${r.person ? face({ ...r.person, name: r.profile }) : ""}<span>${nm(r.profile || "Nobody signed in")}</span>`;
  return h`<article class="live ${on ? "on" : ""}" data-k="${r.key}">
    ${r.item ? h`<a class="pic" href="#/library/title/${r.item.id}" tabindex="-1" aria-hidden="true">${cover(r.item.cover)}</a>` : cover()}
    <div class="what">${r.item ? h`<a class="t" href="#/library/title/${r.item.id}">${title}</a>` : h`<span class="t">${title}</span>`}<span class="state ${on ? "on" : ""}">${icon(ic)}${word}</span></div>
    <div class="by">${r.person ? h`<a href="#/people/${r.person.id}">${who}</a>` : who}<button type="button" data-do="screen" data-id="${r.screen || r.key}" aria-label="About this ${deviceName(r.device, r.app)}">${icon(deviceKind(r.device, r.app))}${deviceName(r.device, r.app)}</button></div>
    ${track(r.duration && pos != null ? pos / r.duration : 0, !on)}
    <div class="clock">${clock(r, d)}</div></article>`;
};
// Who a restart would cut off.
export const busy = (d) => {
  const on = d.now.filter((r) => r.state === "playing");
  if (!on.length) return "";
  const last = Math.max(...on.map((r) => (r.duration && r.position != null ? r.duration - r.position : 0)));
  return `${n(on.length, "person is", "people are")} watching${last ? `, the last one until ${timeOf(Date.now() + last * 1000)}` : ""}.`;
};
export const nowList = (d) => (d.now.length ? h`<div class="lives ${d.now.length > 6 ? "many" : ""}">${d.now.map(nowRow(d))}</div>` : h`<p class="still">Nobody is watching.</p>`);

// A screen's own word of what it does moves its row at once. True: the page shows it now,
// and the server need not be asked (thirty people watching say something every second).
export const hearLive = (m, s) => {
  const d = s.data;
  const id = m.type === "client_disconnected" ? m.clientId : m.type === "client_update" ? m.client.id : null;
  if (!id) return m.type === "client_connected"; // (who it is comes with its first word)
  const c = m.client;
  const r = d.now.find((x) => x.key === id);
  const g = d.screens.find((x) => x.key === id || (x.more && x.more.includes(id)));
  const on = !!c && c.activity === "Watching" && c.presence !== "quiet";
  if (on && !(r && r.said === c.details && r.profile === (c.profile || null))) return false; // another title, or somebody new
  if (c && !on && (g ? g.profile !== (c.profile || null) : c.presence !== "wall")) return false;
  if (on) {
    if (c.position != null && (c.posAt || 0) >= (r.posAt || 0)) { r.position = c.position; r.posAt = c.posAt || r.posAt; }
    r.duration = c.mediaDuration || r.duration;
    r.state = c.presence === "watching" ? "playing" : c.playState || "paused";
    r.rate = c.rate || r.rate;
  } else if (r) d.now = d.now.filter((x) => x !== r);
  if (g && !g.more) {
    if (!c) d.screens = d.screens.filter((x) => x !== g);
    else { g.presence = c.presence; g.doing = on ? c.details : null; }
  }
  if (d.counts) {
    const back = d.screens.filter((x) => x.presence === "away" || x.presence === "quiet").length;
    const playing = d.now.filter((x) => x.state === "playing").length;
    d.counts = { watching: playing, paused: d.now.length - playing, screens: d.screens.length - back, away: back };
  }
  s.draw();
  return !(g && g.more && !on); // (one of several tabs stopped: what the others do, the server knows)
};
export const liveNews = ["client_connected", "client_disconnected", "client_update"];

// Every second only the clocks move: the rest of the page is left alone.
export const beat = (s) => {
  const d = s.data;
  const box = s.el.querySelector(".lives");
  if (!box) return;
  for (const r of d.now) {
    const el = r.state === "playing" && box.querySelector(`[data-k="${r.key}"]`);
    if (!el) continue;
    paint(el.querySelector(".clock"), clock(r, d));
    const pos = at(r, d);
    if (r.duration && pos != null) el.querySelector(".track i").style.setProperty("--p", (pos / r.duration).toFixed(4));
  }
};

// ---------- every open screen ----------
const DOING = {
  watching: (g) => h`Watching ${nm(g.doing)}`, paused: (g) => h`Paused in ${nm(g.doing)}`, browsing: () => "Looking around",
  wall: () => "Choosing who is watching", away: () => "Open, but not in front", quiet: () => "Stopped answering",
};
const lasted = (g) => { const s = (Date.now() - ms(g.since)) / 1000; return s < 60 ? "just opened" : `for ${dur(s)}`; };
const screenRow = (g) => h`<button type="button" class="row scr ${g.presence}" data-k="${g.key}" data-do="screen" data-id="${g.key}"><span class="ic">${icon(deviceKind(g.device, g.app))}</span>
  <span class="grow"><b>${nm(g.profile || "Nobody signed in")}</b><small>${DOING[g.presence] ? DOING[g.presence](g) : ""}</small></span><span class="val">${lasted(g)}</span></button>`;
// (the ones that show a film are already in the list above)
export const screenList = (d, s, most = 8) => {
  const all = d.screens.filter((g) => g.presence !== "watching" && g.presence !== "paused");
  return all.length ? h`<div class="rows">${all.slice(0, s.ui.screens ? 200 : most).map(screenRow)}</div>${all.length > most && !s.ui.screens ? btn("screens", `Show all ${all.length}`, { cls: "more" }) : ""}`
    : h`<p class="still">On no other screen.</p>`;
};

const HERE = /^(127\.|::1$|::ffff:127\.)/;
export const screenButtons = {
  screens: (_, s) => { s.ui.screens = true; s.draw(); },
  screen: (key, s) => {
    const g = s.data.screens.find((x) => x.key === key);
    if (!g) return;
    sheet(() => h`<h2>${nm(g.profile || "Nobody signed in")}</h2>
      <dl>${[["Doing", DOING[g.presence] && DOING[g.presence](g)], ["Device", deviceFull(g)], ["Open since", `${ago(g.since)}${g.tabs > 1 ? `, ${n(g.tabs, "tab")}` : ""}`], ["Address", g.ip]].filter(([, v]) => v).map(([k, v]) => h`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      ${buttons(HERE.test(g.ip || "") ? "" : btn("block", "Block this address", { cls: "quiet red" }), g.person ? btn("person", "Open their page", { cls: "glass" }) : "", btn("close", "Done", { cls: "white" }))}`, {
      person: ({ sheet: x }) => { x.close(); location.hash = `#/people/${g.person.id}`; },
      block: async ({ sheet: x }) => {
        if (!await ask({ title: `Block ${g.ip}?`, text: "Everybody at that address is shut out, not only this screen.", yes: "Block", danger: true })) return;
        await post("/api/admin/ban", { ip: g.ip, reason: `Blocked from the list of screens${g.profile ? ` (${g.profile})` : ""}` });
        x.close();
        toast(`${g.ip} is blocked`, async () => { await post("/api/admin/unban", { ip: g.ip }); s.load({ quiet: true }); });
        s.load({ quiet: true });
      },
    });
  },
};
