// Settings, Watching: what happens by itself while you watch, what Aurora knows you like, and
// what it remembers you watched.
import { el, icons, toast, confirmSheet, emptyState, posterImg, backupPosterUrl, initials, openDialog } from "../ui.js";
import { state, setPersonPref, refreshProgress, trailersWanted } from "../state.js";
import { api } from "../api.js";
import { playerPrefs } from "../store.js";
import { untilLeave } from "../router.js";
import { openItem } from "../components.js";
import { goLine, switchLine, part, later, prefNow, savePref, sinceWords, hasYou } from "./lines.js";

// ---------- people whose recommendations you muted ----------
const openMuted = (settings, line) => {
  const list = el("div", {});
  const paint = () => {
    const muted = settings.people.filter((p) => p.muted);
    line.show(muted.length ? String(muted.length) : "Nobody");
    if (!muted.length) return d.close();
    list.replaceChildren(...muted.map((p) => el("div", { class: "line" }, el("b", { dir: "auto" }, p.name),
      el("button", { type: "button", class: "btn small quiet focusable", "data-ui": "settings.hh.mute", "aria-label": `Hear from ${p.name} again`, onclick: async () => {
        const rest = settings.people.filter((x) => x.muted && x.id !== p.id).map((x) => x.id);
        try { settings.people = (await api.setHouseholdSettings(state.profile.id, { muted: rest })).people || []; paint(); }
        catch (e) { toast((e && e.message) || "Couldn't save that. Try again."); }
      } }, "Hear from them again"))));
  };
  const d = openDialog({ title: "Muted", sub: "What they recommend does not reach you. They aren't told.", size: "s", body: [list] });
  paint();
};
const recommendations = async () => {
  let s = null;
  try { s = await api.householdSettings(state.profile.id); } catch {}
  if (!s) return [];
  const people = s.people || [];
  const muted = people.filter((p) => p.muted).length;
  const line = muted > 0 && goLine({ label: "People you muted", value: String(muted), ui: "settings.link", do: () => openMuted({ people }, line) });
  if (line) line.hidden = !s.on;
  return [
    switchLine({ label: "Let people recommend to you", note: "Movies and shows from the others here, on your Home.", on: s.on, ui: "settings.recommend", set: async (on) => { await api.setHouseholdSettings(state.profile.id, { on }); if (line) line.hidden = !on; } }),
    goLine({ label: "What you recommended", note: "And what came of it.", to: "#/household/sent", ui: "settings.hh.sent" }),
    line,
  ];
};

export const watching = () => {
  const kid = !!state.profile.kids;
  // (what is yours stands on You, where there is one: screens/you.js)
  const like = hasYou() ? part("From people here") : part("What you like",
    goLine({ label: "Your taste", note: "Pick a few you loved. Home learns from them.", to: "#/taste", ui: "settings.taste" }),
    goLine({ label: "What you've watched", to: "#/preferences/watched", ui: "settings.history" }),
    goLine({ label: "Your year in Aurora", note: "Your hours, your number one, and what kind of viewer you are.", to: "#/wrapped", ui: "settings.wrapped" }));
  return [
    part(null,
      switchLine({ label: "Play the next episode by itself", note: "It starts a few seconds after the credits begin.", on: playerPrefs.get("autoplayNext", true), ui: "settings.next", set: (on) => { playerPrefs.set("autoplayNext", on); setPersonPref("autoplayNext", on); } }),
      switchLine({ label: "Always skip intros", note: "Recaps too. You can always go back.", on: prefNow("skipIntros", false) === true, ui: "settings.skipintros", set: (on) => savePref({ skipIntros: on }) }),
      !kid && switchLine({ label: "Have the next episode ready", note: "Aurora fetches it while you watch, so it starts at once.", on: prefNow("smartDownloads", true) !== false, ui: "settings.smartnext", set: (on) => savePref({ smartDownloads: on }) }),
      switchLine({ label: "Trailers on Home", note: "On a TV, a computer or a tablet, what Aurora suggests shows its trailer after a few seconds, without sound.", on: trailersWanted(), ui: "settings.trailers", set: (on) => savePref({ homeTrailers: on }) })),
    kid ? !hasYou() && like : later(like, recommendations()),
  ];
};

