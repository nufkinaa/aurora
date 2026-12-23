// Content-addressed addresses for the HTML shells: every /css/*.css href gains
// ?v=<content hash> as the shell is served, and versioned requests are cached for a
// year (server.js). A changed file changes the hash, and the always-fresh HTML
// points at the new address. Files are re-checked by mtime + size, so an edit shows
// on the next reload.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const versions = new Map(); // abs path -> { stamp, v }
const versionFor = (abs) => {
  // the bundled shell stylesheet has no file of its own — its hash is the
  // bundle's (src/lib/cssbundle.js), recomputed when any source sheet moves
  if (/[\\/]aurora\.css$/.test(abs)) {
    try {
      return require("./cssbundle").get(path.dirname(abs)).hash;
    } catch {
      return null;
    }
  }
  try {
    const st = fs.statSync(abs);
    const stamp = `${st.mtimeMs}:${st.size}`;
    const hit = versions.get(abs);
    if (hit && hit.stamp === stamp) return hit.v;
    const v = crypto.createHash("md5").update(fs.readFileSync(abs)).digest("hex").slice(0, 10);
    versions.set(abs, { stamp, v });
    return v;
  } catch {
    return null; // missing file: leave the href untouched
  }
};

const shells = new Map(); // abs path -> { stamp, raw }
const readShell = (abs) => {
  const st = fs.statSync(abs);
  const stamp = `${st.mtimeMs}:${st.size}`;
  const hit = shells.get(abs);
  if (hit && hit.stamp === stamp) return hit.raw;
  const raw = fs.readFileSync(abs, "utf-8");
  shells.set(abs, { stamp, raw });
  return raw;
};

// ---------- the app shell's JavaScript ----------
// Written into index.html, all from src/lib/jsassets.js:
//
//   an import map       every module -> its content-addressed, immutable URL
//   the preload list    the modules boot needs, fetched at once instead of level by
//                       level. WALKED from main.js's static imports on every change;
//                       the list in index.html only stands in if this cannot be made.
//   the entry script    main.js under its own versioned URL
//
// The preload links are added by a small inline script, because their URLs depend on
// the browser: one that understands import maps needs the versioned addresses, one
// that does not the plain ones, and the wrong kind would download every module
// twice. The script sits ahead of the stylesheet so it never waits for it.
//
// offline.js is on the list though boot imports it dynamically: it is awaited before
// the first screen can build.
const BOOT_ENTRIES = ["/js/main.js", "/js/offline.js"];
// Address (location.hash) -> the screen module main.js loads for it, READ FROM
// main.js's own route table whenever that file changes: a table kept by hand falls
// behind. A hint only: a route in a shape this does not read costs one round trip
// (test/jsassets.test.js fails when a screen's route is not read).
//   -> [[pattern (a RegExp source, tested against location.hash), module URL], …]
const routeTables = new Map(); // main.js's asset stamp -> entries
const routeEntries = (publicDir) => {
  let jsassets, main, source;
  try {
    jsassets = require("./jsassets");
    main = jsassets.asset(publicDir, "/js/main.js");
    if (!main) return [];
    const hit = routeTables.get(publicDir);
    if (hit && hit.stamp === main.stamp) return hit.entries;
    source = fs.readFileSync(main.abs, "utf-8");
  } catch {
    return [];
  }
  const toUrl = (spec) => path.posix.normalize(path.posix.join("/js", spec));
  // helpers that stand for one screen: `const renderDetailLazy = (root, opts) =>
  //   import("./screens/title.js")…`
  const helpers = new Map();
  for (const m of source.matchAll(/^const (\w+) = \([^)]*\) =>\s*import\("(\.\/[^"]+\.js)"\)/gm)) helpers.set(m[1], toUrl(m[2]));
  const byModule = new Map(); // module URL -> [address patterns]
  const starts = [...source.matchAll(/^route\("([^"]+)",/gm)];
  for (const [i, m] of starts.entries()) {
    // one route(...) statement: up to the next one, or to the first line that
    // closes it at the left margin
    let body = source.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : m.index + 4000);
    const end = /^(?:route\(.*\);|\}\)?\);)[ \t]*(?:\/\/.*)?\r?$/m.exec(body);
    if (end) body = body.slice(0, end.index + end[0].length);
    const first = /(?:import|lazy|load)\("(\.\/[^"]+\.js)"|\b(\w+)\(root\b/.exec(body.slice(m[0].length));
    const url = first ? (first[1] ? toUrl(first[1]) : helpers.get(first[2])) : null;
    if (!url || !jsassets.asset(publicDir, url)) continue; // (Home, or a route that only redirects)
    // "/movie/:id" -> "/movie/[^/]+"; the address may go on (a query, a deeper path)
    const pattern = m[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:[a-zA-Z]+/g, "[^/]+");
    if (!byModule.has(url)) byModule.set(url, []);
    byModule.get(url).push(pattern);
  }
  const entries = [...byModule].map(([url, patterns]) => [`^#(?:${patterns.join("|")})(?:[/?]|$)`, url]);
  routeTables.set(publicDir, { stamp: main.stamp, entries });
  return entries;
};
const PRELOAD_BLOCK = /(?:[ \t]*<link rel="modulepreload" href="[^"]+" \/>\r?\n)+/;
const STYLESHEET = /([ \t]*)<link rel="stylesheet" href="\/css\/aurora\.css/;
const ENTRY = '<script type="module" src="/js/main.js"></script>';
const withModules = (html, publicDir, packs = []) => {
  if (!html.includes(ENTRY) || !STYLESHEET.test(html)) return html;
  let jsassets;
  try {
    jsassets = require("./jsassets");
  } catch {
    return html;
  }
  const map = jsassets.importMap(publicDir);
  if (!map["/js/main.js"]) return html;
  for (const pack of packs) for (const url of pack.own) map[url] = `${pack.url}?v=${pack.hash}`;
  const boot = jsassets.closure(publicDir, BOOT_ENTRIES);
  const places = (urls) => [...new Set(urls.map((url) => map[url]))];
  const first = places(boot);
  // The screen the address names, when it is not Home, joins the list with what it
  // imports: a page opened on a title or Search then needs no further round trip for
  // code.
  const routes = routeEntries(publicDir)
    .map(([pattern, entry]) => [pattern, places(jsassets.closure(publicDir, [entry])).filter((url) => !first.includes(url))])
    .filter(([, list]) => list.length);
  const preloader =
    // (Chrome 89–95 read import maps but cannot be asked whether they do —
    // HTMLScriptElement.supports arrived in 96 — so there the version number answers)
    "(function(){var S=window.HTMLScriptElement&&HTMLScriptElement.supports," +
    "m=S?S.call(HTMLScriptElement,\"importmap\"):/Chrom(e|ium)\\/(89|9\\d|[1-9]\\d\\d)/.test(navigator.userAgent)," +
    `L=m?${JSON.stringify(first)}:${JSON.stringify(boot)},R=${JSON.stringify(routes)},h=document.head,i,l;` +
    "for(i=0;m&&i<R.length;i++)if(new RegExp(R[i][0]).test(location.hash)){L=L.concat(R[i][1]);break}" +
    "for(i=0;i<L.length;i++){l=document.createElement(\"link\");l.rel=\"modulepreload\";l.href=L[i];h.appendChild(l)}})();";
  return html
    .replace(PRELOAD_BLOCK, "")
    .replace(STYLESHEET, (whole, indent) =>
      `${indent}<script type="importmap">${JSON.stringify({ imports: map })}</script>\n` +
      `${indent}<script>${preloader}</script>\n${whole}`)
    .replace(ENTRY, '<script type="module">import "/js/main.js"</script>');
};

