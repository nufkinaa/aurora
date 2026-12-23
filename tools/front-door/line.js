#!/usr/bin/env node
// What a limit on the bytes that wait in a connection (net.ipv4.tcp_notsent_lowat) does for a
// person and costs the server. Aurora's helper sets 1 MB (2026-12-23): a jump comes two to five
// times sooner on lines up to 100 Mbit/s. With 128 kB it comes sooner still, but films get slower
// on a fast line that loses a little (full and films, 200:1). The kernel's own TCP between three
// network namespaces: a private Aurora with one film behind a stand-in for Caddy (front.go), a
// router with the rate, the queue, the loss and the delay, and the person (HTTP/2 with the windows
// of a browser). BBR and fq, as on
// nufurora. Linux with Go, as root:
//
//   sudo env "PATH=$PATH" node tools/front-door/line.js <work folder> [--do jump,full,films,cpu]
//        [--lines 20,50,8:1,200] [--ways 0,1048576] [--rounds 4] [--rtt 72] [--films 1] [--busy 4]
//
//   --lines   Mbit/s[:percent lost], several with commas
//   --ways    the limits compared, in bytes; 0 = none; 131072/16 = and a socket may hold 16 MB in
//             all instead of 4 (net.ipv4.tcp_wmem). They take turns, back and forth
//   --busy    this many programs that only compute, at the usual priority, beside the server
//   --preload a file that the server loads first, such as one that holds its thread now and then
//
//   jump   a film loads as fast as it can; then six small answers and a jump in the film, all on the
//          one connection. ms until: the film's first 400 kB, a small answer, the jump's first byte
//          and its first 400 kB, a small answer with nothing going on; and Mbit/s meanwhile
//   full   one film for 12 s as fast as it goes: Mbit/s
//   films  `--films` films of 60 Mbit/s for 25 s, read as the TV reads (it fills up, then takes
//          nothing for a while): how many seconds were left when it was tightest, and for how many
//          ms there was nothing
//   cpu    ten films of 60 Mbit/s and no limit on the line: the processor's ms per GB
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto"), http2 = require("http2");
const { spawn, execSync, execFileSync } = require("child_process");
const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => performance.now();
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const APP = path.join(__dirname, "..", ".."), SIZE = 800e6, PORT = 4000, HERE = "10.9.1.2:4443", MBIT = 60;

