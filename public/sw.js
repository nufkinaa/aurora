// Aurora service worker: the app keeps working on a phone with no server
// in reach — the page and its code come from here, the last good answers
// to the few API calls the shell needs come from here, and titles saved
// for offline play from the media cache with proper Range support.
//
// Strategy, by path:
//   /offline/media/<id>   the saved copy (put there by js/offline.js) — cache
//                         only, Range-aware, never touches the network: from
//                         its parts, or the one entry of an older save
//   /stream/*, /api/admin/*, /proxy/*, /avatars/*, /download*   untouched (live only)
//   /api/*  (GET)         network first; a short allow-list of answers is
//                         kept for offline (profiles, state, library, home…); what the page
//                         starts with is not waited for on a silent line (orOwn below)
//   /img/*                cache first (posters don't change; fills as you go)
//   the page itself       this device's copy at once, for a week; the server is asked behind it,
//                         and what it says is the next page (keptPage below)
//   everything else       network first, cache fallback (the app shell)
const VERSION = "v1";
const SHELL = `aurora-shell-${VERSION}`;
const API = `aurora-api-${VERSION}`;
const IMG = `aurora-img-${VERSION}`;
const MEDIA = "aurora-media"; // never versioned away: it holds the saved films
let people = 0; // counted up by the sign-outs (below): what was asked for before one is not kept after it

const API_KEEP = [
  /^\/api\/me$/, /^\/api\/server-info$/, /^\/api\/profiles$/, /^\/api\/profiles\/[^/]+\/state$/,
  /^\/api\/library$/, /^\/api\/item\//, /^\/api\/home/, /^\/api\/changelog$/, /^\/api\/downloads/,
  /^\/api\/library\/for/, /^\/api\/party$/, /^\/api\/xray/,
];
const LIVE_ONLY = [/^\/stream\//, /^\/api\/admin\//, /^\/proxy/, /^\/avatars\//, /^\/offline\/file\//, /^\/download(\/|$)/, /^\/aurora-(tv|phone)\.apk$/, /^\/api\/offline\//, /^\/api\/torrents\//];

// Precache the whole shell from the server's manifest — every JS module and
// the stylesheet, plus "/" — so what lands here is what the server has now.
// Re-run whenever the manifest's version moves (the page pings "precache" on
// every load; a deploy costs one refetch).
//
// A file at a content-addressed address (`?v=<hash of its content>`, every
// module and the stylesheet) is asked for with the browser's own cache rule:
// what the HTTP cache holds under that address IS that content (the server
// marks it immutable), so it is copied from there with no request at all —
// asked with "no-cache", each was a round trip to the server for a "not
// modified" (81 on a first visit to Home, four at a time). Anything else
// ("/") is asked for with `cache: "no-cache"`: the browser checks with
// the server (so the copy is current) but reuses what it already holds when
// the server says it has not changed. Not "reload", which throws away what the
// page downloaded seconds earlier and fetches all of it a second time —
// measured on a first visit: 74 requests and 760 KB on top of the page's own
// 1.5 MB, at the page's own priority, before Home's data has arrived. Four at a time and at low priority, so on a thin line it queues
// behind whatever the page itself is asking for.
//
// A copy is one version of the site, whole: a newer one takes its place once every file of it is
// here. A browser without import maps loads the modules one by one and gets a list of those
// (js/offline.js registers this worker under that name).
// -> true when the copy is the server's version
const LIST = "/sw-manifest.json" + (self.location.search === "?modules" ? "?modules=1" : "");
const PRECACHE_AT_ONCE = 4;
let copying = null; // (the page and the worker may ask in the same moment)
const precache = () => (copying = copying || copyShell().finally(() => { copying = null; }));
const copyShell = async () => {
  const res = await fetch(LIST, { cache: "no-store" });
  if (!res.ok) return false;
  const manifest = await res.json();
  const c = await caches.open(SHELL);
  const stamp = await c.match("/__shell-version");
  if (stamp && (await stamp.text()) === manifest.version) return true;
  const files = (manifest.files || []).slice();
  const got = [];
  let failed = 0;
  const worker = async () => {
    while (files.length) {
      const f = files.shift();
      // { url, from }: stored under `url` (what the app asks for offline),
      // fetched from `from` — the content-addressed address the page itself
      // loaded, so the HTTP cache answers and nothing is downloaded twice
      const key = typeof f === "string" ? f : f.url;
      const from = typeof f === "string" ? f : f.from || f.url;
      try {
        const r = await fetch(new Request(from, { cache: /[?&]v=/.test(from) ? "default" : "no-cache", priority: "low" }));
        if (r.ok) { await r.clone().arrayBuffer(); got.push([key, r]); }
        else failed++;
      } catch { failed++; }
    }
  };
  await Promise.all(Array.from({ length: PRECACHE_AT_ONCE }, worker));
  if (failed && stamp) return false;
  await Promise.all(got.map(([key, r]) => c.put(key, r)));
  await c.put("/__shell-files", new Response(JSON.stringify(got.map(([key]) => key))));
  shellFiles = null;
  // (a first copy with holes is not stamped: the next load tries again)
  if (failed) return false;
  await c.put("/__shell-version", new Response(manifest.version));
  old = false;
  return true;
};
// What the copy has. A page load asks for these files too: they are not written into it one by one. (Nor is
// hls.js, half a megabyte: with no server only saved copies play, and those are files. The browser keeps it.)
let shellFiles = null;
const inShell = (p) => {
  if (p.startsWith("/js/vendor/")) return Promise.resolve(true);
  shellFiles = shellFiles || caches.open(SHELL).then((c) => c.match("/__shell-files")).then((r) => (r ? r.json() : [])).then((l) => new Set(l)).catch(() => new Set());
  return shellFiles.then((s) => s.has(p));
};

self.addEventListener("install", (e) => {
  e.waitUntil(precache().catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== SHELL && k !== API && k !== IMG && k !== MEDIA).map((k) => caches.delete(k))),
    )
      // The page itself is asked for while the worker is still starting, not after.
      .then(() => self.registration.navigationPreload && self.registration.navigationPreload.enable().catch(() => {}))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "precache") e.waitUntil(precache().catch(() => {}));
  // the page is about to be loaded again (index.html): from the server, then
  if (e.data && e.data.type === "anew") old = true;
  // a saved copy was removed (js/offline.js): its manifest is no longer the truth
  if (e.data && e.data.type === "offline-removed" && e.data.id) { manifests.delete(String(e.data.id)); opfsDirs.delete(String(e.data.id)); }
});

