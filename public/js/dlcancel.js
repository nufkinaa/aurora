// Stop getting something you asked for: the question, the call, the word. One place for the
// Downloads page and a title's page. It always asks: nobody loses an hour of waiting to one
// stray press.
import { toast, confirmSheet } from "./ui.js";
import { api } from "./api.js";
import { state, downloads } from "./state.js";

const nameOf = (job) => job.label || job.title;

// true once it is stopped; false when the person kept it or the server refused.
export const askCancelDownload = async (job) => {
  if (!state.profile) return false;
  const got = job.status === "downloading" ? Math.round((job.progress || 0) * 100) : 0;
  const sure = await confirmSheet({
    title: `Stop getting ${nameOf(job)}?`,
    text: `${got > 0 ? `It's ${got}% there. ` : ""}You can always ask for it again.${job.replaces ? " Your copy stays as it was." : ""}`,
    ok: "Stop", cancel: "Keep going",
  });
  if (!sure) return false;
  try {
    await api.downloadCancel(job.id, state.profile.id);
    downloads.delete(job.id); // (gone from every page at once; the server's own word follows)
    // (and this device no longer waits for it: "Download" was pressed before it was there)
    import("./offlineWish.js").then((w) => { const wish = w.wishFor(job); if (wish && wish.scope === "title") w.removeWish(wish.id); }).catch(() => {});
    dispatchEvent(new Event("aurora-downloads-local"));
    toast(`Stopped. ${nameOf(job)} isn't coming.`);
    return true;
  } catch (err) {
    toast((err && err.message) || "Couldn't stop it. Try again.");
    return false;
  }
};
