// In the server (evening.js): a scan of the library, a file that lands, and what became of the kept answers.
module.exports = async ({ what, file }, ctx) => {
  const scanner = ctx.req("src/media/scanner");
  const t = performance.now();
  if (what === "scan") await scanner.scanAsync();
  if (what === "landing") {
    await scanner.scanOf(file);
    if (!scanner.idForPath(file)) throw new Error("the file is not in the library");
  }
  if (what === "kept") return Object.fromEntries([...ctx.req("src/lib/answermemo").pools].map((p) => [p.name, p.stats]));
  return { ms: Math.round(performance.now() - t) };
};
