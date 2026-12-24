// The server's quieter corners: converting video, the network, the apps,
// Clipwave's keys, and what the server wrote.
import { h, nm, call, fillIn, post, del, row, btn, words, section, numbers, seek, ask, sheet, buttons, copy, toast, n, bytes, ago, when } from "/admin/core.js";
import { pick } from "/admin/downloads.js";

// ---------- converting video ----------
const videoView = (d) => {
  const hw = d.hardware || {};
  const jobs = [...((d.cpu && d.cpu.viewers) || []), ...((d.cpu && d.cpu.background) || [])];
  const active = (d.running && d.running.active) || 0;
  return h`<div class="room" data-k="fact"><p class="fact">${d.overloaded ? "It is at its limit" : active ? `Converting for ${n(active, "person", "people")}` : "Not converting now"}</p>
      <p class="still">${d.overloaded ? d.overloadWhy || "" : "A movie is converted when a device cannot play it as it is, or when the line is too slow for it."}</p></div>
    <div class="rows" data-k="set">
      ${row({ ic: "people", name: "People at the same time", note: d.setting === "auto" ? `Aurora works it out from this computer. Now ${d.limit}.` : `Always ${d.limit}.`, act: pick("max", d.setting, [["auto", "Automatic"], ...Array.from({ length: d.maxFixed }, (_, i) => [i + 1, `${i + 1}`])], "People at the same time") })}
      ${row({ ic: "chip", name: "The graphics card", note: hw.sentence ? hw.sentence.replace(/^Hardware encoding: /, "").replace(/^\w/, (c) => c.toUpperCase()) : "", act: pick("card", hw.mode, [["auto", "Automatic"], ["on", "Use it"], ["off", "Off"]], "The graphics card") })}</div>
    ${section("Room for", h`<dl>${Object.entries(d.examples || {}).map(([k, v]) => h`<div class="wide"><dt>${k.replace(/ → /g, " to ")}</dt><dd>${n(v, "person", "people")}</dd></div>`)}</dl>`)}
    ${jobs.length ? section("In the background", h`<div class="rows">${jobs.map((j) => row({ k: `${j.id}`, name: nm(j.label || j.kind), note: `${j.paused ? "Paused" : "Since"} ${j.paused ? "for somebody who is watching" : when(j.since)}` }))}</div>`) : ""}`;
};

// ---------- the network ----------
const mbit = (x) => (x == null ? "–" : `${x >= 9.95 ? Math.round(x).toLocaleString("en") : x >= 0.05 ? x.toFixed(1) : 0}\u00a0Mbit/s`);
const pair = (up, down, upSays, downSays) => numbers([{ of: 4, ic: "up", value: mbit(up), label: upSays }, { of: 4, ic: "down", value: mbit(down), label: downSays }]);
const about = (x) => (x < 1 ? "Not one" : x < 10 ? n(x, "person", "people") : `about ${n(x < 100 ? x : Math.floor(x / 10) * 10, "person", "people")}`);
const FILMS = { hd: ["desk", "In 1080p"], uhd: ["tv", "In 4K"], all: ["library", "As your movies are"] };
const measuredWhen = ({ last, failed, measuring }) => {
  if (measuring) return "Measuring now. It takes about 20 seconds.";
  const beside = !last ? "" : last.beside.watching ? `, while ${n(last.beside.watching, "person was", "people were")} watching` : last.beside.downloading ? ", while something was downloading" : "";
  return `${failed ? `It did not work ${ago(failed.at)}. ${failed.why} ` : ""}${last ? `Measured ${when(last.at)}${beside}${beside ? ". The line can do more than this" : ""}.` : "Not measured yet."} Aurora measures by itself once a week, at night when nobody watches.`;
};
const lineView = ({ live: l, video }) => h`
    ${section("Right now", h`${pair(l.now && l.now.out, l.now && l.now.in, "going out", "coming in")}<p class="still">Everything this computer sends and receives, at home too.</p>`)}
    ${section("What the line can do", h`${l.last ? pair(l.last.up, l.last.down, "upload", "download") : ""}<p class="still">${measuredWhen(l)}</p>
      <div class="ends start">${btn("measure", "Measure now", { cls: "white", off: !!l.measuring })}</div>`)}
    ${section("Room for", h`<div class="rows">
      ${(l.room || []).map((r) => row({ k: r.id, ic: FILMS[r.id][0], name: FILMS[r.id][1], note: `${r.own ? "Your files take" : "Usually"} ${mbit(r.mbps)} each`, value: about(r.people) }))}
      ${row({ to: "server/video", ic: "chip", name: "Converted at the same time", note: "When a device cannot play a movie, or its line is too slow", value: n(video.limit, "person", "people") })}</div>
      <p class="still">${l.room ? "People who watch over the internet, with a fifth of the upload kept free." : "Measure the line to see how many can watch over the internet."} Watching at home does not use the line.${l.busiest ? ` At the busiest in the last 30 days, people were sent ${mbit(l.busiest.mbps)} (${when(l.busiest.at)}).` : ""}</p>`)}`;

