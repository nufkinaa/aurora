// Is every size that was asked for made? (false while any is waiting or being made)
module.exports = (arg, ctx) => { const v = ctx.req("src/lib/imgvariant")._internals; return !v.queue.length && !v.inflight.size; };
