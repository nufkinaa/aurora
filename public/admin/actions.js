// The things that take a while or stop everybody: restart, update, and the
// server's other named jobs. Each shows itself in a panel until it is done.
import { h, call, post, sheet, ask, btn, buttons, toast, forget, arc } from "/admin/core.js";
import { busy } from "/admin/live.js";

const nap = (t) => new Promise((r) => setTimeout(r, t));

// Until the new process answers. The old one still does for a moment.
const comeBack = async (before) => {
  const from = Date.now();
  while (Date.now() - from < 150000) {
    await nap(1200);
    try {
      const r = await fetch(`/api/ping?t=${Date.now()}`, { cache: "no-store" });
      if (!r.ok || Date.now() - from < 2500) continue;
      const d = await call("/api/admin/home");
      if (d.summary.uptimeSec * 1000 > Date.now() - from + 4000) continue;
      return { back: true, version: d.summary.version, changed: d.summary.version !== before };
    } catch {}
  }
  return { back: false };
};
const waitFor = async (s, said, before) => {
  s.stage = "away"; s.said = said; s.paint();
  const r = await comeBack(before);
  forget();
  s.stage = r.back ? "back" : "lost"; s.now = r; s.paint();
  return r;
};
const away = (s) => (s.stage === "away" ? h`${arc()}<h2>${s.said}</h2><p>This takes about half a minute. Movies carry on by themselves.</p>`
  : s.stage === "back" ? h`${arc("good")}<h2>Aurora is back</h2><p>Version ${s.now.version} is running.${s.now.changed ? " This page is still the old one: open it again to get the new one." : ""}</p>${buttons(s.now.changed ? btn("reload", "Open it again", { cls: "white" }) : btn("close", "Done", { cls: "white" }))}`
    : h`${arc("bad")}<h2>Aurora did not come back</h2><p>There was no answer for two and a half minutes. Look at the computer it runs on: is it on, and is Aurora started?</p>${buttons(btn("again", "Look again", { cls: "white" }))}`);
const common = (screen, before) => ({
  reload: () => location.reload(),
  again: ({ sheet: s }) => { waitFor(s, "Looking for Aurora", before); },
});

const cutsOff = (d) => (busy(d) ? `${busy(d)} Their movie stops for a few seconds, then carries on.` : "Nobody is watching.");
export const restart = async (screen) => {
  const { summary, ...d } = await call("/api/admin/home");
  if (!await ask({ title: "Restart Aurora?", text: cutsOff(d), yes: "Restart" })) return;
  const before = summary.version;
  try { await post("/api/admin/update/restart"); } catch (e) { if (e.status) { toast(e.message); return; } }
  const s = sheet(away, common(screen, before), { start: (x) => waitFor(x, "Restarting", before) });
  await s.done;
  if (screen && screen.live) screen.load({ quiet: true });
};
const version = async (screen) => {
  const sum = screen && screen.data && screen.data.summary;
  return sum ? sum.version : (await call("/api/admin/home")).summary.version;
};

// One of the server's jobs, followed to its end with its own words.
const follow = async (s, id, restarts, before) => {
  let lost = 0;
  while (s.el.isConnected) {
    let r;
    try { r = await call(`/api/admin/actions/runs/${encodeURIComponent(id)}`); lost = 0; } catch (e) {
      if (restarts) return waitFor(s, "Restarting", before);
      if (e.status === 404 || ++lost > 4) { s.run = { ...s.run, status: "lost" }; s.paint(); return; }
      await nap(1500);
      continue;
    }
    const pre = s.el.querySelector("pre");
    const low = !pre || pre.scrollTop + pre.clientHeight > pre.scrollHeight - 30;
    s.run = r; s.paint();
    if (low && s.el.querySelector("pre")) s.el.querySelector("pre").scrollTop = 1e6;
    if (r.status !== "running") {
      if (restarts && r.status === "ok" && /Restarting/.test(r.output || "")) return waitFor(s, "Restarting", before);
      return;
    }
    await nap(900);
  }
};
const running = (s) => {
  const r = s.run;
  const end = { ok: "Done", running: "Working on it", lost: "Aurora stopped answering" }[r.status] || "It did not work";
  return h`<h2>${r.title}</h2><p>${end}${r.status === "running" ? ". You can close this; it carries on." : "."}</p>${r.output ? h`<pre>${r.output}</pre>` : ""}${buttons(btn("close", r.status === "running" ? "Close" : "Done", { cls: r.status === "running" ? "glass" : "white" }))}`;
};
const RESTARTS = new Set(["restart", "update-all"]);
export const run = async (id, screen, { sure = null } = {}) => {
  if (id === "restart") return restart(screen);
  if (id === "notify-test") sure = { title: "Send a test alert?", text: "It goes to the phone the alerts go to.", yes: "Send it" };
  if (sure && !await ask(sure)) return;
  const before = RESTARTS.has(id) ? await version(screen) : null;
  const r = await post(`/api/admin/actions/${encodeURIComponent(id)}/run`);
  const first = r.run || r;
  const s = sheet((x) => (x.stage ? away(x) : running({ run: x.run || first })), common(screen, before), { start: (x) => { x.run = first; follow(x, first.id, RESTARTS.has(id), before); } });
  await s.done;
  forget();
  if (screen && screen.live) screen.load({ quiet: true });
};
export const update = async (screen) => run("update-all", screen, { sure: { title: "Update Aurora now?", text: `It fetches the new version and restarts. ${cutsOff(await call("/api/admin/home"))}`, yes: "Update" } });
