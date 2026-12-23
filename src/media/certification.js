// Age ratings ("16+", "18+") for the detail page, from TMDB, the only source that
// has them. Without a tmdbApiKey every lookup is null and nothing goes out.
//
// TMDB returns one certification PER COUNTRY and those are not one scale. We want a
// plain age, so the countries whose systems already ARE plain ages are asked first,
// and the US letters last.
const config = require("../config");

// FSK (Germany) and Kijkwijzer (Netherlands) are bare numbers; BBFC (UK) is too once
// you ignore the trailing letter on "12A". The US comes last because its letters
// have to be translated, and that loses detail.
const COUNTRY_ORDER = ["DE", "NL", "GB", "US"];

// The only two ratings that carry an official age without printing it, in the rating
// body's own wording ("TV-MA: unsuitable for under 17s").
const NAMED_AGES = { R: 17, "TV-MA": 17 };

// Everything these bodies use to mean "no age restriction".
const ALL_AGES = new Set(["AL", "U", "UC", "G", "TV-G", "TV-Y", "0", "0+"]);

// "NR" is in TMDB's published vocabulary and means the title was never rated: the
// absence of a rating, not a permissive one. It reads as nothing, so the next
// country answers.
const UNRATED = new Set(["NR", "UNRATED", "NOT RATED", "N/A", "-"]);

// One certification string -> what the badge shows. Anything with a number in it is
// an age: "12A" -> 12+, "PG-13" -> 13+, "TV-Y7" -> 7+. Ratings with no number and no
// official age are passed through ("PG", "TV-PG") rather than guessed at.
const ageLabel = (certification) => {
  const raw = String(certification || "").trim().toUpperCase();
  if (!raw || UNRATED.has(raw)) return null;
  if (ALL_AGES.has(raw)) return "ALL";
  if (NAMED_AGES[raw]) return `${NAMED_AGES[raw]}+`;
  const digits = raw.match(/\d{1,2}/);
  return digits ? `${Number(digits[0])}+` : raw;
};

// Flatten either TMDB shape into country -> its certifications, in TMDB's order. Films
// come as `release_dates` (a list per country, one entry per release: often blank, "NR"
// for a festival, another rating for another cut); series as `content_ratings` with a
// single `rating` per country.
const byCountry = (results, kind) => {
  const found = new Map();
  for (const entry of results || []) {
    if (!entry || !entry.iso_3166_1) continue;
    const said = kind === "show" ? [entry.rating] : (entry.release_dates || []).map((r) => r && r.certification);
    const labels = said.map((c) => String(c || "").trim()).filter(Boolean);
    if (labels.length) found.set(entry.iso_3166_1, [...(found.get(entry.iso_3166_1) || []), ...labels]);
  }
  return found;
};

// First country in COUNTRY_ORDER that actually rated this title wins, so a film
// with no German release still gets a number off the Dutch or UK board.
const pickCertificate = (results, kind) => {
  const found = byCountry(results, kind);
  for (const country of COUNTRY_ORDER) {
    const label = (found.get(country) || []).map(ageLabel).find(Boolean);
    if (label) return label;
  }
  return null;
};

// ---------- the strictest age, for kids profiles ----------
// The badge asks Germany first, and the FSK is lenient (it passed Oppenheimer and
// The Shawshank Redemption at 12). The kids gate asks for the OLDEST age any board
// we trust put on it: the maximum across the countries below, each with an enforced
// system whose labels are an age or map to one without guessing.
const STRICT_COUNTRIES = ["US", "GB", "DE", "NL", "FR", "AU", "CA", "ES", "IT", "BR", "IE", "NZ"];

// "Parental guidance" has no number in any system. 8 is the BBFC's own wording
// ("should not unsettle a child aged around eight or older"): outside the 0 and 7
// limits, inside 12.
const PG_AGE = 8;