// How it is sent over: Linux only.
const lost = (l) => (!l ? "Not known" : l.recent ? `${l.recent.pct.toFixed(2)}% lately, ${l.sinceBoot.pct.toFixed(2)}% since it started` : `${l.sinceBoot.pct.toFixed(2)}% since it started`);
const sendingView = (d) => {
  const ready = d.helper.installed && d.helper.ready !== false;
  const setup = !ready || d.helper.outdated;
  const web = ready ? { default: ["Video also goes over HTTP/3", "The steady sending does not work there. HTTP/2 is the calmer choice.", "http2", "Use HTTP/2"], mine: ["Video goes over HTTP/2", "So the steady sending works for all of it.", "http3", "Allow HTTP/3 again"], hand: ["The web server has its own setting", "Somebody wrote it by hand. Aurora leaves it alone.", null] }[d.caddy] : null;
  return h`${section(d.on ? "Steady sending is on" : "Steady sending is off", h`<p class="lead">${d.on ? "Movies keep their speed when a little gets lost on the way." : "When a little gets lost on the way, movies slow down more than they need to."}</p>
    <div class="rows" data-k="set">
      ${row({ ic: "gauge", name: "Steady sending", note: d.helper.error || "Its technical name is BBR.", act: d.on ? btn("undo", "Turn off", { cls: "small quiet", off: !ready }) : btn("apply", "Turn on", { cls: "small glass", off: !ready }) })}
      ${web ? row({ k: "web", ic: "globe", name: web[0], note: web[1], act: web[2] ? btn(web[2], web[3], { cls: "small glass" }) : "" }) : ""}
      ${row({ ic: "again", name: "Sent twice because it got lost", note: lost(d.loss) })}</div>`)}
    ${setup ? section("Once, on the server", h`<p class="lead">Aurora may not change the network by itself. Run this there once.</p><pre>${d.setup}</pre><div class="ends start">${btn("copy", "Copy it", { cls: "glass" })}</div>`) : ""}`;
};
const networkView = (d) => h`${lineView(d)}${d.net.supported ? sendingView(d.net) : ""}`;
const NOW = "/api/admin/net/now";
// The line every 3 seconds; the rest when the page is opened, and after a press.
const loadNetwork = async (s) => {
  if (s.data && s.ui.whole) return { ...s.data, live: await call(NOW) };
  const [net, video, live] = await Promise.all([call("/api/admin/net"), call("/api/admin/encoding"), call(NOW)]);
  s.ui.whole = true;
  // (a speed takes two looks: the second one soon)
  return fillIn(s, { net, video, live }, live.now ? {} : { live: new Promise((r) => setTimeout(r, 1600)).then(() => call(NOW)) });
};
const measure = async (_, s) => {
  const w = s.data.live.watching;
  if (w && !await ask({ title: "Measure the line now?", text: `${n(w, "person is", "people are")} watching. It uses their line for about 20 seconds.`, yes: "Measure" })) return;
  await post("/api/admin/net/measure");
  return s.load({ quiet: true });
};
const SAID = { apply: "Steady sending is on", undo: "Back to how it was", http2: "Video goes over HTTP/2 now", http3: "HTTP/3 is allowed again" };
const net = (verb, title, text, yes) => async (_, s) => {
  if (!await ask({ title, text, yes })) return;
  await post(`/api/admin/net/${verb}`);
  toast(SAID[verb]);
  s.ui.whole = false;
  return s.load({ quiet: true });
};

