// The background reading of subtitle tracks nothing names (media/sublang.js): what is kept of
// it when the reading fails, and when the file changes while it is being read. The extraction
// (ffmpeg) is a stand-in, the queue, the store and the files are real.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();

const sublang = H.S("media/sublang");
const subtitles = H.S("media/subtitles");
const { store } = sublang._internals;
const dir = path.join(process.env.AURORA_HOME, "media", "movies");
const file = (name, text = "film") => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };
const settle = async () => { for (let i = 0; i < 400 && !sublang.idle(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(sublang.idle()); };
const vtt = (line) => "WEBVTT\n\n" + Array.from({ length: 60 }, (_, i) => `00:${String(i).padStart(2, "0")}:01.000 --> 00:${String(i).padStart(2, "0")}:03.000\n${line}\n`).join("\n");
const ENG = vtt("I don't know what you want from me, but we have to go now.");
const yesterday = (key) => { store.data[key].at = new Date(Date.now() - 25 * 3600 * 1000).toISOString(); };

test("a film whose reading was cut short (the server stopped) is read again the next day, three times in all", async () => {
  const film = file("Cut.mkv");
  let asked = 0;
  subtitles.extractAll = async () => { asked++; return {}; }; // (a killed ffmpeg)
  const job = () => ({ kind: "video", path: film, indices: [0] });
  sublang.enqueue(job());
  await settle();
  assert.equal(asked, 1);
  sublang.enqueue(job());
  await settle();
  assert.equal(asked, 1, "not again at once: every pass over the library asks");
  yesterday(film);
  subtitles.extractAll = async () => { asked++; return { 0: ENG }; };
  sublang.enqueue(job());
  await settle();
  assert.equal(asked, 2);
  assert.equal(sublang.forVideo(film)[0].lang, "eng");
  assert.ok(sublang.known(film));

  // …and one that never works is left alone
  const broken = file("Broken.mkv");
  asked = 0;
  subtitles.extractAll = async () => { asked++; return {}; };
  for (let day = 0; day < 6; day++) {
    sublang.enqueue({ kind: "video", path: broken, indices: [0] });
    await settle();
    yesterday(broken);
  }
  assert.equal(asked, 3);
});

test("a sidecar is lined up the next day when the video's own track could not be read", async () => {
  const film = file("Line.mkv");
  const sub = file("Line.srt", ENG.replace("WEBVTT\n\n", ""));
  subtitles.extractAll = async () => ({});
  sublang.enqueue({ kind: "sync", path: film, ref: 0, subs: [sub] });
  await settle();
  assert.ok(sublang.syncKnown(sub, film));
  yesterday(`sync:${sub}`);
  assert.ok(!sublang.syncKnown(sub, film));
});

test("another copy that takes the film's place during the reading is read itself", async () => {
  const film = file("Swap.mkv");
  subtitles.extractAll = async () => {
    fs.writeFileSync(film, "another copy");
    fs.utimesSync(film, new Date(), new Date(Date.now() + 60 * 1000));
    return { 0: ENG };
  };
  sublang.enqueue({ kind: "video", path: film, indices: [0] });
  await settle();
  assert.equal(sublang.forVideo(film), null, "the old copy's language is not the new one's");
  assert.ok(!sublang.known(film));
});

test("a language in the FILM's name is not its subtitles' language", () => {
  const scanner = H.S("media/scanner");
  const put = (folder, ...names) => {
    fs.mkdirSync(path.join(dir, folder), { recursive: true });
    for (const n of names) fs.writeFileSync(path.join(dir, folder, n), "x");
  };
  const korean = "Parasite.2019.KOREAN.1080p.BluRay.x264";
  put("Parasite (2019)", `${korean}.mkv`, `${korean}.Hebrew.srt`, `${korean}.Hebrew 2.srt`, `${korean}.English.srt`, `${korean}.Korean.srt`);
  put("The English Patient (1996)", "The English Patient (1996).mkv", "The English Patient (1996).he.srt");
  put("Ice Age (2002)", "Ice.Age.2002.1080p.mkv", "Ice Age (2002).srt");
  put("French Kiss (1995)", "French.Kiss.1995.720p.mkv", "French Kiss (1995) heb.srt");
  put("Up (2009)", "Up.2009.1080p.mkv", "2_English.srt", "3_Heb.srt");
  // (as Plex, Bazarr and Jellyfin name them; a forced one has too few lines to be told by its text)
  put("Heat (1995)", "Heat (1995).mkv", "Heat (1995).he.srt", "Heat (1995).he.forced.srt", "Heat (1995).en.sdh.srt", "Heat (1995).pt-BR.srt", "Heat (1995).director notes.srt");
  // …but a name that does not begin as the film's does is all its own
  const amelie = "Amelie.2001.FRENCH.1080p";
  put("Amelie (2001)", `${amelie}.mkv`, "2_French.srt", "3_English.srt", "French.forced.srt");
  put("English Vinglish (2012)", "English.Vinglish.2012.1080p.mkv", "English.forced.srt", "2_English.srt");
  // for the hard of hearing, as YTS and Bazarr write it; a film's own "Forced" is not its subtitles'
  put("Dune (2021)", "Dune (2021).mkv", "Dune (2021).en.hi.srt", "Dune (2021).hi.srt", "Dune (2021).eng.srt", "Dune (2021).default.he.srt");
  put("Arrival (2016)", "Arrival.2016.1080p.mkv", "SDH.eng.HI.srt", "English.srt");
  put("Forced Vengeance (1982)", "Forced.Vengeance.1982.mkv", "Forced.Vengeance.1982.heb.srt", "Forced.Vengeance.1982.heb.forced.srt");
  scanner.scan();
  const flagged = (title) => scanner.index.movies.find((m) => m.title === title).subtitles.map((t) => `${t.label}/${t.lang}${t.forced ? "/forced" : ""}${t.sdh ? "/sdh" : ""}`).sort();
  assert.deepEqual(flagged("Amelie"), ["English/en", "French (Forced)/fr/forced", "French/fr"]);
  assert.deepEqual(flagged("English Vinglish"), ["English (Forced)/en/forced", "English/en"]);
  assert.deepEqual(flagged("Dune"), ["English (SDH)/en/sdh", "English/en", "Hebrew/he", "Hindi/hi"]);
  assert.deepEqual(flagged("Arrival"), ["English (SDH)/en/sdh", "English/en"]);
  assert.deepEqual(flagged("Forced Vengeance"), ["Hebrew (Forced)/he/forced", "Hebrew/he"]);
  const tracks = (title) => scanner.index.movies.find((m) => m.title === title).subtitles.map((t) => `${t.label}/${t.lang}`).sort();
  assert.deepEqual(tracks("Parasite"), ["English/en", "Hebrew 2/he", "Hebrew/he", "Korean/ko"]);
  assert.deepEqual(tracks("The English Patient"), ["Hebrew/he"]);
  assert.deepEqual(tracks("Ice Age"), ["Ice Age (2002)/undefined"], "nothing says it: its text is read");
  assert.deepEqual(tracks("French Kiss"), ["Hebrew/he"]);
  assert.deepEqual(tracks("Up"), ["English/en", "Hebrew/he"]);
  assert.deepEqual(tracks("Heat"), ["English (SDH)/en", "Hebrew (Forced)/he", "Hebrew/he", "Portuguese/pt", "director notes/undefined"]);
});
