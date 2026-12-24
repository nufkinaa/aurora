// The /install page's server side (src/lib/installpage.js): release-note
// headlines, the household scrub, the device it names, and the QR encoder the
// page draws its codes with (public/js/qr.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { _internals: ip } = require("../src/lib/installpage");

test("a bullet's headline: the bold lead, no parentheses, one sentence, a full stop", () => {
  assert.equal(ip.headline("**A memory leak in the website player is fixed.** When the line was slow…"), "A memory leak in the website player is fixed.");
  assert.equal(ip.headline("**Saving offline (measured: 3 s) can't stall**"), "Saving offline can't stall.");
  assert.equal(ip.headline("Asking for a download files it as an episode. An unknown type is refused."), "Asking for a download files it as an episode.");
  assert.equal(ip.headline("the side menu opens — and closes"), "The side menu opens.");
  assert.ok(ip.headline("x".repeat(400)).length <= 171);
  assert.equal(ip.headline(`Fixed: the menu's edge rode up through the list; ${"a second small thing, and ".repeat(8)}`), "Fixed: the menu's edge rode up through the list.");
});

const words = (names = [], titles = []) => ({ ready: true, names: names.map((n) => ip.wordRe(n, "iu")), titles: titles.map((t) => ip.wordRe(t, "u")) });

test("the scrub: a headline naming a profile or a library title is dropped whole", () => {
  const w = words(["Dor", "Watcher"], ["Silo", "The Last Airbender"]);
  const kept = ip.scrub([
    "Subtitles no longer hold the picture.",
    "On Silo every intro is now found.",
    "The Last Airbender's false Skip recap is gone.",
    "Asked for by dor.",
    "Door handles are fine.", // (a word, not the name)
    "Zev's report from a Chromecast is answered.",
    "A measuring kit ships in tools/backend-perf.",
  ], w);
  assert.deepEqual(kept, ["Subtitles no longer hold the picture.", "Door handles are fine."]);
});

test("only the names and titles that stand in the text at all are matched against it, line by line", () => {
  const profiles = require("../src/profiles");
  const { index } = require("../src/media/scanner");
  const was = [profiles.list, index.movies];
  profiles.list = () => [{ name: "Dor" }, { name: "Yael Example" }];
  index.movies = [{ title: "Silo" }, { title: "Contact" }];
  try {
    const all = ip.householdWords(), few = ip.householdWords("Asked for by dor.\nOn Silo every intro is found.");
    assert.deepEqual([all.names.length, all.titles.length], [4, 2]);
    assert.deepEqual([few.names.length, few.titles.length], [1, 1]);
    assert.deepEqual(ip.scrub(["Asked for by dor.", "On Silo every intro is found.", "The rest stays."], few), ["The rest stays."]);
  } finally { [profiles.list, index.movies] = was; }
});

test("the changelog: each release with its day, its points and the apps that came with it", () => {
  assert.deepEqual(ip.parseChangelog([
    "# Changelog",
    "## 1.2.0 — 2026-10-02 (TV 5.3.0, phone 1.1.4)",
    "- **Faster Home.** More words.",
    "  - a detail of it",
    "## 1.1.0 — 2026-10-01",
  ].join("\n")), [
    { version: "1.2.0", date: "2026-10-02", tv: "5.3.0", phone: "1.1.4", items: ["**Faster Home.** More words."] },
    { version: "1.1.0", date: "2026-10-01", tv: null, phone: null, items: [] },
  ]);
});

test("what the app's own What's new page says is there to read, a title and a sentence each", () => {
  const list = ip.cards();
  assert.ok(list.length >= 3, "the cards in public/js/screens/whatsnew.js are found");
  for (const c of list) assert.ok(c.title && /[.!?:]$/.test(c.what), JSON.stringify(c));
  assert.deepEqual(ip.cards('const NOW = [\n  { title: "Trips", what: "Away for a week? Aurora packs for you. And more." },\n];\nconst EARLIER = [\n];'), [{ title: "Trips", what: "Away for a week? Aurora packs for you." }]);
  assert.deepEqual(ip.cards("something else"), [], "a page of another shape says nothing");
});

test("a server with its hands full reads them slower, and still says them", (t) => {
  const vm = require("vm");
  const real = vm.runInNewContext;
  t.mock.method(vm, "runInNewContext", (code, ...a) => real(`{ const t = Date.now(); while (Date.now() - t < 250); }\n${code}`, ...a));
  assert.ok(ip.cards().length >= 3);
});

test("which device is asking", () => {
  const is = (ua) => ip.deviceOf(ua);
  assert.equal(is("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36"), "android");
  assert.equal(is("Mozilla/5.0 (Linux; Android 13; SM-X200) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"), "android");
  assert.equal(is("Mozilla/5.0 (Linux; Android 11; MiTV-AXSO0 Build/RTM6; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Safari/537.36"), "tv");
  assert.equal(is("Mozilla/5.0 (Linux; Android 12; Chromecast HD) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"), "tv");
  assert.equal(is("Mozilla/5.0 (Linux; Android 9; AFTKA) AppleWebKit/537.36 (KHTML, like Gecko) Silk/120 like Chrome/120.0.0.0 Safari/537.36"), "tv");
  assert.equal(is("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"), "iphone");
  assert.equal(is("Mozilla/5.0 (SMART-TV; Linux; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) Version/7.0 TV Safari/537.36"), "smarttv");
  assert.equal(is("Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36"), "smarttv");
  assert.equal(is("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"), "computer");
  assert.equal(is(""), "computer");
  assert.equal(is(undefined), "computer");
});

