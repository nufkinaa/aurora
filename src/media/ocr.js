// Automatic OCR of bitmap-only embedded subtitles into synced .srt files.
// Serial background queue; emits events so clients can be notified live.
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { EventEmitter } = require("events");
const config = require("../config");
const { JsonStore } = require("../lib/jsonstore");
const subnames = require("./subnames");
const { awake } = require("../lib/awake");

const events = new EventEmitter();
const OCR_SCRIPT = path.join(config.ROOT, "tools", "bitmap-subs-to-srt.py");
const failed = new JsonStore(path.join(config.DATA_DIR, "ocr-failed.json"), {});

const queue = [];
const queued = new Set();
let running = null;

// A film that failed is tried again a day later, three times in all: its drive may have sent
// nothing for a while, or the machine been out of memory.
const TRIES = 3;
const RETRY_MS = 24 * 3600 * 1000;

const enqueue = (videoPath, displayName) => {
  if (!config.ocrAvailable || !config.AUTO_OCR) return;
  if (queued.has(videoPath) || running === videoPath) return;
  if (require("../lib/libroots").under(videoPath)) return; // (its drive is away: a look at a share that hangs never comes back)

  let mtime = 0;
  try {
    mtime = fs.statSync(videoPath).mtimeMs;
  } catch {
    return;
  }
  const prev = failed.data[videoPath];
  const tries = prev && prev.mtime === mtime ? prev.tries || 1 : 0;
  if (tries >= TRIES || (tries && Date.now() - Date.parse(prev.at) < RETRY_MS)) return;

  queued.add(videoPath);
  queue.push({ videoPath, displayName, mtime, tries });
  processQueue();
};

const processQueue = () => {
  if (running || queue.length === 0) return;

  const job = queue.shift();
  queued.delete(job.videoPath);
  running = job.videoPath;

  // Background work: it waits while somebody's stream is being encoded, and its
  // tesseract and ffmpeg children inherit the lowest priority.
  require("./cpuwork").background.gate("ocr", { label: job.displayName }).then(async (place) => {
    try {
      // (it may have waited here for hours: its disk sleeps by now, or its drive hangs)
      if (!(await awake(job.videoPath, { waitMs: 30 * 1000 }))) throw new Error("its drive does not answer");
      runJob(job, place);
    } catch (err) {
      // (no memory left for a process: Node throws. The next look at the library asks for it again.)
      console.error(`Auto-OCR: ${job.displayName} could not be started: ${err.message}`);
      place.release();
      running = null;
      events.emit("job", { status: "failed", name: job.displayName, path: job.videoPath });
      processQueue();
    }
  });
};

// The reader (tools/bitmap-subs-to-srt.py) knows English: it gets the film's English track, the
// whole one before the few forced lines. The first track when none is said to be English.
const trackOf = (videoPath) => {
  const meta = require("./metadata").getCached(videoPath);
  const pictures = ((meta && meta.subtitleStreams) || []).filter((s) => !s.text);
  const english = pictures.filter((s) => (subnames.normLang(s.language) || {}).code === "en");
  return (english.find((s) => !s.forced && !s.commentary) || english[0] || pictures[0] || { index: 0 }).index;
};

// (of a drive that went away while its film was read: the date the last walk saw)
const dateOf = (file) => require("../lib/statsnap").mtimeMs(file);

const runJob = (job, place) => {
  job.mtime = dateOf(job.videoPath); // (as it is now, not as it was queued)
  console.log(`Auto-OCR: generating subtitles for ${job.displayName}...`);
  events.emit("job", { status: "started", name: job.displayName, path: job.videoPath });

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
    if (dateOf(job.videoPath) !== job.mtime) {
      // Deleted, or another version of the film has its name now: these lines are timed for
      // the old one. The new one's turn comes with the next look at the library.
      if (code === 0) fs.rmSync(srtPath, { force: true });
      console.log(`Auto-OCR: ${job.displayName} was replaced or removed while it was read`);
      events.emit("job", { status: "failed", name: job.displayName, path: job.videoPath });
    } else if (code === 0 && fs.existsSync(srtPath)) {
      console.log(`Auto-OCR: subtitles ready for ${job.displayName}`);
      events.emit("job", { status: "done", name: job.displayName, path: job.videoPath });
    } else {
      failed.data[job.videoPath] = {
        mtime: job.mtime,
        tries: job.tries + 1,
        at: new Date().toISOString(),
        error: output.trim().slice(-300),
      };
      failed.save();
      console.error(`Auto-OCR failed for ${job.displayName}:`, output.trim().slice(-300));
      events.emit("job", { status: "failed", name: job.displayName, path: job.videoPath });
    }
    processQueue();
  };

  proc.on("close", done);
  proc.on("error", () => done(-1));
};

module.exports = { enqueue, events };
