// "Play a file from this device" on the Downloads page: videos of this computer or phone,
// with the subtitles each one found. One line until there is something; then a card a title.
// A drop anywhere on the page, or one pick of any mix of videos, subtitles and folders, adds
// them; a subtitle no video claimed asks which one it is for. js/localplay.js keeps the list,
// and nothing here ever leaves the device.
import { el, icons, toast, fmtClock } from "./ui.js";
import { navigate, untilLeave } from "./router.js";
import * as lp from "./localplay.js";
import { LANG_NAMES } from "./localnames.js";
import { openMenu } from "./menu.js";
import { attachHold } from "./hold.js";

const VIDEO_ACCEPT = "video/*,.mkv,.mk3d,.webm,.mp4,.m4v,.mov,.avi,.ts,.m2ts,.ogv,.wmv";
const SUB_ACCEPT = ".srt,.vtt,.ass,.ssa";
const PICKER_TYPES = [{
  description: "Videos and subtitles",
  accept: {
    "video/*": [".mp4", ".m4v", ".mkv", ".webm", ".mov", ".avi", ".ts", ".m2ts", ".ogv", ".wmv"],
    "text/plain": [".srt", ".vtt", ".ass", ".ssa"],
  },
}];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ---------- the card ----------
const STATUS = { checking: "Checking", refused: "Won't play here", novideo: "No picture here", noaudio: "No sound here" };
const AVAIL = { locked: "Press to open", missing: "Pick it again" };
const isEp = (e) => e.parsed.kind === "episode";
const epWords = (e) => `${e.code}${e.parsed.epTitle ? ` · ${e.parsed.epTitle}` : ""}`;
const nameOf = (e) => (isEp(e) ? e.parsed.show : e.parsed.title);
const fullName = (e) => (isEp(e) ? `${e.parsed.show} · ${epWords(e)}` : e.parsed.title);
const subsWords = (e) => [...new Set(e.subs.map((s) => LANG_NAMES[s.lang] || s.label))].slice(0, 3).join(", ");
const going = (e) => e.position && e.position.duration > 0 && !e.position.finished;
const metaWords = (e) => [isEp(e) ? epWords(e) : null, going(e) ? `${Math.max(1, Math.round((e.position.duration - e.position.position) / 60))} min left` : e.duration ? fmtClock(e.duration) : null, e.subs.length ? subsWords(e) : null].filter(Boolean).join(" · ");
const shareOf = (e) => (going(e) ? Math.min(1, e.position.position / e.position.duration) : 0);
// (a card is drawn again only when something it shows has changed)
const signature = (e) => JSON.stringify([e.status, e.reason, e.avail, e.thumbUrl, e.duration, e.subs.map((s) => s.key), Math.round(shareOf(e) * 100), e.parsed]);

const cardFor = (e, actions) => {
  const state = e.avail !== "ready" ? AVAIL[e.avail] : STATUS[e.status] || null;
  const share = shareOf(e);
  const play = el("button", {
    type: "button", class: `card wide focusable lf-play${share ? " has-track" : ""}`, title: e.reason || null,
    "aria-label": [fullName(e), state, metaWords(e)].filter(Boolean).join(", "), onclick: () => actions.play(e),
  },
    el("span", { class: "card-pic" },
      e.thumbUrl ? el("img", { class: "card-poster", src: e.thumbUrl, alt: "", decoding: "async", draggable: "false" }) : el("span", { class: "card-fallback", dir: "auto" }, nameOf(e)),
      state && el("span", { class: "mark", "aria-hidden": "true" }, state),
      share ? el("span", { class: "track", style: `--p:${share.toFixed(4)}` }, el("i")) : null),
    el("div", { class: "card-words", "aria-hidden": "true" },
      el("div", { class: "card-name", dir: "auto" }, nameOf(e)), el("div", { class: "card-meta", dir: "auto" }, metaWords(e) || "\u00a0"),
      el("span", { class: "card-more", role: "button", html: icons.more, onpointerdown: (ev) => ev.stopPropagation(), onclick: (ev) => { ev.stopPropagation(); actions.menu(e, ev.currentTarget); } })));
  attachHold(play, (at) => actions.menu(e, play, { at, keys: !at }));
  return el("div", { class: "lf-card", "data-key": e.key, "data-id": e.id, "data-state": e.avail !== "ready" ? e.avail : e.status || "new" }, play);
};