// ---------- the person ----------
const person = async ([what, sid, film, n]) => {
  const connect = () => new Promise((ok, no) => {
    const s = http2.connect(`https://${HERE}`, { rejectUnauthorized: false, settings: { initialWindowSize: 16 << 20, enablePush: false } });
    s.on("connect", () => { s.setLocalWindowSize(32 << 20); s.setMaxListeners(0); ok(s); }); s.on("error", no);
  });
  // done: once `need` bytes are in (0: all of them)
  const get = (s, p, from, need = 0) => {
    const r = s.request({ ":path": p, "x-session": sid, "accept-encoding": "br", ...(from == null ? {} : { range: `bytes=${from}-` }) }), t0 = now(), o = { bytes: 0, r };
    o.done = new Promise((ok, no) => {
      r.on("response", (h) => { if (h[":status"] >= 300) no(new Error(`${p}: ${h[":status"]}`)); });
      r.on("data", (c) => { o.first ??= now() - t0; o.bytes += c.length; if (need && o.bytes >= need) ok(now() - t0); });
      r.on("end", () => ok(now() - t0)); r.on("error", no);
    });
    o.done.catch(() => {}); o.stop = () => r.close(http2.constants.NGHTTP2_CANCEL);
    return o;
  };
  const rate = async (o, ms) => { const b = o.bytes, t = now(); await sleep(ms); return (o.bytes - b) * 8 / 1000 / (now() - t); };
  if (what === "jump") {
    const o = { press: [] }, s = await connect(), a = get(s, film, 0, 400e3);
    o.film = await a.done; await sleep(3500);
    const b = a.bytes, t = now();
    for (let k = 0; k < 6; k++) { o.press.push(await get(s, "/").done); await sleep(150); }
    o.press = median(o.press); o.mbps = (a.bytes - b) * 8 / 1000 / (now() - t);
    a.stop(); const j = get(s, film, SIZE / 2, 400e3); o.jump400k = await j.done; o.jump = j.first; j.stop();
    await sleep(3500); o.quiet = await get(s, "/").done;
    return o;
  }
  if (what === "full") { const a = get(await connect(), film, 0); await sleep(3000); return { mbps: await rate(a, 9000) }; }
  // films of 60 Mbit/s: each reads until 10 s are ahead, then nothing until 5 are left
  const films = await Promise.all(Array.from({ length: +n }, async (_, i) => ({ f: get(await connect(), film, i * 4096) })));
  const t0 = now(), secs = what === "cpu" ? 40 : 25, all = () => films.reduce((x, y) => x + y.f.bytes, 0);
  let least = 99, empty = 0, last = now(), from = 0;
  while (now() - t0 < secs * 1000) {
    await sleep(20); const t = (now() - t0) / 1000, dt = now() - last; last = now();
    for (const x of films) {
      const ahead = x.f.bytes * 8 / 1e6 / MBIT - Math.max(0, t - 1); // (it begins to play after 1 s)
      if (ahead > 10) x.f.r.pause(); else if (ahead < 5) x.f.r.resume();
      if (t > 2) { least = Math.min(least, ahead); if (ahead <= 0) empty += dt; }
    }
    // (after the first filling up: say so, the processor's time is read then and at the end)
    if (what === "cpu" && !from && t > 12) { from = all(); process.stdout.write("begin\n"); }
  }
  return { least: +least.toFixed(2), empty: Math.round(empty / films.length), gb: (all() - from) / 1e9 };
};

