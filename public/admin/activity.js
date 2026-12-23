// Activity: who is watching now and on which screens, what people watched, how well
// it plays, and which buttons they use.
import { h, nm, call, post, shared, copy, row, btn, section, numbers, words, toast, face, cover, n, dur, ago, clockZone } from "/admin/core.js";
import { stamp, nowList, screenList, screenButtons, hearLive, liveNews, deviceKind, deviceName } from "/admin/live.js";
import { tiles } from "/admin/places.js";

// ---------- this second ----------
const link = (people, name) => { const p = people.find((x) => x.name === name); return p ? `people/${p.id}` : null; };
const nowView = ({ people, lately, ...d }, s) => {
  const { counts: c, today } = d;
  const last = s.ui.all ? lately : lately.slice(0, 8);
  return h`<div class="two mix">
    ${numbers([
      { to: "activity", of: 3, ic: "play", value: c.watching, label: "watching", cls: c.watching ? "on" : "" },
      { to: "activity", of: 3, ic: "pause", value: c.paused, label: "paused" },
      { to: "activity", of: 3, ic: "apps", value: c.screens + c.away, label: c.screens + c.away === 1 ? "screen open" : "screens open", note: c.away ? `${c.away} in the background` : "" },
      { to: "activity/time", of: 3, ic: "clock", value: today.watchSec >= 60 ? dur(today.watchSec) : "0 min", label: "watched today", note: today.people ? `by ${n(today.people, "person", "people")}` : "" },
    ])}
    <div data-k="now">
      ${section("Watching now", nowList(d))}
      ${lately.length ? section("Lately", h`<div class="rows">${last.map((x) => row({ k: x.id || `${x.startedAt}${x.profile}`, ic: deviceKind(x.device), to: x.profile ? link(people, x.profile) : null, name: nm(x.content), note: h`${nm(x.profile || "Somebody")}, ${x.device ? `${deviceName(x.device)}, ` : ""}${x.live ? "now" : ago(x.startedAt)}`, value: x.watchedSec ? dur(x.watchedSec) : "" }))}</div>${lately.length > last.length ? btn("all", `Show all ${lately.length}`, { cls: "more" }) : ""}`) : ""}
    </div><div data-k="screens">${section("Also open", screenList(d, s))}${tiles("activity")}</div></div>`;
};

// ---------- a chart: one bar for each day or hour ----------
// items: { name, value, said }. A mark under every `step`-th; the highest says its value.
const chart = (label, items, step, say) => {
  const top = Math.max(...items.map((i) => i.value), 1);
  const best = items.findIndex((i) => i.value === top);
  return h`<ol class="bars ${step > 1 ? "many" : ""}" aria-label="${label}">${items.map((i, x) => h`<li class="${x < items.length / 3 ? "l" : x >= (items.length * 2) / 3 ? "r" : ""}" data-tip="${`${i.said}: ${say(i.value)}`}"><i style="${`--v:${(i.value / top).toFixed(3)}`}">${x === best && i.value ? h`<b>${say(i.value)}</b>` : ""}</i><span aria-hidden="true">${x % step ? "" : i.name}</span><span class="sr">${i.said}: ${say(i.value)}</span></li>`)}</ol>`;
};
const inHouse = (o) => new Intl.DateTimeFormat("en", { timeZone: clockZone() || undefined, ...o });
const hm = (sec) => (sec ? dur(sec) : "nothing");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const hourName = (x) => `${String(x).padStart(2, "0")}:00`;

const byDay = (a) => a.byDay.map((d) => {
  const at = new Date(`${d.day}T12:00:00Z`);
  const f = (o) => new Intl.DateTimeFormat("en", { timeZone: "UTC", ...o }).format(at);
  return { name: a.days > 7 ? f({ day: "numeric", month: "short" }) : f({ weekday: "short" }), said: f({ weekday: "short", day: "numeric", month: "short" }), value: d.watchSec };
});
// the last 24 hours, one by one
const lastHours = (a) => Array.from({ length: 24 }, (_, i) => {
  const at = Date.now() - (23 - i) * 3600e3;
  const hour = +inHouse({ hour: "2-digit", hourCycle: "h23" }).format(at);
  return { name: hourName(hour), said: hourName(hour), value: a.heatmap[DAYS.indexOf(inHouse({ weekday: "short" }).format(at))][hour] };
});
const byHour = (a) => Array.from({ length: 24 }, (_, x) => ({ name: hourName(x), said: `${hourName(x)} to ${hourName((x + 1) % 24)}`, value: a.heatmap.reduce((t, d) => t + d[x], 0) }));

