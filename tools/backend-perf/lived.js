#!/usr/bin/env node
// A data folder that has been LIVED IN: the dataset's household as an Aurora leaves it
// after a few minutes (stores moved into their databases, caches made, walk saved). The
// plain dataset is a first start ever, which a real server has once; with the environment
// variable EFF_LIVED=1 every other tool starts from this one.
//
//   [EFF_SIZE=3tb] node tools/backend-perf/lived.js [--ref <commit>] [--seconds 150]
const fs = require("fs");
const path = require("path");
const dataset = require("./dataset");
const { start } = require("./instance");
const { arg, sleep } = require("./lib");

(async () => {
  delete process.env.EFF_LIVED;
  const ds = dataset.build();
  const srv = await start({ ds, ref: arg("ref") || undefined, probe: "light", keepRoot: true });
  await sleep(20000);
  for (let i = 0; i < ds.sessions.length; i++) await (await fetch(`${srv.url}/api/home?profile=${srv.profile(i)}`, { headers: srv.session(i) })).arrayBuffer();
  await sleep(1000 * +arg("seconds", 150));
  await srv.stop();
  const to = `${ds.seedDir}-lived`;
  fs.rmSync(to, { recursive: true, force: true });
  // (put there whole: half a household looks like one)
  dataset.whole(to, ".dataset.json", (at) => {
    fs.cpSync(path.join(srv.root, "data"), at, { recursive: true, filter: (f) => !/[\\/]cache[\\/]blur$/.test(f) && !/\.aurora-owner\.json$/.test(f) });
    fs.copyFileSync(path.join(ds.seedDir, ".dataset.json"), path.join(at, ".dataset.json"));
  });
  fs.rmSync(srv.root, { recursive: true, force: true });
  console.log(to);
})().catch((e) => { console.error(e); process.exit(1); });
