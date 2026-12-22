// What this person searched for lately: kept on the server, so every device
// shows the same; the browser's copy is there to paint at once. A list from
// before the move is handed over once. In Children mode there is no list: it is
// the parent's (the server gives none either, but this browser has its copy).
import { api } from "./api.js";
import { state } from "./state.js";
import { ls } from "./store.js";

const RECENT_KEY = "aurora-recent-searches";
const pid = () => (state.profile && state.profile.id) || "";
const key = () => (pid() ? `${RECENT_KEY}:${pid()}` : RECENT_KEY);
const child = () => !!(state.profile && state.profile.kids);
const read = () => (child() ? [] : ls.json(key()) || ls.json(RECENT_KEY, []));
const write = (list) => ls.setJson(key(), list.slice(0, 12));
// ("arr" on the way to "arrival" was not a search)
const cut = (x, all) => all.some((y) => y.length > x.length && y.toLowerCase().startsWith(x.toLowerCase()));
const without = (q) => read().filter((x) => x.toLowerCase() !== q.toLowerCase());

export const recents = {
  get: () => read().filter((x, i, all) => !cut(x, all)),
  load: async () => {
    if (!pid() || child()) return read();
    const local = read();
    let { items } = await api.recentSearches(pid());
    if (ls.get(`${key()}:moved`) !== "1") {
      if (!items.length) for (const q of [...local].reverse()) { try { ({ items } = await api.addRecentSearch(pid(), q)); } catch {} }
      ls.set(`${key()}:moved`, "1");
    }
    write(items);
    return items;
  },
  add: (q) => {
    if (!q || q.length < 2 || child()) return;
    if ((read()[0] || "").toLowerCase() === q.toLowerCase()) return;
    write([q, ...without(q)]);
    if (pid()) api.addRecentSearch(pid(), q).then(({ items }) => write(items)).catch(() => {});
  },
  remove: (q) => {
    write(without(q));
    if (pid()) api.removeRecentSearch(pid(), q).catch(() => {});
  },
};