// ---- the poster cache's housekeeping ----
const IMG_TTL_MS = 7 * 24 * 3600 * 1000;
const IMG_MAX = 800; // about 25 MB of posters at the sizes the app draws
// A short-lived answer is kept only as long as the server said: the WebP sent
// while the AVIF is being made (5 minutes) and the original sent when the
// variant queue was full (a minute) — kept here for the week, the better
// picture would not have been asked for again for a week.
const IMG_SHORT_S = 3600;
const imgStale = (res) => {
  const t = Date.parse(res.headers.get("date") || "");
  if (!Number.isFinite(t)) return false;
  const m = /max-age=(\d+)/.exec(res.headers.get("cache-control") || "");
  const ttl = m && Number(m[1]) < IMG_SHORT_S ? Number(m[1]) * 1000 : IMG_TTL_MS;
  return Date.now() - t > ttl;
};
// Not every poster ever seen stays on the phone: past the cap, the oldest
// entries go (keys come back in insertion order) — a few at a time, off the
// request path.
let trimming = false;
const trimImgCache = async (c) => {
  if (trimming) return;
  trimming = true;
  try {
    const keys = await c.keys();
    if (keys.length > IMG_MAX) await Promise.all(keys.slice(0, keys.length - IMG_MAX + 50).map((k) => c.delete(k)));
  } catch {}
  trimming = false;
};