// ---------- the apps ----------
const appView = (title, a, file) => {
  const { apk = {}, announced, problems = [] } = a;
  const real = problems.filter((p) => p.text !== apk.error);
  return section(title, h`<div class="rows">
    ${row({ lead: h`<i class="dot ${apk.error ? "" : a.level === "ok" ? "good" : "bad"}"></i>`, name: apk.error ? "No app to download yet" : `Version ${apk.versionName}`, note: apk.error ? "" : `Put here ${ago(apk.mtimeMs)}, ${bytes(apk.sizeBytes)}`, act: apk.error ? "" : h`<a class="btn small glass" href="${file}">Download</a>` })}
    ${real.map((p) => row({ k: p.text, name: p.text }))}</div>
    ${announced && announced.notes ? h`<p class="still">${announced.versionName === apk.versionName || apk.error ? "" : `Its news is about ${announced.versionName}. `}${announced.notes}</p>` : ""}`);
};
const appsView = (d) => h`<p class="lead">The apps on people's devices update themselves to what is here.</p>${appView("TV", d.tv, "/download")}${appView("Phone", d.phone, "/download/phone")}`;

// ---------- Clipwave ----------
const cwAddress = (d) => (d.publicUrl || location.origin).replace(/\/+$/, "") + (d.path || "/clipwave");
const clipwaveView = (d) => h`<p class="lead">A key lets the Clipwave app read the library and cut clips. In Clipwave, open Settings, then My server, and paste the address and a key.</p>
  <div class="rows">${row({ ic: "link", name: "Address", note: h`${cwAddress(d)}${cwAddress(d).startsWith("https://") ? "" : ". Clipwave needs one that begins with https"}`, act: btn("address", "Copy", { cls: "small glass" }) })}</div>
  ${section("Keys", h`${d.tokens.length ? h`<div class="rows">${d.tokens.map((t) => row({ k: t.id, name: nm(t.name), note: `Starts with ${t.start}, ${t.lastUsedAt ? `used ${ago(t.lastUsedAt)}` : "never used"}`, act: btn("remove", "Delete", { id: t.id, cls: "small quiet red", name: t.name }) }))}</div>` : h`<p class="still">No keys yet.</p>`}<div class="ends start">${btn("add", "Make a key", { cls: "white" })}</div>`)}`;
const newKey = (s) => {
  let token = null;
  return sheet(() => (token ? h`<h2>Your new key</h2><p>It is shown this once.</p><pre>${token}</pre>${buttons(btn("close", "Done", { cls: "glass" }), btn("copy", "Copy it", { cls: "white" }))}`
    : h`<form><h2>Make a key</h2><label class="field"><span>What is it for?</span><input name="name" maxlength="60" placeholder="Clipwave on my laptop" autocomplete="off"></label>${buttons(btn("close", "Cancel", { cls: "quiet" }), btn("make", "Make it", { cls: "white" }))}</form>`), {
    make: async ({ sheet: x }) => { ({ token } = await post("/api/admin/clipwave/tokens", { name: x.el.querySelector("input").value.trim() || "Clipwave" })); x.paint(); s.load({ quiet: true }); },
    copy: () => copy(token, "Key copied"),
  });
};

