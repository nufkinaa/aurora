// What people sent: problem reports, and the films and shows they ask for.
import { h, nm, call, post, shared, forget, row, btn, words, empty, later, copy, ago, when, n, Fail } from "/admin/core.js";

const reportsNow = (s) => (s.data ? call : shared)("/api/admin/reports").then((d) => d.reports);
const from = (r) => {
  const c = r.context || {};
  const e = c.env || {};
  return [r.profile || "Somebody not signed in", c.title, e.app === "tv" || /TV/.test(c.ua || "") ? "on the TV" : e.app === "phone" ? "in the phone app" : ""].filter(Boolean);
};

// ---------- the list ----------
const reportsView = (all, s) => {
  const which = s.ui.which || "open";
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

// ---------- asked-for films and shows ----------
const requestsView = (all, s) => {
  const which = s.ui.which || "pending";
  const rows = all.filter((r) => (which === "pending" ? r.status === "pending" : r.status !== "pending")).sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || b.at - a.at);
  return h`${words("which", which, [["pending", "Waiting"], ["done", "Answered"]])}
    ${rows.length ? h`<div class="rows">${rows.slice(0, 100).map((r) => row({
      k: r.id, ic: r.type === "show" ? "tv" : "film", name: nm(r.title), note: h`${r.type === "show" ? "Show" : "Film"}, asked by ${nm(r.profile || "somebody")} ${ago(r.at)}${r.note ? h`. ${nm(`“${r.note}”`)}` : ""}`,
      value: which === "done" ? (r.status === "added" ? "added" : "turned down") : "",
      act: which === "pending" ? h`${btn("declined", "No", { id: r.id, cls: "small quiet" })}${btn("added", "It is in", { id: r.id, cls: "small glass" })}` : btn("pending", "Undo", { id: r.id, cls: "small quiet" }),
    }))}</div>` : empty(which === "pending" ? "Nobody is asking for anything." : "Nothing here yet.")}
    ${which === "pending" && rows.length ? h`<p class="still">When Aurora finds the title in the library it answers by itself.</p>` : ""}`;
};
const setRequest = (id, s, status) => {
  const r = s.data.find((x) => x.id === id);
  const was = r.status;
  r.status = status;
  s.draw();
  const send = (keepalive) => call(`/api/admin/requests/${id}/status`, { method: "POST", body: { status }, keepalive });
  if (status !== "declined") return send().catch((e) => { r.status = was; s.draw(); throw e; });
  later(`${r.title} was turned down`, send, () => { r.status = was; if (s.live) s.draw(); });
};

const which = (id, s) => { s.ui.which = id; s.draw(); };
const news = ["report_new", "request_new", "request_update"];
export default {
  reports: { title: "Problem reports", up: "", load: reportsNow, view: reportsView, on: { which }, news },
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
        s.back();
        later("The report is removed", (keepalive) => call(`/api/admin/reports/${id}`, { method: "DELETE", keepalive }).then(() => forget("reports")), () => {});
      },
    },
  },
  requests: {
    title: "Asked-for titles", up: "", view: requestsView, news,
    load: () => call("/api/requests"),
    on: { which, added: (id, s) => setRequest(id, s, "added"), declined: (id, s) => setRequest(id, s, "declined"), pending: (id, s) => setRequest(id, s, "pending") },
  },
};
