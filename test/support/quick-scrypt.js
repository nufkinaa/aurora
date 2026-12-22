// Password hashes at a thirtieth of scrypt's cost, in the tests' processes only
// (loaded by setup.js, and by test/ui/support/server-preload.js in the private
// server): the suite makes and checks hundreds of them, 80 ms of processor each.
const crypto = require("crypto");
const real = crypto.scrypt;
crypto.scrypt = (password, salt, length, options, done) =>
  typeof options === "function" ? real(password, salt, length, { cost: 512 }, options) : real(password, salt, length, { ...options, cost: 512 }, done);
