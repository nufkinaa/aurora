// "Subtitles and sound": one line for each language, the version of it that fits best, a tick
// on the one that is on. Under it "Not in time?". Beside it the sound.
import { el, icons } from "../ui.js";
import { langOf, pickOf, trackRank, bestTrackIndex } from "../lang.js";
import { AUDIO_FX_KEYS } from "../audiofx.js";
import { SUB_STYLE_CHOICES } from "../subStyle.js";
import { playerPrefs } from "../store.js";
import { rememberPick, audioTrackName } from "./picks.js";
import { styleNow } from "./cuelook.js";
import { choice, heading } from "./panels.js";

const OURS = { he: "Hebrew", en: "English", ru: "Russian" };
const wordFor = (code) => {
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code) || null; } catch { return null; }
};
// The subtitles of a title, by language: [{ code, name, at: [indexes, the best one first] }]
export const byLanguage = (tracks) => {
  const groups = new Map();
  (tracks || []).forEach((t, i) => {
    const tag = String(t.lang || t.language || "").trim().toLowerCase().split(/[-_]/)[0];
    const code = langOf(t) || (/^[a-z]{2,3}$/.test(tag) && tag !== "und" ? tag : "");
    const word = OURS[code] || (code && wordFor(code)) || null;
    const name = word && word !== code ? word : t.label || `Subtitles ${i + 1}`;
    if (!groups.has(name)) groups.set(name, { code, name, at: [] });
    groups.get(name).at.push(i);
  });
  for (const g of groups.values()) {
    const best = bestTrackIndex(tracks, g.code);
    g.at.sort((a, b) => (b === best) - (a === best) || trackRank(tracks[a]) - trackRank(tracks[b]) || a - b);
  }
  return [...groups.values()];
};

const VOICES = [["Normal", null, null], ["Clear voices", "dialogueBoost", "Speech stands out"], ["Quiet night", "nightMode", "Loud scenes are turned down"]];

