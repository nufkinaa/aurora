// The shell stylesheet bundle: comments go, strings and url() values stay
// byte-for-byte, and the real sheets survive the trip.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { minify, get, ORDER } = require("../src/lib/cssbundle");

test("comments are stripped, rules survive", () => {
  assert.strictEqual(minify("a{}\n/* x */\nb{}"), "a{}\nb{}");
  assert.strictEqual(minify("a {\n  color: red; /* inline */\n}\n"), "a {\ncolor: red;\n}");
});

test("a quoted data URI with a ')' and quotes inside is untouched", () => {
  const uri = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Crect filter='url(%23g)'/%3E%3C/svg%3E")`;
  const css = `a { background: ${uri}; }\n/* gone */\nb { c: 1; }`;
  const out = minify(css);
  assert.ok(out.includes(uri), "data URI must survive verbatim");
  assert.ok(!out.includes("/* gone */"));
  assert.ok(out.includes("b { c: 1; }"));
});

test("an unquoted url() and a string holding a comment opener survive", () => {
  const css = `a { background: url(/img/x.png); content: "/* not a comment */"; }`;
  assert.strictEqual(minify(css), css);
});

test("the real sheets bundle with only the file markers left as comments", () => {
  const dir = path.join(__dirname, "..", "public", "css");
  const { css, hash } = get(dir);
  assert.strictEqual((css.match(/\/\*/g) || []).length, ORDER.length);
  assert.match(hash, /^[0-9a-f]{10}$/);
  // every data URI in the sources is in the bundle
  const count = (s) => (s.match(/url\(["']?data:/g) || []).length;
  const raw = ORDER.filter((f) => fs.existsSync(path.join(dir, f))).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
  assert.strictEqual(count(css), count(raw));
  // and the tokens come first
  assert.ok(css.indexOf("/* n/tokens.css */") >= 0 && css.indexOf("/* n/tokens.css */") < css.indexOf("/* n/shell.css */"));
});

// ---------- the names of screens ----------
test("a named kind of screen is written out in every @media line, in all its ways", () => {
  const { nameScreens } = require("../src/lib/cssbundle");
  assert.strictEqual(
    nameScreens("@custom-media --a (x), (y) and (z);\n@custom-media --b (w), (--a);\n@media (--a) and (q) { i {} }\n@media (--b) { i {} }\n@media (q) { i {} }"),
    "@media (x) and (q), (y) and (z) and (q) { i {} }\n@media (w), (x), (y) and (z) { i {} }\n@media (q) { i {} }");
});

test("no name is left in the bundle, and the code asks what the styles ask", () => {
  const dir = path.join(__dirname, "..", "public");
  const { css } = get(path.join(dir, "css"));
  assert.ok(!/@custom-media|@media[^{]*\(--/.test(css), "a browser does not know these");
  const tokens = fs.readFileSync(path.join(dir, "css", "n", "tokens.css"), "utf8");
  const ui = fs.readFileSync(path.join(dir, "js", "ui.js"), "utf8");
  for (const kind of ["phone", "tablet", "rail"]) {
    const asked = new RegExp(`\\n  ${kind}: "([^"]+)"`).exec(ui.replace(/\r/g, ""))[1];
    assert.strictEqual(asked, new RegExp(`@custom-media --${kind} ([^;]+);`).exec(tokens)[1], kind);
  }
});

// ---------- compressed once per version ----------
{
  const zlib = require("zlib");
  const fsx = require("fs");
  const osx = require("os");
  const pathx = require("path");
  const bundle = require("../src/lib/cssbundle");
  require("node:test").test("compressed(): the bundle's own bytes, made once per version, remade when a sheet changes", () => {
    const dir = fsx.mkdtempSync(pathx.join(osx.tmpdir(), "aurora-css-"));
    try {
      fsx.mkdirSync(pathx.join(dir, "n"));
      for (const f of bundle.ORDER) fsx.writeFileSync(pathx.join(dir, f), `.${f.replace(/\W/g, "")} { color: red; margin: 0 auto; }\n`.repeat(40));
      const { css, hash } = bundle.get(dir);
      const br = bundle.compressed(dir, "br");
      const gz = bundle.compressed(dir, "gzip");
      require("node:assert").equal(zlib.brotliDecompressSync(br).toString("utf8"), css);
      require("node:assert").equal(zlib.gunzipSync(gz).toString("utf8"), css);
      require("node:assert").ok(br.length < css.length / 2);
      require("node:assert").equal(bundle.compressed(dir, "br"), br, "the same buffer the second time");
      require("node:assert").equal(bundle.compressed(dir, "gzip"), gz);
      require("node:assert").equal(bundle.compressed(dir, "deflate"), null);
      require("node:assert").equal(bundle.compressed(dir, null), null);
      // a sheet changes: a new version, compressed afresh
      const first = pathx.join(dir, bundle.ORDER[0]);
      fsx.writeFileSync(first, ".changed { color: blue; }\n".repeat(60));
      const later = new Date(Date.now() + 5000);
      fsx.utimesSync(first, later, later);
      // (the next look: the bundle checks its sheets at most every RECHECK_MS)
      bundle._internals.lookAgain();
      const next = bundle.get(dir);
      require("node:assert").notEqual(next.hash, hash);
      require("node:assert").equal(zlib.brotliDecompressSync(bundle.compressed(dir, "br")).toString("utf8"), next.css);
    } finally { fsx.rmSync(dir, { recursive: true, force: true }); }
  });
}

test("a hover look is for a real pointer only: after a tap it would stay on", () => {
  const dir = path.join(__dirname, "..", "public", "css", "n");
  const loose = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".css"))) {
    const css = fs.readFileSync(path.join(dir, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const open = [];
    let from = 0;
    for (let i = 0; i < css.length; i++) {
      if (css[i] === "{") open.push(css.slice(from, i).trim());
      if (css[i] === "}") {
        const rule = open.pop();
        if (rule.includes(":hover") && !open.some((at) => at.includes("hover: hover"))) loose.push(`${f}: ${rule}`);
      }
      if ("{};".includes(css[i])) from = i + 1;
    }
  }
  assert.deepStrictEqual(loose, []);
});

test("a sheet that cannot be read for a moment is in the styles again at the next look, not after the next restart", (t) => {
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "aurora-css-held-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "n"));
  for (const f of ORDER) fs.writeFileSync(path.join(dir, f), `.${f.replace(/\W/g, "_")} { color: red; }\n`);
  const { get: look, _internals } = require("../src/lib/cssbundle");
  const real = fs.readFileSync;
  fs.readFileSync = function (file, ...a) {
    if (String(file).endsWith("player.css")) throw Object.assign(new Error("EBUSY: resource busy or locked, open"), { code: "EBUSY", syscall: "open" });
    return real.call(this, file, ...a);
  };
  try { assert.ok(!look(dir).css.includes(".n_player_css")); } finally { fs.readFileSync = real; }
  _internals.lookAgain();
  assert.ok(look(dir).css.includes(".n_player_css"));
});
