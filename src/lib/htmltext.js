// HTML entities in names and synopses from outside catalogues ("Josh
// O&apos;Connor"), made plain. Every screen puts them in as TEXT, so they are
// decoded once, where they enter.
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

const plainText = (s) => {
  if (typeof s !== "string" || s.indexOf("&") < 0) return s;
  return s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    const v = NAMED[e.toLowerCase()];
    return v === undefined ? m : v;
  });
};

// A summary with its tags taken out, on one line.
const stripHtml = (s) => plainText(String(s || "").replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();

module.exports = { plainText, stripHtml };
