// Runs INSIDE the private instance (probe /exec): no new background job over the library's
// files is let in from here on. The first pass over a made-up library of 10,000 files takes
// hours; a settled server has it behind it.
module.exports = (arg, ctx) => { ctx.req("src/media/cpuwork").background.gate = () => new Promise(() => {}); return true; };
