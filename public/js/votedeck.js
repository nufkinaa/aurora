// The cards of a room that is choosing (screens/group.js): one poster at a time, No, Maybe or Yes
// by button, by arrow key or by throwing the card. An answer counts here at once and is sent
// behind it; one the server did not take comes back on top.
import { el, posterImg, artUrl, toast, haptic, reducedMotion } from "./ui.js";
import { untilLeave } from "./router.js";
import { currentScope } from "./focus.js";
import { uiHit } from "./telemetry.js"; // [analytics]
import { addedLine, seenLine, cardMeta } from "./groupwords.js";

const VERDICTS = { no: { word: "No", ui: "group.no" }, maybe: { word: "Maybe", ui: "group.maybe" }, yes: { word: "Yes", ui: "group.yes" } };
const FAR = { x: 110, y: 100, fling: 0.55 }; // how far, or how fast, a card goes before it is an answer

// top: what stands above the cards. -> { node, update(room), mine(room) }
export const voteDeck = ({ top, onAdd, send, sent, done }) => {
  const words = (label, onclick, { ui = null } = {}) => el("button", { type: "button", class: "link-btn focusable", "data-ui": ui, onclick }, label);
  const count = el("span", { class: "deck-count" });
  const undoBtn = words("Undo", () => undo(), { ui: "group.undo" });
  const deck = el("div", { class: "deck" });
  const about = el("div", { class: "deck-about", "aria-live": "polite" });
  const node = el("div", { class: "vote" }, el("div", { class: "vote-top" }, top), el("div", { class: "deck-room" }, deck), about,
    el("div", { class: "vote-do" }, Object.entries(VERDICTS).map(([v, { word, ui }]) => el("button", { type: "button", class: `btn focusable${v === "yes" ? " btn-primary" : ""}`, "data-ui": ui, onclick: () => answer(v) }, word))),
    el("div", { class: "vote-foot" }, undoBtn, count, words("Add a title", onAdd, { ui: "group.add" })));

  // what was answered here and the server has not said back yet (null: taken back)
  const local = new Map();
  const saidTo = (room, key) => (local.has(key) ? local.get(key) : room.mine[key]) || null;
  const given = []; // what Undo takes back
  const nodes = new Map();
  const known = new Set();
  const warm = new Set();
  let queue = [];
  let total = 0;
  const width = () => (innerWidth > 1800 ? 780 : 480);

  const cardOf = (c) => {
    const n = el("div", { class: "deck-card" }, posterImg(c.poster, c.title, "card-poster", "card-fallback", { w: width(), eager: true }), el("b", { class: "deck-word", "aria-hidden": "true" }));
    drag(n, c);
    return n;
  };
  const paint = () => {
    const now = queue[0];
    undoBtn.disabled = !given.length;
    if (!now) return;
    count.textContent = `${total - queue.length + 1} of ${total}`;
    const want = queue.slice(0, 2);
    for (const [key, n] of nodes) if (!want.some((c) => c.key === key)) { nodes.delete(key); n.remove(); }
    want.forEach((c, i) => {
      let n = nodes.get(c.key);
      if (!n) nodes.set(c.key, (n = cardOf(c)));
      if (!n.isConnected) deck.prepend(n);
      n.classList.toggle("top", i === 0);
    });
    if (want.length > 1) deck.prepend(nodes.get(want[1].key));
    for (const c of queue.slice(2, 5)) if (c.poster && !warm.has(c.key)) { warm.add(c.key); new Image().src = artUrl(c.poster, width()); }
    if (about.dataset.key === now.key) return;
    about.dataset.key = now.key;
    const note = [addedLine(now.addedBy), seenLine(now.seenBy)].filter(Boolean).join(". ");
    about.replaceChildren(el("h1", { dir: "auto" }, now.title), el("p", { class: "deck-meta" }, [cardMeta(now), now.lib && "Ready to play"].filter(Boolean).join(" · ")),
      el("p", { class: "deck-line", dir: "auto" }, note || now.line || ""));
  };
  const throwOff = (n, v, { dx = 0, dy = 0 } = {}) => {
    n.classList.remove("top", "held");
    n.classList.add("gone");
    const word = n.querySelector(".deck-word");
    word.textContent = VERDICTS[v].word;
    word.style.opacity = 1;
    const far = Math.max(innerWidth, 600);
    if (reducedMotion()) n.style.opacity = "0";
    else n.style.transform = v === "maybe" ? `translate(${dx}px, ${innerHeight}px)` : `translate(${v === "yes" ? far : -far}px, ${dy * 1.5}px) rotate(${v === "yes" ? 18 : -18}deg)`;
    setTimeout(() => n.remove(), 420);
  };
  let chain = Promise.resolve();
  const answer = (v, from) => {
    const c = queue.shift();
    if (!c) return;
    local.set(c.key, v);
    given.push(c);
    const n = nodes.get(c.key);
    nodes.delete(c.key);
    deck.style.removeProperty("--pull");
    if (n) throwOff(n, v, from);
    haptic(10);
    paint();
    chain = chain.then(async () => {
      try { await send(c.key, v); }
      catch (e) { // not taken: the card comes back
        local.delete(c.key);
        if (given.includes(c)) given.splice(given.indexOf(c), 1);
        if (e.status !== 409) { queue.unshift(c); paint(); toast(e.message || "That answer wasn't saved."); }
      }
      sent();
    });
    if (!queue.length) done(); // (the last card is seen leaving)
  };
  const undo = () => {
    const c = given.pop();
    if (!c) return;
    local.set(c.key, null);
    queue.unshift(c);
    chain = chain.then(() => send(c.key, null).catch(() => {})).then(sent);
    paint();
  };

  const drag = (n, c) => {
    let from = null;
    let path = [];
    const word = n.querySelector(".deck-word");
    const moved = (e) => ({ dx: e.clientX - from.x, dy: e.clientY - from.y });
    n.addEventListener("pointerdown", (e) => {
      if (queue[0] !== c || e.button > 0) return;
      from = { x: e.clientX, y: e.clientY };
      path = [{ ...from, t: performance.now() }];
      try { n.setPointerCapture(e.pointerId); } catch {}
      n.classList.add("held");
    });
    n.addEventListener("pointermove", (e) => {
      if (!from) return;
      const { dx, dy } = moved(e);
      path = [...path.slice(-5), { x: e.clientX, y: e.clientY, t: performance.now() }];
      n.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx * 0.04}deg)`;
      const side = Math.abs(dx) > Math.max(0, dy) ? (dx > 0 ? "yes" : "no") : "maybe";
      const pull = Math.min(1, side === "maybe" ? Math.max(0, dy) / FAR.y : Math.abs(dx) / FAR.x);
      word.textContent = VERDICTS[side].word;
      word.style.opacity = pull;
      deck.style.setProperty("--pull", pull.toFixed(3)); // the next card comes up to meet it
    });
    const end = (e) => {
      if (!from) return;
      const { dx, dy } = moved(e);
      const ms = Math.max(1, performance.now() - path[0].t);
      const vx = (e.clientX - path[0].x) / ms;
      const vy = (e.clientY - path[0].y) / ms;
      from = null;
      n.classList.remove("held");
      const sideways = Math.abs(dx) >= Math.abs(dy) * 0.6;
      const v = e.type === "pointercancel" ? null
        : sideways && (dx > FAR.x || (vx > FAR.fling && dx > 30)) ? "yes"
        : sideways && (dx < -FAR.x || (vx < -FAR.fling && dx < -30)) ? "no"
        : dy > Math.abs(dx) && (dy > FAR.y || (vy > FAR.fling && dy > 30)) ? "maybe" : null;
      if (v) { uiHit(VERDICTS[v].ui); return answer(v, { dx, dy }); } // [analytics]
      n.style.transform = "";
      word.style.opacity = 0;
      deck.style.removeProperty("--pull");
    };
    n.addEventListener("pointerup", end);
    n.addEventListener("pointercancel", end);
  };
  const onKey = (e) => {
    if (!node.isConnected || currentScope() !== document.body || e.altKey || e.metaKey || e.ctrlKey) return;
    const v = { ArrowRight: "yes", ArrowLeft: "no", ArrowDown: "maybe" }[e.key];
    if (!v && e.key.toLowerCase() !== "z") return;
    e.preventDefault();
    e.stopPropagation();
    if (!v) return undo();
    if (queue.length) { uiHit(VERDICTS[v].ui); answer(v); } // [analytics]
  };
  addEventListener("keydown", onKey, true);
  untilLeave(() => removeEventListener("keydown", onKey, true));

  return {
    node,
    mine: (room) => Object.fromEntries(room.deck.map((c) => [c.key, saidTo(room, c.key)]).filter(([, v]) => v)),
    update: (room) => {
      // (the server says our own answers back: no longer only ours)
      for (const [k, v] of [...local]) if (v == null ? !room.mine[k] : room.mine[k] === v) local.delete(k);
      for (const c of room.deck) if (!known.has(c.key)) { known.add(c.key); if (!saidTo(room, c.key)) queue.push(c); }
      queue = queue.filter((c) => !saidTo(room, c.key)); // (answered on this person's other device)
      total = room.deck.length;
      paint();
    },
  };
};
