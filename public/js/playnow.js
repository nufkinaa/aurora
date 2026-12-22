// Play from a list: what is here starts, what is not opens its page with Play
// pressed, a show goes on where you are in it.
import { api } from "./api.js";
import { state, refreshProgress } from "./state.js";
import { navigate } from "./router.js";
import { playHref, pageHref, nextEpisode } from "./finds.js";

// `inLibrary` says it is here, whichever list the title came from
export const placed = (it) => (it.inLibrary || it.source === "stream" || !it.id || /^(torrent\||disc:)/.test(String(it.id)) ? it : { ...it, inLibrary: it.id });

export const playNow = async (item, { episode = null, button = null } = {}) => {
  const it = placed(item);
  const href = playHref(it, episode);
  if (href) return navigate(href);
  if (button) button.classList.add("busy");
  try {
    const [whole] = await Promise.all([api.item(it.inLibrary), refreshProgress().catch(() => {})]);
    const next = nextEpisode(whole.item || whole, state.progress);
    navigate(next ? `#/play/${encodeURIComponent(next.id)}` : pageHref(it));
  } catch { navigate(pageHref(it)); }
};
