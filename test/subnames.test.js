// What a subtitle / audio track is called (media/subnames.js) — the report
// "embedded tracks show up as track 1 and track 2 and not by language".
const test = require("node:test");
const assert = require("node:assert/strict");
const n = require("../src/media/subnames");

const label = (language, title, extra = {}, detected = null) => n.subtitleName({ language, title, ...extra }, detected, 0).label;

test("a language tag in any of its spellings is the language's name", () => {
  for (const tag of ["heb", "he", "iw", "HEB", "he-IL"]) assert.equal(label(tag, null), "Hebrew", tag);
  for (const tag of ["eng", "en", "en-US"]) assert.equal(label(tag, null), "English", tag);
  assert.equal(label("pt-BR", null), "Portuguese");
  assert.equal(label("zh-Hans", null), "Chinese");
  // languages the old table did not know (they were "Track N")
  for (const [tag, name] of [["cat", "Catalan"], ["baq", "Basque"], ["glg", "Galician"], ["nob", "Norwegian"], ["hrv", "Croatian"], ["fil", "Filipino"], ["may", "Malay"], ["ukr", "Ukrainian"], ["gre", "Greek"], ["cze", "Czech"], ["slo", "Slovak"], ["rum", "Romanian"]]) {
    assert.equal(label(tag, null), name, tag);
  }
});

test("the code a track carries for the players: ISO 639-1 where there is one", () => {
  assert.equal(n.subtitleName({ language: "heb" }).lang, "he");
  assert.equal(n.subtitleName({ language: "iw" }).lang, "he");
  assert.equal(n.subtitleName({ language: "fil" }).lang, "fil");
  assert.equal(n.subtitleName({ language: "und" }).lang, null);
});

test("titles that only add flags become (SDH) / (Forced) / (Commentary)", () => {
  assert.equal(label("eng", "SDH"), "English (SDH)");
  assert.equal(label("eng", "English (SDH)"), "English (SDH)");
  assert.equal(label("eng", "English - SDH"), "English (SDH)");
  assert.equal(label("eng", "Forced"), "English (Forced)");
  assert.equal(label("eng", "English [Forced]"), "English (Forced)");
  assert.equal(label("eng", "Signs & Songs"), "English (Forced)");
  assert.equal(label("eng", "Director's Commentary"), "English (Commentary)");
  // and the file's own dispositions say the same
  assert.equal(label("eng", null, { forced: true }), "English (Forced)");
  assert.equal(label("eng", null, { sdh: true }), "English (SDH)");
});

test("a region or script in the title is kept; boilerplate and group names are not", () => {
  assert.equal(label("spa", "Spanish (Latin America)"), "Spanish (Latin America)");
  assert.equal(label("spa", "Spanish (Spain) (SDH)"), "Spanish (Spain, SDH)");
  assert.equal(label("por", "Portuguese (Brazil) (SDH)"), "Portuguese (Brazil, SDH)");
  assert.equal(label("chi", "Chinese (Simplified)"), "Chinese (Simplified)");
  assert.equal(label("eng", "Subtitles (Kametsu)"), "English");
  assert.equal(label("eng", "English"), "English");
  assert.equal(label("eng", "Track 1"), "English");
  assert.equal(label("eng", "GalaxyRG - Inception.2010.1080p"), "English");
});

test("a title that says what the track is NOT; the hard of hearing; the region in the track's own language", () => {
  const of = (title) => n.subtitleName({ language: "eng", title }, null, 0);
  for (const t of ["English (Non-SDH)", "English [non-forced]", "Not Forced", "Non-SDH"]) assert.deepEqual(of(t), { label: "English", lang: "en", forced: false, sdh: false, commentary: false }, t);
  for (const t of ["English (Hard of Hearing)", "English for the hearing impaired", "English for the Deaf", "English for the deaf and hard of hearing"]) assert.deepEqual(of(t), { label: "English (SDH)", lang: "en", forced: false, sdh: true, commentary: false }, t);
  assert.equal(label("spa", "Español (Latinoamérica)"), "Spanish (Latinoamérica)");
  assert.equal(label("spa", "Español (España)"), "Spanish (España)");
  assert.equal(label("por", "Português (Brasil)"), "Portuguese (Brasil)");
  assert.equal(label("fre", "Français (Canada)"), "French (Canada)");
  assert.equal(label("spa", "Latin American Spanish"), "Spanish (Latin American)");
  assert.equal(label("por", "POR (Brazil)"), "Portuguese (Brazil)");
  assert.equal(n.audioName({ language: "spa", title: "Español (Latinoamérica)" }).region, "latinoamérica");
});

