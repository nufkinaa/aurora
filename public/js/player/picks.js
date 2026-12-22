// What a person picked in the player before (sound, subtitles), kept on the profile, and a
// sound track's name in words.
import { api } from "../api.js";
import { state } from "../state.js";
import { playerPrefs } from "../store.js";

// What an audio track is called in the menu: its language in words (the
// ISO code ffprobe reports), its title when the release named it ("Director's
// commentary"), else "Track N".
const AUDIO_LANG_NAMES = {
  eng: "English", en: "English", heb: "Hebrew", he: "Hebrew", iw: "Hebrew", rus: "Russian", ru: "Russian",
  ukr: "Ukrainian", uk: "Ukrainian", fra: "French", fre: "French", fr: "French", deu: "German", ger: "German", de: "German",
  spa: "Spanish", es: "Spanish", ita: "Italian", it: "Italian", por: "Portuguese", pt: "Portuguese",
  jpn: "Japanese", ja: "Japanese", kor: "Korean", ko: "Korean", zho: "Chinese", chi: "Chinese", zh: "Chinese",
  ara: "Arabic", ar: "Arabic", tur: "Turkish", tr: "Turkish", pol: "Polish", pl: "Polish", hin: "Hindi", hi: "Hindi",
  nld: "Dutch", dut: "Dutch", nl: "Dutch", swe: "Swedish", sv: "Swedish", tam: "Tamil", tel: "Telugu",
};
// What this profile picked last in the player (sound language, subtitle track): kept on the
// profile, so the next title starts that way on every device.
export const profilePick = (key) => {
  const p = (state.profile && state.profile.prefs) || {};
  return p[key] != null ? p[key] : playerPrefs.get(key, null);
};
export const rememberPick = (key, value) => {
  playerPrefs.set(key, value);
  if (!state.profile) return;
  state.profile.prefs = { ...(state.profile.prefs || {}), [key]: value };
  api.updateProfile(state.profile.id, { prefs: { [key]: value } }).catch(() => {});
};

export const audioTrackName = (t, i) => {
  // the server names tracks now (src/media/subnames.js audioName — the same
  // name on the TV); the rules below are for an older server's answer
  if (t && t.label) return t.label;
  const code = String(t.language || "").toLowerCase();
  const lang = code && code !== "und" ? AUDIO_LANG_NAMES[code] || code.toUpperCase() : "";
  const title = t.title && !/^(stereo|surround|\d\.\d)$/i.test(t.title) ? t.title : "";
  if (lang && title && !new RegExp(lang, "i").test(title)) return `${lang} · ${title}`;
  return lang || title || `Track ${i + 1}`;
};