const share = (list, total) => h`<div class="shares">${list.map((x) => h`<div data-k="${x.name}"><b>${x.name}</b><i><i style="${`--v:${(x.part / (total || 1)).toFixed(3)}`}"></i></i><span class="val">${x.value}</span></div>`)}</div>`;

// ---------- what people watched ----------
const timeView = ({ a, people, titles }, s) => {
  const id = (name) => link(people, name);
  const who1 = (name) => people.find((p) => p.name === name);
  const poster = (content) => cover((titles.find((x) => x.title === content.replace(/\s*·?\s*S\d+\s*E\d+.*$/i, "")) || {}).cover);
  const t = a.totals;
  const span = { 1: "in the last 24 hours", 7: "in 7 days", 30: "in 30 days" }[a.days];
  const { all = {} } = s.ui;
  const cut = (key, list, most) => ({ rows: all[key] ? list.slice(0, 60) : list.slice(0, most), more: !all[key] && list.length > most ? btn("all", list.length > 60 ? "Show more" : `Show all ${list.length}`, { id: key, cls: "more" }) : "" });
  const who = cut("who", a.byProfile, 6);
  const what = cut("what", a.topTitles, 8);
  const devices = a.byDevice.filter((x) => x.watchSec).slice(0, 5);
  return h`<div data-k="span">${words("days", a.days, [[1, "24 hours"], [7, "7 days"], [30, "30 days"]])}</div>
    ${t.plays ? h`<div class="total" data-k="total"><p class="fact">${dur(t.watchSec)} watched</p><p class="still">${n(a.byProfile.length, "person", "people")}, ${n(t.plays, "play")} ${span}</p></div>
    ${a.days === 1 ? chart("Watched each hour", lastHours(a), 6, hm) : chart("Watched each day", byDay(a), a.days > 7 ? 7 : 1, hm)}
    <div class="two"><div>
      ${section("Who watched", h`<div class="rows">${who.rows.map((p) => row({ k: p.name, to: id(p.name), lead: face(who1(p.name) || p), name: nm(p.name), note: `${n(p.plays, "play")}, ${n(p.titles, "title")}`, value: dur(p.watchSec) }))}</div>${who.more}`)}
      ${a.days > 1 ? section("At what time", h`${chart("Watched by the hour of the day", byHour(a), 6, hm)}${quiet(a)}`) : ""}
      ${devices.length ? section("On what", share(devices.map((x) => ({ name: { Desktop: "Computer", Mobile: "Phone" }[x.name] || x.name, part: x.watchSec, value: `${Math.round((x.watchSec / t.watchSec) * 100)}%` })), t.watchSec)) : ""}
    </div><div>
      ${section("What they watched", h`<div class="rows">${what.rows.map((x) => row({ k: x.content, lead: poster(x.content), name: nm(x.content), note: `${n(x.viewers, "person", "people")}, ${n(x.plays, "play")}${x.avgCompletion != null && x.avgCompletion < 0.35 && x.plays > 2 ? ", most stopped early" : ""}`, value: dur(x.watchSec) }))}</div>${what.more}`)}
    </div></div>` : h`<div class="empty" data-k="none"><p>Nobody watched anything ${span}.</p></div>`}`;
};
// When a restart bothers nobody: the longest run of hours with almost no watching.
const quiet = (a) => {
  const v = byHour(a).map((x) => x.value);
  const little = v.reduce((x, y) => x + y, 0) * 0.005;
  let best = [0, 0];
  for (let from = 0; from < 24; from++) { let len = 0; while (len < 23 && v[(from + len) % 24] <= little) len++; if (len > best[1]) best = [from, len]; }
  return best[1] >= 2 && best[1] < 20 ? h`<p class="still">Between ${hourName(best[0])} and ${hourName((best[0] + best[1]) % 24)} almost nobody watches. A good time to restart.</p>` : "";
};