test("no tag: the title is read for a language, else the text's own language, else an honest unknown", () => {
  assert.equal(label(null, "Hebrew"), "Hebrew");
  assert.equal(label("und", null, {}, { lang: "heb" }), "Hebrew");
  assert.equal(label(null, null, {}, { lang: "eng", sdh: true }), "English (SDH)");
  assert.equal(label(null, null, {}, { lang: "spa", forced: true }), "Spanish (Forced)");
  assert.equal(label(null, null), "Unknown (track 1)");
  assert.equal(label("und", "Track 1"), "Unknown (track 1)");
  assert.equal(label(null, "Commentary"), "Commentary");
  // a code nobody has a name for is shown as itself, not as a guess
  assert.equal(label("xyz", null), "XYZ");
  // what the file says beats what the text suggests
  assert.equal(label("fre", null, {}, { lang: "eng" }), "French");
});

test("two tracks with one name are numbered", () => {
  const t = n.uniqueLabels([{ label: "English" }, { label: "English (SDH)" }, { label: "English" }, { label: "English" }]);
  assert.deepEqual(t.map((x) => x.label), ["English", "English (SDH)", "English 2", "English 3"]);
});

test("audio tracks: the language, what the title adds, never Stereo / 5.1 / an encoder string", () => {
  const a = (language, title, i = 0) => n.audioName({ language, title }, i).label;
  assert.equal(a("eng", null), "English");
  assert.equal(a("heb", null), "Hebrew");
  assert.equal(a("eng", "Surround 5.1"), "English");
  assert.equal(a("eng", "Stereo"), "English");
  assert.equal(a("eng", "GalaxyRG265 - Inception.2010.1080p.BluRay.DDP5.1.x265.10bit-GalaxyRG265"), "English");
  assert.equal(a("eng", "Commentary with the director"), "English · Commentary");
  assert.equal(a("und", null, 1), "Track 2");
  assert.equal(a(null, "Russian"), "Russian");
});

// ---------- the language of a text ----------
const repeat = (s, k = 12) => Array(k).fill(s).join("\n");

test("scripts are told by their letters", () => {
  assert.equal(n.detectLanguage(repeat("שלום, מה שלומך? אני בסדר גמור, תודה רבה.")).lang, "heb");
  assert.equal(n.detectLanguage(repeat("مرحبا كيف حالك؟ أنا بخير شكرا جزيلا لك.")).lang, "ara");
  assert.equal(n.detectLanguage(repeat("Привет, как дела? Мы были здесь вчера, ты это знаешь.")).lang, "rus");
  assert.equal(n.detectLanguage(repeat("Привіт, як справи? Ми були тут вчора, і ти це знаєш.")).lang, "ukr");
  assert.equal(n.detectLanguage(repeat("Не знам, јас ќе дојдам утре. Ова е мојата куќа, меѓу луѓето.")).lang, "mac");
  assert.equal(n.detectLanguage(repeat("Не знам о чему причаш. Где је он? Био је овде синоћ, љубав је ту.")).lang, "srp");
  assert.equal(n.detectLanguage(repeat("Я не ведаю, што рабіць. Дзе ён быў учора ўвечары? У нас няма часу.")).lang, "bel");
  assert.equal(n.detectLanguage(repeat("Γεια σου, τι κάνεις; Είμαι καλά, ευχαριστώ πολύ.")).lang, "gre");
  assert.equal(n.detectLanguage(repeat("こんにちは、元気ですか？私は元気です、ありがとう。")).lang, "jpn");
  assert.equal(n.detectLanguage(repeat("안녕하세요, 잘 지내세요? 저는 잘 지내요, 감사합니다.")).lang, "kor");
  assert.equal(n.detectLanguage(repeat("你好，你好吗？我很好，谢谢你。我们走吧。")).lang, "chi");
});

test("Latin-script languages are told by their commonest words", () => {
  const cases = {
    eng: "I don't know what you want from me. It's not that I was there, you know. We have to go now, this is it.",
    spa: "No sé lo que quieres de mí. Eso no es lo que te dije, pero está bien. Vamos a ver si es verdad, por favor.",
    fre: "Je ne sais pas ce que tu veux. C'est pas ce que je t'ai dit, mais ça va. On va voir si c'est vrai.",
    ger: "Ich weiß nicht, was du von mir willst. Das ist nicht, was ich dir gesagt habe, aber es ist gut so.",
    ita: "Non so cosa vuoi da me. Non è quello che ti ho detto, ma va bene. Vediamo se è vero, per favore.",
    por: "Eu não sei o que você quer de mim. Isso não é o que eu te disse, mas está bem. Vamos ver se é verdade.",
    dut: "Ik weet niet wat je van me wilt. Dat is niet wat ik je heb gezegd, maar het is goed zo. We gaan nu.",
    pol: "Nie wiem, czego ode mnie chcesz. To nie jest to, co ci powiedziałem, ale jest dobrze. Już idziemy.",
    tur: "Benden ne istediğini bilmiyorum. Bu sana söylediğim şey değil ama iyi. Hadi gidelim, çok geç oldu.",
  };
  for (const [lang, text] of Object.entries(cases)) {
    const d = n.detectLanguage(repeat(text, 8));
    assert.ok(d, `${lang}: nothing detected`);
    assert.equal(d.lang, lang, `${lang} read as ${d && d.lang}`);
  }
});