// A 206 sliced out of a cached full response, for <video> seeking. (A copy
// saved before 2026-11-10: one entry for the whole film.)
const parseRange = (rangeHeader, size) => {
  const m = /bytes=(\d*)-(\d*)/.exec(rangeHeader || "");
  if (!m || (!m[1] && !m[2])) return null;
  let start = m[1] ? parseInt(m[1], 10) : Math.max(0, size - parseInt(m[2], 10));
  let end = m[1] && m[2] ? parseInt(m[2], 10) : size - 1;
  if (isNaN(start) || start >= size) return { bad: true };
  end = Math.min(end, size - 1);
  return { start, end };
};
const rangeResponse = async (cached, rangeHeader) => {
  const blob = await cached.blob();
  const size = blob.size;
  const r = parseRange(rangeHeader, size);
  if (!r) {
    return new Response(blob, { status: 200, headers: { "Content-Type": blob.type || "video/mp4", "Content-Length": String(size), "Accept-Ranges": "bytes" } });
  }
  if (r.bad) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  const { start, end } = r;
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      "Content-Type": blob.type || "video/mp4",
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
    },
  });
};

// A copy saved in PARTS (js/offline.js, 2026-11-10): /offline/part/<id>/<n>,
// each `part` bytes, and /offline/manifest/<id> ({ v: 2, size, part, count,
// type }) once every part is in. A range is streamed from the parts it
// spans, one part read at a time (nothing is held whole, whatever the size
// of the film); a part missing from the cache ends the stream with an error
// rather than handing the player wrong bytes.
const manifests = new Map(); // id -> manifest (a copy's manifest never changes; removal clears it)
const manifestOf = async (c, id) => {
  if (manifests.has(id)) return manifests.get(id);
  const hit = await c.match(`/offline/manifest/${id}`);
  if (!hit) return null;
  try {
    const m = await hit.json();
    if (!(m && m.size > 0 && m.part > 0)) return null;
    manifests.set(id, m);
    return m;
  } catch { return null; }
};
// A part of a copy saved in the browser's file system (js/offline.js, round
// 2: `store: "opfs"` in its manifest) — or, for the parts the browser fetched
// in the background, the cache. null when neither has it.
const opfsDirs = new Map(); // id -> its directory handle
const opfsPart = async (id, n) => {
  try {
    let dir = opfsDirs.get(id);
    if (!dir) {
      const root = await navigator.storage.getDirectory();
      dir = await (await root.getDirectoryHandle("aurora-offline")).getDirectoryHandle(String(id));
      opfsDirs.set(id, dir);
    }
    return await (await dir.getFileHandle(String(n))).getFile();
  } catch {
    opfsDirs.delete(id);
    return null;
  }
};
const partsResponse = (c, id, m, rangeHeader) => {
  const size = m.size;
  const r = parseRange(rangeHeader, size);
  if (r && r.bad) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  const start = r ? r.start : 0;
  const end = r ? r.end : size - 1;
  let at = start; // the next byte to hand over
  let reader = null; // the part being read
  const body = new ReadableStream({
    // one chunk per pull: a film is never more than a chunk ahead of the player
    async pull(ctl) {
      for (;;) {
        if (!reader) {
          if (at > end) return ctl.close();
          const n = Math.floor(at / m.part);
          let blob = m.store === "opfs" ? await opfsPart(id, n) : null;
          if (!blob) {
            const hit = await c.match(`/offline/part/${id}/${n}`);
            if (!hit) { manifests.delete(id); return ctl.error(new Error("part missing")); }
            blob = await hit.blob();
          }
          const from = at - n * m.part;
          const to = Math.min(blob.size, end - n * m.part + 1);
          if (to <= from) return ctl.error(new Error("part too short"));
          reader = blob.slice(from, to).stream().getReader();
        }
        const { value, done } = await reader.read();
        if (done) { reader = null; continue; }
        at += value.byteLength;
        ctl.enqueue(value);
        return;
      }
    },
    cancel() { if (reader) reader.cancel().catch(() => {}); },
  });
  const headers = { "Content-Type": m.type || "video/mp4", "Content-Length": String(end - start + 1), "Accept-Ranges": "bytes" };
  if (r) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  return new Response(body, { status: r ? 206 : 200, headers });
};

