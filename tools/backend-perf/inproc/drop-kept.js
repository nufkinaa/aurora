// Every kept answer (lib/answermemo.js) is forgotten.
module.exports = (arg, ctx) => { let n = 0; for (const p of ctx.req("src/lib/answermemo").pools) n += p.clear(); return n; };
