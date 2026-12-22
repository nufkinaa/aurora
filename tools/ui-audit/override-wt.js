// Serves the live site with the stylesheets (and scripts) of a working copy.
const fs = require("fs"), path = require("path");
const WT = process.env.AUDIT_WT || path.join(__dirname, "..", "..");
const ORDER = ["tokens.css", "base.css", "components.css", "screens.css", "responsive.css", "glass.css"];
module.exports = async (page) => {
  await page.route(/\/css\/aurora\.css(\?.*)?$/, (route) => route.fulfill({ contentType: "text/css", headers: { "cache-control": "no-store" }, body: ORDER.map((f) => fs.readFileSync(path.join(WT, "public/css", f), "utf8")).join("\n") }));
  await page.route(/\/css\/(play|remote|install)\.css(\?.*)?$/, (route) => { const f = /\/css\/(\w+\.css)/.exec(route.request().url())[1]; route.fulfill({ contentType: "text/css", headers: { "cache-control": "no-store" }, body: fs.readFileSync(path.join(WT, "public/css", f), "utf8") }); });
  if (process.env.AUDIT_JS) await page.route(/\/js\/.+\.js(\?.*)?$/, (route) => { const u = new URL(route.request().url()); const f = path.join(WT, "public", u.pathname); if (fs.existsSync(f)) route.fulfill({ contentType: "text/javascript", headers: { "cache-control": "no-store" }, body: fs.readFileSync(f, "utf8") }); else route.continue(); });
};