// ---------- what you've watched ----------
const PAGE = 40;
const UNDO_MS = 6000;
export const watched = async () => {
  const id = state.profile.id;
  const kid = !!state.profile.kids;
  let items = null;
  try { items = (await api.watchHistory(id)).items || []; } catch {}
  if (!items) return [emptyState({ title: "Can't reach Aurora", text: "Check your connection, or give it a moment.", action: { label: "Try again", onclick: () => dispatchEvent(new HashChangeEvent("hashchange")) } })];
  const nothing = () => emptyState({ title: "Nothing here", text: "What you watch shows up here, and only you see it." });
  if (!items.length) return [nothing()];

  const box = el("div", { class: "seen" });
  const list = el("div", {});
  // Removed ones are let go when their Undo is over, or when you leave.
  const going = new Map(); // key -> timer
  const drop = (key) => { clearTimeout(going.get(key)); going.delete(key); return api.forgetHistory(id, key).then(() => refreshProgress()).catch(() => toast("Couldn't remove it. Try again.")); };
  const settle = () => { for (const key of [...going.keys()]) drop(key); };
  const remove = (item, line) => {
    line.hidden = true;
    going.set(item.key, setTimeout(() => { drop(item.key); items = items.filter((x) => x !== item); line.remove(); if (!items.length) box.replaceChildren(nothing()); }, UNDO_MS));
    toast(`Removed ${item.title}`, null, { label: "Undo", onClick: () => { clearTimeout(going.get(item.key)); going.delete(item.key); line.hidden = false; } });
  };
  const line = (item) => {
    const words = [item.type === "show" ? `${item.episodes} episode${item.episodes === 1 ? "" : "s"}` : item.finished ? null : "Not finished", item.at ? sinceWords(item.at).replace(/^./, (c) => c.toUpperCase()) : null].filter(Boolean).join(" · ");
    const open = item.libraryId || item.imdbId ? () => openItem(item.libraryId ? { id: item.libraryId, type: item.type } : { source: "stream", type: item.type, imdbId: item.imdbId }) : null;
    const backup = backupPosterUrl(item);
    const letters = initials(item.title); // (no room for the name, and it stands beside)
    const pic = el("span", { class: "seen-pic" }, item.cover || backup ? posterImg(item.cover || backup, letters, "card-poster", "card-fallback", { w: 120, backup }) : el("div", { class: "card-fallback" }, letters));
    const node = el("div", { class: "line" },
      el(open ? "button" : "div", { class: `seen-go${open ? " focusable" : ""}`, type: open ? "button" : null, "data-ui": open ? "settings.history.open" : null, onclick: open }, pic, el("span", { class: "line-words" }, el("b", { dir: "auto" }, item.title), el("small", {}, words))),
      kid ? null : el("button", { type: "button", class: "icon-btn focusable", "aria-label": `Remove ${item.title}`, title: "Remove", "data-ui": "settings.history.remove", html: icons.close, onclick: () => remove(item, node) }));
    return node;
  };
  let shown = 0;
  const more = el("button", { type: "button", class: "btn small focusable", "data-ui": "settings.history.more", onclick: () => page() });
  const page = (n = PAGE) => {
    list.append(...items.slice(shown, shown + n).map(line));
    shown += n;
    more.hidden = shown >= items.length;
    more.textContent = `Show ${Math.min(PAGE * 3, items.length - shown)} more`;
  };
  page();
  more.onclick = () => page(PAGE * 3);
  const clear = async () => {
    const sure = await confirmSheet({ title: "Clear everything?", text: "Aurora forgets what you watched and where you stopped, on every device. Your list and your ratings stay.", ok: "Clear everything", cancel: "Keep it", danger: true });
    if (!sure) return;
    try {
      for (const t of going.values()) clearTimeout(t);
      going.clear();
      await api.forgetHistory(id);
      await refreshProgress();
      items = [];
      box.replaceChildren(nothing());
    } catch (e) { toast((e && e.message) || "Couldn't clear it. Try again."); }
  };
  addEventListener("pagehide", settle);
  untilLeave(() => { removeEventListener("pagehide", settle); settle(); });
  box.append(...(kid ? [] : [el("div", { class: "seen-top" }, el("p", { class: "set-hint" }, "Only you see this."), el("button", { type: "button", class: "btn small quiet danger focusable", "data-ui": "settings.history.clear", onclick: clear }, "Clear everything"))]), list, more);
  return [box];
};
