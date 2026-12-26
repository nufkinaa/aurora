// One title, large: what it is and Play. The best match of a search, the next
// film of a franchise.
import { el, icons, posterImg, backupPosterUrl, scoreMark, isPhone } from "./ui.js";
import { navigate } from "./router.js";
import { landscapeOf } from "./components.js";
import { openCardMenu } from "./cardmenu.js";
import { inMyList, setInMyList, canList } from "./mylist.js";
import { playButton, moreButton } from "./hero.js";
import { pageHref } from "./finds.js";
import { playNow, playWordOf } from "./playnow.js";
import { hereFacts } from "./formats.js";

const LEAD_W = 640;
const UI = { // what its controls are called, by where it stands
  search: { play: "search.best.play", list: "search.best.mylist", more: "search.best.more", open: "search.best.open" }, // data-ui
  franchise: { play: "franchise.next.play", list: "franchise.next.mylist", more: "franchise.next.more", open: "franchise.next.open" }, // data-ui
};
// episode: { season, episode, title } it is about. small: a line over the name.
// place: where it stands (UI, above). onLeave: something of it was pressed.
export const leadOf = (item, { episode = null, small = null, label = "Best match", place = "search", onLeave = () => {} } = {}) => {
  const ui = UI[place];
  const phone = isPhone();
  const show = item.type === "show";
  const page = pageHref(item, episode);
  const open = () => { onLeave(item); navigate(page); };
  const art = phone ? item.cover || item.poster || backupPosterUrl(item) : landscapeOf(item) || item.cover || item.poster;
  const play = playButton("Play", () => { onLeave(item); playNow(item, { episode, button: play }); }, { "data-ui": ui.play });
  if (!episode) playWordOf(item).then((word) => { if (word) play.lastElementChild.textContent = word; });
  const list = canList(item) && el("button", { type: "button", class: "btn btn-icon focusable", "data-ui": ui.list, onclick: () => setInMyList(item, !inMyList(item)) });
  const paintList = () => {
    if (!list) return;
    const on = inMyList(item);
    list.innerHTML = on ? icons.check : icons.plus;
    list.classList.toggle("on", on);
    list.setAttribute("aria-label", on ? "Remove from My List" : "Add to My List");
    list.title = list.getAttribute("aria-label");
  };
  paintList();
  const more = moreButton(null, { "data-ui": ui.more });
  more.onclick = (e) => openCardMenu(more, item, {}, { keys: e.detail === 0 });
  const facts = [
    scoreMark(item.rating),
    el("span", {}, show ? "Show" : "Movie"),
    item.year ? el("span", {}, String(item.year)) : null,
    ...(phone ? [] : (item.genres || []).slice(0, 2).map((g) => el("span", {}, g))),
    ...hereFacts(item),
  ].filter(Boolean);
  const story = item.synopsis || item.overview;
  // (on a phone they have a row of their own under the picture: beside it "Resume S3 E4" left no room for the rest)
  const acts = el("div", { class: "find-acts" }, play, list, more);
  const node = el("section", { class: `find-best${phone ? " slim" : ""}`, "aria-label": label },
    el("a", { class: "find-art focusable", href: page, "data-ui": ui.open, "aria-label": item.title, onclick: () => onLeave(item) },
      art ? posterImg(art, item.title, "card-poster", "card-fallback", { w: phone ? 240 : LEAD_W, eager: true, backup: item.cover || backupPosterUrl(item) }) : el("div", { class: "card-fallback" }, item.title)),
    el("div", { class: "find-say" },
      small ? el("div", { class: "find-small" }, small) : null,
      el("h2", { class: "find-title", dir: "auto", onclick: open }, item.title),
      episode
        ? el("div", { class: "find-episode" }, [`Season ${episode.season}`, episode.episode ? `Episode ${episode.episode}` : null].filter(Boolean).join(", "), episode.title ? el("span", { dir: "auto" }, episode.title) : null)
        : el("div", { class: "facts" }, ...facts),
      story && !episode ? el("p", { class: "find-story", dir: "auto" }, story) : null,
      phone ? null : acts),
    phone ? acts : null);
  node._item = item;
  node._paintList = paintList;
  return node;
};
export const leadGhost = (phone = isPhone()) => el("section", { class: `find-best${phone ? " slim" : ""}`, "aria-hidden": "true" },
  el("div", { class: "find-art skeleton" }),
  el("div", { class: "find-say" }, el("div", { class: "skeleton", style: "width:min(300px,90%);height:34px" }), el("div", { class: "skeleton", style: "width:min(190px,60%);height:18px;margin-top:16px" }), phone ? null : el("div", { class: "skeleton", style: "width:122px;height:54px;margin-top:26px" })),
  phone ? el("div", { class: "find-acts" }, el("div", { class: "skeleton btn-ghost" })) : null);

