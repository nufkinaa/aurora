// Was a film read to its end? A drive that drops out while ffmpeg reads (a cable pulled, a
// share gone, a bad disk) ends the film there, and ffmpeg calls that a success (exit 0): what
// it made is half of the film. It says so in words only: "Error demuxing input file 0:
// Input/output error" (6), "Error during demuxing: …" (7), "<file>: Input/output error" (4).
// A film whose own file is damaged ("Invalid data") plays no further than that either: what
// was made of it is whole.
//   said   what ffmpeg wrote on stderr (its end: this comes last)
"use strict";
module.exports = (said) => /Input\/output error|Error (?:during )?demuxing[^\n]*: (?!Invalid data)/.test(said);
