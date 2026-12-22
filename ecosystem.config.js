// pm2 process definition: keeps Aurora alive across crashes and (via
// pm2-windows-startup + pm2 save) brings it back automatically after login.
//
// The recommended supervisor is now Aurora's own keeper (scripts/keeper.js,
// docs/operations.md): unlike pm2 it also restarts a server that HANGS, and it
// needs nothing installed. This file is kept for hosts already on pm2 — the
// server recognises pm2 as its supervisor and the Restart buttons work there.
// Do not run both: two servers would fight over the port.
// How much memory it may use follows the machine: src/lib/memlimits.js.
//
// pm2 KEEPS the settings of a process it already runs — a restart, also the
// admin page's, does not read this file again. After a change here, once:
//   pm2 delete aurora && pm2 start ecosystem.config.js && pm2 save
const { supervisorLimit, mallocEnv } = require("./src/lib/memlimits");

module.exports = {
  apps: [
    {
      name: "aurora",
      script: "server.js",
      cwd: __dirname,
      autorestart: true,
      // Back at once after a restart somebody asked for (each second away is a
      // second of a viewer's buffer), and slower each time it dies again soon
      // after: 0.2 s, 0.3 s … 15 s. A run of 30 s starts over at 0.2.
      exp_backoff_restart_delay: 200,
      max_restarts: 50, // within pm2's default 15s window counter
      min_uptime: "10s", // a death inside 10s of boot is a crash, and counts
      // The last resort, above the watchdog's own lines (src/lib/watchdog.js
      // tidies up and restarts at a quiet moment; pm2 kills without asking who
      // is watching). MUST carry a unit: pm2 parses it with the `bytes`
      // library, so a bare "15" means fifteen BYTES.
      max_memory_restart: supervisorLimit(),
      kill_timeout: 12000, // longer than the server's own deadline (src/lib/shutdown.js HARD_MS)
      // libuv's threadpool serves ALL file I/O (every streaming read), DNS and
      // async crypto. It defaults to 4 threads regardless of machine size, so
      // on this box a few concurrent streams plus a password hash queued behind
      // each other. 8 leaves ample room for ffmpeg and node.
      // Read once at startup, hence here rather than in code. So are glibc's
      // settings (Linux): without them its ~45 threads each hoard freed memory
      // (390 MB of it on the production server, 2026-12-22).
      env: { NODE_ENV: "production", UV_THREADPOOL_SIZE: "16", ...mallocEnv() },
    },
  ],
};