// ---------- the section ----------
export const yourFilesSection = () => {
  // the inputs: files (any mix), a folder, one file again, subtitles for one title
  const hidden = (cls, attrs = {}) => el("input", { type: "file", class: cls, hidden: true, "aria-hidden": "true", tabindex: "-1", ...attrs });
  const input = hidden("lf-input", { accept: `${VIDEO_ACCEPT},${SUB_ACCEPT}`, multiple: true });
  const folderInput = hidden("lf-input-folder", { multiple: true, webkitdirectory: "" });
  const againInput = hidden("lf-input-again", { accept: VIDEO_ACCEPT });
  const subsInput = hidden("lf-input-subs", { accept: SUB_ACCEPT, multiple: true });
  let againFor = null; // the title a "pick it again" is for
  let subsFor = null; // the title "Add subtitles" is for

  const canFolder = typeof window.showDirectoryPicker === "function" || "webkitdirectory" in folderInput;
  const addMenu = (ev) => (canFolder && matchMedia("(hover: hover)").matches
    ? openMenu(ev.currentTarget, [{ icon: icons.film, label: "Files", do: () => pickFiles() }, { icon: icons.plus, label: "A whole folder", do: () => pickFolder() }], { label: "Add" }) : pickFiles());
  const first = el("button", { type: "button", class: "line focusable lf-drop", "data-ui": "downloads.file", onclick: () => pickFiles() },
    el("span", { class: "line-words" }, el("b", {}, "Play a file from this device"), el("small", {}, "A video of your own, with its subtitles. Nothing is uploaded.")), el("span", { class: "val" }, el("i", { class: "line-go", html: icons.chevronRight })));
  const reconnectBtn = el("button", { type: "button", class: "link-btn focusable lf-reconnect", hidden: true, onclick: () => doReconnect() });
  const cards = el("div", { class: "lf-cards" });
  const looseHost = el("div", { class: "lf-loose", hidden: true });
  const have = el("div", { hidden: true },
    el("div", { class: "dl-head" }, el("h2", {}, "Your own files"), reconnectBtn, el("button", { type: "button", class: "link-btn focusable lf-add", "data-ui": "downloads.file", onclick: addMenu }, "Add")), cards, looseHost);
  const veil = el("div", { class: "lf-veil", hidden: true, "aria-hidden": "true" }, "Drop it to play it");
  const section = el("section", { class: "dl lf" }, first, have, veil, input, folderInput, againInput, subsInput);

  // ---------- adding ----------
  const say = (r, capped) => {
    const bits = [];
    if (!r.added && !r.again && r.already) bits.push("Already here");
    if (r.full) bits.push(`${plural(r.full, "file")} left out: the list is full`);
    if (capped) bits.push("That's a very big folder. Only its first part was looked at.");
    if (r.unreadable.length) bits.push(`Couldn't read ${r.unreadable.length === 1 ? r.unreadable[0] : plural(r.unreadable.length, "subtitle file")}`);
    if (r.ignored.length) bits.push(`${r.ignored.length === 1 ? `${r.ignored[0]} isn't` : `${r.ignored.length} files aren't`} a video or subtitles`);
    if (bits.length) toast(bits.join(". "));
  };
  const take = async (got, opts) => {
    const { batch, capped } = await got;
    if (!batch.length) {
      toast(capped ? "Nothing found in time. Try a smaller folder." : "No videos or subtitles there");
      return null;
    }
    const r = await lp.addFiles(batch, opts);
    say(r, capped);
    return r;
  };
  const pickFiles = async () => {
    if (typeof window.showOpenFilePicker === "function") {
      let handles;
      try {
        handles = await window.showOpenFilePicker({ multiple: true, id: "aurora-local", types: PICKER_TYPES });
      } catch (e) {
        if (e && e.name === "AbortError") return;
        input.click(); // (refused here — an embedded page, say: the plain picker)
        return;
      }
      take(lp.fromHandles(handles));
      return;
    }
    input.click();
  };
  const pickFolder = async () => {
    if (typeof window.showDirectoryPicker === "function") {
      let dirHandle;
      try {
        dirHandle = await window.showDirectoryPicker({ id: "aurora-local", mode: "read" });
      } catch (e) {
        if (e && e.name === "AbortError") return;
        folderInput.click();
        return;
      }
      take(lp.fromHandles([dirHandle]));
      return;
    }
    folderInput.click();
  };
  input.addEventListener("change", () => { const got = lp.fromInput(input.files); input.value = ""; take(got); });
  folderInput.addEventListener("change", () => { const got = lp.fromInput(folderInput.files); folderInput.value = ""; take(got); });
  againInput.addEventListener("change", async () => {
    const want = againFor;
    againFor = null;
    const got = lp.fromInput(againInput.files);
    againInput.value = "";
    const r = await take(got);
    if (!r || !want) return;
    if (r.keys.includes(want.key)) navigate(`#/play/${want.id}?local=1`);
    else if (r.added) toast(`That's another file. ${want.name} still needs picking.`);
  });
  subsInput.addEventListener("change", () => {
    const to = subsFor;
    subsFor = null;
    const got = lp.fromInput(subsInput.files);
    subsInput.value = "";
    if (to) take(got, { to: to.key });
  });
  const doReconnect = async () => {
    const n = await lp.reconnect();
    if (!n) toast("Pick the files again to keep watching");
  };

  // ---------- the cards' actions ----------
  const actions = {
    play: async (e) => {
      if (e.avail === "ready") return navigate(`#/play/${e.id}?local=1`);
      if (e.avail === "locked" && (await lp.reconnect([e.key]))) return navigate(`#/play/${e.id}?local=1`);
      againFor = e; // pick it again: matched by its name and size
      againInput.click();
    },
    menu: (e, anchor, more = {}) => openMenu(anchor, [
      e.avail === "ready" && { icon: icons.play, label: going(e) ? "Carry on" : "Play", do: () => navigate(`#/play/${e.id}?local=1`) },
      e.avail === "ready" && going(e) && { icon: icons.replay, label: "From the start", do: () => navigate(`#/play/${e.id}?local=1&restart=1`) },
      e.avail !== "ready" && { icon: icons.film, label: e.avail === "locked" ? "Open the file" : "Pick the file again", do: () => actions.play(e) },
      { icon: icons.cc, label: "Add subtitles", do: () => { subsFor = e; subsInput.click(); } },
      ...e.subs.map((s) => ({ icon: icons.close, label: `Take off ${s.label}`, sub: s.name, do: () => lp.detachSub(e.key, s.key) })),
      { icon: icons.trash, label: "Remove from this list", sub: "The file itself stays", do: () => {
        const snap = lp.removeTitle(e.key);
        toast(`Removed ${fullName(e)}`, null, { label: "Undo", onClick: () => lp.restoreTitle(snap) });
      } },
    ], { label: fullName(e), title: fullName(e), ...more }),
  };

  // ---------- drawing ----------
  const nodes = new Map(); // key -> { sig, node }
  const nodeFor = (e) => {
    const sig = signature(e);
    const hit = nodes.get(e.key);
    if (hit && hit.sig === sig) return hit.node;
    const node = cardFor(e, actions);
    // focus stays where it was when a card is drawn again
    if (hit && hit.node.contains(document.activeElement)) queueMicrotask(() => { if (node.isConnected) node.firstChild.focus({ preventScroll: true }); });
    if (hit) hit.node.replaceWith(node);
    nodes.set(e.key, { sig, node });
    return node;
  };
  let layout = "";
  let looseSig = "";
  const paint = () => {
    const v = lp.libraryView();
    first.hidden = v.count > 0 || v.loose.length > 0;
    have.hidden = !first.hidden;
    const list = [...v.films, ...v.shows.flatMap((s) => s.seasons.flatMap((x) => x.episodes))];
    const drawn = list.map(nodeFor);
    const next = list.map((e) => e.key).join("|");
    if (next !== layout) {
      layout = next;
      const keep = new Set(list.map((e) => e.key));
      for (const k of [...nodes.keys()]) if (!keep.has(k)) nodes.delete(k);
      cards.replaceChildren(...drawn);
    }
    reconnectBtn.textContent = v.locked ? `Open ${plural(v.locked, "file")} again` : "";
    reconnectBtn.hidden = !v.locked;
    // the subtitles no video claimed (drawn again only when they changed: an open list stays open)
    const nextLoose = JSON.stringify([v.loose, v.targets, v.count]);
    if (nextLoose === looseSig) return;
    looseSig = nextLoose;
    looseHost.hidden = !v.loose.length;
    looseHost.replaceChildren(...v.loose.map((s) => {
      const select = el("select", { class: "in focusable lf-attach", "aria-label": `Which video is ${s.name} for?`, disabled: !v.targets.length, onchange: () => { if (select.value) lp.attachLoose(s.key, select.value); } },
        el("option", { value: "" }, v.targets.length ? "Which video?" : "Add its video"), v.targets.map((t) => el("option", { value: t.key }, t.label)));
      return el("div", { class: "line", "data-key": s.key },
        el("span", { class: "line-words" }, el("b", { dir: "auto" }, s.name), el("small", {}, s.lang ? `${LANG_NAMES[s.lang] || s.label} subtitles` : "Subtitles")), select,
        el("button", { type: "button", class: "icon-btn focusable", "aria-label": `Remove ${s.name}`, html: icons.close, onclick: () => lp.removeLoose(s.key) }));
    }));
  };
  untilLeave(lp.onLibrary(paint));
  paint();
  lp.loadLibrary().then(paint);

  // ---------- drag and drop, anywhere on the page ----------
  let depth = 0;
  const carriesFiles = (ev) => !!ev.dataTransfer && [...(ev.dataTransfer.types || [])].includes("Files");
  const onEnter = (ev) => {
    if (!carriesFiles(ev)) return;
    ev.preventDefault();
    depth++;
    veil.hidden = false;
  };
  const onOver = (ev) => {
    if (!carriesFiles(ev)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "copy";
  };
  const end = () => {
    depth = 0;
    veil.hidden = true;
  };
  const onLeave = (ev) => {
    if (!carriesFiles(ev)) return;
    // (leaving the window has no element to go to)
    if (--depth <= 0 || !ev.relatedTarget) end();
  };
  const onDrop = (ev) => {
    if (!ev.dataTransfer) return;
    ev.preventDefault();
    end();
    const grabbed = lp.grabDrop(ev.dataTransfer); // now, while the drop lasts
    if (grabbed.length) take(lp.resolveDrop(grabbed));
  };
  document.addEventListener("dragenter", onEnter);
  document.addEventListener("dragover", onOver);
  document.addEventListener("dragleave", onLeave);
  document.addEventListener("drop", onDrop);
  untilLeave(() => {
    document.removeEventListener("dragenter", onEnter);
    document.removeEventListener("dragover", onOver);
    document.removeEventListener("dragleave", onLeave);
    document.removeEventListener("drop", onDrop);
    end();
  });

  // The player's code, fetched now: a connection that drops between here and Play must not
  // leave the player unloadable.
  setTimeout(() => { import("./screens/player.js").catch(() => {}); }, 0);
  return section;
};