export const addChoose = (player) => {
  const { item } = player;
  let timing = false; // "Not in time?" is unfolded
  let others = false; // so are the other languages

  const pick = (i) => {
    const t = i >= 0 ? (item.subtitles || [])[i] : null;
    // A pick by hand is final: nothing switches it later. "Off" and a language of ours are
    // remembered for the next film; another language is for this one only.
    player.autoSubsApplied = true;
    player.subsPickedByHand = true;
    player.selectTrack(i);
    const keep = i < 0 ? "off" : pickOf(t);
    if (keep) rememberPick("subPick", keep);
    player.paintPanel();
  };

  const small = (words, label, ui, run, off = false) =>
    el("button", { type: "button", "data-ui": ui, "data-key": label, class: "btn small focusable", "aria-label": label, disabled: off || null, onclick: run }, words);

  const timingPart = (group) => {
    const at = player.activeTrack;
    const t = item.subtitles[at];
    const off = player.offsetFor(at);
    if (!timing) return el("button", { type: "button", "data-ui": "player.subtitles.timing", "data-key": "timing", class: "panel-more focusable", onclick: () => { timing = true; player.paintPanel(); } }, "Not in time?");
    const n = group.at.indexOf(at);
    const moved = t.timing && (t.timing.verdict === "moved" || t.timing.verdict === "parts");
    return el("div", { class: "panel-timing" },
      el("div", { class: "timing-row" },
        small("Earlier", "Subtitles earlier", "player.subtitles.nudge", () => player.nudgeSubs(-0.5)),
        el("span", { class: "timing-now", role: "status" }, off ? `${Math.abs(off).toFixed(1)} s ${off > 0 ? "later" : "earlier"}` : "As it came"),
        small("Later", "Subtitles later", "player.subtitles.nudge", () => player.nudgeSubs(0.5))), // data-ui
      player.timingSaid ? el("p", { class: "timing-said", role: "status" }, player.timingSaid.text)
        : item._local ? null
          : choice({ key: "match", words: player.resyncable(t) ? "Match them to the sound" : "Load them again", ui: "player.subtitles.resync", cls: "plain", run: () => player.resyncSubs() }),
      moved && !player.timingSaid ? choice({ key: "undo", words: "Back to how they came", ui: "player.subtitles.undo", cls: "plain", run: () => player.undoResync() }) : null,
      group.at.length > 1 ? choice({ key: "another", words: "Try another one", small: `${n + 1} of ${group.at.length} in ${group.name}`, ui: "player.subtitles.another", cls: "plain", run: () => pick(group.at[(n + 1) % group.at.length]) }) : null);
  };

  const subtitles = () => {
    const tracks = item.subtitles || [];
    const groups = byLanguage(tracks);
    const on = player.activeTrack;
    // Yours first, in the order you asked for them; the rest behind one line.
    const mine = player.wantedSubs();
    const rank = (g) => { const i = mine.indexOf(g.code); return i >= 0 ? i : g.at.includes(on) ? 5 : OURS[g.code] ? 6 : 9; };
    groups.sort((a, b) => rank(a) - rank(b));
    const near = groups.length <= 4 ? groups : groups.filter((g) => rank(g) < 9);
    const far = groups.filter((g) => !near.includes(g));
    const lines = (list) => list.flatMap((g) => {
      const here = g.at.includes(on);
      return [
        choice({ key: g.name, words: g.name, small: tracks[here ? on : g.at[0]].ai ? "Translated by AI" : null, on: here, ui: "player.subtitles.pick", run: () => { if (!here) { timing = false; pick(g.at[0]); } } }),
        here ? timingPart(g) : null,
      ];
    });
    const sizes = SUB_STYLE_CHOICES.subSize;
    const size = sizes.indexOf(styleNow().subSize);
    return el("section", { "aria-label": "Subtitles" },
      heading("Subtitles"),
      el("div", { role: "group", "aria-label": "Subtitles" },
        choice({ key: "off", words: "Off", on: on < 0, ui: "player.subtitles.pick", run: () => { timing = false; pick(-1); } }),
        ...lines(near),
        far.length && !others ? choice({ key: "others", words: "Other languages", icon: icons.chevronDown, ui: "player.subtitles.others", run: () => { others = true; player.paintPanel(); } }) : null,
        ...(others ? lines(far) : [])),
      !tracks.length ? el("p", { class: "panel-said" }, "This one has no subtitles yet") : null,
      on >= 0 ? el("div", { class: "panel-row size" }, el("span", { class: "panel-label" }, "Size"),
        small("A", "Smaller subtitles", "player.subtitles.style", () => { player.setOption("subSize", sizes[size - 1]); player.paintPanel(); }, size <= 0),
        small("A", "Larger subtitles", "player.subtitles.style", () => { player.setOption("subSize", sizes[size + 1]); player.paintPanel(); }, size >= sizes.length - 1)) : null); // data-ui
  };

  const sound = () => {
    const tracks = item.audioTracks || [];
    const voices = !player.fx.blocked(); // (an iPhone, an iPad and Safari cannot)
    if (tracks.length < 2 && !voices) return null;
    const set = VOICES.map(([, key]) => key).filter((key) => key && playerPrefs.get(key, false) === true);
    const voice = set.includes("nightMode") ? "nightMode" : set[0] || null;
    return el("section", { "aria-label": "Sound" },
      heading("Sound"),
      tracks.length > 1 ? el("div", { role: "group", "aria-label": "Language" }, tracks.map((t, i) => {
        const id = t.index != null ? t.index : i;
        return choice({ key: `sound${id}`, words: audioTrackName(t, i), small: t.original ? "Original" : null, on: player.audioIdx === id, ui: "player.audio.pick", run: () => player.switchAudio(id) });
      })) : null,
      voices ? el("div", { class: "voices", role: "group", "aria-label": "Voices" }, VOICES.map(([words, key, note]) =>
        choice({
          key: words, words, small: note, on: voice === key,
          ui: key === "nightMode" ? "player.audio.night" : key ? "player.audio.dialogue" : "player.audio.normal", // data-ui
          run: () => {
            for (const k of AUDIO_FX_KEYS) if ((playerPrefs.get(k, false) === true) !== (k === key)) player.setOption(k, k === key);
            player.paintPanel();
          },
        }))) : null);
  };

  player.panels.sound = {
    label: "Subtitles and sound",
    start: () => { timing = false; others = false; },
    build: () => [subtitles(), sound()],
  };
};