// ---------- what the server wrote ----------
const LOG = "/api/admin/logs";
const logView = (d, s) => {
  const shown = d.entries;
  return h`<div data-k="which">${words("level", s.ui.level || "warn", [["error", "Errors"], ["warn", "And warnings"], ["all", "Everything"]])}</div>
    ${seek(s, "Find a word")}
    ${shown.length ? h`<ol class="log" data-k="log">${shown.map((e) => h`<li data-k="${e.id}" class="${e.level}"><time>${when(e.t)}</time>${e.msg}</li>`)}</ol>
    <div class="ends start">${shown.length >= (s.ui.limit || 150) ? btn("more", "Show older", { cls: "quiet" }) : ""}${btn("copylog", "Copy for Claude", { cls: "glass" })}</div>` : h`<p class="still">${s.ui.q ? "Nothing with that word." : "Nothing wrong was written since Aurora started."}</p>`}`;
};
let typing = null;

export default {
  video: {
    title: "Converting video", up: "server", view: videoView, every: 10, load: () => call("/api/admin/encoding"),
    on: {
      max: async (v, s) => { await post("/api/admin/encoding", { maxEncodes: v === "auto" ? v : +v }); toast("Saved"); return s.load({ quiet: true }); },
      card: async (v, s) => { await post("/api/admin/encoding", { hwEncode: v }); toast("Saved"); return s.load({ quiet: true }); },
    },
  },
  network: {
    title: "Network", up: "server", view: networkView, every: 3, enter: (s) => { s.ui.whole = false; }, load: loadNetwork,
    on: {
      measure,
      apply: net("apply", "Turn on steady sending?", "New movies use it at once. Those already playing switch when they next connect.", "Turn on"),
      undo: net("undo", "Turn off steady sending?", "The network goes back to how it was.", "Turn off"),
      http2: net("http2", "Use HTTP/2 for video?", "The web server reloads. Nobody is interrupted.", "Use it"),
      http3: net("http3", "Allow HTTP/3 again?", "The web server reloads. Nobody is interrupted.", "Allow it"),
      copy: (_, s) => copy(s.data.net.setup),
    },
  },
  apps: { title: "TV and phone apps", up: "server", view: appsView, load: async () => { const [tv, phone] = await Promise.all([call("/api/admin/tv-app"), call("/api/admin/phone-app")]); return { tv, phone }; }, on: {} },
  clipwave: {
    title: "Clipwave keys", up: "server", view: clipwaveView, load: () => call("/api/admin/clipwave/tokens"),
    on: {
      address: (_, s) => copy(cwAddress(s.data), "Address copied"),
      add: (_, s) => { newKey(s); },
      remove: async (id, s, el) => {
        if (!await ask({ title: `Delete the key for ${el.dataset.name}?`, text: "What uses it stops working at once.", yes: "Delete", danger: true })) return;
        await del(`/api/admin/clipwave/tokens/${encodeURIComponent(id)}`);
        return s.load({ quiet: true });
      },
    },
  },
  log: {
    title: "Server log", up: "server", view: logView, every: 10,
    load: (s) => call(`${LOG}?level=${s.ui.level || "warn"}&limit=${s.ui.limit || 150}&q=${encodeURIComponent(s.ui.q || "")}`),
    on: {
      level: (id, s) => { s.ui.level = id; s.ui.limit = 150; return s.load(); },
      q: (v, s) => { s.ui.q = v; clearTimeout(typing); typing = setTimeout(() => s.live && s.load({ quiet: true }), 250); },
      more: (_, s) => { s.ui.limit = (s.ui.limit || 150) + 300; return s.load({ quiet: true }); },
      copylog: (_, s) => copy(s.data.entries.map((e) => `${new Date(e.t).toISOString()} ${e.level} ${e.msg}`).join("\n"), "Copied. Paste it to Claude"),
    },
  },
};
