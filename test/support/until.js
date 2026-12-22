// Wait for something to become true, not for time to pass.
//   const v = await until(() => store.get("x"), "x is kept");
"use strict";
module.exports = async (fn, what = "", ms = 60000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what || fn}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
