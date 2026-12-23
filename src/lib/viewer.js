// WHO IS READING A STREAM, for "whose goodbye is it" (media/jit.js release,
// media/goodbye.js for the TV's offset transcodes). Never logged or sent anywhere,
// only compared. In this order:
//
//   - an AirPlay receiver's request (lib/airtoken.js; credentials stripped, `req.air`
//     set): the link itself, never the session or device of whoever asked for it;
//   - the sign-in session, when the request has one;
//   - the TV app's own tag (X-Aurora-Viewer: one random value per run), tied to the
//     address, so that a copied tag names nobody else. A TV reads a stream through
//     ExoPlayer and says goodbye through fetch: two user agents, which the last rule
//     would take for two viewers;
//   - else the address and browser: a browser's segment requests and its goodbye
//     beacon carry the same user agent.
const crypto = require("crypto");
const netaddr = require("./netaddr");

const hash = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 20);
const TAG = /^[A-Za-z0-9_-]{8,64}$/;

const viewerOf = (req) => {
  if (req && req.air) return "a:" + hash(`air|${req.air.viewer || ""}|${req.air.title || ""}`);
  try {
    const s = require("./authz").sessionFor(req);
    if (s && s.sessionKey) return `s:${s.sessionKey}`;
  } catch {}
  // (not req.ip: behind a reverse proxy that is the proxy, one address for everybody)
  const ip = netaddr.clientIp(req);
  const tag = req.headers && req.headers["x-aurora-viewer"];
  if (typeof tag === "string" && TAG.test(tag)) return "v:" + hash(`${ip}|${tag}`);
  return "d:" + hash(`${ip}|${(req.headers && req.headers["user-agent"]) || ""}`);
};

module.exports = { viewerOf };
