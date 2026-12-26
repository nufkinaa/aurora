// The picture and sound formats a release name says it carries, as the badges on
// every source row. One reader, on the server, so the website, the TV and the phone
// say the same thing.
//
// Picture first, then sound, most important first in each:
//   picture: Dolby Vision, and next to it the HDR layer the file also carries
//            (HDR10+, HDR10 or HLG): with one, it plays on any HDR TV.
//   sound:   one badge: Dolby Atmos, DTS:X, DTS-HD MA, DTS-HD, TrueHD, DTS,
//            Dolby Digital+ or Dolby Digital.
// Text only, never a logo. A name that does not say it gets no badge.

// Separators in release names are dots, dashes, underscores, spaces and
// brackets; "word" edges below treat all of them as edges.
const E = "(?<![A-Za-z0-9])"; // start edge
const Z = "(?![A-Za-z0-9])"; // end edge
const re = (body) => new RegExp(E + body + Z, "i");
// sound words often run straight into their channels ("TrueHD7.1", "DTS5.1"):
// only a letter after them ends the match
const reSnd = (body) => new RegExp(E + body + "(?![A-Za-z])", "i");

const DV = re("(?:dolby[ ._-]?vision|dovi|dv)");
const HDR10P = re("hdr10(?:\\+|[ ._-]?plus|p)");
const HDR10P_TAIL = /hdr10\+/i; // "HDR10+" ends in a symbol, so no end edge
const HDR10 = re("hdr10");
const HDR = re("hdr");
const HLG = re("hlg");
const ATMOS = reSnd("(?:atmos|ddpa)"); // ("DDPA5.1": Dolby Digital+ with Atmos)
const DTSX = re("dts[ ._:-]?x");
const DTSHDMA = reSnd("dts[ ._-]?hd[ ._-]?ma");
const DTSHD = reSnd("dts[ ._-]?hd(?:[ ._-]?hra)?");
const TRUEHD = reSnd("true[ ._-]?hd");
const DTS = reSnd("dts");
const DDP = /(?<![A-Za-z0-9])(?:ddp(?:lus)?|dd\+|e[ ._-]?ac[ ._-]?3|dolby[ ._-]?digital[ ._-]?plus)(?![A-Za-z])/i;
const DD = /(?<![A-Za-z0-9])(?:dd|ac[ ._-]?3|dolby[ ._-]?digital)(?:[ ._-]?[257]\.?[01])?(?![A-Za-z])/i;

const formats = (...parts) => {
  const s = parts.filter(Boolean).join(" ");
  if (!s) return [];
  const out = [];
  if (DV.test(s)) out.push("Dolby Vision");
  if (HDR10P.test(s) || HDR10P_TAIL.test(s)) out.push("HDR10+");
  else if (HDR10.test(s)) out.push("HDR10");
  // a name saying HLG is HLG, even when it also says plain "HDR"
  else if (HLG.test(s)) out.push("HLG");
  else if (HDR.test(s)) out.push("HDR10");
  if (ATMOS.test(s)) out.push("Dolby Atmos");
  else if (DTSX.test(s)) out.push("DTS:X");
  else if (DTSHDMA.test(s)) out.push("DTS-HD MA");
  else if (DTSHD.test(s)) out.push("DTS-HD");
  else if (TRUEHD.test(s)) out.push("TrueHD");
  else if (DTS.test(s)) out.push("DTS");
  else if (DDP.test(s)) out.push("Dolby Digital+");
  else if (DD.test(s)) out.push("Dolby Digital");
  return out;
};

// One probed sound track in the same words, with its channels: "Dolby Atmos 5.1",
// "DTS-HD MA 7.1", "Dolby Digital 2.0"; a plain codec says only "5.1" or "Stereo".
const soundWords = ({ codec, profile, atmos, dtsx, channels, layout } = {}) => {
  const c = String(codec || "").toLowerCase();
  const p = String(profile || "");
  const name = atmos ? "Dolby Atmos"
    : dtsx || /dts:x|dts-x/i.test(p) ? "DTS:X"
      : c === "truehd" ? "Dolby TrueHD"
        : c === "eac3" ? "Dolby Digital+"
          : c === "ac3" ? "Dolby Digital"
            : c === "dts" ? (/\bma\b/i.test(p) ? "DTS-HD MA" : /hd/i.test(p) ? "DTS-HD" : "DTS")
              : c === "flac" || /^pcm_/.test(c) ? "Lossless"
                : null;
  const n = Number(channels) || 2;
  const lay = /^(\d\.\d)/.exec(String(layout || ""));
  const ch = lay ? lay[1] : { 1: "Mono", 2: name ? "2.0" : "Stereo", 6: "5.1", 7: "6.1", 8: "7.1" }[n] || `${n} channels`;
  return name ? `${name} ${ch}` : ch;
};

// A file that is here, in the same words: what was measured, and of its name only what a
// measurement cannot see (HDR10+ next to HDR10; Atmos or DTS:X inside a sound of that family).
// Plain stereo is no news: no tag.
const measured = (meta, name = "") => {
  if (!meta) return [];
  const v = meta.video || {};
  const a = (meta.audioStreams || [])[0];
  const said = formats(name);
  const plus = said.includes("HDR10+");
  const out = v.hdr === "dolby-vision" ? ["Dolby Vision", plus ? "HDR10+" : v.dvCompat === 1 ? "HDR10" : null]
    : v.hdr === "hdr10" ? [plus ? "HDR10+" : "HDR10"] : v.hdr === "hlg" ? ["HLG"] : [];
  if (a) {
    const c = String(a.codec || "").toLowerCase();
    const sound = soundWords({ ...a, atmos: a.atmos || (said.includes("Dolby Atmos") && /^(eac3|truehd)$/.test(c)), dtsx: a.dtsx || (said.includes("DTS:X") && c === "dts") });
    out.push(/^(Stereo|Mono)$/.test(sound) ? null : sound.replace(/ (2\.0|Mono)$/, ""));
  }
  return out.filter(Boolean);
};

module.exports = { formats, soundWords, measured };