test("too little text, or no clear winner, is no answer at all", () => {
  assert.equal(n.detectLanguage("Hello there."), null);
  assert.equal(n.detectLanguage(repeat("12345 67890 ... !!! ???")), null);
});

test("sound descriptions make a track SDH; a song mark alone does not", () => {
  const sdh = ["[door slams]", "JOHN: Where were you?", "(sighs)", "I was out.", "[phone ringing]", "Fine."];
  assert.ok(n.sdhShare(sdh) >= 0.1);
  // small letters in round brackets, as Prime Video writes them
  assert.ok(n.sdhShare(["(sighs)", "I was out.", "(door closes)", "Fine."]) >= 0.1);
  assert.ok(n.sdhShare(["(вздыхает)", "Где ты был?", "(стук в дверь)", "Хорошо."]) >= 0.1);
  assert.equal(n.sdhShare(["(فرهاد)", "کجا بودی؟", "In 1999 (B.C.)", "Fine."]), 0);
  const plain = ["Where were you?", "I was out.", "♪ la la la ♪", "Fine.", "Okay.", "Let's go."];
  assert.ok(n.sdhShare(plain) < 0.1);
});

test("audio tracks that are not the film's own sound, and which of two dubs in one language", () => {
  const { audioName } = require("../src/media/subnames");
  const of = (title, more) => audioName({ language: "eng", title, ...more });
  assert.equal(of("Director's Commentary").side, true);
  assert.equal(of("English", { commentary: true }).side, true);
  assert.equal(of("English Descriptive Audio").side, true);
  assert.equal(of("English AD").side, true);
  assert.equal(of("Isolated Score").side, true);
  assert.equal(of(null, { described: true }).side, true);
  assert.equal(of("English Atmos 7.1").side, undefined);
  assert.equal(of("Surround 5.1").side, undefined);
  assert.equal(audioName({ language: "spa", title: "Latin American Spanish" }).region, "latin american");
  assert.equal(of("English").region, undefined);
});

test("a title that is a sentence, not a tag, names no language: 'Ice Age' is not Icelandic", () => {
  for (const t of ["Ice Age", "It (2017)", "No Time to Die", "In English", "Mr Bean", "Ben-Hur", "El Camino"]) assert.equal(n.normLang(t), null, t);
  // …and is not taken for one, so that its text is read
  assert.equal(label(null, "Ice Age", {}, { lang: "eng" }), "English");
  for (const [t, name] of [["he-IL", "Hebrew"], ["he forced", "Hebrew"], ["It 5.1", "Italian"], ["no", "Norwegian"], ["be-BY", "Belarusian"], ["Rus Dub, Blu-ray CEE", "Russian"], ["ENG BluRay", "English"], ["Spanish (Latin America)", "Spanish"]]) {
    assert.equal((n.normLang(t) || {}).name, name, t);
  }
  assert.equal(label(null, "he.sdh"), "Hebrew (SDH)");
});

test("a code and then the language's own name: 'HE Hebrew', 'DE - Deutsch', 'HI (Hindi)'", () => {
  for (const [t, code] of [["HE Hebrew", "he"], ["he - Hebrew", "he"], ["DE - Deutsch", "de"], ["IT Italiano", "it"], ["HI (Hindi)", "hi"], ["DA - Dansk", "da"], ["fin Finnish", "fi"], ["EL Greek 5.1", "el"], ["IT Dolby Digital Plus 5.1", "it"], ["EN Atmos", "en"]]) {
    assert.equal(n.subtitleName({ language: null, title: t }, null, 0).lang, code, t);
    assert.equal(n.audioName({ language: null, title: t }).lang, code, t);
  }
});

test("an untagged track says its language wherever the title names it, and the players can choose it", () => {
  for (const [t, code] of [["British English", "en"], ["[English]", "en"], ["Forced ENG", "en"], ["AC3 5.1 ITA", "it"], ["DUB (RUS)", "ru"], ["Canadian French", "fr"], ["Simplified Chinese", "zh"], ["Latin American Spanish", "es"], ["En Español", "es"], ["Latino 5.1", "es"], ["日本語", "ja"], ["Українська", "uk"]]) {
    assert.equal(n.audioName({ language: "und", title: t }).lang, code, t);
    assert.equal(n.subtitleName({ language: null, title: t }).lang, code, t);
  }
  // a film's name is still no language
  for (const t of ["The English Patient", "Johnny English", "The Danish Girl", "Lost in Translation"]) assert.equal(n.audioName({ title: t }).lang, null, t);

  const { audioTracksOf } = require("../src/media/scanner");
  const [ru, en, tagged] = audioTracksOf({ audioStreams: [{ index: 0, language: "und", title: "Russian Dub" }, { index: 1, language: null, title: "Original English" }, { index: 2, language: "heb", title: "English" }] });
  assert.deepEqual([ru.language, en.language, tagged.language], ["ru", "en", "heb"]);
});