// Labels that carry no digits, per country. A label that is in neither table
// and has no digits in it is NOT guessed at — it contributes nothing.
const WORD_AGES = {
  // MPA films + US TV Parental Guidelines. R / TV-MA: "under 17" in the
  // bodies' own words. (PG-13, TV-14, TV-Y7, NC-17 are read off their digits.)
  US: { G: 0, "TV-G": 0, "TV-Y": 0, PG: PG_AGE, "TV-PG": PG_AGE, R: 17, "TV-MA": 17 },
  // BBFC. (12, 12A, 15, 18, R18 by digits.)
  GB: { U: 0, UC: 0, PG: PG_AGE },
  // FSK is all digits (0, 6, 12, 16, 18).
  DE: {},
  // Kijkwijzer: AL = alle leeftijden.
  NL: { AL: 0 },
  // CNC: U / TP = tous publics.
  FR: { U: 0, TP: 0 },
  // Australian Classification. M is ADVISORY ("recommended for mature audiences", 15
  // and over), but it is the board saying "not for under 15", so it counts as 15. P /
  // C are the children's TV bands. RC = refused classification. E (exempt) says
  // nothing. (MA15+, AV15+, R18+, X18+ by digits.)
  AU: { G: 0, P: 0, C: 0, PG: PG_AGE, M: 15, RC: 18 },
  // Canadian Home Video ratings + TV. Here R and A are both 18-and-over —
  // NOT the American R. (14A, 18A, C8, 14+, 18+, Québec's 13+/16+ by digits.)
  CA: { G: 0, C: 0, PG: PG_AGE, R: 18, A: 18 },
  // ICAA: A / APTA / TP = for everyone, X = adults only. "Infantil" and ERI
  // are the made-for-children marks.
  ES: { A: 0, APTA: 0, TP: 0, INFANTIL: 0, ERI: 0, X: 18 },
  // Italy: T = per tutti; BA = "bambini accompagnati", the TV guidance mark.
  // (VM14, VM18, 6+, 14+, 18+ by digits.)
  IT: { T: 0, BA: PG_AGE },
  // ClassInd: L = livre.
  BR: { L: 0, AL: 0 },
  // IFCO. (12A, 15A, 16, 18 by digits.)
  IE: { G: 0, PG: PG_AGE },
  // New Zealand: M is advisory at 16; a bare R is "restricted to a specified
  // audience", read as 18. (R13, R15, R16, R18, RP13, RP16 by digits.)
  NZ: { G: 0, PG: PG_AGE, M: 16, R: 18 },
};

// One country's label -> the youngest age that country rated the title for,
// or null when the label says nothing we can stand on.
const countryAge = (country, certification) => {
  const words = WORD_AGES[country];
  if (!words) return null; // not a country we take ratings from
  const raw = String(certification == null ? "" : certification).trim().toUpperCase();
  if (!raw || UNRATED.has(raw)) return null;
  if (Object.prototype.hasOwnProperty.call(words, raw)) return words[raw];
  const digits = raw.match(/\d{1,2}/);
  if (!digits) return null;
  const age = Number(digits[0]);
  return age <= 21 ? age : null; // "99" is somebody's typo, not a rating
};

// country -> label, or labels (a Map, or a plain object in tests) -> the strictest age
// across STRICT_COUNTRIES, or null when none of them rated it.
const strictestOf = (found) => {
  const get = found instanceof Map ? (c) => found.get(c) : (c) => (found || {})[c];
  let max = null;
  for (const country of STRICT_COUNTRIES) {
    for (const label of [get(country)].flat()) {
      const age = countryAge(country, label);
      if (age != null && (max == null || age > max)) max = age;
    }
  }
  return max;
};

// The same, straight from a TMDB answer.
const strictestAge = (results, kind) => strictestOf(byCountry(results, kind));

// One request, as Cinemeta already hands us the TMDB id (`moviedb_id`). A rating is
// decoration on a page that has to render regardless, so every failure here is a
// null.
//   { certificate, kidsAge }: the badge ("12+", first country in COUNTRY_ORDER) and
//   the kids gate's number (strictest of STRICT_COUNTRIES), kept apart on purpose.
// `originalLanguage` (ISO 639-1): which audio track of a multi-dub file is the real one.
const NOTHING = Object.freeze({ certificate: null, kidsAge: null, originalLanguage: null });
// `id`: its TMDB id; a film's IMDb id does too. null: TMDB does not know it by that one.
const titleFacts = async (kind, id) => {
  if (!config.TMDB_KEY || !id) return NOTHING;
  const [path, part] = kind === "show" ? ["tv", "content_ratings"] : ["movie", "release_dates"];
  try {
    const upstream = require("../lib/upstream");
    const url = `https://api.themoviedb.org/3/${path}/${id}?api_key=${config.TMDB_KEY}&append_to_response=${part}`;
    const asked = upstream.fetch(url, { timeoutMs: 6000 });
    upstream.hurry(url); // (a title's words wait for it)
    const res = await asked;
    if (!res.ok) return res.status === 404 ? null : NOTHING;
    const d = await res.json();
    const results = d[part] && d[part].results;
    return {
      certificate: pickCertificate(results, kind),
      kidsAge: strictestAge(results, kind),
      originalLanguage: /^[a-z]{2}$/.test(d.original_language || "") ? d.original_language : null,
    };
  } catch {
    return NOTHING;
  }
};

module.exports = {
  titleFacts, NOTHING, ageLabel, pickCertificate, COUNTRY_ORDER,
  STRICT_COUNTRIES, countryAge, strictestOf, strictestAge,
};
