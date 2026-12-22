// A franchise in order: the next part you have not seen stands first with its
// Play, then every part as it goes, numbered. Where there are two orders, the
// words on top switch them; the choice is the person's, kept on the server.
import { el, restoreScrollY, emptyState, viewWidth } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { track } from "../usage.js";
import { card } from "../components.js";
import { titleGrid, placeholders } from "../grid.js";
import { warmMyList } from "../cardmenu.js";
import { leadOf, leadGhost } from "../lead.js";

const lastY = new Map(); // franchise id -> where the list was left

// one of its parts, as every card and Play know a title
const asItem = (e) => ({
  id: e.onServer ? e.onServer.id : `disc:${e.imdbId}`, inLibrary: e.onServer ? e.onServer.id : null, source: e.onServer ? "downloaded" : "stream",
  imdbId: e.imdbId, type: e.type === "show" ? "show" : "movie", title: e.title, year: e.year, cover: e.cover || e.poster, poster: e.poster, rating: e.rating || null,
  synopsis: e.note || null, part: e,
});
const lineOf = ({ part: e }) => [e.position ? `Part ${e.position}` : null, e.optional ? "Optional" : null, e.year].filter(Boolean).join(" \u00b7 ");

export const renderFranchise = async (root, params = {}) => {
  const id = String(params.id || "");
  const pid = state.profile ? state.profile.id : null;
  const phone = viewWidth() <= 760;
  const title = el("h1", { class: "page-title", dir: "auto" }, "\u00a0");
  const orders = el("div", { class: "words", role: "group", "aria-label": "Order" });
  const next = el("div", {}, leadGhost());
  const list = el("div", { class: "grid" }, ...placeholders(phone ? 6 : 14));
  const screen = el("div", { class: "screen browse in-order" }, el("header", { class: "browse-head" }, title, orders), next, list);
  root.append(screen);
  track("feat", { f: "franchise_page" });
  warmMyList();

  let grid = null;
  const paint = (pg) => {
    document.title = `${pg.name} \u00b7 Aurora`;
    title.textContent = pg.name;
    orders.replaceChildren(...((pg.orders || []).length > 1 ? pg.orders : []).map((o) => el("button", {
      type: "button", class: `focusable${pg.order === o.id ? " on" : ""}`, "aria-pressed": String(pg.order === o.id), "data-ui": "franchise.order",
      onclick: (e) => {
        if (e.currentTarget.classList.contains("on")) return;
        track("feat", { f: `franchise_order_${o.id}` });
        if (pid) api.setFranchiseOrder(id, pid, o.id).catch(() => {});
        load(o.id);
      },
    }, o.label)));
    const parts = (pg.entries || []).map(asItem);
    const up = parts.find((x) => x.part.state === "started") || parts.find((x) => x.part.state !== "watched" && !x.part.optional);
    next.replaceChildren(...(up ? [leadOf(up, { small: [up.part.state === "started" ? "You started this one" : "Next for you", up.part.position ? `Part ${up.part.position}` : null].filter(Boolean).join(" \u00b7 "), label: "Next for you", place: "franchise" })] : []));
    if (grid) grid.stop();
    grid = titleGrid({ make: (x, i) => {
      const n = card(x, { words: lineOf, eager: i < 12 });
      if (x.part.state === "watched") { n.classList.add("seen"); n.setAttribute("aria-label", `${n.getAttribute("aria-label")}, watched`); }
      if (x.part.note) n.title = x.part.note;
      return n;
    } });
    grid.set(parts, { upTo: parts.length });
    screen.lastChild.replaceWith(grid.node);
    if (!parts.length) grid.say(emptyState({ text: "Nothing to show here.", compact: true }));
  };
  const load = async (order = null) => {
    try {
      const pg = await api.franchise(id, { profileId: pid, order });
      if (screen.isConnected) paint(pg);
    } catch (err) {
      if (!screen.isConnected || (grid && order)) return;
      next.replaceChildren();
      const gone = err && err.status === 404;
      title.textContent = gone ? "Not here" : "In order";
      screen.lastChild.replaceWith(gone
        ? emptyState({ title: "This server does not know that one", action: { label: "Search", href: "#/search", ui: "nav.search" } })
        : emptyState({ title: "Can't reach Aurora", text: "Check your connection, or give it a moment.", action: { label: "Try again", ui: "franchise.retry", onclick: () => load() } }));
    }
  };
  await load();
  if (lastY.get(id)) restoreScrollY(lastY.get(id));
  return () => { lastY.set(id, scrollY || 0); if (grid) grid.stop(); };
};
