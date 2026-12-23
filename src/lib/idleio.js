// Linux: a process's reads and writes come after everybody else's (ionice, the idle I/O
// class). Starting a program makes the kernel copy this server's memory map: 3 to 10 ms at
// 700 MB in which nobody is answered, for every picture, subtitle and film that is worked on
// in the background. So one small shell is started once and told the process numbers; it
// ends with the server, whose end of the pipe goes.
"use strict";
const { spawn } = require("child_process");

const deps = {
  platform: process.platform,
  start: () => spawn("sh", ["-c", "while read -r pid; do ionice -c 3 -p \"$pid\"; done"], { stdio: ["pipe", "ignore", "ignore"] }),
};

let shell = null;
const idleIo = (pid) => {
  if (deps.platform !== "linux" || !(pid > 0)) return;
  try {
    if (!shell) {
      const c = (shell = deps.start());
      const over = () => { if (shell === c) shell = null; };
      c.once("error", over);
      c.once("exit", over);
      c.stdin.on("error", over);
      c.unref();
      c.stdin.unref();
    }
    shell.stdin.write(`${pid}\n`);
  } catch {} // decoration: never an error
};

module.exports = { idleIo, _internals: { deps } };
