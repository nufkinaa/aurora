// Automatic OCR of bitmap-only embedded subtitles into synced .srt files.
// Serial background queue; emits events so clients can be notified live.
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { EventEmitter } = require("events");
const config = require("../config");
const { JsonStore } = require("../lib/jsonstore");
const subnames = require("./subnames");

const events = new EventEmitter();
const OCR_SCRIPT = path.join(config.ROOT, "tools", "bitmap-subs-to-srt.py");
const failed = new JsonStore(path.join(config.DATA_DIR, "ocr-failed.json"), {});

const queue = [];
const queued = new Set();
let running = null;

const enqueue = (videoPath, displayName) => {
  if (!config.ocrAvailable || !config.AUTO_OCR) return;
  if (queued.has(videoPath) || running === videoPath) return;

  let mtime = 0;
  try {
    mtime = fs.statSync(videoPath).mtimeMs;
  } catch {
    return;
  }
  const prev = failed.data[videoPath];
  if (prev && prev.mtime === mtime) return; // don't retry unchanged failures

  queued.add(videoPath);
  queue.push({ videoPath, displayName, mtime });
  processQueue();
};

const processQueue = () => {
  if (running || queue.length === 0) return;

  const job = queue.shift();
  queued.delete(job.videoPath);
  running = job.videoPath;

  // Background work: it waits while somebody's stream is being encoded, and its
  // tesseract and ffmpeg children inherit the lowest priority.
  require("./cpuwork").background.gate("ocr", { label: job.displayName }).then((place) => runJob(job, place));
};

// The reader (tools/bitmap-subs-to-srt.py) knows English: it gets the film's English track, the
// whole one before the few forced lines. The first track when none is said to be English.
const trackOf = (videoPath) => {
  const meta = require("./metadata").getCached(videoPath);
  const pictures = ((meta && meta.subtitleStreams) || []).filter((s) => !s.text);
  const english = pictures.filter((s) => (subnames.normLang(s.language) || {}).code === "en");
  return (english.find((s) => !s.forced && !s.commentary) || english[0] || pictures[0] || { index: 0 }).index;
};

const runJob = (job, place) => {
  console.log(`Auto-OCR: generating subtitles for ${job.displayName}...`);
  events.emit("job", { status: "started", name: job.displayName });

  const proc = spawn(config.PYTHON, [OCR_SCRIPT, job.videoPath, String(trackOf(job.videoPath))], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  require("../lib/children").track(proc, "ocr");
  place.attach(proc);

  // Only the end: the log and the failure record show the last 300 characters, and a
  // run prints progress lines for twenty minutes.
  let output = "";
  const keep = (d) => { output = (output + d.toString()).slice(-8000); };
  proc.stdout.on("data", keep);
  proc.stderr.on("data", keep);

  const killTimer = setTimeout(() => proc.kill(), 20 * 60 * 1000);

  const done = (code) => {
    clearTimeout(killTimer);
    running = null;

    const srtPath =
      job.videoPath.slice(0, -path.extname(job.videoPath).length) + ".srt";
    if (code === 0 && fs.existsSync(srtPath)) {
      console.log(`Auto-OCR: subtitles ready for ${job.displayName}`);
      events.emit("job", { status: "done", name: job.displayName });
    } else {
      failed.data[job.videoPath] = {
        mtime: job.mtime,
        at: new Date().toISOString(),
        error: output.trim().slice(-300),
      };
      failed.save();
      console.error(`Auto-OCR failed for ${job.displayName}:`, output.trim().slice(-300));
      events.emit("job", { status: "failed", name: job.displayName });
    }
    processQueue();
  };

  proc.on("close", done);
  proc.on("error", () => done(-1));
};

module.exports = { enqueue, events };
