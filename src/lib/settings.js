// App-written runtime settings, SEPARATE from config.json: that is the operator's
// hand-written file, and programs don't rewrite it.
const path = require("path");
const config = require("../config");
const { JsonStore } = require("./jsonstore");

const store = new JsonStore(path.join(config.DATA_DIR, "settings.json"), {
  // aria2 global speed caps, aria2-format strings ("0" = unlimited, "5M", "500K",
  // plain bytes). Applied on every daemon spawn: it starts with a fixed argument list,
  // so a limit that is not kept here dies with it.
  aria2MaxDownload: "0",
  aria2MaxUpload: "0",
  // "Downloads at once" (1–6, media/dlslots.js). Read through
  // dlslots.effectiveMaxActive(), which also covers a settings file without this key.
  maxActiveDownloads: 4,
});

module.exports = store;
