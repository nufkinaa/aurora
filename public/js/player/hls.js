// hls.js and the way it is loaded here: the script itself, playlists asked for ahead of their
// moment, a loader that times the line and not the server, and a patient quality rule.
import { ls } from "../store.js";
import { lineTimeOnly, seekHold } from "../playstart.js";

// hls.js, once (two calls while it is on its way used to add two <script>s).
let hlsScript = null;
export const loadHlsScript = () => {
  if (window.Hls) return Promise.resolve();
  if (!hlsScript) {
    hlsScript = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      // (under the address the page's list of modules has for it: the browser keeps that one and never asks again)
      s.src = import.meta.resolve ? import.meta.resolve("/js/vendor/hls.min.js") : "/js/vendor/hls.min.js";
      s.onload = resolve;
      s.onerror = () => { hlsScript = null; s.remove(); reject(new Error("hls.js did not load")); };
      document.head.append(s);
    });
  }
  return hlsScript;
};

// Playlists asked for ahead of their moment: absolute URL -> { at, p }, where
// p resolves to { ok, status, text }. An answer is used for PRE_TTL_MS and no
// longer — a master names the renditions the server could make THEN.
const PRE_TTL_MS = 30000;
const pre = new Map();
export const absUrl = (u) => {
  try { return new URL(u, location.href).href; } catch { return u; }
};
// `fresh`: do not use a kept answer (the renditions may have changed). `hint`: the start hint
// for the server (X-Aurora-Start, see prestart).
export const preflight = (url, { low = false, fresh = false, hint = null } = {}) => {
  const key = absUrl(url);
  const hit = pre.get(key);
  if (!fresh && hit && Date.now() - hit.at < PRE_TTL_MS) return hit.p;
  const p = fetch(url, { cache: "no-store", ...(low ? { priority: "low" } : {}), ...(hint ? { headers: { "X-Aurora-Start": hint } } : {}) })
    // (`retryAfter`: seconds — the server's "busy, ask again" on a 503)
    .then(async (r) => ({ ok: r.ok, status: r.status, text: r.ok ? await r.text() : "", retryAfter: r.ok ? 0 : parseFloat(r.headers.get("Retry-After")) || 0 }))
    .catch(() => ({ ok: false, status: 0, text: "", retryAfter: 0 }));
  if (pre.size > 40) pre.clear();
  pre.set(key, { at: Date.now(), p });
  // a refusal is never kept: the next ask goes to the server again
  p.then((r) => { if (!r.ok && pre.get(key) && pre.get(key).p === p) pre.delete(key); });
  return p;
};
// What was asked ahead for this URL, if it is still good (else null) — handed
// over ONCE: it is for the start it was asked for. A stream that is rebuilt
// later (a recovery, a retry) asks the server, whose answer may have changed.
const takePreflight = (url) => {
  const key = absUrl(url);
  const hit = pre.get(key);
  if (!hit) return null;
  pre.delete(key);
  return Date.now() - hit.at < PRE_TTL_MS ? hit.p : null;
};

// Segments played as they arrive (hls.js "progressive"): our segments are 2-10 s long, and
// without it a slow line downloads a whole one before the first frame (8 s instead of 1.5 s at
// 3 Mbit/s). Off with localStorage["aurora-hls-progressive"] = "0".
export const progressiveOn = () => {
  if (ls.get("aurora-hls-progressive") === "0") return false;
  try { return !!(self.fetch && self.AbortController && self.ReadableStream && self.Request); } catch { return false; }
};

// hls.js's playlist loader, which first takes a playlist asked ahead (preflight). Only
// manifests and rendition playlists pass through here.
let PreLoader = null;
export const preLoaderFor = (Hls) => {
  if (PreLoader) return PreLoader;
  const Base = Hls.DefaultConfig.loader;
  PreLoader = class extends Base {
    load(context, config, callbacks) {
      const ahead = context && context.url ? takePreflight(context.url) : null;
      if (!ahead) return super.load(context, config, callbacks);
      this.preGone = false;
      ahead.then((r) => {
        if (this.preGone) return;
        if (!r || !r.ok || !r.text) return super.load(context, config, callbacks);
        const now = performance.now();
        const stats = this.stats;
        stats.loading.start = stats.loading.first = stats.loading.end = now;
        stats.loaded = stats.total = r.text.length;
        callbacks.onSuccess({ url: context.url, data: r.text, code: 200 }, stats, context, null);
      });
    }
    abort() {
      this.preGone = true;
      super.abort();
    }
    destroy() {
      this.preGone = true;
      super.destroy();
    }
  };
  return PreLoader;
};

