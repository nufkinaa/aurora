// A person's face, wherever one is drawn: their photo, or the character they chose on their colour.
// The characters are pictures of our own (tools/faces, facelist.js), each known by one emoji.
import { el, reducedMotion } from "./ui.js";
import { FACES, FACES_V } from "./facelist.js";

const plain = (s) => String(s || "").replace(/\uFE0F/g, "");
const byId = new Map(FACES.map((f) => [plain(f.id), f]));
export const characterOf = (emoji) => byId.get(plain(emoji)) || null;
// `px`: how large it stands on the page
const fileOf = (name, px = 42) => `/faces/${name}${px * (window.devicePixelRatio || 1) > 140 ? "" : "-s"}.webp?v=${FACES_V}`;

// Puts the face into a node that is already there; the colour goes behind it.
export const fillAvatar = (node, p, { px = 42, lazy = false } = {}) => {
  const art = p.avatarImage ? null : characterOf(p.avatar);
  node.style.background = p.avatarImage ? "" : p.color || (art && art.colour) || "";
  if (art) node.dataset.art = art.name; else delete node.dataset.art;
  const words = () => p.avatar || (p.name || "").slice(0, 1);
  node.replaceChildren(p.avatarImage || art
    ? el("img", { src: p.avatarImage || fileOf(art.name, px), alt: "", draggable: "false", decoding: "async", loading: lazy ? "lazy" : null, onerror: art ? () => node.replaceChildren(words()) : null })
    : words());
  return node;
};
export const avatarOf = (p, { cls = "avatar", title = null, ...how } = {}) => fillAvatar(el("span", { class: cls, title, "aria-hidden": "true" }), p, how);

// ---------- now and then somebody blinks ----------
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const blink = async (node) => {
  if (!node || !node.dataset.art || node.dataset.busy || reducedMotion()) return;
  node.dataset.busy = "1";
  let lid = node.querySelector(".lid");
  if (!lid) {
    lid = el("img", { class: "lid", alt: "", src: `/faces/${node.dataset.art}-b.webp?v=${FACES_V}` });
    node.append(lid);
    await lid.decode().catch(() => lid.remove());
  }
  for (let times = Math.random() < 0.25 ? 2 : 1; times > 0; times--) {
    node.classList.add("shut");
    await wait(130);
    node.classList.remove("shut");
    await wait(140);
  }
  delete node.dataset.busy;
};
// One clock for a whole page of faces: somebody in sight, every few seconds, and whoever is pointed at.
export const alive = (root) => {
  if (reducedMotion()) return root;
  const next = () => setTimeout(() => {
    if (!root.isConnected) return;
    if (!document.hidden) {
      const seen = [...root.querySelectorAll(".avatar[data-art]")].filter((n) => { const b = n.getBoundingClientRect(); return b.width > 50 && b.bottom > 0 && b.top < innerHeight; });
      blink(seen[Math.floor(Math.random() * seen.length)]);
    }
    next();
  }, 1700 + Math.random() * 3200);
  next();
  const hello = (e) => { const n = e.target.closest && e.target.closest("button, a"); if (n && n !== hello.last) { hello.last = n; blink(n.querySelector(".avatar[data-art]")); } };
  root.addEventListener("pointerover", hello);
  root.addEventListener("focusin", hello);
  return root;
};
