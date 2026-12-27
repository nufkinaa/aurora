// AirPlay from the web player. Safari does not send the picture to an Apple TV, it sends the
// ADDRESS of the media, and the TV fetches it itself. So:
// 
//  1. hls.js's stream has no address (a blob:), and hls.js turns AirPlay off on
//     such an element. The receiver's address is attached as an alternative
//     <source> after hls.js's own, so the button and Safari's menus work
//     (localStorage["aurora-airplay-alt"] = "0": off).
//  2. The TV has no sign-in. It gets an AirPlay LINK, /air/<token>/stream/…:
//     signed, expiring, for this one title (src/lib/airtoken.js).
//  3. It must be something the TV plays: H.264 or HEVC (fMP4, hvc1) with AAC or
//     Dolby sound. MKV and the like go through the jit stream, codecs it cannot
//     decode through the H.264 encode, and a subtitle that is ON through a
//     master playlist that carries it (routes/stream.js "/stream/airplay/…").
// 
// THE IPHONE plays HLS natively, and iOS hands the element's plain address to the TV the moment
// AirPlay is picked, from any menu. With sign-in required the TV is refused it, and a switch
// after that is too late (sound without picture). So where a TV is in reach the element plays the
// link's TWIN of its stream (localStorage["aurora-airplay-twin"] = "0": off).
//
// It STARTS on the twin, or not at all: a stream moved to another address while it was starting
// began again, and one start in six then stood still, minutes of film loaded. So a device that
// had a TV in reach lately asks for the link with the title's page (linkAhead), and the first
// address on the element is the twin. The first time, the element stays on the plain address and
// moves under Safari's own list, once AirPlay is pressed.
// 
// When the element starts playing to a TV: an address the TV can fetch stays (unless a subtitle
// is on); hls.js is taken off and the element plays the link. An error from the TV: without the
// subtitle, then a fresh link, then the H.264 encode, then a word. When AirPlay stops, the
// player returns to what it played, at the TV's position.
// 
// NOT TESTED ON AN APPLE DEVICE: the logic is tested with WebKit's API stubbed.

// ---------- what the receiver can play ----------
const APPLE_AUDIO = new Set(["aac", "mp3", "ac3", "eac3", "alac"]);
const appleVideo = (v) => !!v && ((v.codec === "h264" && (v.bitDepth || 8) <= 8) || v.codec === "hevc");
const fileBox = (c) => /^(mp4|m4v|mov)$/i.test(c || "") || /mov,mp4/i.test(c || "");
const mkvBox = (c) => /mkv|matroska/i.test(c || "");
const isTorrent = (item) => !!item && (String(item.id || "").startsWith("torrent|") || !!item._isTorrent);

export const MESSAGES = {
  offline: "This is the copy saved on this device. AirPlay sends the movie from the server — play it from Aurora's library to watch it on a TV.",
  format: "This file's format can't be sent to an Apple TV. Play it here, or pick another source.",
  none: "This can't be sent with AirPlay.",
  local: "AirPlay needs Aurora opened by its network address — this page is on \"localhost\", which the TV can't reach, and the server found no home-network address to give it instead.",
  refused: "The server didn't allow AirPlay for this title.",
  failed: "The TV couldn't play this movie. Try AirPlay again, or play it here.",
  onTv: "Playing on the TV.",
  noPicture: "No picture there?",
  simpler: "Sending the TV the simpler picture every Apple TV shows…",
  noSubs: "The TV couldn't take the subtitles — playing it without them.",
};