// ---------- how well it plays ----------
const secs = (t) => `${(t / 1000).toFixed(t < 9950 ? 1 : 0)} s`;
const WAITED = { open: "the player to open", item: "the title's details", history: "where they left off", probe: "the source to answer", mount: "the player to be ready", decide: "choosing how to play it", claim: "the server to begin converting", ask: "asking for the movie", byte: "the first piece of the movie", tracks: "the movie to open", sound: "the sound to be ready", picture: "the first picture", frame: "the picture to move" };
const APPS = { web: "Website", tv: "TV app", phone: "Phone app" };
const HOW = { direct: "Played as it is", "direct+ahead": "Played as it is, with a head start", copy: "Packed anew, picture untouched", encode: "Converted while playing", jit: "Converted while playing", hls: "Converted while playing", transcode: "Converted while playing", torrent: "While still downloading", offline: "From the device", saved: "From the device" };
const errorRow = (e) => h`<details data-k="${e.fp}"><summary><span class="grow"><b>${e.message}</b><small>${APPS[e.app] || e.app}, ${n(e.devices, "device")}, ${n(e.n, "time")}, last ${ago(e.last)}${e.state === "known" ? ". You know about it" : ""}</small></span></summary>
  <dl>${[["Where", e.where], ["First seen", `${ago(e.first)}${e.firstVersion ? `, version ${e.firstVersion}` : ""}`], ["Devices", Object.keys(e.models || {}).slice(0, 5).join(", ")], ["Screens", Object.keys(e.screens || {}).slice(0, 5).join(", ")]].filter(([, v]) => v).map(([k, v]) => h`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
  <div class="ends start">${e.state === "ignored" ? btn("mark", "Show it again", { id: e.fp, to: "open", cls: "small glass" }) : h`${btn("copyerr", "Copy for Claude", { id: e.fp, cls: "small glass" })}${e.state === "known" ? "" : btn("mark", "I know about it", { id: e.fp, to: "known", cls: "small quiet" })}${btn("mark", "Hide it", { id: e.fp, to: "ignored", cls: "small quiet" })}`}</div></details>`;
const playingView = ({ starts: t, errors: e }) => {
  const slow = Object.entries(t.slow.byStep).sort((a, b) => b[1] - a[1]);
  const rest = new Set();
  const once = (list) => list.filter((x) => !rest.has(x.fp) && rest.add(x.fp));
  const groups = [["Happening a lot right now", once(e.spiking)], ["New", once(e.fresh)], ["Others", once(e.top)]];
  return h`<div class="room" data-k="fact">${t.n ? h`<p class="fact">Movies start in ${secs(t.p50)}</p>
      <p class="still">Nine out of ten within ${secs(t.p90)}. ${t.slow.n ? `${t.slow.n} of ${n(t.n, "start")} took longer than ${Math.round(t.slow.overMs / 1000)} seconds.` : `None of ${n(t.n, "start")} took long.`} The last 24 hours.</p>` : h`<p class="lead">Nobody started a movie in the last 24 hours.</p>`}</div>
    <div class="two"><div>
    ${slow.length ? section("The slow ones waited for", h`<div class="rows">${slow.map(([k, c]) => row({ k, name: (WAITED[k] || k).replace(/^\w/, (x) => x.toUpperCase()), value: c }))}</div>`) : ""}
    ${t.recent.length ? section("Slow starts", h`<div class="rows">${t.recent.slice(0, 8).map((r) => row({ k: `${r.at}${r.id}`, name: nm(r.title || "A title"), note: `${APPS[r.app] || r.device || "A device"}, ${ago(r.at)}. Mostly ${WAITED[r.slow] || "waiting"}`, value: secs(r.total) }))}</div>`) : ""}
    ${Object.keys(t.byPath).length ? section("By how it was played", h`<div class="rows">${Object.entries(t.byPath).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => row({ k, name: HOW[k] || k, note: n(v.n, "start"), value: secs(v.p50) }))}</div>`) : ""}
    </div><div>
    ${groups.some(([, l]) => l.length) ? groups.map(([name, l]) => (l.length ? section(name, l.slice(0, 20).map(errorRow)) : "")) : section("On people's devices", h`<p class="still">No device reported anything wrong.</p>`)}
    ${e.ignored.length ? h`<section data-k="hidden"><details><summary>Hidden<span class="val">${e.ignored.length}</span></summary>${e.ignored.slice(0, 40).map(errorRow)}</details></section>` : ""}
    </div></div>`;
};
const errorOf = (s, fp) => ["spiking", "fresh", "top", "ignored"].flatMap((k) => s.data.errors[k]).find((x) => x.fp === fp);
const FRESH = "/api/admin/telemetry";

// ---------- what people use ----------
// A control's id ("detail.episode.play") in words: where it is, and what it does.
const AREA = { detail: "Title page", player: "Player", home: "Home", browse: "Movies and shows", card: "A poster", more: "Menu", search: "Search", settings: "Settings", downloads: "Downloads", calendar: "Calendar", group: "Choose together", party: "Watch party", child: "Children", household: "Household", franchise: "Movie series", profile: "Profile", remote: "Phone as remote", livetv: "Live TV", live: "Live TV", nav: "Menu", wrapped: "The year in movies" };
const FIX = { mylist: "My List", playontv: "play on TV", xray: "X-Ray", hh: "household", loadmore: "show more", ai: "Aurora picks", votehere: "vote here", howto: "how it works", rollagain: "roll again", nextep: "next episode", subs: "subtitles" };
const control = (id) => {
  const [first, ...rest] = id.split(".");
  const said = rest.map((x) => FIX[x] || x.replace(/([a-z])([A-Z])/g, "$1 $2")).join(", ") || "open";
  return { name: said.replace(/^\w/, (x) => x.toUpperCase()), area: AREA[first] || first.replace(/^\w/, (x) => x.toUpperCase()) };
};
const usedView = ({ controls }, s) => {
  const which = s.ui.app || ["web", "tv", "phone"].sort((a, b) => controls[b].presses - controls[a].presses)[0];
  const c = controls[which];
  const show = s.ui.show || 25;
  const never = new Map();
  for (const id of c.never) { const { area, name } = control(id); never.set(area, [...(never.get(area) || []), name]); }
  return h`<div data-k="apps">${words("app", which, [["web", "Website"], ["tv", "TV"], ["phone", "Phone app"]])}</div>
    ${c.used.length ? h`<p class="lead" data-k="lead">${n(c.presses, "press", "presses")} in ${n(c.sessions, "visit")}, ${c.days} days. The bar shows in how many visits it was used.</p>
      ${share(c.used.slice(0, show).map((x) => { const { name, area } = control(x.id); return { name: h`${name}<small>${area}</small>`, part: x.share || 0, value: `${x.share || 0}%` }; }), 100)}
      ${c.used.length > show ? btn("more", `Show more of ${c.used.length}`, { cls: "more" }) : ""}
      ${never.size ? section("Nobody pressed", [...never].sort((a, b) => b[1].length - a[1].length).map(([area, names]) => h`<details data-k="${area}"><summary>${area}<span class="val">${names.length}</span></summary><p class="still">${names.join(". ")}.</p></details>`)) : ""}` : h`<div class="empty"><p>Nobody used ${which === "web" ? "the website" : which === "tv" ? "the TV app" : "the phone app"} in ${c.days} days.</p></div>`}`;
};

export default {
  activity: {
    title: "Activity", view: nowView, every: 15, news: liveNews, heard: hearLive,
    tick: (s) => { if (s.data.now.length) s.draw(); },
    load: async () => {
      const [d, p, lately] = await Promise.all([call("/api/admin/activity"), shared("/api/admin/people", 60000), call("/api/admin/sessions?limit=60")]);
      return stamp({ ...d, people: p.people, lately });
    },
    on: { ...screenButtons, all: (_, s) => { s.ui.all = true; s.draw(); } },
  },
  time: {
    title: "Watch time", up: "activity", view: timeView, every: 60, news: ["watch_history_update"],
    load: async (s) => {
      const [a, { people }, { titles }] = await Promise.all([call(`/api/admin/analytics?days=${s.ui.days || 7}`), shared("/api/admin/people", 60000), shared("/api/admin/titles", 120000)]);
      return { a, people, titles };
    },
    on: {
      days: (id, s) => { s.ui.days = +id; s.data.a.days = +id; return s.load(); },
      all: (id, s) => { s.ui.all = { ...s.ui.all, [id]: true }; s.draw(); },
    },
  },
  playing: {
    title: "Playback problems", up: "activity", view: playingView, every: 60, load: () => call(`${FRESH}?part=errors`),
    on: {
      mark: async (fp, s, el) => {
        const { to } = el.dataset;
        await post(`/api/admin/telemetry/errors/${encodeURIComponent(fp)}/state`, { state: to });
        toast({ known: "Noted. No more alerts about it", ignored: "Hidden", open: "It is back in the list" }[to]);
        return s.load({ quiet: true });
      },
      copyerr: (fp, s) => copy(JSON.stringify(errorOf(s, fp), null, 1), "Copied. Paste it to Claude"),
    },
  },
  used: {
    title: "Most used buttons", up: "activity", view: usedView, load: () => call(`${FRESH}?part=controls`),
    on: { app: (id, s) => { s.ui.app = id; s.ui.show = 25; s.draw(); }, more: (_, s) => { s.ui.show = (s.ui.show || 25) + 50; s.draw(); } },
  },
};
