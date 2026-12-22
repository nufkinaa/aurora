// The hosts /img/ext may fetch from: the STRICT allow-list that keeps the artwork
// proxy from becoming an open one. Exact host match, https only, and every redirect
// is checked against the same list. In a module of its own so /api/ping can list
// what was ADDED (`imgHosts`) without loading the stream routes.

// What every client build has always been able to assume.
const BASE_HOSTS = [
  "image.tmdb.org",
  "images.metahub.space",
  "live.metahub.space",
  "static.tvmaze.com",
  // X-Ray portraits for films (media/xray.js): Commons' FilePath redirect
  // and the upload host it lands on
  "commons.wikimedia.org",
  "upload.wikimedia.org",
  "thumb.wikimedia.org",
];

// Added after TV builds were in the field: a TV sends one of these through /img/ext
// only when the server lists it in /api/ping, since an older server would answer
// 403.
//  - episodes.metahub.space: Cinemeta's episode stills. A 301 to image.tmdb.org, which
//    is on the list. Proxied, the TV gets a cached 448-px WebP instead of a 780-px JPEG
//    from the internet per episode card.
const ADDED_HOSTS = ["episodes.metahub.space"];

const EXT_IMG_HOSTS = new Set([...BASE_HOSTS, ...ADDED_HOSTS]);

const extAllowed = (u) => {
  try {
    return typeof u === "string" && u.startsWith("https://") && EXT_IMG_HOSTS.has(new URL(u).host);
  } catch {
    return false;
  }
};

module.exports = { EXT_IMG_HOSTS, ADDED_HOSTS, extAllowed };
