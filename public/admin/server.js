// Server: its version, update and restart; what the checks found; repairs.
import { h, call, post, shared, forget, row, btn, section, later, ask, sheet, buttons, toast, copy, n, bytes, ago } from "/admin/core.js";
import { problems, fixing } from "/admin/waits.js";
import { restart, run, update } from "/admin/actions.js";
import { tiles } from "/admin/places.js";
import { busy } from "/admin/live.js";

const soft = (path, fallback = null) => call(path).catch((e) => { if (e.status === 403 || !e.status) throw e; return fallback; });

// ---------- the place ----------
const up = (sec) => (sec < 5400 ? n(Math.max(1, Math.round(sec / 60)), "minute") : sec < 2 * 86400 ? `${Math.round(sec / 3600)} hours` : `${Math.floor(sec / 86400)} days`);
const checksSay = (last) => {
  if (!last) return "The first round is still running";
  const bad = last.checks.filter((c) => c.status === "fail" || c.status === "warn").length;
  return bad ? `${n(bad, "thing")} to look at, checked ${ago(last.at)}` : `All ${last.checks.length} fine, checked ${ago(last.at)}`;
};
const lastCopy = (b) => (!b || b.enabled === false ? "Off" : b.running ? "Copying now" : b.snapshots.length ? `Last copy ${ago(b.snapshots[0].createdAt)}` : "No copy yet");
const serverView = (d, s) => {
  const sum = d.home.summary;
  const u = d.update || {};
  const alone = sum.restart && !sum.restart.supervised;
  const m = d.info && d.info.memory;
  const c = sum.numbers.converting;
  const last = d.healer && d.healer.last;
  const off = last ? last.checks.filter((x) => x.status === "fail" || x.status === "warn").length : 0;
  const newer = u.available || (sum.waiting.update && sum.waiting.update.available);
  const half = u.restartNeeded || (sum.waiting.update && !sum.waiting.update.available);
  return h`<div class="two"><div>
    <div class="room" data-k="fact"><p class="fact">Aurora ${sum.version}</p>
      <p class="still">${newer ? "A new version is ready." : half ? "The new version is here. Restart to use it." : u.error ? `Could not ask for a new version${u.error === "offline" ? "" : `: ${u.error}`}.` : "This is the newest version."} Running for ${up(sum.uptimeSec)}.</p>
      <div class="ends start">${newer ? btn("update", "Update now", { ic: "down", cls: "white" }) : ""}${btn("restart", "Restart", { ic: "again", cls: half && !newer ? "white" : "glass", off: alone })}${newer ? "" : btn("ask", "Look for a new version", { cls: "quiet" })}</div>
      ${!alone && busy(d.home) ? h`<p class="still">${busy(d.home)} A restart stops them for a few seconds.</p>` : ""}
      ${alone ? h`<p class="still">Restart is off: nothing on that computer would start Aurora again.</p>` : ""}</div>
    ${tiles("server", { "server/checks": last ? (off ? `${off} to look at` : "All fine") : "", "server/backups": d.backups && d.backups.snapshots.length ? ago(d.backups.snapshots[0].createdAt) : lastCopy(d.backups), "server/video": c && c.now ? `${c.now} now` : "" })}
    <div class="desk" data-k="how">${section("How it is", h`<div class="rows">
      ${row({ to: "server/checks", ic: "pulse", name: "Checks", note: checksSay(d.healer && d.healer.last) })}
      ${row({ to: "server/backups", ic: "past", name: "Backups", note: lastCopy(d.backups) })}
      ${c ? row({ to: "server/video", ic: "chip", name: "Converting video", note: c.now ? `For ${n(c.now, "person", "people")} now${c.most ? `, room for ${c.most}` : ""}` : `Nobody needs it now${c.most ? `. Room for ${c.most}` : ""}` }) : ""}</div>`)}</div>
    </div><div>
    ${section("Tell everybody", h`<label class="field"><span class="sr">Message</span><textarea data-input="text" maxlength="300" placeholder="Shows up on every open screen, for example: Restarting in five minutes"></textarea></label><div class="ends start">${btn("tell", "Send", { ic: "tell", cls: "glass", off: !(s.ui.text || "").trim() })}</div>`)}
    ${section("Something odd?", h`<p class="lead">Copies the state of everything as text. Paste it to Claude and say what you saw.</p><div class="ends start">${btn("report", "Copy a report for Claude", { ic: "copy", cls: "glass" })}</div>`)}
    ${m ? section("The computer", h`<dl>${[["Name", d.info.hostname], ["Processor", d.busy && d.busy.cpuPercent != null ? `${Math.round(d.busy.cpuPercent)}% busy, ${d.info.cpus} threads` : `${d.info.cpus} threads`], ["Memory", `${bytes(m.systemFree)} free of ${bytes(m.systemTotal)}`], ["Aurora uses", bytes(m.rss)], ["System", d.info.platform.replace("Windows_NT", "Windows")]].map(([k, v]) => h`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`) : ""}
    </div></div>`;
};

const lines = (all) => [...all].sort((a, b) => b.n * b.meanMs - a.n * a.meanMs).slice(0, 40)
  .map((r) => `${r.group}: ${r.n}, mean ${r.meanMs} ms, 95% ${r.p95Ms}, 99% ${r.p99Ms}, longest ${r.maxMs}${r.s5 ? `, ${r.s5} failed` : ""}${r.aborted ? `, ${r.aborted} left early` : ""}`).join("\n");
// Everything a helper needs to find a fault, as plain text.
const report = async () => {
  const get = (path) => soft(path).catch(() => null);
  const [home, healer, usage, server, metrics, health, backups, stores, encoding, drives, jobs, logs] = await Promise.all(["home", "healer", "usage", "server", "metrics", "health", "backups", "stores", "encoding", "drives"].map((x) => get(`/api/admin/${x}`)).concat(get("/api/downloads"), get("/api/admin/logs?level=warn&limit=60")));
  const part = (title, x) => (x == null || x === "" ? "" : `\n## ${title}\n${typeof x === "string" ? x : JSON.stringify(x, null, 1)}\n`);
  const s = home && home.summary;
  return [`# Aurora, ${new Date().toISOString()}`, s ? `Version ${s.version}, up ${up(s.uptimeSec)}. ${s.headline}. ${s.reason}` : "The server gave no summary.",
    part("Needs", s && s.needs), part("Minor", s && s.minor), part("Areas", s && s.areas.map((a) => `- ${a.label}: ${a.level}, ${a.line}`).join("\n")),
    part("Checks that are not fine", healer && healer.last && healer.last.checks.filter((c) => /fail|warn/.test(c.status))), part("Healer events", healer && healer.events && healer.events.slice(0, 20)),
    part("Watching", home && home.now), part("Downloads that are not finished", jobs && jobs.filter((j) => !/^(done|declined|canceled)$/.test(j.status)).slice(0, 30)),
    part("Drives", drives && drives.drives), part("Encoding", encoding), part("Backups", backups && { last: backups.last, drill: backups.drill, advice: backups.advice, count: backups.snapshots.length }),
    part("Stores with a problem", stores && stores.stores.filter((x) => x.safeMode || x.unsavedSince || x.failures)), part("Server", server), part("Health", health), part("Metrics", metrics && { ...metrics, requests: undefined }), part("Requests (the 40 that took the most time)", metrics && lines(metrics.requests)),
    part("Warnings and errors in the log", logs && logs.entries.map((e) => `${new Date(e.t).toISOString()} ${e.level} ${e.msg}`).join("\n")), part("Usage and app health", usage && usage.text)].join("\n").replace(/\n{3,}/g, "\n\n");
};

