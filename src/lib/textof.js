// The text of a file that people write by hand (config.json, .env): Notepad and PowerShell
// can put an invisible mark in front, and PowerShell's ">" writes two bytes a letter.
"use strict";
module.exports = (buf) => new TextDecoder(buf[0] === 0xff && buf[1] === 0xfe ? "utf-16le" : "utf-8").decode(buf);
