// Play from a list: what is here starts, what is not opens its page with Play
// pressed, a show goes on where you are in it (title/data.js: one rule for the
// title's page and for every other Play).
import { navigate } from "./router.js";
import { playHref, pageHref } from "./finds.js";
import { openTitle, placeIn, playWord } from "./title/data.js";

// `inLibrary` says it is here, whichever list the title came from
export const placed = (it) => (it.inLibrary || it.source === "stream" || !it.id || /^(torrent\||disc:)/.test(String(it.id)) ? it : { ...it, inLibrary: it.id });

export const playNow = async (item, { episode = null, button = null } = {}) => {
  const it = placed(item);
  const href = playHref(it, episode);
  if (href) return navigate(href);
  if (button) button.classList.add("busy");
  try {
    const { ep } = await placeOf(it);
    navigate(ep && ep.local ? `#/play/${encodeURIComponent(ep.local.id)}` : ep && it.imdbId ? playHref({ ...it, inLibrary: null }, ep) : pageHref(it));
  } catch { navigate(pageHref(it)); }
};

const placeOf = async (it) => {
  const t = await openTitle({ source: "library", type: it.type, id: it.inLibrary });
  if (t.gone !== undefined) throw t.gone || new Error("gone");
  return placeIn(t);
};
// What Play will do, in words, for a title that is here ("Resume S3 E4").
export const playWordOf = (item) => {
  const it = placed(item);
  return it.inLibrary ? placeOf(it).then(playWord, () => null) : Promise.resolve(null);
};