// ---------- the checks ----------
const findingView = (f) => h`<div class="finding"><p>${f.text || f.title}</p>${f.setting ? h`<p class="still">${f.setting}</p>` : ""}${f.did ? h`<p class="still">Aurora did: ${f.did}</p>` : ""}${f.ai ? h`<p class="still">Aurora thinks: ${f.ai}</p>` : ""}${f.press ? h`<div class="ends start">${btn("run", REPAIRS[f.press.action] ? REPAIRS[f.press.action][0] : f.press.label || "Fix it", { id: f.press.action, cls: "small glass" })}</div>` : ""}</div>`;
const checkRow = (c, open) => (c.findings && c.findings.length ? h`<details data-k="${c.id}"><summary><i class="dot ${c.status === "fail" ? "bad" : c.status === "ok" ? "good" : ""}"></i><span class="grow"><b>${c.name}</b><small>${c.summary}</small></span></summary>${c.findings.map(findingView)}</details>`
  : row({ k: c.id, lead: h`<i class="dot ${c.status === "fail" ? "bad" : c.status === "ok" ? "good" : ""}"></i>`, name: c.name, note: h`${c.summary}${c.detail && open ? h`<br>${c.detail}` : ""}` }));
const SAFE = { "profiles.json": "People and what they watched", "settings.json": "The settings" };
const checksView = (d) => {
  const last = d.healer.last;
  const sum = d.home.summary;
  const checks = last ? last.checks : [];
  const bad = checks.filter((c) => c.status === "fail" || c.status === "warn").sort((a, b) => (b.status === "fail") - (a.status === "fail"));
  const fine = checks.filter((c) => !bad.includes(c));
  const damaged = d.stores.stores.filter((x) => x.safeMode);
  const news = d.stores.recoveries.filter((r) => !r.safeMode && !r.acknowledged);
  const config = ((d.metrics && d.metrics.checks && d.metrics.checks.checks) || []).find((c) => c.id === "config");
  const minor = [...sum.minor.filter((m) => !bad.some((c) => c.name === m.title)), ...((config && config.problems) || []).map((p) => ({ id: `config-${p.key}`, title: "A line in config.json does nothing", why: p.message }))];
  const fixes = (d.healer.repairs || []).slice(0, 12);
  const { delivery } = d.alerts;
  return h`<div class="room" data-k="fact"><p class="fact">${bad.length ? `${n(bad.length, "thing")} to look at` : last ? "Everything is fine" : "Checking for the first time"}</p>
      <p class="still">${last ? `${n(checks.length, "check")}, last ${ago(last.at)}. ` : ""}They run every minute and fix what they safely can.</p>
      <div class="ends start">${btn("check", "Check now", { cls: "glass" })}</div></div>
    ${sum.needs.length ? section("Fix now", problems(sum.needs, "server/checks")) : ""}
    ${damaged.map((x) => section(`${SAFE[x.name] || x.name}: the file is damaged`, h`<p class="lead">It could not be read when Aurora started, and there was no good copy to put back. Nothing is saved to it until you decide. Put back a backup, or start it empty.</p><div class="ends start"><a class="btn white" href="#/server/backups">Put back a backup</a>${btn("fresh", "Start it empty", { id: x.name, cls: "quiet red" })}</div>`))}
    ${news.length ? section("Repaired by itself", h`<div class="rows">${news.map((r) => row({ k: `${r.at}${r.store}`, name: r.sentence || r.store, note: ago(r.at) }))}</div>${btn("ack", "I have read it", { cls: "more" })}`) : ""}
    ${bad.length ? section("Look at these", h`<div class="rows">${bad.map((c) => checkRow(c, true))}</div>`) : ""}
    ${minor.length ? section("Good to know", h`<div class="rows">${minor.map((m) => row({ k: m.id, name: m.title, note: m.why }))}</div>`) : ""}
    ${section("Alerts", h`<div class="rows">${row({ name: delivery.channels.length ? `They go to ${delivery.channels.join(" and ")}` : "They go nowhere", note: delivery.channels.length ? "When something breaks, and again when it is fixed." : "Nobody hears when something breaks. Set ntfy or Telegram in config.json.", act: delivery.channels.length ? btn("run", "Test", { id: "notify-test", cls: "small glass" }) : "" })}</div>`)}
    ${fixes.length || fine.length ? h`<section data-k="rest">${fixes.length ? h`<details data-k="fixes"><summary>What it fixed by itself<span class="val">${fixes.length}</span></summary><div class="rows">${fixes.map((r, i) => row({ k: `${r.at}-${i}`, name: REPAIRS[r.action] ? REPAIRS[r.action][0] : r.action, note: h`${r.why ? h`${r.why}. ` : ""}${ago(r.at)}${r.outcome === "failed" ? ". It did not work" : ""}` }))}</div></details>` : ""}
    ${fine.length ? h`<details data-k="fine"><summary>All fine<span class="val">${fine.length}</span></summary><div class="rows">${fine.map((c) => checkRow(c))}</div></details>` : ""}</section>` : ""}`;
};