// A fragment loader that measures the line, not the server's work: the load's start moves up to
// its first byte (lineTimeOnly).
// 
// It also hands a light segment on in small portions (portionOf), and gives up a load that went
// silent (Wi-Fi changed, router restarted): such a connection never errors, and hls.js would wait
// 60 s and then take the line for slow. No bytes for LOAD_SILENT_BODY_MS, or none at all after
// LOAD_SILENT_NONE_MS, is a timeout: hls.js asks again, and the dead wait is kept out of its estimate.
const LOAD_SILENT_BODY_MS = 6000;
const LOAD_GONE_QUIET_MS = 2000; // (no bytes this long: hls.js's emergency switch stands aside — see PatientAbr)
const LOAD_SILENT_NONE_MS = 8000;
// an encoded rung's first byte waits on the encoder; asked again, the server carries on with
// the same segment
const LOAD_SILENT_NONE_ENC_MS = 15000;
// Of a segment still arriving, hls.js hands on 128 kB at a time: nearly the whole of a light one of two
// seconds, so nothing of it was seen before it was all here. An eighth of it is handed on instead (16 kB at
// least, never more than hls.js's own): at 1.5 Mbit/s the first picture comes after 0.2 s, not 0.7. From
// 1 MB on, or of a size not told, a segment is as it was.
const LOAD_PORTION_MIN = 16384;
const portionOf = (total, most) => (total > 0 ? Math.min(most, Math.max(LOAD_PORTION_MIN, Math.round(total / 8))) : most);
const lineLoaders = new WeakMap();
export const lineFirstLoader = (Base) => {
  if (lineLoaders.has(Base)) return lineLoaders.get(Base);
  const L = class extends Base {
    load(context, config, callbacks) {
      const shift = () => { try { lineTimeOnly(this.stats); } catch {} };
      const wrapped = { ...callbacks };
      let over = false; // given up as silent: whatever the base loader says later is not heard
      const quiet = (f) => (f ? (...a) => { if (!over) return f(...a); } : f);
      for (const k of ["onError", "onTimeout", "onAbort"]) if (callbacks && callbacks[k]) wrapped[k] = quiet((...a) => { stopWatch(); return callbacks[k](...a); });
      if (callbacks && callbacks.onProgress) wrapped.onProgress = quiet((...a) => { shift(); return callbacks.onProgress(...a); });
      if (callbacks && callbacks.onSuccess) wrapped.onSuccess = quiet((...a) => { stopWatch(); shift(); return callbacks.onSuccess(...a); });
      // the watch: only the film's own segments (an encoded rung's first byte is its encoder's business)
      let watch = null;
      const stopWatch = () => { if (watch) { clearInterval(watch); watch = null; } };
      const url = String((context && context.url) || "");
      const jit = /\/jit\//.test(url);
      const copy = jit && !/[?&]v=h264-/.test(url);
      // (an encoded rung's segment leaves the server whole once it is made, so a
      // silence inside its body is the line's too; its first byte may wait on
      // its encoder: LOAD_SILENT_NONE_ENC_MS)
      if (jit && callbacks && callbacks.onTimeout) {
        let seen = 0;
        let since = performance.now();
        watch = setInterval(() => {
          const st = this.stats;
          if (over || !st || st.aborted || (st.loading && st.loading.end)) return stopWatch();
          const now = performance.now();
          const got = st.loaded || 0;
          if (got !== seen) { seen = got; since = now; return; }
          if (now - since < (got > 0 ? LOAD_SILENT_BODY_MS : copy ? LOAD_SILENT_NONE_MS : LOAD_SILENT_NONE_ENC_MS)) return;
          over = true;
          stopWatch();
          try { this.abortInternal(); } catch {}
          // nothing learnt from a dead wait: no bytes, a first byte of a moment
          try { st.loaded = 0; st.loading.first = 0; st.loading.start = now - 50; } catch {}
          try { callbacks.onTimeout(st, context, null); } catch {}
        }, 1000);
      }
      const { stats } = this;
      // (read by hls.js once the answer has begun, and so its size is known; a header piece has no such number)
      const conf = !config || !Number.isFinite(config.highWaterMark) ? config : { ...config, get highWaterMark() { return portionOf(stats.total, config.highWaterMark); } };
      return super.load(context, conf, wrapped);
    }
  };
  lineLoaders.set(Base, L);
  return L;
};

