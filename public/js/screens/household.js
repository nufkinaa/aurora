// From people you know (#/household): what others told you to watch, with their
// face on it and what they wrote; and what you sent, with what came of it.
// It is reached from the row on Home; watching one, or "Not for me", clears it.
import { el, emptyState, restoreScrollY } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { card } from "../components.js";
import { navigate } from "../router.js";
import { track } from "../usage.js";
import { ROW_TITLE, fromLine, iso } from "../recommend.js";
import { warmMyList } from "../cardmenu.js";

const lastY = {}; // per page, for Back from a title
const BECAME = { sent: "has not looked yet", seen: "has looked at it", added: "has it in their list", watching: "is watching it", watched: "has watched it" };
const became = (p) => (p.loved ? "loved it" : BECAME[p.status] || BECAME.sent);
const EMPTY = {
  got: { title: "Nothing here yet", text: "When someone tells you to watch something, it waits for you here." },
  sent: { title: "You have not sent anything yet", text: "When you love something, send it to someone from its page." },
};
const face = (p) => el("span", { class: "hh-face", title: p.name, style: p.color ? { background: p.color } : null }, p.avatarImage ? el("img", { src: p.avatarImage, alt: "" }) : p.avatar || (p.name || "?")[0]);

export const renderHousehold = async (root, params = {}) => {
  if (!state.profile) { navigate("#/"); return; }
  const pid = state.profile.id;
  const page = params.tab === "sent" ? "sent" : "got";
  track("feat", { f: "hhrec-all" });
  warmMyList();
  const word = (id, label, href) => el("button", { type: "button", class: `focusable${id === page ? " on" : ""}`, "aria-pressed": String(id === page), "data-ui": "household.tab", onclick: () => { if (id !== page) location.replace(href); } }, label);
  const box = el("div", { class: "grid wides", "aria-busy": "true" }, ...Array.from({ length: 6 }, () => el("div", { class: "card wide", "aria-hidden": "true" }, el("div", { class: "card-pic skeleton" }))));
  const screen = el("div", { class: "screen browse in-order" },
    el("header", { class: "browse-head" }, el("h1", { class: "page-title" }, ROW_TITLE), el("div", { class: "words" }, word("got", "For you", "#/household"), word("sent", "You sent", "#/household/sent"))), box);
  root.append(screen);

  let items, faces;
  try {
    const [r, all] = await Promise.all([page === "sent" ? api.householdSent(pid) : api.household(pid), api.recommendPeople(pid, "", null).catch(() => ({}))]);
    items = r.items || [];
    faces = new Map((all.people || []).map((p) => [p.id, p]));
  } catch {
    box.replaceWith(emptyState({ title: "Can't reach Aurora", text: "Check your connection, or give it a moment.", action: { label: "Try again", ui: "household.retry", onclick: () => navigate(location.hash) } }));
    return;
  }
  if (!screen.isConnected) return;
  if (page === "got") api.householdSeen(pid).catch(() => {}); // looked at, all of it

  const make = (item, i) => {
    const { hh = {}, ...plain } = item;
    const people = (page === "sent" ? hh.to : hh.from) || [];
    const names = [...new Set(people.map((p) => p.name))];
    // (a title you sent is not a recommendation to you: no "Not for me")
    const node = card(page === "sent" ? { ...plain, meta: " " } : { ...plain, hh: { ...hh, unseen: false }, meta: fromLine(names) }, { wide: true, eager: i < 6 });
    const words = node.querySelector(".card-words");
    if (page === "sent") {
      words.querySelector(".card-meta").replaceWith(...people.slice(0, 4).map((p) => el("div", { class: "card-meta" }, `${iso(p.name)} ${became(p)}`)),
        ...(people.length > 4 ? [el("div", { class: "card-meta" }, `and ${people.length - 4} others`)] : []));
      node.setAttribute("aria-label", `${item.title}: ${people.map((p) => `${p.name} ${became(p)}`).join(", ")}`);
    } else {
      node.querySelector(".card-pic").append(el("span", { class: "hh-faces", "aria-hidden": "true" }, ...people.slice(0, 3).map((p) => face({ ...p, ...faces.get(p.id) }))));
      const said = people.filter((p) => p.note);
      words.append(...said.slice(0, 2).map((p) => el("p", { class: "hh-note", dir: "auto" }, p.note, said.length > 1 || people.length > 1 ? el("span", {}, ` ${iso(p.name)}`) : null)));
      node.setAttribute("aria-label", [item.title, fromLine(names), ...said.map((p) => `${p.name}: ${p.note}`)].join(", "));
    }
    return node;
  };
  const paint = () => box.replaceChildren(...(items.length ? items.map(make) : [emptyState({ ...EMPTY[page], action: { label: "Find something", href: "#/movies", ui: "mylist.browse" } })]));
  box.removeAttribute("aria-busy");
  paint();
  // "Not for me" on the last one
  box.addEventListener("aurora-shelf-changed", () => {
    const none = box.querySelector(".empty");
    if (!box.children.length) { items = []; paint(); } else if (none && box.querySelector(".card")) none.remove(); // (Undo)
  });
  if (lastY[page]) restoreScrollY(lastY[page]);
  return () => { lastY[page] = scrollY || 0; };
};
