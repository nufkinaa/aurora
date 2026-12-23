// Problem reports: what people sent, one by one.
import { h, nm, call, post, shared, forget, row, btn, words, empty, later, copy, ago, when, n, Fail } from "/admin/core.js";
import { gone } from "/admin/waits.js";

const reportsNow = (s) => (s.data ? call : shared)("/api/admin/reports").then((d) => d.reports);
const from = (r) => {
  const c = r.context || {};
  const e = c.env || {};
  return [r.profile || "Somebody not signed in", c.title, e.app === "tv" || /TV/.test(c.ua || "") ? "on the TV" : e.app === "phone" ? "in the phone app" : ""].filter(Boolean);
};

// ---------- the list ----------
const reportsView = (reports, s) => {
  const which = s.ui.which || "open";
  const all = reports.filter((r) => !gone.has(r.id));
  const rows = all.filter((r) => r.status === which);
  return h`${words("which", which, [["open", `Open${all.some((r) => r.status === "open") ? ` ${all.filter((r) => r.status === "open").length}` : ""}`], ["closed", "Fixed"]])}
    ${rows.length ? h`<div class="rows">${rows.slice(0, 100).map((r) => row({ to: `reports/${r.id}`, ic: "flag", name: nm(r.text), note: h`${from(r).map((x, i) => h`${i ? ", " : ""}${nm(x)}`)}, ${ago(r.at)}` }))}</div>`
      : empty(which === "open" ? "Nobody has a problem right now." : "Nothing here yet. A report you mark as fixed moves here.")}`;
};

// ---------- one report ----------
let trail = null;
const reportText = (r) => {
  const { trail: steps, env, player, reqs, ...rest } = r.context || {};
  return [`Problem report from ${r.profile || "somebody"}, ${new Date(r.at).toISOString()} (${r.status})`, "", r.text, "",
    trail.trailText({ trail: steps || [], env, player, reqs: reqs || [] }), "", "Everything else it carried:", JSON.stringify(rest, null, 1)].join("\n");
};
const facts = (rows) => h`<dl>${rows.map(([k, v]) => h`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const reportView = (r) => {
  const c = r.context || {};
  const steps = c.trail || [];
  const device = [...trail.factRows(c.env), ...(c.env ? [] : [["Browser", c.ua]]), ["Page", c.route], ["Aurora", c.version], ["Address", r.ip]].filter(([, v]) => v);
  const player = trail.playerRows(c.player);
  const errors = c.errors || [];
  return h`<p class="said-by">${nm(r.profile || "Somebody not signed in")}, ${when(r.at)}${c.title ? h`, about ${nm(c.title)}` : ""}</p>
    <p class="quote" dir="auto">${r.text}</p>
    ${r.replace && r.replace.status ? h`<p class="lead">They asked for another copy: ${r.replace.status}.</p>` : ""}
    <div class="ends start">${btn("fixed", r.status === "open" ? "Mark as fixed" : "Open it again", { cls: r.status === "open" ? "white" : "glass" })}${btn("claude", "Copy for Claude", { cls: "glass" })}${btn("remove", "Remove", { cls: "quiet red" })}</div>
    <section data-k="about">
    ${errors.length ? h`<details open><summary>${n(errors.length, "error")} on their screen</summary><pre>${errors.join("\n")}</pre></details>` : ""}
    ${steps.length ? h`<details><summary>What they did just before</summary><ol class="steps">${steps.map((e) => h`<li class="${trail.trailLevel(e)}"><span>${trail.trailAgo(e.t)}</span>${trail.trailLine(e)}</li>`)}</ol></details>` : ""}
    ${player.length ? h`<details><summary>The player</summary>${facts(player)}</details>` : ""}
    ${device.length ? h`<details><summary>Their device</summary>${facts(device)}</details>` : ""}</section>`;
};

const which = (id, s) => { s.ui.which = id; s.draw(); };
export default {
  reports: { title: "Problem reports", up: "", load: reportsNow, view: reportsView, on: { which }, news: ["report_new"] },
  report: {
    title: "Problem report", up: "reports", view: reportView,
    load: async (s) => {
      trail = trail || await import("/js/trail-core.js");
      const r = (await reportsNow(s)).find((x) => x.id === s.args[0]);
      if (!r) throw new Fail("This report was removed.", 404);
      return r;
    },
    on: {
      fixed: async (_, s) => {
        const status = s.data.status === "open" ? "closed" : "open";
        await post(`/api/admin/reports/${s.data.id}/status`, { status });
        forget("reports");
        s.data.status = status;
        if (status === "closed" && s.live) s.back(); else s.draw();
      },
      claude: (_, s) => copy(reportText(s.data), "Copied. Paste it to Claude"),
      remove: (_, s) => {
        const { id } = s.data;
        gone.add(id);
        forget("reports");
        s.back();
        later("The report is removed", (keepalive) => call(`/api/admin/reports/${id}`, { method: "DELETE", keepalive }), () => { gone.delete(id); s.again(); });
      },
    },
  },
};