// The name the server knows this subtitle by when it is the title's OWN (a sidecar file, a track
// in the film), else null: one found online is not the server's to send. By name and not by place:
// the list here keeps the order it was opened with, and what lands later goes to its end.
const ownSubKey = (t) => (/^\/stream\/(?:subtitle|embedded\/[^/]+)\/([A-Za-z0-9_-]{1,64})(?:[?#]|$)/.exec((t && t.url) || "") || [])[1] || null;

// A subtitle's name in the playlist a TV gets (routes/stream.js airLabel): what Safari then calls the
// track it makes of it, and how the player finds it again (js/player/subtitles.js, "ON A TV").
export const subName = (label) => String(label || "Subtitles").replace(/["\r\n]/g, "'").slice(0, 60);

// The stream the RECEIVER should play for this title: { path, type, kind: "direct" | "hls" } or
// { error, message }. `audioIdx` the sound playing here, `subIdx` the subtitle (-1 none),
// `simple` the full H.264 encode for a TV that cannot decode the file's own video (null when
// there is none).
export const receiverSource = (item, { audioIdx = 0, subIdx = -1, simple = false } = {}) => {
  if (!item) return { error: "none", message: MESSAGES.none };
  if (item._offline) return { error: "offline", message: MESSAGES.offline };
  const v = item.video || null;
  const vOk = appleVideo(v);
  const aOk = !item.audio || !item.audio.codec || APPLE_AUDIO.has(item.audio.codec);
  const hevc = !!v && v.codec === "hevc";
  const encode = simple || (v && !vOk); // a codec the TV can't decode: the full encode
  const q = [
    encode ? "v=h264" : null,
    "seg=fmp4", // fMP4 segments: Apple's format (and required for HEVC)
    !encode && vOk && hevc ? "vtag=hvc1" : null,
    audioIdx > 0 ? `a=${audioIdx}` : null,
  ].filter(Boolean).join("&");
  if (isTorrent(item)) {
    const m = /^torrent\|([a-fA-F0-9]{40})\|(\d{1,5})$/.exec(String(item.id || ""));
    if (!m) return { error: "none", message: MESSAGES.none };
    const [, hash, idx] = m;
    if (!simple && fileBox(item.container) && vOk && aOk && audioIdx === 0) return { path: `/stream/torrent/${hash}/${idx}`, type: "video/mp4", kind: "direct" };
    // the jit stream needs the file's MKV index (routes/torrent.js)
    if (mkvBox(item.container) && v) return { path: `/stream/torrent/hls/${hash}/${idx}/jit/index.m3u8?${q}`, type: "application/x-mpegURL", kind: "hls" };
    return { error: "format", message: MESSAGES.format };
  }
  const id = String(item.id || "");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return { error: "none", message: MESSAGES.none };
  // a container the jit stream can't index (it reads MKV and MP4 indexes)
  if (item.container && !fileBox(item.container) && !mkvBox(item.container)) return { error: "format", message: MESSAGES.format };
  const showing = subIdx >= 0 ? ownSubKey((item.subtitles || [])[subIdx]) : null;
  // the file itself when the TV plays it as it is — unless a subtitle is on
  // here, which only a playlist can carry to the TV
  if (!simple && fileBox(item.container) && vOk && aOk && audioIdx === 0 && !showing) {
    return { path: `/stream/video/${id}`, type: "video/mp4", kind: "direct" };
  }
  // A subtitle on here: the master playlist that carries it. None: the plain stream, the most
  // ordinary thing an Apple TV is handed.
  if (showing) {
    return { path: `/stream/airplay/${id}/master.m3u8?${q}&sub=${subIdx}&s=${showing}`, type: "application/x-mpegURL", kind: "hls" };
  }
  return { path: `/stream/transcode/${id}/jit/index.m3u8?${q}`, type: "application/x-mpegURL", kind: "hls" };
};

// A page on this machine's own name: an Apple TV can't reach it.
export const localOrigin = (hostname) =>
  /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[?::1\]?)$/i.test(String(hostname || "")) || /\.localhost$/i.test(String(hostname || ""));

// ---------- addresses ----------
const LINK_RE = /^\/air\/([^/]+)(\/stream\/.*)$/;
const parse = (addr, base) => {
  try { return new URL(String(addr), base || "http://aurora.invalid"); } catch { return null; }
};
// Is this address an AirPlay link (/air/<token>/stream/…)?
export const isLink = (addr) => {
  const u = addr ? parse(addr) : null;
  return !!u && LINK_RE.test(u.pathname);
};
// The stream an address names — "/stream/…?…" — whether it is the plain
// address or a link to it; null for anything else (a blob:, another site,
// a page of the API). `origin`: the plain address must be on this one.
export const streamPathOf = (addr, origin = null) => {
  if (!addr) return null;
  const u = parse(addr, origin || undefined);
  if (!u) return null;
  const m = LINK_RE.exec(u.pathname);
  if (m) return m[2] + u.search;
  if (origin && u.origin !== parse(origin).origin) return null;
  return u.pathname.startsWith("/stream/") ? u.pathname + u.search : null;
};
// The link's own name in such an address, or null.
export const tokenOf = (url) => {
  const u = url ? parse(url) : null;
  const m = u ? LINK_RE.exec(u.pathname) : null;
  return m ? m[1] : null;
};

// How long a link is used before a fresh one is asked for (the server's
// links live three hours and more: this keeps a long-open player well inside).
const REFRESH_MS = 30 * 60 * 1000;

// ---------- the link ahead of the film ----------
const NEAR_KEY = "aurora-airplay-near"; // when a TV was last in reach of this device
const NEAR_MS = 60 * 24 * 3600 * 1000;
const kept = (win, key) => { try { return win.localStorage ? win.localStorage.getItem(key) : null; } catch { return null; } };
const wasNear = (win) => { const at = Number(kept(win, NEAR_KEY)); return at > 0 && Date.now() - at < NEAR_MS; };
const originOf = (win) => (win.location && win.location.origin) || "";
// a link the server answered, as what the controller keeps (see `prepared`)
const readLink = (r, src, win, at) => {
  if (!r || typeof r.url !== "string" || !r.url.startsWith("/air/")) throw new Error("no link");
  // (`origin`: the server's address on the home network, when this page
  // was opened as localhost on the server machine itself)
  const base = typeof r.origin === "string" && /^https?:\/\//.test(r.origin) ? r.origin : originOf(win) || "http://localhost";
  return { src, url: new URL(r.url, base).href, at, expiresAt: r.expiresAt || 0, needed: r.needed !== false };
};
// The link's twin of a plain address of THIS page, or null.
const twinBy = (prepared, addr, win) => {
  if (!prepared || prepared.error || !prepared.needed || !tokenOf(prepared.url) || kept(win, "aurora-airplay-twin") === "0") return null;
  const u = parse(prepared.url);
  if (!u || localOrigin(u.hostname)) return null;
  const inner = streamPathOf(addr, originOf(win));
  return inner ? `${u.origin}/air/${tokenOf(prepared.url)}${inner}` : null;
};
const ahead = new Map(); // the receiver's path -> prepared
const aheadFor = (path) => { const p = ahead.get(path); return p && Date.now() - p.at < REFRESH_MS ? p : null; };
let asking = new Set();
let aheadOf = null; // the profile they are of: a link carries who asked for it, and what they may see
// `link`: api.airplayLink. Nothing where there is no AirPlay, or no TV was near for a long time.
export const linkAhead = (item, link, who = "", win = window) => {
  if (who !== aheadOf) { ahead.clear(); asking = new Set(); aheadOf = who; }
  if (!win.HTMLVideoElement || !("webkitShowPlaybackTargetPicker" in win.HTMLVideoElement.prototype) || !wasNear(win)) return;
  const src = receiverSource(item);
  if (src.error || aheadFor(src.path) || asking.has(src.path)) return;
  const mine = asking.add(src.path);
  Promise.resolve().then(() => link(src.path)).then((r) => {
    if (mine !== asking) return;
    if (ahead.size > 40) ahead.clear();
    ahead.set(src.path, readLink(r, src, win, Date.now()));
  }).catch(() => {}).finally(() => mine.delete(src.path));
};
// …and the address a film starts at: its twin when the link is here, else null.
export const twinAhead = (item, addr, win = window) => {
  const src = receiverSource(item);
  return src.error ? null : twinBy(aheadFor(src.path), addr, win);
};
// An error this long after the last step taken for one is a new trouble:
// the steps begin again.
const STEPS_RESET_MS = 10 * 60 * 1000;
// The phone's own twin failing again this soon after a fresh one: give the
// twin up for this player (back to the plain address).
const LOCAL_RETRY_MS = 60 * 1000;
// Giving the element another address makes Safari let go of the TV and take it
// again: "not wireless", then "wireless", with nobody having touched AirPlay.
// Read as an ending, that put the phone's stream back (another new address)
// and so on round: most people's AirPlay went round tens or hundreds of times
// and the film never got to play. So for this long after a change of ours an
// ending is not believed, only looked at again once it has settled. The TV's
// stream plays on the phone too, so a real ending costs nothing but the wait.
const SETTLE_MS = 10 * 1000;

// The controller. link(path) -> Promise<{ url, expiresAt, needed }> (api.airplayLink). hooks
// (only leave and back are required):
//   pos() audioIdx() subIdx()  what plays here now
//   src()            the plain address the element plays, null for hls.js / blob:
//   retarget(url)    the same stream at another address, same spot and state (what stands on
//                    the element starts over: only for a stream that stopped, or as AirPlay is pressed)
//   leave()          take the local stream off -> a snapshot
//   back(snap, pos, playing)  put it back at `pos`
//   toast, track, onAvailable, onActive
export const createAirplay = ({ video, item, link, hooks = {}, env = {} }) => {
  const win = env.win || (typeof window !== "undefined" ? window : {});
  const now = env.now || (() => Date.now());
  const settleMs = env.settleMs != null ? env.settleMs : SETTLE_MS;
  const h = {
    pos: () => video.currentTime || 0, audioIdx: () => 0, subIdx: () => -1,
    src: () => {
      const s = video.getAttribute ? video.getAttribute("src") : null;
      return s && !/^blob:/i.test(s) ? s : null;
    },
    retarget: (url) => { video.src = url; return true; },
    leave: () => null, back: () => {}, toast: () => {}, track: () => {}, onAvailable: () => {}, onActive: () => {},
    ...hooks,
  };
  const supported = typeof video.webkitShowPlaybackTargetPicker === "function";
  let available = false;
  // { src, url, at, expiresAt, needed } | { error, message, src? }
  let prepared = supported && !receiverSource(item).error ? aheadFor(receiverSource(item).path) : null;
  let preparing = null;
  // { pending } while the link is asked for; then { kept: true, url } (the element plays on) or
  // { kept: false, snap, url, base } (switched for the TV), plus the steps taken for its
  // errors: baseTried, fresh, simple, stepAt
  let active = null;
  let alt = null; // our <source>
  let destroyed = false;
  let lastPos = 0;
  let lastPlaying = false;
  let twinDead = false; // the phone's own twin failed twice in a row: plain addresses from here
  let localAt = 0;
  let switchedAt = -Infinity; // when this controller last changed the element's address for (or after) the TV
  let settling = null;
  const altOn = () => kept(win, "aurora-airplay-alt") !== "0";
  const origin = () => originOf(win);
  // the address the TV is given is on a name only this machine knows
  // (known once the link is in: a page opened as localhost is given the
  // server's home-network address when the server has one)
  const isLocal = () => {
    if (!prepared || !prepared.url) return false;
    try { return localOrigin(new URL(prepared.url).hostname); } catch { return false; }
  };
  const failure = (e) => {
    const status = e && e.status;
    return { error: status === 403 ? "refused" : "failed", message: status === 403 ? MESSAGES.refused : MESSAGES.none, at: now() };
  };

  // Ask for the receiver's address (again, when `force`, when it is old, or
  // when what should be sent has changed: another audio track, subtitles on).
  const prepare = ({ force = false } = {}) => {
    if (destroyed) return Promise.resolve(null);
    const src = receiverSource(item, { audioIdx: h.audioIdx(), subIdx: h.subIdx() });
    if (src.error) {
      prepared = { error: src.error, message: src.message };
      return Promise.resolve(prepared);
    }
    const fresh = prepared && !prepared.error && prepared.src.path === src.path && now() - prepared.at < REFRESH_MS;
    if (!force && fresh) return Promise.resolve(prepared);
    if (preparing && !force) return preparing;
    const p = Promise.resolve()
      .then(() => link(src.path))
      .then((r) => (prepared = readLink(r, src, win, now())))
      .catch((e) => (prepared = failure(e)))
      .finally(() => { if (preparing === p) preparing = null; });
    preparing = p;
    return p.then((r) => { syncAlt(); return r; });
  };
  // A link to one stream of this title (the TV kept on what it plays, or
  // moved to the H.264 encode): { url } or { error, message }.
  const linkFor = (path) =>
    Promise.resolve()
      .then(() => link(path))
      .then((r) => ({ url: readLink(r, null, win, now()).url }))
      .catch(failure);

  // hls.js attaches a ManagedMediaSource as a <source> child. WebKit AirPlays such an element
  // when a second <source> names an address the receiver can fetch.
  const mmsSource = () => {
    const first = video.querySelector ? video.querySelector("source") : null;
    return first && /^blob:/i.test(first.src || "") ? first : null;
  };
  const syncAlt = () => {
    if (destroyed || !supported || active || !altOn()) return;
    if (!prepared || prepared.error || isLocal()) return;
    if (!mmsSource()) return;
    if (!alt || !alt.isConnected) {
      alt = video.ownerDocument.createElement("source");
      alt.setAttribute("data-airplay", "1");
    }
    if (alt.getAttribute("src") !== prepared.url) alt.setAttribute("src", prepared.url);
    alt.setAttribute("type", prepared.src.type);
    if (alt.parentNode !== video) video.appendChild(alt);
    // (only now — with the alternative in place, as WebKit requires)
    try { video.disableRemotePlayback = false; } catch {}
  };

  // The twin: only where a TV is or was in reach, the server requires sign-in, and the link is on
  // an address the TV can reach.
  const twinOf = (addr) => (supported && (available || wasNear(win)) && !destroyed && !twinDead ? twinBy(prepared, addr, win) : null);
  const syncTwin = () => {
    if (active) return;
    const cur = h.src();
    if (!cur || isLink(cur)) return;
    const t = twinOf(cur);
    if (t && h.retarget(t)) h.track("airplay_twin");
  };

  // ---- the switch ----
  const playAt = (url, pos, playing) => {
    const once = () => {
      video.removeEventListener("loadedmetadata", once);
      try { if (pos > 0.5 && Math.abs((video.currentTime || 0) - pos) > 1) video.currentTime = pos; } catch {}
      if (playing) { try { const p = video.play(); if (p && p.catch) p.catch(() => {}); } catch {} }
    };
    video.addEventListener("loadedmetadata", once);
    switchedAt = now();
    video.src = url;
  };
  // The TV is to play `url` now, at the spot it has reached. An element that
  // was left as it was hands its stream over first, so the end of AirPlay
  // can put it back.
  const sendTv = (url) => {
    const a = active;
    const pos = video.currentTime || lastPos || 0;
    const playing = !video.paused;
    if (a.kept) { a.snap = h.leave(); a.kept = false; }
    a.url = url;
    playAt(url, pos, playing);
  };
  // The full H.264 encode for the TV — or false when there is nothing
  // simpler than what it has.
  const simpler = async () => {
    if (!active || active.pending || destroyed || active.simple) return false;
    const src = receiverSource(item, { audioIdx: h.audioIdx(), subIdx: h.subIdx(), simple: true });
    if (src.error) return false;
    active.simple = true;
    const r = await linkFor(src.path);
    if (!active || destroyed) return false;
    if (r.error) { h.toast(r.message, "⚠️"); return false; }
    sendTv(r.url);
    h.track("airplay_simpler");
    return true;
  };
  // "Playing on the TV" — and the way out for a TV that shows no picture.
  const offer = () => {
    const tvGets = active && (active.url || "");
    if (/[?&]v=h264(&|$)/.test(tvGets)) return; // already the simplest there is
    h.toast(MESSAGES.onTv, "📺", {
      label: MESSAGES.noPicture,
      onClick: () => { h.toast(MESSAGES.simpler, "📺"); simpler(); },
    });
  };
  const enter = async () => {
    if (active || destroyed) return;
    const pos = lastPos || h.pos();
    const playing = lastPlaying || !video.paused;
    active = { pending: true };
    h.onActive(true);
    const r = await prepare(prepared && !prepared.error && now() - prepared.at > 10 * 60 * 1000 ? { force: true } : {});
    if (destroyed || !active) return;
    if (!r || r.error) {
      // nothing the TV can be given: say so (it is playing to the TV all the same)
      h.toast(r ? r.message : MESSAGES.none, "⚠️");
      active = { kept: true, url: null };
      return;
    }
    if (isLocal()) h.toast(MESSAGES.local, "⚠️");
    // The element already plays an address the TV can fetch for itself —
    // the twin (a link), or anything on an open server: nothing to change…
    const cur = h.src();
    if (cur && (isLink(cur) || !r.needed)) {
      // …unless a subtitle is on here, which only the master carries
      if (/^\/stream\/airplay\//.test(r.src.path)) {
        active = { kept: true, url: cur, base: cur };
        sendTv(r.url);
      } else {
        active = { kept: true, url: cur };
      }
      h.track("airplay_on");
      offer();
      return;
    }
    // Safari already moved to our alternative <source>: keep it playing,
    // take hls.js off around it.
    const already = (video.currentSrc || "") === r.url;
    for (const s of [...(video.querySelectorAll ? video.querySelectorAll("source") : [])]) {
      if (!(already && s === alt)) s.remove();
    }
    const snap = h.leave();
    active = { snap, kept: false, url: r.url };
    if (already) {
      try { if (pos > 0.5 && Math.abs((video.currentTime || 0) - pos) > 5) video.currentTime = pos; } catch {}
    } else {
      if (alt) { try { alt.remove(); } catch {} }
      playAt(r.url, pos, playing);
    }
    h.track("airplay_on");
    offer();
  };
  const leave = () => {
    if (!active) return;
    const a = active;
    const pos = video.currentTime || lastPos || 0;
    const playing = !video.paused;
    active = null;
    h.onActive(false);
    if (a.kept || a.pending) return;
    try { if (alt) alt.remove(); } catch {}
    alt = null;
    switchedAt = now();
    try { video.removeAttribute("src"); } catch {}
    h.back(a.snap, pos, playing);
  };

  // The receiver could not play what it was given: one step each, without the subtitle, a fresh
  // link, the H.264 encode, then a word. true when the error was AirPlay's.
  const onError = () => {
    if (!active || active.pending) return false;
    const a = active;
    if (a.kept && !a.url) return true; // nothing was given to the TV: nothing to try
    if (a.stepAt && now() - a.stepAt > STEPS_RESET_MS) { a.baseTried = a.fresh = a.simple = false; }
    a.stepAt = now();
    if (a.base && !a.kept && a.url !== a.base && !a.baseTried) {
      a.baseTried = true;
      h.toast(MESSAGES.noSubs, "⚠️");
      sendTv(a.base);
      return true;
    }
    if (!a.fresh) {
      a.fresh = true;
      const inner = streamPathOf(a.url);
      if (inner) {
        linkFor(inner).then((r) => {
          if (active !== a || destroyed) return;
          if (r.error) return void h.toast(r.message, "⚠️");
          sendTv(r.url);
        });
        return true;
      }
    }
    if (!a.simple) {
      simpler().then((ok) => { if (!ok && active === a) h.toast(MESSAGES.failed, "⚠️"); });
      return true;
    }
    h.toast(MESSAGES.failed, "⚠️");
    return true;
  };

  // The phone's OWN stream on its twin stopped: the link ended. A fresh link at the same spot;
  // failing again within a minute, the plain address for the rest of this player. true when the
  // error was the twin's.
  const recover = () => {
    if (active || destroyed) return false;
    const cur = h.src();
    if (!cur || !isLink(cur)) return false;
    const plain = `${origin()}${streamPathOf(cur)}`;
    if (now() - localAt < LOCAL_RETRY_MS) {
      twinDead = true;
      h.retarget(plain);
      h.track("airplay_twin_off");
      return true;
    }
    localAt = now();
    prepare({ force: true }).then(() => {
      if (destroyed || active) return;
      h.retarget(twinOf(plain) || plain);
    });
    return true;
  };

  // Another audio track while on AirPlay: the TV is sent the same film with
  // that track, at the same spot.
  const reload = () => {
    if (!active || active.pending) return false;
    const a = active;
    // (a TV that had to be given the H.264 encode needs it for this too)
    const simple = /[?&]v=h264(&|$)/.test(a.url || "") ? receiverSource(item, { audioIdx: h.audioIdx(), subIdx: h.subIdx(), simple: true }) : null;
    (simple && !simple.error ? linkFor(simple.path) : prepare({ force: true })).then((r) => {
      if (active !== a || destroyed) return;
      if (!r || r.error) return void h.toast(r ? r.message : MESSAGES.failed, "⚠️");
      sendTv(r.url);
    });
    return true;
  };

  // Another subtitle chosen here while the TV plays, or none. Only the master carries one: the TV
  // is sent that, or the stream without it, and what it plays now if it refuses the subtitle.
  const subtitle = () => {
    if (!active || active.pending || !active.url) return false;
    const carries = (path) => /^\/stream\/airplay\//.test(path || "");
    const src = receiverSource(item, { audioIdx: h.audioIdx(), subIdx: h.subIdx() });
    const has = carries(streamPathOf(active.url));
    if (src.error || (!has && !carries(src.path))) return false;
    if (!carries(src.path)) active.base = null;
    else if (!has) { active.base = active.url; active.baseTried = false; }
    return reload();
  };

  // The button (inside the press: Safari opens its picker only from one).
  const pick = () => {
    // ("failed": the server did not answer at that moment. Asked again while Safari's list is open)
    if (prepared && prepared.error && prepared.error !== "failed") {
      h.toast(prepared.message, "⚠️");
      return false;
    }
    if (isLocal()) {
      h.toast(MESSAGES.local, "⚠️");
      return false;
    }
    try {
      video.webkitShowPlaybackTargetPicker();
      // (still on the plain address: moved while the list is open, before a TV is chosen)
      prepare().then(syncTwin);
      h.track("airplay");
      return true;
    } catch {
      return false;
    }
  };

  // ---- Safari's events ----
  const onAvail = (e) => {
    available = !!e && e.availability === "available";
    h.onAvailable(available);
    if (!available) return;
    try { win.localStorage.setItem(NEAR_KEY, String(Date.now())); } catch {}
    prepare();
  };
  const onWireless = () => {
    clearTimeout(settling);
    settling = null;
    if (destroyed) return;
    if (video.webkitCurrentPlaybackTargetIsWireless) return void enter();
    // "it ended", right after our own change of address: asked again once that has settled
    const left = switchedAt + settleMs - now();
    if (left > 0) settling = setTimeout(onWireless, left);
    else leave();
  };
  const onTime = () => {
    if (active) return;
    lastPos = h.pos();
    lastPlaying = !video.paused;
  };
  const onPause = () => { if (!active) lastPlaying = false; };
  if (supported) {
    video.addEventListener("webkitplaybacktargetavailabilitychanged", onAvail);
    video.addEventListener("webkitcurrentplaybacktargetiswirelesschanged", onWireless);
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("pause", onPause);
  }
  const refresh = supported ? setInterval(() => { if (available && !active) prepare(); }, REFRESH_MS / 2) : null;
  try { if (refresh && refresh.unref) refresh.unref(); } catch {} // (Node, in the tests: never what keeps it running)

  return {
    supported,
    get available() { return available; },
    active: () => !!active,
    // the element's local stream changed (hls.js attached its MediaSource):
    // put the AirPlay alternative beside it again
    attached: () => { if (supported && available) prepare().then(syncAlt); },
    // what should be sent changed (subtitles on/off): ask for it now
    changed: () => { if (supported && available && !active) prepare(); },
    // the address a local stream should be started on: its twin when the
    // twin is in use (see above), else null (the plain address)
    twin: (addr) => (active ? null : twinOf(addr)),
    pick,
    onError,
    recover,
    reload,
    subtitle,
    simpler,
    destroy: () => {
      destroyed = true;
      clearTimeout(settling);
      if (refresh) clearInterval(refresh);
      if (supported) {
        video.removeEventListener("webkitplaybacktargetavailabilitychanged", onAvail);
        video.removeEventListener("webkitcurrentplaybacktargetiswirelesschanged", onWireless);
        video.removeEventListener("timeupdate", onTime);
        video.removeEventListener("pause", onPause);
      }
    },
    _state: () => ({ available, prepared, active, alt, twinDead }),
  };
};
