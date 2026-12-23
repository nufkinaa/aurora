// "Ready to watch" on Home (src/media/readyrow.js): what you asked for and that has come. A
// title goes from it by itself when you go on with it; its menu takes it off, with Undo.
import { toast } from "./ui.js";
import { state, downloads } from "./state.js";
import { api } from "./api.js";
import { shelfRow } from "./components.js";

// (a show's card stands for every episode of it that came)
const jobsOf = (item) => [...downloads.values()].filter((j) => j.mine && j.status === "done" && (j.libraryId === item.id || j.showId === item.id || (j.imdbId && j.imdbId === item.imdbId)));

export const readyRow = (title, items, opts = {}) => {
  const row = shelfRow(title, items, {
    ...opts,
    onRemove: async (item, node) => {
      const parent = node.parentNode;
      const anchor = node.nextSibling;
      const jobs = jobsOf(item);
      const pid = state.profile.id;
      const put = (on) => {
        if (!parent || !parent.isConnected) return;
        if (on) parent.insertBefore(node, anchor && anchor.isConnected ? anchor : null);
        else node.remove();
        parent.dispatchEvent(new CustomEvent("aurora-shelf-changed", { bubbles: true }));
      };
      const all = (undo) => Promise.all(jobs.map((j) => api.downloadDismiss(j.id, pid, undo)));
      put(false);
      try {
        await all(false);
        toast("Removed", null, { label: "Undo", onClick: () => all(true).then(() => put(true), () => toast("Couldn't undo that")) });
      } catch {
        put(true);
        toast("Couldn't remove it. Try again.");
      }
    },
  });
  if (row) row._live = true; // (patchShelf: its focused card is replaced too)
  return row;
};
