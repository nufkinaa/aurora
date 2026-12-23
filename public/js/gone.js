// A title of the library whose file has gone (deleted, tidied up, replaced), met on an address
// or a card from before. The server says what it was (`was`) and where the same title is now
// (`now`): src/media/gonetitles.js. The person is told which one it is and stands on its page,
// where Play gets it again; the word that says so offers the same in one press.
import { toast } from "./ui.js";
import { state, isChild } from "./state.js";
import { api, forgetWarm } from "./api.js";
import { navigate } from "./router.js";

const nameOf = (w) => (w.season != null ? `${w.title} S${w.season} E${w.episode}` : w.title);
const canGet = (w) => !!(w && w.imdbId) && state.torrents !== false && !isChild();
const pageOf = (w) => `#/discover/${w.type === "show" ? "series" : "movie"}/${w.imdbId}`;

// Its page was asked for. -> where the title is now, or null (nobody knows it)
export const titleInstead = ({ was, now }) => (now ? `#/${was && was.type === "show" ? "show" : "movie"}/${now}` : canGet(was) ? pageOf(was) : null);
// Play was pressed. -> where to go instead, having said why (nothing to say when the same
// title plays from another file)
export const playInstead = ({ was, now }) => {
  if (now) return `#/play/${now}`;
  const words = `${was ? nameOf(was) : "That one"} isn't on Aurora any more`;
  if (!canGet(was)) { toast(words); return "#/"; }
  const at = was.season != null ? `?s=${was.season}&e=${was.episode}` : "";
  toast(words, null, { label: "Get it again", onClick: () => navigate(`${pageOf(was)}${at}${at ? "&" : "?"}save=1`) });
  return `${pageOf(was)}${at}`;
};
// The player is open on a file the server serves nothing of (its page was read a moment before
// the file went): asked once more, and the person is told as if Play had been pressed now.
export const askStillHere = async (player) => {
  forgetWarm("/api/item/");
  const gone = await api.item(player.item.id).then(() => null, (e) => (e && e.status === 404 ? e : null));
  if (gone && !player.exited) location.replace(playInstead(gone));
};
