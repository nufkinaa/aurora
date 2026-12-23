// Loaded into a private instance before the server's own code (lib.js `cores`): it, and every
// ffmpeg it starts, may use the machine's first TTFF_CORES CPU threads only.
"use strict";
const n = Number(process.env.TTFF_CORES) || 0;
if (n > 0) {
  const run = (cmd, args) => { try { require("child_process").execFileSync(cmd, args, { windowsHide: true, stdio: "ignore" }); } catch {} };
  if (process.platform === "win32") run("powershell", ["-NoProfile", "-Command", `(Get-Process -Id ${process.pid}).ProcessorAffinity = ${2 ** n - 1}`]);
  else run("taskset", ["-a", "-p", "-c", `0-${n - 1}`, String(process.pid)]);
}