// ---------- the line and the server ----------
const main = async () => {
  const W = path.resolve(process.argv[2]), sh = (c) => execSync(c, { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  const on = (ns, c) => sh(c.split(";").map((x) => `ip netns exec ${ns} ${x}`).join(" && "));
  const kids = new Set(), up = (ns, cmd, args, o = {}) => { const c = spawn("ip", ["netns", "exec", ns, cmd, ...args], { stdio: ["ignore", "ignore", "inherit"], ...o }); kids.add(c); return c; };
  const tidy = () => { for (const n of ["fds", "fdr", "fdp"]) try { sh(`ip netns del ${n} 2>&1`); } catch {} };
  fs.mkdirSync(`${W}/home/data`, { recursive: true }); fs.mkdirSync(`${W}/home/tmp`, { recursive: true }); tidy();
  process.on("exit", () => { for (const c of kids) try { c.kill("SIGKILL"); } catch {} tidy(); });
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", `${W}/key.pem`, "-out", `${W}/cert.pem`, "-days", "2", "-subj", "/CN=localhost"], { stdio: "ignore" });
  execFileSync("go", ["build", "-o", `${W}/front`, path.join(__dirname, "front.go")], { stdio: "inherit", env: { ...process.env, HOME: W, GOFLAGS: "-mod=mod", GO111MODULE: "off" } });
  sh("modprobe tcp_bbr; modprobe sch_fq; modprobe sch_netem");
  for (const n of ["fds", "fdr", "fdp"]) { sh(`ip netns add ${n}`); on(n, "ip link set lo up"); }
  sh("ip link add s0 netns fds type veth peer name r0 netns fdr; ip link add p0 netns fdp type veth peer name r1 netns fdr");
  for (const [n, d, a] of [["fds", "s0", "10.9.1.2"], ["fdr", "r0", "10.9.1.1"], ["fdr", "r1", "10.9.2.1"], ["fdp", "p0", "10.9.2.2"]]) on(n, `ip addr add ${a}/24 dev ${d};ip link set ${d} up`);
  on("fdr", "sysctl -qw net.ipv4.ip_forward=1"); on("fds", "ip route add default via 10.9.1.1"); on("fdp", "ip route add default via 10.9.2.1");
  on("fds", "tc qdisc replace dev s0 root fq;sysctl -qw net.ipv4.tcp_slow_start_after_idle=0 net.ipv4.tcp_no_metrics_save=1 net.ipv4.tcp_congestion_control=bbr");
  const line = (mbit, loss) => {
    // the queue at the narrow place holds 100 ms; the whole delay is on the way back
    const rtt = +arg("rtt", 72), q = Math.max(30, Math.round(mbit * 1e6 * 0.1 / 8 / 1500));
    for (const [n, d] of [["fds", "s0"], ["fdr", "r0"], ["fdr", "r1"], ["fdp", "p0"]]) on(n, `ethtool -K ${d} tso ${mbit ? "off" : "on"} gso ${mbit ? "off" : "on"} gro ${mbit ? "off" : "on"}`);
    for (const d of ["r0", "r1"]) try { on("fdr", `tc qdisc del dev ${d} root`); } catch {}
    if (mbit) on("fdr", `tc qdisc add dev r1 root handle 1: tbf rate ${mbit}mbit burst ${Math.max(15000, mbit * 125)} limit 100000000;tc qdisc add dev r1 parent 1:1 handle 10: netem limit ${q}${loss ? ` loss ${loss}%` : ""}`);
    on("fdr", `tc qdisc add dev r0 root netem delay ${rtt}ms limit 1000000`);
  };

  // a private Aurora with one film
  const film = `${W}/lib/movies/Uhd Lin (2020)/Uhd Lin (2020).mkv`, D = `${W}/home/data`, sid = crypto.randomBytes(32).toString("hex"), t = Date.now();
  if (!fs.existsSync(film)) { fs.mkdirSync(path.dirname(film), { recursive: true }); const fd = fs.openSync(film, "w"), b = crypto.randomBytes(8e6); for (let i = 0; i < SIZE / b.length; i++) { b.writeUInt32LE(i, 0); fs.writeSync(fd, b); } fs.closeSync(fd); }
  fs.writeFileSync(`${D}/profiles.json`, JSON.stringify({ profiles: [{ id: "p_rig", name: "Rig", emoji: "x", color: "#888", username: "rig", passwordHash: "x", createdAt: t }], state: {}, pending: [], access: {} }));
  fs.writeFileSync(`${D}/sessions.json`, JSON.stringify({ [crypto.createHash("sha256").update(sid).digest("hex")]: { profileId: "p_rig", createdAt: t, lastSeenAt: t, expiresAt: t + 9e9, kind: "tv", device: { browser: "Chrome", os: "x", device: "x" } } }));
  fs.writeFileSync(`${W}/home/config.json`, JSON.stringify({ port: PORT, libraries: { movies: [`${W}/lib/movies`], shows: [] }, authMode: "closed", torrents: false, prewarmStreams: false, preconvert: false, onlineMetadata: false, skipDatabases: false, backups: false, autoOcrSubtitles: false, sqlite: false }));
  const extra = arg("preload", "");
  up("fds", process.execPath, ["-r", `${APP}/test/ui/support/server-preload.js`, ...(extra ? ["-r", path.resolve(extra)] : []), "server.js"], { cwd: APP, env: { ...process.env, AURORA_HOME: `${W}/home`, NODE_ENV: "production", TMPDIR: `${W}/home/tmp`, AURORA_UI_PARENT_PID: String(process.pid) } });
  up("fds", `${W}/front`, ["-listen", HERE, "-to", `127.0.0.1:${PORT}`, "-cert", `${W}/cert.pem`, "-key", `${W}/key.pem`]);
  for (let i = +arg("busy", 0); i > 0; i--) up("fds", process.execPath, ["-e", "for (;;);"]);
  let id = null;
  for (let i = 0; i < 300 && !id; i++) { await sleep(200); try { id = JSON.parse(on("fds", `curl -s -H X-Session:${sid} http://127.0.0.1:${PORT}/api/library`)).movies[0].id; } catch {} }
  if (!id) throw new Error("no film");
  await sleep(20000); // (what a start brings with it is over)

  // processor time so far, ms: Aurora, the front, and the whole machine
  const pids = () => fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p)).map((p) => { try { return [p, fs.readFileSync(`/proc/${p}/cmdline`, "latin1")]; } catch { return [p, ""]; } });
  const ticks = (re) => pids().filter(([, c]) => re.test(c)).reduce((n, [p]) => { try { const x = fs.readFileSync(`/proc/${p}/stat`, "latin1").split(") ")[1].split(" "); return n + (+x[11] + +x[12]) * 10; } catch { return n; } }, 0);
  const cpu = () => ({ node: ticks(/server-preload\.js/), front: ticks(/\/front\0-listen/), all: fs.readFileSync("/proc/stat", "latin1").split("\n")[0].trim().split(/\s+/).slice(1).reduce((n, v, i) => (i === 3 || i === 4 || i > 7 ? n : n + +v * 10), 0), wall: Date.now() });
  const ask = (what, n = 1) => new Promise((ok) => {
    const c = up("fdp", process.execPath, [__filename, "person", what, sid, `/stream/video/${id}`, String(n)], { stdio: ["ignore", "pipe", "inherit"] }); let out = "", a = null;
    c.stdout.on("data", (d) => { out += d; if (!a && out.startsWith("begin\n")) a = cpu(); });
    c.on("exit", () => { kids.delete(c); const b = cpu(), o = JSON.parse(out.trim().split("\n").pop()); if (a) for (const k of ["node", "front", "all"]) o[k] = Math.round((b[k] - a[k]) / o.gb); ok(o); });
  });

  const ways = arg("ways", "0,1048576").split(","), rows = [];
  for (const what of arg("do", "jump").split(",")) for (const l of what === "cpu" ? ["0"] : arg("lines", "20").split(",")) {
    const [mbit, loss = 0] = l.split(":").map(Number), got = ways.map(() => []);
    line(mbit, loss);
    for (let r = 0; r < +arg("rounds", 4); r++) for (const w of r % 2 ? [...ways.keys()].reverse() : ways.keys()) {
      const [limit, mb = 4] = ways[w].split("/").map(Number);
      on("fds", `sysctl -qw net.ipv4.tcp_notsent_lowat=${limit || 4294967295}`); on("fds", `sysctl -qw "net.ipv4.tcp_wmem=4096 16384 ${mb << 20}"`); await sleep(500);
      const o = await ask(what, what === "cpu" ? 10 : +arg("films", 1));
      if (o.error) { console.log(JSON.stringify({ what, l, way: ways[w], error: o.error })); continue; }
      got[w].push(o);
    }
    for (const w of ways.keys()) {
      const k = Object.keys(got[w][0] || {}), row = { what, line: what === "cpu" ? "no limit" : `${mbit} Mbit/s${loss ? `, ${loss} % lost` : ""}`, limit: ways[w], runs: got[w].length };
      for (const x of k) { const v = got[w].map((o) => o[x]).sort((p, q) => p - q), f = (y) => +y.toFixed(y < 20 ? 2 : 0); row[x] = f(median(v)); row[`${x}Range`] = [f(v[0]), f(v[v.length - 1])]; }
      rows.push(row); console.log(JSON.stringify(row));
    }
    if (process.env.OUT) fs.writeFileSync(path.join(process.env.OUT, "line.json"), JSON.stringify(rows));
  }
};

if (process.argv[2] === "person") person(process.argv.slice(3)).then((o) => o, (e) => ({ error: String(e && e.message) })).then((o) => { process.stdout.write(`${JSON.stringify(o)}\n`, () => process.exit(0)); });
else main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
