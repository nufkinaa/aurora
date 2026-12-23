// How big a download is: asked once, kept on this device, changed in Settings. And, for a film
// that also speaks your own language, which of the two.
import { fmtBytes } from "./ui.js";
import { pickOne } from "./pickOne.js";
import { preferredQuality, setPreferredQuality, qualityLike, soundLabel } from "./offline.js";

export const SIZES = [
  { quality: "original", label: "Best", sub: "As good as the movie itself. Takes the most room." },
  { quality: "720", label: "Good", sub: "About 1.7 GB for a movie" },
  { quality: "480", label: "Smaller", sub: "About 800 MB for a movie" },
];

// options: what the server can make of this file ([{ quality, sizeBytes }], with .audio and
// .chosenAudio from offline.js). times: how many titles of this length the answer is for.
export const pickOfflineQuality = async (options, { times = 1 } = {}) => {
  let want = preferredQuality();
  if (want === "ask") {
    const seen = new Set();
    const rows = SIZES.map((s) => ({ ...s, o: options.find((o) => o.quality === qualityLike(s.quality, options)) }))
      .filter((s) => s.o && !seen.has(s.o.quality) && seen.add(s.o.quality))
      .map((s) => ({ value: s.quality, label: s.label, sub: s.quality === "original" ? s.sub : null, end: s.o.sizeBytes ? fmtBytes(s.o.sizeBytes * times) : "", ui: "download.size" }));
    want = rows.length > 1 ? await pickOne({ title: "How big should downloads be?", sub: "Asked once. You can change it in Settings.", rows, first: 1 }) : rows[0] && rows[0].value;
    if (!want) return null;
    if (rows.length > 1) setPreferredQuality(want);
  }
  if (options.askSound) {
    const i = await pickOne({ title: "Which language?", sub: "A download holds one.", rows: options.audio.map((t, k) => ({ value: k, label: soundLabel(t), ui: "download.sound" })).filter((r) => !options.audio[r.value].commentary), first: 0 });
    if (i === null) return null;
    options.chosenAudio = i;
  }
  return qualityLike(want, options);
};
