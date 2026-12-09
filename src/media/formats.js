// The picture and sound formats a release name says it carries, as the badges
// every source row shows (elia, 2026-12-09: "badges for sources that have dolby
// atmos dolby vision ... dts ... hdr10+ and hdr10"). One reader, on the server,
// so the website, the TV and the phone all say the same thing.
//
// Picture first, then sound, most important first in each:
//   picture: Dolby Vision, and next to it the HDR layer the file also carries
//            (HDR10+, HDR10 or HLG) — a Dolby Vision file with HDR10 under it
//            plays on any HDR TV, so both are worth saying.
//   sound:   one badge — Dolby Atmos, DTS:X, DTS-HD MA, DTS-HD, TrueHD, DTS,
//            Dolby Digital+ or Dolby Digital.
// Text only, never a logo. Only the name is read: a name that does not say it
// gets no badge (no guessing).

const PICTURE = Object.freeze(["Dolby Vision", "HDR10+", "HDR10", "HLG"]);
const SOUND = Object.freeze([
  "Dolby Atmos",
  "DTS:X",
  "DTS-HD MA",
  "DTS-HD",
  "TrueHD",
  "DTS",
  "Dolby Digital+",
  "Dolby Digital",
]);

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
const ATMOS = reSnd("atmos");
const DTSX = re("dts[ ._:-]?x");
const DTSHDMA = reSnd("dts[ ._-]?hd[ ._-]?ma");
const DTSHD = reSnd("dts[ ._-]?hd(?:[ ._-]?hra)?");
const TRUEHD = reSnd("true[ ._-]?hd");
const DTS = reSnd("dts");
const DDP = /(?<![A-Za-z0-9])(?:ddp|dd\+|e[ ._-]?ac[ ._-]?3|dolby[ ._-]?digital[ ._-]?plus)(?![A-Za-z])/i;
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

module.exports = { formats, PICTURE, SOUND };