// Off unless localStorage["aurora-seek-hold"] = "1": no encoder and the film's own picture
// after a far seek, but the seek itself takes longer. Not decided yet
// (docs/qa/streaming-round-2/web.md).
const seekHoldOn = () => ls.get("aurora-seek-hold") === "1";
// the two-codec ladder held too: an experiment, OFF (aurora-seek-hold-mixed=1; playstart.js seekHold)
const seekHoldMixed = () => ls.get("aurora-seek-hold-mixed") === "1";
// the segment of level `li` that holds media time `t`: { dur, at } — its length and
// how far into it `t` is (0 / -1: not known)
const fragAt = (h, li, t) => {
  try {
    const frags = h.levels[li].details.fragments;
    const f = frags.find((x) => x.start <= t && x.start + x.duration > t) || frags[frags.length - 1];
    return f ? { dur: f.duration || 0, at: Math.max(0, t - f.start) } : { dur: 0, at: -1 };
  } catch { return { dur: 0, at: -1 }; }
};
const fragSecAt = (h, li, t) => fragAt(h, li, t).dur;
const LOAD_JUDGED_MS = 3000;
let PatientAbr = null;
export const patientAbrFor = (Hls) => {
  if (PatientAbr) return PatientAbr;
  const Base = Hls.DefaultConfig && Hls.DefaultConfig.abrController;
  if (!Base) return null;
  PatientAbr = class extends Base {
    constructor(hls) {
      super(hls);
      const rule = this._abandonRulesCheck;
      if (typeof rule !== "function") return;
      this._abandonRulesCheck = (...a) => {
        const f = this.fragCurrent;
        const l = f && f.stats && f.stats.loading;
        if (l && !(l.first > 0)) return undefined; // nothing has come yet: the server is still making it
        // Bytes that STOPPED are an outage, not a slow line: the loader's own watch asks again.
        // Judged here it would switch to a lighter rung for nothing.
        try {
          const st = f.stats;
          const t = performance.now();
          if (st.__seen !== st.loaded) { st.__seen = st.loaded; st.__at = t; }
          else if (t - (st.__at || t) >= LOAD_GONE_QUIET_MS) return undefined;
        } catch {}
        // (the first byte has just come: the wait before it was the server's, so move the
        // load's start before judging)
        try { lineTimeOnly(f.stats); } catch {}
        // (the rule itself waits half a segment, and at a start nothing is buffered yet: with
        // segments of two seconds it judged the line inside TCP's slow start, and an encode
        // was begun for one that carries the film. Three seconds, as half of six were.)
        if (performance.now() - l.start < LOAD_JUDGED_MS) return undefined;
        return rule.apply(this, a);
      };
    }
    // a buffer emptied by a seek or an outage does not step down onto an encode when the line,
    // as measured, carries this rung (playstart.js seekHold)
    get nextAutoLevel() {
      const pick = super.nextAutoLevel;
      try {
        const h = this.hls;
        const m = h && h.media;
        if (!m || !h.levels || !seekHoldOn()) return pick;
        const cur = h.loadLevel;
        return seekHold({
          seeking: true,
          cur,
          pick,
          est: h.bandwidthEstimate || 0,
          cap: h.autoLevelCapping,
          fragSec: fragSecAt(h, cur, m.currentTime),
          mixed: seekHoldMixed(),
          // a seek's landing: how far into its segment the target is (a refill: no bound)
          offset: m.seeking ? fragAt(h, cur, m.currentTime).at : -1,
          levels: h.levels.map((l) => ({ avg: l.averageBitrate || 0, peak: l.bitrate || 0, encoded: /[?&]v=h264-/.test(String(l.uri || l.url || "")), codec: String(l.videoCodec || "").slice(0, 4) })),
        });
      } catch {
        return pick;
      }
    }
    set nextAutoLevel(v) {
      super.nextAutoLevel = v;
    }
  };
  return PatientAbr;
};
