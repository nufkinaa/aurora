// pm2's process definition, for hosts that run Aurora under pm2:
//   pm2 start ecosystem.config.js && pm2 save
// Aurora's own keeper (scripts/keeper.js, docs/operations.md) is the better
// supervisor where nothing is installed yet: it also restarts a server that
// hangs. Never run both: two servers would fight over the port.
module.exports = {
  apps: [
    {
      name: "aurora",
      script: "server.js",
      cwd: __dirname,
      autorestart: true,
      restart_delay: 3000, // breathe between crash-restarts
      max_restarts: 50, // within pm2's default 15s window counter
      min_uptime: "10s", // a death inside 10s of boot is a crash, and counts
      // Recycle if something leaks badly. MUST carry a unit: pm2 parses this
      // with the `bytes` library, so a bare "15" means fifteen BYTES and the app
      // would restart-loop the instant it booted. It reads ~160 MB streaming.
      max_memory_restart: "1500M",
      kill_timeout: 8000, // let jsonstore flush on SIGINT before force-kill
      // libuv's threadpool serves all file I/O, DNS and async crypto, four at a
      // time by default. 16 leaves room when a network drive stops answering.
      // Read once at start, so it has to be set here.
      env: { NODE_ENV: "production", UV_THREADPOOL_SIZE: "16" },
    },
  ],
};