// ---- saves the browser finishes by itself (Background Fetch, js/offline.js) ----
// The rest of a save's parts, fetched by the browser on a phone once Aurora
// went to the background (the screen off, another app) — with or without a
// page open. Each part goes into the media cache as it is read; when every
// part is in, the manifest is written and the copy's record (made by the page
// before the bytes, `pending`) becomes a saved title. (A worker may not START
// a Background Fetch — Chrome refuses it here — so the page hands over every
// part still missing at once.) What this does not finish — a fetch that
// failed, a worker stopped half-way through storing — the page carries on
// the next time Aurora is open. The fetch's id carries what this needs:
//   aurora-save~<item id>~<part bytes>~<size>~<validator hash>~<n>~<url>~<title>
const fnv = (text) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
};
const parseBgId = (bid) => {
  const f = String(bid || "").split("~");
  if (f.length < 8 || f[0] !== "aurora-save") return null;
  return { id: f[1], part: Number(f[2]), size: Number(f[3]), v: f[4], batch: Number(f[5]) || 0, url: decodeURIComponent(f[6]), title: decodeURIComponent(f[7]) };
};
const partsOf = async (c, id) => {
  const have = new Set();
  // (a save that began in the browser's file system keeps its first parts there)
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await (await root.getDirectoryHandle("aurora-offline")).getDirectoryHandle(String(id));
    for await (const [name] of dir.entries()) if (/^\d+$/.test(name)) { have.add(Number(name)); have.opfs = true; }
  } catch {}
  for (const k of await c.keys()) {
    const m = /^\/offline\/part\/([^/]+)\/(\d+)$/.exec(new URL(k.url).pathname);
    if (m && m[1] === id) have.add(Number(m[2]));
  }
  return have;
};
const savedRecordDone = (id) => new Promise((resolve) => {
  // the page's IndexedDB (js/offline.js "aurora-offline", store "items")
  try {
    const r = indexedDB.open("aurora-offline", 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains("items")) db.createObjectStore("items", { keyPath: "id" });
      if (!db.objectStoreNames.contains("progress")) db.createObjectStore("progress", { keyPath: "itemId" });
    };
    r.onerror = () => resolve(false);
    r.onsuccess = () => {
      const t = r.result.transaction("items", "readwrite");
      const s = t.objectStore("items");
      const g = s.get(id);
      g.onsuccess = () => {
        const it = g.result;
        if (it && it.pending) s.put({ ...it, pending: false, savedAt: Date.now(), byBrowser: true });
      };
      t.oncomplete = () => resolve(true);
      t.onerror = () => resolve(false);
    };
  } catch { resolve(false); }
});
const storeBatch = async (e, ok) => {
  const bg = e.registration;
  const m = parseBgId(bg.id);
  if (!m || !(m.part > 0) || !(m.size > 0)) return;
  const c = await caches.open(MEDIA);
  for (const rec of await bg.matchAll()) {
    const res = await rec.responseReady.catch(() => null);
    if (!res || res.status !== 206) continue;
    const r = /bytes (\d+)-(\d+)\/(\d+)/.exec(res.headers.get("content-range") || "");
    if (!r || Number(r[3]) !== m.size || Number(r[1]) % m.part) continue;
    // a file that changed on the server since the save began is not this copy
    const v = res.headers.get("etag") || res.headers.get("last-modified") || "";
    if (m.v && v && fnv(v) !== m.v) continue;
    const n = Number(r[1]) / m.part;
    await c.put(`/offline/part/${m.id}/${n}`, new Response(res.body, { status: 200, headers: { "Content-Type": "application/octet-stream", "Content-Length": String(Number(r[2]) - Number(r[1]) + 1) } }));
  }
  const have = await partsOf(c, m.id);
  const count = Math.ceil(m.size / m.part);
  if (have.size >= count) {
    await c.put(`/offline/manifest/${m.id}`, new Response(JSON.stringify({ v: 2, size: m.size, part: m.part, count, type: "video/mp4", store: have.opfs ? "opfs" : "cache" }), { headers: { "Content-Type": "application/json" } }));
    manifests.delete(m.id);
    await savedRecordDone(m.id);
    if (ok && e.updateUI) await e.updateUI({ title: `${m.title} is on this device` }).catch(() => {});
    return;
  }
};
self.addEventListener("backgroundfetchsuccess", (e) => e.waitUntil(storeBatch(e, true)));
self.addEventListener("backgroundfetchfail", (e) => e.waitUntil(storeBatch(e, false)));
self.addEventListener("backgroundfetchclick", (e) => e.waitUntil(self.clients.openWindow("/#/saved")));

