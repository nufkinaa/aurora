// H.264 copied into MPEG-TS: every keyframe with the headers that say how the picture is
// decoded (SPS and PPS). ffmpeg writes them in front of IDR pictures only, and for some
// files only in front of the first: a piece without them shows nothing to a player that
// begins there. (fMP4 has them in its init file, an encode in every keyframe.)
module.exports = ["-bsf:v", "h264_mp4toannexb,dump_extra=freq=keyframe"];