test("dates read like dates", () => {
  assert.equal(ip.fmtDate("2026-10-28"), "28 October 2026");
  assert.equal(ip.fmtDate("soon"), "soon");
});

test("the page's styles: every kind of screen is written out, a phone gets a phone's page and a tablet no room for a rail that is not there", () => {
  const css = ip.styles();
  assert.doesNotMatch(css, /@custom-media|@media[^{]*\(--/, "a name no browser knows: its rules would never apply");
  const phone = /@media (\(max-width: 560px\)[^{]*)\{\n:root \{ --x: 18px;/.exec(css);
  assert.ok(phone, "a phone's margins");
  assert.match(css, /@media \(max-width: 560px\)[^{]*\{ \.sky-far \{ background-image: url\(\/css\/n\/night-tall\.webp\)/, "and its own picture of the sky");
  // of the :root rules for a tablet the last one counts, and that is this page's own
  const roots = [...css.matchAll(/@media (\(pointer: coarse\)[^{]*)\{ :root \{([^}]*)\}/g)].filter((m) => /--safe-l:/.test(m[2]));
  assert.ok(roots.length >= 2 && roots[0][2].includes("--rail"));
  const own = roots[roots.length - 1];
  assert.match(own[1], /min-width: 560\.02px/, "every tablet, so also one with a rail");
  assert.match(own[2], /--safe-l: env\(safe-area-inset-left, 0px\);/);
});

// ---------- the QR encoder ----------
const qr = () => import("../public/js/qr.js");

test("the page is drawn once for a kind of device, whatever address the visitor typed, and says that address", async () => {
  const fs = require("fs");
  // (the app files' checksums are on the page: until they are worked out it is drawn each time)
  const releases = require("../src/lib/releases");
  for (let i = 0; i < 200 && releases.list().some((r) => r.kind === "file" && r.state === "available" && !r.sha256); i++) await new Promise((r) => setTimeout(r, 50));
  const { send } = require("../src/lib/installpage");
  const { index } = require("../src/media/scanner");
  const was = [fs.readFileSync, index.scannedAt];
  index.scannedAt = "2026-12-24";
  let drawn = 0;
  fs.readFileSync = (f, ...a) => { if (/install\.html$/.test(String(f))) drawn++; return was[0](f, ...a); };
  try {
    const ask = (host) => {
      let body;
      const res = { setHeader() {}, vary() {}, status() { return res; }, type() { return res; }, send(b) { body = b; } };
      send("install.html")({ headers: { host, "user-agent": "Mozilla/5.0 (Windows NT 10.0)" } }, res);
      return body;
    };
    const first = ask("tv.example:4000");
    assert.match(first, /<strong data-path="\/install">tv\.example:4000\/install</);
    for (let i = 0; i < 30; i++) assert.equal(ask(`h${i}.example`), first.replaceAll("tv.example:4000", `h${i}.example`));
    assert.equal(drawn, 1);
  } finally { [fs.readFileSync, index.scannedAt] = was; }
});

test("QR: the function patterns are where the standard puts them, the size follows the length", async () => {
  const { qrMatrix } = await qr();
  for (const [text, size] of [["http://a.b/download", 25], ["http://192.168.50.10:4000/download", 29], ["https://" + "x".repeat(120) + "/download", 49]]) {
    const m = qrMatrix(text, "M");
    assert.equal(m.length, size, `${text.length} bytes`);
    // the three finders: a dark 7x7 ring, a light ring, a dark 3x3 core
    for (const [x0, y0] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
      for (let i = 0; i < 7; i++) {
        assert.ok(m[y0][x0 + i] && m[y0 + 6][x0 + i] && m[y0 + i][x0] && m[y0 + i][x0 + 6], "the finder's outer ring");
      }
      assert.ok(!m[y0 + 1][x0 + 1] && m[y0 + 3][x0 + 3], "the finder's light ring and core");
    }
    // the timing lines
    for (let i = 8; i < size - 8; i++) assert.equal(m[6][i], i % 2 === 0, "the timing line");
    // the dark module
    assert.equal(m[size - 8][8], true);
  }
});

test("QR: the drawing for a known address does not change (checked against a camera decoder when written)", async () => {
  const { qrMatrix, qrSvg } = await qr();
  const m = qrMatrix("http://192.168.50.10:4000/download", "M");
  const bits = m.map((r) => r.map((v) => (v ? 1 : 0)).join("")).join("\n");
  // (decoded with OpenCV's QRCodeDetector to exactly this text, 2026-10-28)
  assert.equal(crypto.createHash("sha256").update(bits).digest("hex").slice(0, 16), EXPECTED);
  const svg = qrSvg("http://192.168.50.10:4000/download", { label: 'a "quoted" <label>' });
  assert.match(svg, /^<svg [^>]*viewBox="0 0 37 37"[^>]*aria-label="a &quot;quoted&quot; &lt;label&gt;"/);
  assert.throws(() => qrMatrix("x".repeat(400)), /too long/);
});
const EXPECTED = "eb39b898a5099095";
