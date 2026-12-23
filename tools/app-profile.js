#!/usr/bin/env node
// node tools/app-profile.js <app.apk> <app-release.dm> <public/aurora-tv.dm>
//
// What Android compiles while it installs an update (UpdateProfile.kt): Gradle writes the list beside the
// APK (build/outputs/apk/release/baselineProfiles/0/*.dm, from src/main/baseline-prof.txt). Here it gets the
// name and the number of the build it belongs to, which some devices ask for and the server checks before
// it hands it out (lib/tvapp.js).
const fs = require("fs");
const zlib = require("zlib");
const apkinfo = require("../src/lib/apkinfo");

const crcOf = (buf) => {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
};
// A zip of a few small files, stored or deflated.
const zip = (files) => {
  const parts = [], central = [];
  let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), packed = zlib.deflateRawSync(data), crc = crcOf(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8); head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc, 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); head.copy(c, 6, 4, 30); c.writeUInt32LE(at, 42);
    parts.push(head, n, packed); central.push(c, n);
    at += 30 + n.length + packed.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
};

const make = (apk, dm, out) => {
  const info = apkinfo.read(apk, { hash: false });
  if (info.error) throw new Error(info.error);
  const read = apkinfo.fileIn(dm);
  const manifest = Buffer.from(JSON.stringify({ packageName: info.package, versionCode: info.versionCode }));
  fs.writeFileSync(out, zip([["manifest.json", manifest], ["primary.prof", read("primary.prof")], ["primary.profm", read("primary.profm")]]));
  return info;
};

module.exports = { make, zip };
if (require.main === module) {
  const [apk, dm, out] = process.argv.slice(2);
  if (!out) { console.error("node tools/app-profile.js <app.apk> <app-release.dm> <out.dm>"); process.exit(2); }
  const { package: name, versionName, versionCode } = make(apk, dm, out);
  console.log(`${out}: ${name} ${versionName} (${versionCode}), ${fs.statSync(out).size} bytes`);
}
