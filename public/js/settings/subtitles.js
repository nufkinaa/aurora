// Settings, Subtitles: which language, how they look (shown on a picture as you change them),
// and how a film sounds. All of it follows the person to the TV and every browser.
import { el, artUrl, heroCover } from "../ui.js";
import { state, setPersonPref, loadLibrary } from "../state.js";
import { playerPrefs } from "../store.js";
import { untilLeave } from "../router.js";
import { readStyle, SUB_STYLE_KEYS, SUB_COLORS, cueBackdrop, cueShadow } from "../subStyle.js";
import { fxBlocked } from "../audiofx.js";
import { switchLine, choiceLine, part, prefNow, savePref } from "./lines.js";

const set = (fields) => {
  for (const [k, v] of Object.entries(fields)) { playerPrefs.set(k, v); setPersonPref(k, v); }
  dispatchEvent(new CustomEvent("aurora:player-options"));
};
const styleNow = () => readStyle(Object.fromEntries(SUB_STYLE_KEYS.map((k) => [k, playerPrefs.get(k, undefined)])));

const LANGS = [["he", "Hebrew"], ["en", "English"], ["ru", "Russian"]];
const SIZES = { S: 0.72, M: 1, L: 1.32, XL: 1.68 }; // against the picture's own size (settings.css)
// "How dark is the box" and "what is behind the words" are one question.
const BEHIND = [["none", "Nothing"], ["shadow", "A soft shadow"], ["outline", "A dark outline"], ["box-25", "A faint box"], ["box-50", "A light box"], ["box-75", "A dark box"], ["box-100", "A black box"]];

// A still of something in the library, with the two lines on it as the player draws them.
const preview = () => {
  const cue = el("span", { class: "cue" }, el("span", { dir: "auto" }, "This is how subtitles look"), el("br"), el("span", { dir: "auto", lang: "he" }, "כך נראות הכתוביות"));
  const box = el("div", { class: "cue-stage", "aria-hidden": "true" }, cue);
  const paint = () => {
    const s = styleNow();
    Object.assign(cue.style, { fontSize: `${SIZES[s.subSize]}em`, color: SUB_COLORS[s.subColor], textShadow: cueShadow(s), fontWeight: s.subWeight === "bold" ? "700" : "400" });
    for (const line of cue.querySelectorAll("span")) line.style.background = cueBackdrop(s);
    box.classList.toggle("high", s.subPos === "raised");
  };
  paint();
  loadLibrary().then((lib) => {
    const item = [...(lib.movies || []), ...(lib.shows || [])].find((x) => x.imdbId);
    if (!item || !box.isConnected) return;
    const img = new Image();
    img.alt = "";
    img.onload = () => { if (box.isConnected) { img.className = "cue-pic"; box.prepend(img); } };
    img.src = artUrl(heroCover(`https://images.metahub.space/background/medium/${item.imdbId}/img`), 780);
  }).catch(() => {});
  return { box, paint };
};

const SOUND = [
  ["normal", "Normal", "The film as it was made"],
  ["voices", "Clear voices", "Speech stands out from the music"],
  ["night", "Quiet night", "No sudden loud parts"],
];
const soundNow = () => (playerPrefs.get("nightMode", false) === true ? "night" : playerPrefs.get("dialogueBoost", false) === true ? "voices" : "normal");

export const subtitles = () => {
  const sample = preview();
  const look = (label, options, value, fields, ui = "settings.sublook") => choiceLine({ label, options, value, set: (v) => { set(fields(v)); sample.paint(); }, ui });
  const lines = [
    look("Size", [["S", "Small"], ["M", "Medium"], ["L", "Large"], ["XL", "Extra large"]], () => styleNow().subSize, (v) => ({ subSize: v })),
    look("Colour", [["white", "White"], ["yellow", "Yellow"], ["cyan", "Light blue"], ["green", "Green"]], () => styleNow().subColor, (v) => ({ subColor: v })),
    look("Behind the words", BEHIND, () => { const s = styleNow(); return s.subBg === "box" ? `box-${s.subOpacity}` : s.subBg; }, (v) => { const [bg, o] = v.split("-"); return o ? { subBg: bg, subOpacity: Number(o) } : { subBg: bg }; }),
    switchLine({ label: "Bold letters", on: styleNow().subWeight === "bold", ui: "settings.sublook", set: (on) => { set({ subWeight: on ? "bold" : "normal" }); sample.paint(); } }),
    switchLine({ label: "A little higher", note: "Clear of words that are part of the picture.", on: styleNow().subPos === "raised", ui: "settings.sublook", set: (on) => { set({ subPos: on ? "raised" : "lower" }); sample.paint(); } }),
  ];
  const second = choiceLine({
    label: "If there is none", options: [["none", "Any language"], ...LANGS], value: () => prefNow("subLang2", "none"), ui: "settings.sublang",
    set: (v) => savePref({ subLang2: v }),
  });
  const pickSecond = () => { second.hidden = playerPrefs.get("subLang", "any") === "any"; };
  const first = choiceLine({
    label: "Your language", note: "If a title has none in it, Aurora goes and gets them.", options: [["any", "Whatever there is"], ...LANGS], value: () => playerPrefs.get("subLang", "any"), ui: "settings.sublang",
    set: (v) => { set({ subLang: v }); if (v !== "any" && prefNow("subLang2") === v) savePref({ subLang2: "none" }).then(second.refresh).catch(() => {}); pickSecond(); },
  });
  pickSecond();
  // another device changed them while this page is up (state.js)
  const heard = () => sample.paint();
  addEventListener("aurora:player-options", heard);
  untilLeave(() => removeEventListener("aurora:player-options", heard));
  const why = fxBlocked({ ua: navigator.userAgent, hasCtx: !!(window.AudioContext || window.webkitAudioContext) });
  return [
    part(null,
      switchLine({ label: "Subtitles on by themselves", on: playerPrefs.get("subsDefault", true), ui: "settings.subs", set: (on) => set({ subsDefault: on }) }),
      first, second),
    part("How they look", sample.box, ...lines),
    part("Sound", choiceLine({
      label: "How a film sounds", note: why ? "On your TV and computers. iPhone and Safari don't allow it." : null, options: SOUND, value: soundNow, ui: "settings.sound",
      set: (v) => set({ nightMode: v === "night", dialogueBoost: v === "voices" }),
    })),
  ];
};
