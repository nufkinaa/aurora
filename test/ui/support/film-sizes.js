"use strict";
// A test clip is smaller than any copy that could be made of it, so nobody would be asked how big a
// download should be. Here its own file is said to be larger than its copies, as a film's is.
// (in the page: its service worker answers before a route of Playwright's would)
module.exports = () => {
  const real = window.fetch;
  window.fetch = async (what, ...rest) => {
    const r = await real(what, ...rest);
    if (!String((what && what.url) || what).includes("/api/offline/options/") || !r.ok) return r;
    const said = await r.json();
    const own = (said.options || []).find((o) => o.quality === "original");
    if (own) own.sizeBytes = Math.max(own.sizeBytes, 1 + Math.max(...said.options.map((o) => o.sizeBytes || 0)));
    return new Response(JSON.stringify(said), { status: r.status, headers: { "content-type": "application/json" } });
  };
};
