// A pass for requests this server makes to ITSELF over loopback. Random per process,
// never written anywhere, never sent to a client: the sign-in wall lets a request
// through only with exactly this value. The address proves nothing: behind a reverse
// proxy every request arrives from 127.0.0.1.
const crypto = require("crypto");
const HEADER = "x-aurora-internal";
const value = crypto.randomBytes(32).toString("hex");
const ok = (req) => {
  const got = req && req.headers && req.headers[HEADER];
  if (typeof got !== "string" || got.length !== value.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(value));
};
// The same pass for ffmpeg / ffprobe reading this server's own torrent route:
// without it the closed wall answers 401, and a torrent not yet whole on disk can be
// neither probed nor encoded. Input options, placed before the URL.
const CRLF = String.fromCharCode(13, 10);
const ffArgs = () => ["-headers", `${HEADER}: ${value}${CRLF}`];
module.exports = { HEADER, value, ok, ffArgs };