// ---- the page itself ----
// Opened again within a week, the page comes from the copy: nothing is waited for, however far the
// server is. The server is asked in the same moment. A page that says something else (an update) is
// told to the one that is open, which goes over to it at its next change of screen, or at once if
// nothing is drawn yet (index.html), and takes the copy's place with its files: an update is one
// screen late, at most one visit. Asked to load again (the browser's button, a pull, the app's own
// reload), or while the copy is known to be old, the page comes from the server, always. (Safari does
// not say that it loads again: the page says so before it does, "anew".)
const KEPT_PAGE_MS = 7 * 24 * 3600 * 1000;
let old = false;
const keptPage = async (req) => {
  if (old || req.cache !== "default") return null;
  const c = await caches.open(SHELL);
  const [page, whole] = await Promise.all([c.match("/"), c.match("/__shell-version")]);
  const age = page && whole ? Date.now() - Date.parse(page.headers.get("date") || "") : NaN;
  return age >= 0 && age < KEPT_PAGE_MS ? page : null;
};
const newerPage = async (e, was, asked) => {
  const res = await asked.then((r) => r || fetch("/", { cache: "no-cache" }));
  if (!res.ok || res.redirected) return;
  const c = await caches.open(SHELL);
  if ((await res.clone().text()) === was) return c.put("/", res); // (its date is today's)
  old = true;
  const page = e.resultingClientId && (await self.clients.get(e.resultingClientId));
  if (page) page.postMessage({ type: "newer" });
  // (into the copy with its files, never before them)
  if (await precache()) { await c.put("/", res); old = false; }
};
// The page as it came from the server. Another one than the whole copy is of: that is old, and the
// new page brings its files along when it has started ("precache").
const cameAnew = async (res) => {
  const c = await caches.open(SHELL);
  const [page, whole] = await Promise.all([c.match("/"), c.match("/__shell-version")]);
  old = !!(page && whole) && (await page.text()) !== (await res.clone().text());
  if (!old) await c.put("/", res);
};

// The proxy in front says that nobody is there (a 502, 503 or 504 without a word of Aurora's, as
// while Aurora starts again): that is no answer, the same as no connection.
const answered = (res) => {
  if (res.status >= 502 && res.status <= 504 && !/json/i.test(res.headers.get("content-type") || "")) throw new TypeError("Aurora is away");
  return res;
};

// Aurora being opened on a line that is there and carries nothing (a plane's Wi-Fi, a hotel's before
// its sign-in page): the browser would wait half a minute for each thing the page starts with. Once
// nothing was heard for SILENT_MS, what this device has is given instead; a real answer that still
// comes is kept for the next time. Only while the page starts: later, old answers would be wrong ones.
// (`always`: a file named by its content is never old.)
const START = /^\/api\/(me|server-info|profiles|profiles\/[^/]+\/state)$/;
const SILENT_MS = 4000;
const STARTING_MS = 20000;
let opened = 0, heard = 0;
const orOwn = (live, own, always = false) => {
  if (!always && Date.now() - opened > STARTING_MS) return live;
  const silence = async () => {
    for (let left; (left = heard + SILENT_MS - Date.now()) > 0;) await new Promise((r) => setTimeout(r, left));
    return (await own()) || live;
  };
  return Promise.race([live, silence()]);
};
// A kept answer says that it is one (js/api.js fromDevice)
const asKept = (hit) => {
  const headers = new Headers(hit.headers);
  headers.delete("content-encoding"); // (the body is plain by now)
  headers.set("X-Kept", "1");
  return new Response(hit.body, { status: hit.status, headers });
};

