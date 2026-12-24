// Language codes, the two ways they arrive: ffprobe tags an audio stream in ISO
// 639-2 ("eng", "heb", "fre"/"fra"), TMDB gives a title's original language in ISO
// 639-1 ("en", "he", "fr"). sameLanguage() says whether they agree, so a multi-dub
// file starts on the track in its own language.
"use strict";

const TO_ISO1 = {
  eng: "en", heb: "he", fre: "fr", fra: "fr", ger: "de", deu: "de", spa: "es", ita: "it",
  jpn: "ja", kor: "ko", rus: "ru", por: "pt", chi: "zh", zho: "zh", hin: "hi", ara: "ar",
  tur: "tr", pol: "pl", dut: "nl", nld: "nl", swe: "sv", nor: "no", nob: "no", nno: "no",
  dan: "da", fin: "fi", hun: "hu", cze: "cs", ces: "cs", gre: "el", ell: "el", tha: "th",
  vie: "vi", ind: "id", ukr: "uk", rum: "ro", ron: "ro", tam: "ta", tel: "te", ben: "bn",
  fil: "tl", tgl: "tl", may: "ms", msa: "ms", per: "fa", fas: "fa", cat: "ca", bul: "bg",
  hrv: "hr", srp: "sr", slo: "sk", slk: "sk", slv: "sl", lit: "lt", lav: "lv", est: "et",
  ice: "is", isl: "is", mal: "ml", kan: "kn", mar: "mr", guj: "gu", pan: "pa", urd: "ur",
  swa: "sw", afr: "af", baq: "eu", eus: "eu", glg: "gl", wel: "cy", cym: "cy", gle: "ga",
  geo: "ka", kat: "ka", arm: "hy", hye: "hy", mac: "mk", mkd: "mk", alb: "sq", sqi: "sq", bos: "bs",
  bel: "be", kaz: "kk", uzb: "uz", aze: "az", mon: "mn", amh: "am", kur: "ku", yid: "yi", nep: "ne",
  // Cantonese is "cn" at TMDB (Ip Man), "yue" or plain Chinese in a file
  yue: "zh", cmn: "zh", cn: "zh",
  // two-letter codes of the same language: the old ones, and Norwegian's two forms
  iw: "he", in: "id", ji: "yi", nb: "no", nn: "no",
};

// "eng" → "en", "en-US" → "en", "pt_BR" → "pt"; null for nothing / "und" / TMDB's "xx" (a film without words).
const iso1 = (code) => {
  if (!code) return null;
  const c = String(code).toLowerCase().split(/[-_]/)[0];
  if (c === "und" || c === "mis" || c === "zxx" || c === "xx") return null;
  return TO_ISO1[c] || (c.length === 2 ? c : null);
};

const sameLanguage = (a, b) => {
  const x = iso1(a);
  const y = iso1(b);
  return !!x && !!y && x === y;
};

module.exports = { iso1, sameLanguage };
