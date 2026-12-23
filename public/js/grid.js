// A grid of titles that stays light however long it is: a card is made when the
// page comes near it, and the next page is asked for the same way. Nothing that
// is on screen is ever made again.
import { el, icons, reducedMotion, debounce, viewWidth } from "./ui.js";
import { canList, inMyList, setInMyList } from "./mylist.js";

const STEP = 36; // cards made at a time
const first = () => (viewWidth() <= 760 ? 15 : STEP); // …and before the page is first seen: a phone's screen full
const AHEAD = "1500px 0px"; // how long before the end of what is made

export const placeholders = (n) => Array.from({ length: n }, () => el("div", { class: "card", "aria-hidden": "true" }, el("div", { class: "card-pic skeleton" })));

// make(item, i) -> its card. more(): the page is near the end of the list (the
// screen asks for more, or does nothing).
// The cards lie in sheets of whole rows: a sheet far from the screen costs the
// browser nothing, so the five thousandth poster scrolls like the first.
export const titleGrid = ({ make, more = null }) => {
  const box = el("div", { class: "grids" });
  const end = el("div", { class: "grid-end" });
  const node = el("div", { class: "grid-host" }, box, end);
  let items = [];
  let made = 0;
  let ghosts = [];
  let per = 96; // cards on a sheet: whole rows
  const nodes = new Map(); // item -> card

  const sheet = () => {
    const first = box.firstElementChild;
    const s = el("div", { class: "grid" });
    // (the first one is full by now: how high a sheet is while nobody looks at it)
    if (first) {
      const high = `auto ${first.offsetHeight - 2 * parseFloat(getComputedStyle(first).paddingTop)}px`;
      s.style.containIntrinsicHeight = high;
      if (!first.style.containIntrinsicHeight) first.style.containIntrinsicHeight = high;
    }
    box.append(s);
    return s;
  };
  const measure = () => {
    const first = box.firstElementChild;
    const cols = first && first.isConnected ? getComputedStyle(first).gridTemplateColumns.split(" ").length : 0;
    if (cols) per = cols * Math.ceil(80 / cols);
  };
  // every sheet full but the last
  const level = () => {
    for (let s = box.firstElementChild; s; s = s.nextElementSibling) {
      while (s.childElementCount > per) (s.nextElementSibling || sheet()).prepend(s.lastElementChild);
      for (let next = s.nextElementSibling; next && s.childElementCount < per; next = s.nextElementSibling) {
        if (next.firstElementChild) s.append(next.firstElementChild); else next.remove();
      }
    }
    box.classList.toggle("long", box.childElementCount > 1);
  };
  const append = (cards) => {
    if (!cards.length) return;
    let s = box.lastElementChild || sheet();
    if (made > 80) measure();
    for (const c of cards) {
      if (s.childElementCount >= per) s = sheet();
      s.append(c);
    }
    level();
  };

  const make1 = (item, i) => { const n = make(item, i); nodes.set(item, n); return n; };
  const fill = (to) => {
    if (made >= items.length) return;
    const upTo = Math.min(items.length, to);
    const cards = [];
    for (; made < upTo; made++) cards.push(make1(items[made], made));
    for (const g of ghosts) g.remove();
    append([...cards, ...ghosts]);
  };
  let io = null;
  const look = () => { if (io) { io.unobserve(end); io.observe(end); } }; // (asks again while the end is still near)
  const near = () => {
    if (made < items.length) { fill(made + STEP); look(); } else if (more) more();
  };
  if (typeof IntersectionObserver === "function") {
    io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) near(); }, { rootMargin: AHEAD });
    io.observe(end);
  }
  const onResize = debounce(() => { if (box.childElementCount > 1) { measure(); level(); } }, 200);
  addEventListener("resize", onResize);
  return {
    node, box,
    get items() { return items; },
    get made() { return made; },
    nodeOf: (item) => nodes.get(item) || null,
    // a new list. upTo: how many cards the reader had when they left
    set: (list, { upTo = 0 } = {}) => {
      items = [...list];
      made = 0;
      nodes.clear();
      ghosts = [];
      box.replaceChildren();
      end.replaceChildren();
      box.classList.remove("stale", "long");
      fill(Math.max(first(), upTo));
      look();
    },
    add: (list) => { items.push(...list); if (made < first()) fill(first()); look(); },
    drop: (item) => {
      const i = items.indexOf(item);
      if (i < 0) return;
      items.splice(i, 1);
      if (i < made) made--;
      const n = nodes.get(item);
      nodes.delete(item);
      if (n) n.remove();
      level();
      look();
    },
    put: (item, at) => {
      const i = Math.min(at, items.length);
      items.splice(i, 0, item);
      if (i > made) return;
      made++;
      const before = items[i + 1] ? nodes.get(items[i + 1]) : null;
      const n = make1(item, i);
      if (before) { before.before(n); level(); } else append([n]);
    },
    swap: (item, next) => {
      const i = items.indexOf(item);
      if (i < 0) return;
      items[i] = next;
      const old = nodes.get(item);
      nodes.delete(item);
      if (old) old.replaceWith(make1(next, i));
    },
    // the real shape of what is on its way (0: it came, or it will not)
    wait: (n) => {
      for (const g of ghosts) g.remove();
      ghosts = n > 0 ? placeholders(n) : [];
      append(ghosts);
    },
    say: (...what) => end.replaceChildren(...what.filter(Boolean)),
    look,
    stop: () => { if (io) io.disconnect(); io = null; onResize.cancel(); removeEventListener("resize", onResize); },
  };
};

// The cards that are on screen glide to where `change` puts them.
export const glide = (box, change) => {
  if (reducedMotion() || !box.animate) return change();
  const vh = innerHeight;
  const was = new Map();
  for (const n of box.querySelectorAll(".card")) {
    const r = n.getBoundingClientRect();
    if (r.bottom > 0 && r.top < vh * 1.5) was.set(n, r);
    else if (r.top >= vh * 1.5) break;
  }
  change();
  for (const [n, a] of was) {
    if (!n.isConnected) continue;
    const b = n.getBoundingClientRect();
    if (a.left === b.left && a.top === b.top) continue;
    n.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: "none" }], { duration: 300, easing: "cubic-bezier(.22, .8, .24, 1)" });
  }
};

// A mouse over a poster: one press puts it on My List or takes it off. (Touch
// has the hold menu; the keyboard has the menu key.)
export const quickList = (node, item) => {
  if (!canList(item) || !matchMedia("(hover: hover)").matches) return node;
  const b = el("span", { class: "quick", role: "button", "data-ui": "card.quicklist" });
  const paint = () => {
    const on = inMyList(item);
    b.innerHTML = on ? icons.check : icons.plus;
    b.title = on ? "Remove from My List" : "Add to My List";
    b.setAttribute("aria-label", b.title);
    b.classList.toggle("on", on);
  };
  paint();
  b.addEventListener("pointerdown", (e) => e.stopPropagation());
  b.addEventListener("click", (e) => { e.stopPropagation(); setInMyList(item, !inMyList(item)); });
  node._paintQuick = paint;
  node.querySelector(".card-pic").append(b);
  return node;
};
// (a title went on or off the list somewhere: its button follows)
export const repaintQuick = (box) => { for (const n of box.querySelectorAll(".card")) if (n._paintQuick) n._paintQuick(); };
