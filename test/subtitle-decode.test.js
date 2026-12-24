// The server's subtitle reader (media/subtitles.js decodeSubtitle): what a
// sidecar file's bytes say, whatever it was saved as. UTF-16 was missing
// until 1.15.45 — Troy (2004).English.srt (UTF-16LE with a BOM) reached every
// player and Clipwave as "яю1" with no cues.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { decodeSubtitle, srtToVtt } = require("../src/media/subtitles");

const SRT = "1\r\n00:00:01,000 --> 00:00:02,500\r\nHello שלום\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nПривет\r\n";
const be = (s) => { const le = Buffer.from(s, "utf16le"); const out = Buffer.alloc(le.length); for (let i = 0; i < le.length; i += 2) { out[i] = le[i + 1]; out[i + 1] = le[i]; } return out; };

test("UTF-16 with a byte-order mark, little and big endian", () => {
  assert.equal(decodeSubtitle(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(SRT, "utf16le")])), SRT);
  assert.equal(decodeSubtitle(Buffer.concat([Buffer.from([0xfe, 0xff]), be(SRT)])), SRT);
});

// (a browser takes "00:00:02.500" only, and leaves out a line timed otherwise)
test("times with a digit too few, as some files have them, are written out", () => {
  const vtt = srtToVtt("1\n00:00:0,500 --> 00:00:2,00\nLine one, at 0:01:02,5\n\n2\n0:00:03 --> 0:01:04,5\nLine two\n\n3\n00:01:05.250 --> 00:01:06,000 X1:1\nLine three\n");
  assert.deepEqual(vtt.match(/^.*-->.*$/gm), ["00:00:00.500 --> 00:00:02.000", "00:00:03.000 --> 00:01:04.500", "00:01:05.250 --> 00:01:06.000 X1:1"]);
  assert.match(vtt, /at 0:01:02,5/, "the words stay as they are");
});

test("UTF-16 without a mark is told by its zero bytes", () => {
  assert.equal(decodeSubtitle(Buffer.from(SRT, "utf16le")), SRT);
  assert.equal(decodeSubtitle(be(SRT)), SRT);
});

test("what it read before still reads the same: UTF-8 (with a BOM), Windows-1255", () => {
  assert.equal(decodeSubtitle(Buffer.from(SRT, "utf8")), SRT);
  assert.equal(decodeSubtitle(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(SRT, "utf8")])), SRT);
  const heb = Buffer.from([0x31, 0x0a, 0xf9, 0xec, 0xe5, 0xed]); // "1\nשלום" in Windows-1255
  assert.equal(decodeSubtitle(heb), "1\nשלום");
});

test("an old French, Spanish or English file (Windows-1252): its accents are no Hebrew letters", () => {
  for (const line of ["Où est ton fiancé ? Il a été arrêté à Genève.", "Señor, mañana habrá más.", "He's my fiancé.", "Perché? È più tardi."]) {
    const srt = SRT.split("Hello")[0] + line + "\r\n";
    assert.equal(decodeSubtitle(Buffer.from(srt, "latin1")), srt);
  }
  // Hebrew and Russian with Latin words among them stay what they are
  const cp = { "windows-1255": "הוא ראה את Star Wars ב-DVD, אמא", "windows-1251": "Он смотрел Star Wars на DVD, мама" };
  for (const [page, line] of Object.entries(cp)) {
    const all = new TextDecoder(page).decode(Uint8Array.from({ length: 256 }, (_, i) => i));
    assert.equal(decodeSubtitle(Buffer.from([...line].map((c) => all.indexOf(c)))), line);
  }
});

test("a UTF-8 file with one stray byte in it stays readable", () => {
  const lines = "שלום לך, מה שלומך היום?\r\n".repeat(5);
  const broken = Buffer.concat([Buffer.from(lines), Buffer.from([0xe9]), Buffer.from("\r\nПривет\r\n")]);
  assert.equal(decodeSubtitle(broken), `${lines}\ufffd\r\nПривет\r\n`);
  // (cut off in the middle of its last letter)
  assert.equal(decodeSubtitle(Buffer.from(lines + "ש").subarray(0, -1)), `${lines}\ufffd`);
});

test("a UTF-16 SRT becomes cues", () => {
  const vtt = srtToVtt(decodeSubtitle(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(SRT, "utf16le")])));
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /00:00:01\.000 --> 00:00:02\.500\r?\nHello שלום/);
});

test("the marks a file carries for other players are not printed as words", () => {
  const vtt = srtToVtt("1\n00:00:01,000 --> 00:00:02,500\n{\\an8}<i>My words are lazy</i>\n\n2\n00:00:03,000 --> 00:00:04,000\n<font color=\"#fff\">Hello</font> {you}\n");
  assert.match(vtt, /\n<i>My words are lazy<\/i>\n/);
  assert.match(vtt, /\nHello \{you\}\n/);
});
