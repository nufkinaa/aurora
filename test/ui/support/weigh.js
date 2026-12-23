"use strict";
// Between the browser and the private server: every byte that goes to the browser, by address. (The page cannot say
// it: what its service worker fetches is not in the page's own list.) The large pictures and posters that come from
// outside are stand-ins, as heavy as the server's own usually are.
const http = require("node:http");
const net = require("node:net");
const zlib = require("node:zlib");
const { createHash } = require("node:crypto");

// width -> KB: the middle of what a household's server had made (AVIF, December 2026)
const USUAL = { 256: 12, 360: 14, 480: 20, 640: 25, 800: 28, 960: 40, 1280: 81, 1600: 132, 1920: 232 };
const picture = (url) => {
  const q = new URL(url, "http://x").searchParams;
  const logo = /\/logo\//.test(q.get("u"));
  const step = Object.keys(USUAL).map(Number).find((w) => w >= Number(q.get("w"))) || 1920;
  const [w, h] = logo ? [440, 130] : /poster/.test(q.get("u")) ? [400, 600] : [1920, 1080];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#345"/></svg>`;
  return svg.padEnd((logo ? 8 : USUAL[step]) * 1024, " ");
};

// answers: { "/api/home": (url) => a body } in place of the server's own
const weigh = (srv, answers = {}) => new Promise((resolve) => {
  const to = Number(new URL(srv.url).port);
  const agent = new http.Agent({ keepAlive: true, maxSockets: 32 });
  let seen = [];
  let last = Date.now();
  const lines = new Set(); // (a live channel is no longer the server's own once it is one: it would outlive the test)
  const front = http.createServer((req, res) => {
    const e = { url: req.url, status: 0, kb: 0 };
    seen.push(e);
    const add = (n) => { e.kb += n / 1024; last = Date.now(); };
    add(0);
    const own = req.url.startsWith("/img/ext") ? { type: "image/svg+xml", cache: "public, max-age=604800", body: picture(req.url) }
      : answers[req.url.split("?")[0]] ? { type: "application/json", cache: "no-cache", packed: true, body: JSON.stringify(answers[req.url.split("?")[0]](req.url)) } : null;
    if (own) {
      const body = own.packed ? zlib.gzipSync(own.body) : own.body;
      const etag = `"${createHash("md5").update(own.body).digest("hex")}"`;
      e.status = req.headers["if-none-match"] === etag ? 304 : 200;
      add((e.status === 200 ? body.length : 0) + 200);
      res.writeHead(e.status, { "Content-Type": own.type, "Cache-Control": own.cache, ETag: etag, Date: new Date().toUTCString(), ...(own.packed ? { "Content-Encoding": "gzip" } : {}) });
      return res.end(e.status === 200 ? body : undefined);
    }
    const up = http.request({ host: "127.0.0.1", port: to, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${to}`, ...(req.headers.origin ? { origin: srv.url } : {}) }, agent }, (r) => {
      e.status = r.statusCode;
      add(Object.entries(r.headers).reduce((n, [k, v]) => n + k.length + String(v).length + 4, 20));
      res.writeHead(r.statusCode, r.headers);
      r.on("data", (d) => add(d.length));
      r.pipe(res);
    });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  front.on("upgrade", (req, socket, head) => {
    const up = net.connect(to, "127.0.0.1", () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries({ ...req.headers, host: `127.0.0.1:${to}`, origin: srv.url }).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      if (head && head.length) up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    lines.add(up).add(socket);
    const end = () => { up.destroy(); socket.destroy(); };
    up.on("error", end);
    socket.on("error", end);
  });
  front.listen(0, "127.0.0.1", () => resolve({
    url: `http://127.0.0.1:${front.address().port}`,
    // what came since the last time this was asked, once nothing has come for `quiet` ms
    async rest(quiet = 5000) {
      last = Date.now();
      for (const end = last + 60000; Date.now() - last < quiet; await new Promise((r) => setTimeout(r, 200))) {
        if (Date.now() > end) throw new Error(`the page never comes to rest; last: ${seen.slice(-12).map((f) => `${f.status} ${f.url.slice(0, 90)}`).join(", ")}`);
      }
      const files = seen;
      seen = [];
      return { files, kb: Math.round(files.reduce((n, f) => n + f.kb, 0)) };
    },
    close() { for (const s of lines) s.destroy(); front.closeAllConnections(); front.close(); agent.destroy(); },
  }));
});
module.exports = { weigh };