// Serve an HTML shell from public/ with versioned stylesheet hrefs. The finished
// shell is kept for SHELL_RECHECK_MS: writing it asks every module and stylesheet
// whether it changed (318 blocking file calls, 34 ms on two cores). An edit still
// shows on the next reload.
const SHELL_RECHECK_MS = 2000;
const finished = new Map(); // abs path -> { at, html }
// (a promise while the modules are being put together, jspacks.js: the page waits for them, a few
// seconds at most. Sent without, it is another page than the one a moment later.)
const renderShell = (publicDir, name) => {
  const run = () => {
    let packs = [];
    try { packs = require("./jspacks").soon(publicDir, BOOT_ENTRIES) || []; } catch {}
    if (packs.then) return packs;
    return withModules(readShell(path.join(publicDir, name)), publicDir, packs).replace(
      /href="(\/css\/[^"?]+\.css)"/g,
      (all, href) => {
        const v = versionFor(path.join(publicDir, href.replace(/^\//, "")));
        return v ? `href="${href}?v=${v}"` : all;
      }
    );
  };
  // (each module looked at once for the whole shell: jsassets.within)
  let js = null;
  try { js = require("./jsassets"); } catch {}
  return js && js.within ? js.within(run) : run();
};
// (or a promise of it; throws when it cannot be written)
const shell = (publicDir, name) => {
  const abs = path.join(publicDir, name);
  const hit = finished.get(abs);
  if (hit && Date.now() - hit.at <= SHELL_RECHECK_MS) return hit.html;
  finished.delete(abs);
  const html = renderShell(publicDir, name);
  if (html.then) return html.then(() => shell(publicDir, name));
  // The window starts when the shell is written, not when it was asked for: a cold
  // first render takes seconds and would be stale before it was kept.
  finished.set(abs, { at: Date.now(), html });
  return html;
};
const sendShell = (publicDir) => (res, name) => {
  const gone = () => res.status(404).type("text/plain").send("Not found");
  const answer = (html) => { res.setHeader("Cache-Control", "no-cache"); res.type("html").send(html); };
  let html;
  try { html = shell(publicDir, name); } catch { return gone(); }
  if (html.then) return html.then(answer, gone);
  answer(html);
};

module.exports = { sendShell, shell, versionFor, withModules, BOOT_ENTRIES, routeEntries, SHELL_RECHECK_MS, _internals: { finished } };