self.addEventListener("fetch", (e) => {
  const req = e.request;
  // Entering or leaving a kids profile changes what every kept answer may
  // hold (the library, home, title pages): the offline copies made as the
  // other kind of profile are dropped, so a child offline is never handed a
  // grown-up's list, nor the reverse. Signing out drops them too: with the connection off,
  // anybody at this browser could still open the history of who just left.
  if (req.method === "POST" && /\/api\/(kids\/(enter|exit)|auth\/logout)$/.test(req.url.split("?")[0])) {
    people++;
    e.waitUntil(caches.delete(API).catch(() => {}));
    return;
  }
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const p = url.pathname;

  if (p.startsWith("/offline/subs/")) {
    e.respondWith(
      caches.open(MEDIA).then(async (c) => (await c.match(p)) || new Response("Not saved on this device", { status: 404 })),
    );
    return;
  }
  if (p.startsWith("/offline/media/")) {
    e.respondWith(
      caches.open(MEDIA).then(async (c) => {
        const id = decodeURIComponent(p.slice("/offline/media/".length));
        const m = await manifestOf(c, id);
        if (m) return partsResponse(c, id, m, req.headers.get("range"));
        const hit = await c.match(p);
        if (!hit) return new Response("Not saved on this device", { status: 404 });
        return rangeResponse(hit, req.headers.get("range"));
      }),
    );
    return;
  }
  // the pieces of a copy are never served as they are
  if (p.startsWith("/offline/part/") || p.startsWith("/offline/manifest/")) {
    e.respondWith(new Response("Not here", { status: 404 }));
    return;
  }
  if (LIVE_ONLY.some((re) => re.test(p))) return;

  if (p.startsWith("/api/")) {
    const keep = API_KEEP.some((re) => re.test(p));
    const asked = people;
    const kept = async () => { const hit = keep ? await caches.match(req) : null; return hit && asKept(hit); };
    const live = fetch(req)
        .then(answered)
        .then((res) => {
          heard = Date.now();
          // clone NOW: by the time caches.open resolves the page may have
          // consumed the body, and a late clone() throws (silently, here)
          if (keep && res.ok && asked === people) {
            const copy = res.clone();
            caches.open(API).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => (await kept()) || new Response(JSON.stringify({ error: "offline" }), { status: 503, headers: { "Content-Type": "application/json" } }));
    if (!START.test(p)) return e.respondWith(live);
    e.waitUntil(live);
    e.respondWith(orOwn(live, kept));
    return;
  }

  // Offline, the same picture kept in another size is still that picture. (Those from
  // outside share one path: which one it is stands in `u`.)
  const otherSize = async (at) => {
    const which = (at.search.match(/[?&](u=[^&]*)/) || [])[1];
    for (const name of [IMG, MEDIA]) {
      const c = await caches.open(name);
      const k = (await c.keys()).find((r) => { const [path, q = ""] = r.url.slice(at.origin.length).split("?"); return path === at.pathname && (which ? q.split("&").includes(which) : true); });
      if (k) return c.match(k);
    }
  };
  if (p.startsWith("/img/")) {
    e.respondWith(
      caches.open(IMG).then((c) => c.match(req)).then(async (hit) => {
        // A cached poster is good for a week (the server says the same in its
        // own Cache-Control). Older than that it is fetched again, so a cover
        // the metadata refresh replaced does show up. Offline, a stale hit still beats no picture.
        if (hit && !imgStale(hit)) return hit;
        // (kept with the page of a copy on this device: there at once, whatever the line does; an old one
        // is asked for behind it)
        const beside = await caches.open(MEDIA);
        const own = await beside.match(req);
        if (own) {
          if (imgStale(own)) e.waitUntil(fetch(req).then((res) => (res.ok ? beside.put(req, res) : null)).catch(() => {}));
          return own;
        }
        return fetch(req)
          .then(answered)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(IMG).then(async (c) => { await c.put(req, copy); trimImgCache(c); }).catch(() => {});
            }
            return res;
          })
          .catch(async () => hit || (await otherSize(url)) || Response.error());
      }),
    );
    return;
  }

  // the shell: html, css, js — fresh when the server is there, cached when not
  if (req.mode === "navigate") opened = heard = Date.now();
  const own = async () => (await caches.match(req, { ignoreSearch: true })) || (await caches.match(p));
  // (the line may only be slow: a newer page never gets a file of the version before it)
  const same = async () => { const hit = await own(); return hit && (!/[?&]v=/.test(url.search) || hit.url === url.href) ? hit : null; };
  const early = req.mode === "navigate" ? Promise.resolve(e.preloadResponse).catch(() => null) : null;
  const kept = early && p === "/" ? keptPage(req).catch(() => null) : Promise.resolve(null);
  if (early) e.waitUntil(kept.then(async (page) => page && newerPage(e, await page.clone().text(), early)).catch(() => {}));
  e.respondWith(kept.then((page) => (page ? page.clone() : orOwn((early ? early.then((r) => r || fetch(req)) : fetch(req))
      .then(answered)
      .then(async (res) => {
        heard = Date.now();
        // (a page of the version before this one, whose code the server has no more: the copy still may)
        if (res.status === 404 && /[?&]v=/.test(url.search)) {
          const own = await caches.match(p);
          if (own && own.url === url.href) return own;
        }
        if (res.ok && early && p === "/") e.waitUntil(cameAnew(res.clone()).catch(() => {}));
        else if (res.ok && (early || (/\.(js|css|html)$/.test(p) && !(await inShell(p))))) {
          const copy = res.clone();
          // A content-addressed file (…?v=<hash>) is kept under its plain
          // path: one copy per file, replaced by the next version, instead of
          // one more entry for every version this phone ever saw. (The
          // offline fallback below already looks a file up without its query.)
          const key = /[?&]v=/.test(url.search) && !early ? p : req;
          caches.open(SHELL).then((c) => c.put(key, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const hit = await own();
        if (hit) return hit;
        if (req.mode === "navigate") return (await caches.match("/")) || Response.error();
        return Response.error();
      }), same, /[?&]v=/.test(url.search)))),
  );
});

// ---------- push (2026-10-07) ----------
// The push is an empty, signed tickle (src/lib/push.js): what to say waits on
// the server under the sha256 of this subscription's endpoint. A push must
// always end in a notification (browsers revoke a subscription that stays
// silent), so a failed fetch still shows a plain one.
const hex = async (text) => {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
};
self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    let messages = [];
    try {
      const sub = await self.registration.pushManager.getSubscription();
      if (sub) {
        const r = await fetch(`/api/push/pending?k=${await hex(sub.endpoint)}`, { cache: "no-store" });
        if (r.ok) messages = (await r.json()).messages || [];
      }
    } catch {}
    if (!messages.length) messages = [{ title: "Aurora", body: "Something new is ready.", url: "/", tag: "aurora" }];
    for (const m of messages) {
      await self.registration.showNotification(m.title || "Aurora", {
        body: m.body || "",
        tag: m.tag || "aurora",
        icon: "/icon-192.png",
        badge: "/badge-96.png",
        data: { url: m.url || "/" },
      });
    }
  })());
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const open = all.find((c) => new URL(c.url).origin === self.location.origin);
    if (open) {
      await open.focus();
      if (open.navigate) await open.navigate(url).catch(() => {});
      return;
    }
    await self.clients.openWindow(url);
  })());
});