// ---------- the repairs ----------
// The server's named jobs, in plain words: name, what it does, icon.
const REPAIRS = {
  rescan: ["Look for new files", "After you added, moved or deleted movies by hand.", "find"],
  "subs-backfill": ["Fetch missing subtitles", "Hebrew and English, for every title that has none. Can take long.", "subs"],
  "ratings-refresh": ["Ask again for age ratings", "What children may see depends on them.", "flag"],
  "daily-now": ["Do the nightly round now", "Title details, skip-intro times and the backup.", "clock"],
  "clear-images": ["Make the pictures again", "Deletes the small copies of posters. They come back as pages ask for them.", "film"],
  "clear-meta": ["Forget stored title details", "They are fetched again. The first pages are slower.", "bin"],
  "sweep-streams": ["Tidy up after movies", "Stops converting for people who left, and deletes what is left over.", "chip"],
  "jit-forget": ["Try difficult files again", "After you replaced a movie that would not play well.", "again"],
  "jit-forget-changed": ["Try replaced files again", "Only those whose file changed.", "again"],
  "patch-webtorrent": ["Repair the download part", "Harmless to run again.", "wrench"],
  "backup-now": ["Make a backup", "People, progress and settings.", "past"],
  "stream-test": ["Test converting on this computer", "After a new computer or a new ffmpeg.", "chip"],
  "self-test": ["Run all tests", "About a minute. It changes nothing.", "pulse"],
  versions: ["Show the tool versions", "Node, npm, git and ffmpeg.", "note"],
  "git-status": ["Show what version this is", "The last five changes, and files changed by hand.", "note"],
};
const GROUPS = [["Library", ["rescan", "subs-backfill", "ratings-refresh", "daily-now"]], ["When something looks wrong", ["clear-images", "clear-meta", "sweep-streams", "jit-forget", "patch-webtorrent"]], ["Tests", ["stream-test", "self-test", "versions", "git-status"]]];
const repairsView = (d) => {
  const have = new Map(d.actions.map((a) => [a.id, a]));
  return GROUPS.map(([title, ids]) => section(title, h`<div class="rows">${ids.filter((id) => have.has(id)).map((id) => row({ k: id, ic: REPAIRS[id][2], name: REPAIRS[id][0], note: REPAIRS[id][1], act: btn("run", "Do it", { id, cls: "small word" }) }))}</div>`));
};
const SURE = { "subs-backfill": { title: "Fetch missing subtitles?", text: "It can run for many minutes. Movies keep playing.", yes: "Fetch them" }, "clear-meta": { title: "Forget stored title details?", text: "Pages are slower until they are fetched again.", yes: "Forget them" } };

