// Streaming round 3 (docs/qa/streaming-round-3/tv.md): four changes inside the
// TV app's player live in the react-native-video patch, each read from a
// system property the app sets from the server's tuning (tv-native AvModule
// setPlayerTuning). If an upgrade ever loses one, this fails before a release.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

const patch = () => {
  const dir = path.join(__dirname, "..", "tv-native", "patches");
  const files = fs.readdirSync(dir).filter((f) => /^react-native-video\+.*\.patch$/.test(f));
  assert.equal(files.length, 1, "one react-native-video patch file");
  return fs.readFileSync(path.join(dir, files[0]), "utf8");
};

test("a seek's tolerance reaches ExoPlayer's seek parameters; starts stay exact", () => {
  const p = patch();
  assert.match(p, /VideoManagerModule\.kt/);
  assert.match(p, /\+\s+it\?\.seekTo\(\(time \* 1000f\)\.roundToInt\(\)\.toLong\(\), \(tolerance \* 1000f\)\.roundToInt\(\)\.toLong\(\)\)/);
  assert.match(p, /\+\s+public void seekTo\(long positionMs, long toleranceMs\)/);
  assert.match(p, /new androidx\.media3\.exoplayer\.SeekParameters\(tolUs, tolUs\)/);
  assert.match(p, /\+\s+player\.setSeekParameters\(androidx\.media3\.exoplayer\.SeekParameters\.EXACT\);/);
});

test("the progress event carries the real buffered position (aurora.buffer.real)", () => {
  const p = patch();
  assert.match(p, /\+\s+bufferedDuration = Math\.min\(Math\.max\(player\.getBufferedPosition\(\), 0\), Math\.max\(duration, 0\)\);/);
  assert.match(p, /"aurora\.buffer\.real"/);
});

test("a start may begin on a small buffer only when the line is plainly fast; a rebuffer never", () => {
  const p = patch();
  assert.match(p, /\+\s+public boolean shouldStartPlayback\(androidx\.media3\.exoplayer\.LoadControl\.Parameters p\)/);
  assert.match(p, /\+\s+if \(super\.shouldStartPlayback\(p\)\)/);
  assert.match(p, /\+\s+if \(p\.rebuffering\) return false;/);
  assert.match(p, /"aurora\.start\.fastMs", 1000/);
  assert.match(p, /"aurora\.start\.fastRatioPct", 150/);
  // a start counts everything against the time since its first answer began (1.5x);
  // a seek only what GREW since the first sample after it (1.5x)
  assert.match(p, /\+\s+public boolean shouldContinueLoading\(androidx\.media3\.exoplayer\.LoadControl\.Parameters p\)/);
  assert.match(p, /\+\s+return stock;/);
  assert.match(p, /\+\s+long t0 = DataSourceUtil\.getAuroraFirstTransferMs\(\);/);
  assert.match(p, /\+\s+if \(isNetwork && auroraFirstTransferMs == 0L\) auroraFirstTransferMs = /);
  assert.match(p, /\+\s+bandwidthMeter\?\.onBytesTransferred\(source, dataSpec, isNetwork, bytesTransferred\)/);
  assert.match(p, /\+\s+grew = bufferedMs - auroraFillB0;/);
  assert.match(p, /\+\s+auroraWaitIsStart = true;/);
  assert.match(p, /\+\s+auroraWaitIsStart = false;/);
});

test("a body that goes silent after it began is cut at aurora.http.bodyTimeoutMs; the wait for the answer keeps 20 s", () => {
  const p = patch();
  assert.match(p, /\+\s+\.readTimeout\(20, java\.util\.concurrent\.TimeUnit\.SECONDS\)/);
  assert.match(p, /\+\s+\.addNetworkInterceptor \{ chain ->/);
  assert.match(p, /"aurora\.http\.bodyTimeoutMs"\) \?: "8000"/);
  assert.match(p, /response\.body\?\.source\(\)\?\.timeout\(\)\?\.timeout\(ms, java\.util\.concurrent\.TimeUnit\.MILLISECONDS\)/);
});

test("the app sets the properties from the server's tuning", () => {
  const kt = fs.readFileSync(path.join(__dirname, "..", "tv-native", "android", "app", "src", "main", "java", "com", "auroratv", "AvModule.kt"), "utf8");
  for (const k of ["aurora.start.fastMs", "aurora.start.fastRatioPct", "aurora.http.bodyTimeoutMs", "aurora.buffer.real", "aurora.buffer.cap"]) assert.ok(kt.includes(`"${k}"`), k);
  assert.match(kt, /fun setPlayerTuning\(fastStartMs: Double, fastStartRatioPct: Double, bodyTimeoutMs: Double, realBuffer: Boolean, bufferCap: Boolean\)/);
});

test("the low-RAM memory cap is asked from the overload media3 1.8 calls (aurora.buffer.cap), after the stock rule", () => {
  const p = patch();
  assert.match(p, /\+\s+boolean stock = super\.shouldContinueLoading\(p\);/);
  assert.match(p, /\+\s+if \(stock && !"0"\.equals\(System\.getProperty\("aurora\.buffer\.cap", "1"\)\) && !auroraMemoryAllows\(p\.bufferedDurationUs\)\)/);
  assert.match(p, /\+\s+private boolean auroraMemoryAllows\(long bufferedDurationUs\)/);
  // never below the rebuffer threshold, in any of its three stops
  assert.match(p, /\+\s+if \(runtime\.freeMemory\(\) == 0 && mayStop\)/);
});
