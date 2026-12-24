// A stand-in for an APK: a zip with the one file the server reads out of a real one, the
// binary AndroidManifest.xml that names the package and its version.
"use strict";
const { zip } = require("../../tools/app-profile");

const u16 = (...n) => { const b = Buffer.alloc(n.length * 2); n.forEach((v, i) => b.writeUInt16LE(v, i * 2)); return b; };
const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32LE(v >>> 0, i * 4)); return b; };
const chunk = (type, head, body) => Buffer.concat([u16(type, 8 + head.length), u32(8 + head.length + body.length), head, body]);

const manifest = ({ versionName, versionCode, packageName }) => {
  const words = ["manifest", "versionCode", "versionName", "package", versionName, packageName];
  const texts = words.map((w) => Buffer.concat([u16(w.length), Buffer.from(w, "utf16le"), u16(0)]));
  let at = 0;
  const starts = texts.map((t) => { const s = at; at += t.length; return s; });
  const pool = chunk(0x0001, u32(words.length, 0, 0, 28 + 4 * words.length, 0), Buffer.concat([u32(...starts), ...texts]));
  const NONE = 0xffffffff;
  const attr = (name, text, type, data) => Buffer.concat([u32(NONE, name, text), u16(8), Buffer.from([0, type]), u32(data)]);
  const element = chunk(0x0102, u32(1, NONE), Buffer.concat([u32(NONE, 0), u16(20, 20, 3, 0, 0, 0), attr(1, NONE, 0x10, versionCode), attr(2, 4, 0x03, 4), attr(3, 5, 0x03, 5)]));
  return chunk(0x0003, Buffer.alloc(0), Buffer.concat([pool, element]));
};

module.exports = { apk: (facts) => zip([["AndroidManifest.xml", manifest(facts)]]) };