test("a track its title names is not read again off its text (a whole pass over the film)", () => {
  const { unnamedTracks } = require("../src/media/sublang");
  const of = (title) => unnamedTracks({ subtitleStreams: [{ index: 3, text: true, language: "und", title }] }).length;
  assert.deepEqual(["[English]", "Forced English", "English.SDH", "Ice Age", "Track 2", null, "English (Kametsu)", "French.Kiss.1995.720p.WEB-DL", "French Kiss 1995 720p"].map(of), [0, 0, 0, 1, 1, 1, 0, 1, 1]);
});

test("forced, for the hard of hearing and commentary in the track's own language", () => {
  const of = (language, title) => { const x = n.subtitleName({ language, title }, null, 0); return `${x.lang}${x.forced ? " forced" : ""}${x.sdh ? " sdh" : ""}${x.commentary ? " commentary" : ""}`; };
  for (const [tag, title, want] of [
    ["rus", "Форсированные", "ru forced"], ["rus", "форсированные (iTunes)", "ru forced"], ["rus", "Надписи", "ru forced"], ["rus", "Полные", "ru"], ["rus", "Для глухих и слабослышащих", "ru sdh"], ["rus", "Комментарии режиссёра", "ru commentary"],
    ["heb", "עברית מאולצות", "he forced"], ["heb", "עברית לכבדי שמיעה", "he sdh"],
    ["fre", "Français forcé", "fr forced"], ["fre", "Français (Forcés)", "fr forced"], ["fre", "Pour sourds et malentendants", "fr sdh"],
    ["ita", "Forzati", "it forced"], ["spa", "Español (forzados)", "es forced"], ["ger", "Deutsch für Hörgeschädigte", "de sdh"], ["eng", "English_SDH", "en sdh"], ["eng", "English (Force)", "en forced"],
  ]) assert.equal(of(tag, title), want, title);
  // so that a Russian speaker's film does not start with the ten lines of the signs
  const tracks = ["Форсированные", "Полные"].map((title) => n.subtitleName({ language: "rus", title }, null, 0));
  assert.deepEqual(tracks.map((t) => t.label), ["Russian (Forced)", "Russian"]);
});

test("a release's own name as a track's title says nothing of the track", () => {
  const of = (language, title) => n.subtitleName({ language, title }, null, 0);
  for (const title of ["GalaxyRG - Star.Wars.The.Force.Awakens.2015.1080p", "Signs.2002.1080p.BluRay.x264", "The Force Awakens"]) assert.deepEqual(of("eng", title), { label: "English", lang: "en", forced: false, sdh: false, commentary: false }, title);
  assert.equal(of(null, "French.Kiss.1995.720p.WEB-DL").lang, null, "…and is no language");
  assert.equal(of("eng", "Signs.2002.1080p.BluRay.Forced").forced, true, "(behind the year it does)");
  assert.equal(n.audioName({ language: "eng", title: "The.Score.2001.1080p.BluRay.x264" }).side, undefined, "the film's own sound, not its music alone");
});

test("two sound tracks of one language are told apart, and the format of the sound is no part of the name", () => {
  const of = (language, title) => { const x = n.audioName({ language, title }); return x.label + (x.side ? " (side)" : ""); };
  for (const [tag, title, want] of [
    ["spa", "Castellano AC3 5.1", "Spanish · Castellano"], ["spa", "Latino AC3 5.1", "Spanish · Latino"], ["por", "Português (Brasil) DDP5.1", "Portuguese · Brasil"],
    ["eng", "English Dolby Digital 5.1", "English"], ["eng", "English TrueHD Atmos 7.1", "English"], ["eng", "English (UK) 5.1", "English · UK"], ["jpn", "Japanese 2.0 FLAC", "Japanese"],
    ["eng", "Audio Description", "English · Audio Description (side)"], ["fre", "Français (Audiodescription)", "French · Audiodescription (side)"], ["ger", "Audiodeskription", "German · Audiodeskription (side)"], ["rus", "Тифлокомментарий", "Russian · Тифлокомментарий (side)"],
    ["eng", "Isolated Score 5.1", "English · Isolated Score (side)"], ["eng", "Commentary with the score's composer", "English · Commentary (side)"], ["rus", "Комментарии режиссёра", "Russian · Commentary (side)"],
  ]) assert.equal(of(tag, title), want, title);
});