export default {
  server: {
    title: "Server", view: serverView, every: 30,
    load: async (s) => {
      const force = s.ui.force ? "?force=1" : "";
      s.ui.force = false;
      const [home, upd, info, healer, backups, busy] = await Promise.all([call("/api/admin/home"), soft(`/api/admin/update-check${force}`), soft("/api/admin/server"), soft("/api/admin/healer"), soft("/api/admin/backups"), soft("/api/admin/metrics")]);
      return { home, summary: home.summary, update: upd, info, healer, backups, busy };
    },
    on: {
      restart: (_, s) => restart(s), update: (_, s) => update(s),
      ask: async (_, s) => { s.ui.force = true; await s.load({ quiet: true }); const u = s.data.update || {}; toast(u.available ? "A new version is ready" : u.error ? "Could not ask for a new version" : "This is the newest version"); },
      text: (v, s) => { s.ui.text = v; s.draw(); },
      tell: (_, s) => {
        const message = s.ui.text.trim();
        const box = s.el.querySelector("textarea");
        box.value = s.ui.text = "";
        s.draw();
        later("Sending to everybody", async (keepalive) => { await call("/api/admin/broadcast", { method: "POST", body: { message }, keepalive }); if (!keepalive) toast("Everybody sees it now"); }, () => { s.ui.text = message; if (s.live) { s.el.querySelector("textarea").value = message; s.draw(); } });
      },
      report: async () => copyReport(await report()),
    },
  },
  checks: {
    title: "Checks", up: "server", view: checksView, every: 30, news: ["healer_update"],
    load: async () => { const [healer, alerts, stores, home, metrics] = await Promise.all([call("/api/admin/healer"), call("/api/admin/alerts"), call("/api/admin/stores"), call("/api/admin/home"), soft("/api/admin/metrics")]); return { healer, alerts, stores, home, metrics, summary: home.summary }; },
    on: {
      ...fixing,
      check: async (_, s) => { await post("/api/admin/healer/run"); await s.load({ quiet: true }); toast("Checked"); },
      ack: async (_, s) => { await post("/api/admin/stores/ack"); return s.load({ quiet: true }); },
      fresh: async (name, s) => {
        if (!await ask({ title: "Start it empty?", text: `Aurora goes on from an empty ${name} and saves to it again. The damaged file stays on the disk.`, yes: "Start it empty", danger: true, word: "EMPTY" })) return;
        await post(`/api/admin/stores/${encodeURIComponent(name)}/accept`);
        toast("Started empty");
        return s.load({ quiet: true });
      },
    },
  },
  repairs: {
    title: "Repairs", up: "server", view: repairsView, load: () => shared("/api/admin/actions", 600000).then((a) => (Array.isArray(a) ? { actions: a } : a)),
    on: { run: (id, s) => { forget("titles"); return run(id, s, { sure: SURE[id] }); } },
  },
};
// (a phone only lets a page copy right after a press: when the report took too long, one more press)
const copyReport = async (text) => {
  try { await navigator.clipboard.writeText(text); toast("Copied. Paste it to Claude"); } catch {
    sheet(() => h`<h2>The report is ready</h2>${buttons(btn("close", "Close", { cls: "glass" }), btn("copy", "Copy it", { cls: "white" }))}`, { copy: async ({ sheet: x }) => { await copy(text, "Copied. Paste it to Claude"); x.close(); } });
  }
};
