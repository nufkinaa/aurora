// A helper PROCESS for introdetect.js: the credits picture of one episode
// (creditscv.js detect), ffmpeg, its pictures and the counting in them, all at the
// priority this process was given.
//   message { file, duration, ffmpeg, threads }  ->  { res }, and it ends
"use strict";
const creditscv = require("./creditscv");

let ffmpeg = null;
process.on("message", async (m) => {
  const res = await creditscv.detect(m.file, m.duration, { ffmpeg: m.ffmpeg, threads: m.threads, onChild: (c) => { ffmpeg = c; } });
  process.send({ res }, () => process.exit(0));
});
process.on("disconnect", () => {
  try { if (ffmpeg) ffmpeg.kill("SIGKILL"); } catch {}
  process.exit(0);
});
