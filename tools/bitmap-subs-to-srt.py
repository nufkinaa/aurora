# Convert embedded BITMAP subtitles (dvd_subtitle / hdmv_pgs) to a synced .srt
# using ffmpeg to render each subtitle image and Tesseract to OCR the text.
#
# Usage:
#   python tools/bitmap-subs-to-srt.py "E:\path\to\video.mp4" [track_index] [lang]
#
# Writes "<video name>.srt" next to the video (won't overwrite an existing one).
# Timings come from the embedded track itself, so the result is perfectly
# synced to that exact video file.

import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

FPS = 2  # frames per second sampled from the rendered subtitle overlay

def find_tesseract():
    exe = shutil.which("tesseract")
    if exe:
        return exe
    default = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    if os.path.exists(default):
        return default
    sys.exit("tesseract not found - install it (winget install UB-Mannheim.TesseractOCR)")

def probe(video, track):
    # Subtitle stream geometry (the canvas the bitmaps are positioned on)
    out = subprocess.run(
        ["ffprobe", "-v", "quiet",
         "-show_entries", "stream=codec_type,width,height,codec_name", "-of", "json", video],
        capture_output=True, text=True, check=True).stdout
    streams = json.loads(out)["streams"]
    subs = [s for s in streams if s.get("codec_type") == "subtitle"]
    if track >= len(subs):
        sys.exit(f"no subtitle stream s:{track} in {video}")
    st = subs[track]
    w, h = st.get("width"), st.get("height")
    if not (w and h) and st.get("codec_name") == "hdmv_pgs_subtitle":
        # a Blu-ray's track says its canvas only inside, at the head of its first picture
        sup = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", video, "-map", f"0:s:{track}",
             "-c", "copy", "-frames:s", "1", "-f", "sup", "-"],
            capture_output=True).stdout
        if sup[10:11] == b"\x16":
            w, h = struct.unpack(">HH", sup[13:17])
    if not (w and h):
        w, h = next(((s["width"], s["height"]) for s in streams
                     if s.get("codec_type") == "video" and s.get("width")), (720, 480))

    # One packet per subtitle event, with exact pts + duration
    out = subprocess.run(
        ["ffprobe", "-v", "quiet", "-select_streams", f"s:{track}",
         "-show_packets", "-of", "json", video],
        capture_output=True, text=True, check=True).stdout
    packets = json.loads(out)["packets"]

    events = []
    for i, p in enumerate(packets):
        if "pts_time" not in p:
            continue
        start = float(p["pts_time"])
        dur = float(p.get("duration_time") or 4.0)
        end = start + min(dur, 7.0)
        if i + 1 < len(packets) and "pts_time" in packets[i + 1]:
            end = min(end, float(packets[i + 1]["pts_time"]) - 0.05)
        if end > start:
            events.append([start, end])
    return w, h, events

def render_and_grab_frames(video, track, w, h, events, tmpdir):
    """Render subs on a black canvas (negated -> dark text on white), stream
    raw grayscale frames, and save one frame per subtitle event as PGM."""
    last_end = events[-1][1] + 2
    # frame index to grab for each event: the first one that has it (the one before
    # still shows nothing, or the line before)
    wanted = {}
    for n, (start, end) in enumerate(events):
        frame = math.ceil(start * FPS + 0.02)
        if frame / FPS < end:
            wanted.setdefault(frame, []).append(n)

    filter_graph = (
        f"color=c=black:s={w}x{h}:r={FPS}[bg];"
        f"[bg][0:s:{track}]overlay=shortest=1[ov];"
        f"[ov]negate,format=gray[out]"
    )
    said = tempfile.TemporaryFile()
    proc = subprocess.Popen(
        ["ffmpeg", "-v", "error", "-canvas_size", f"{w}x{h}", "-i", video,
         "-filter_complex", filter_graph, "-map", "[out]",
         "-t", str(last_end), "-f", "rawvideo", "-pix_fmt", "gray", "-"],
        stdout=subprocess.PIPE, stderr=said)

    frame_size = w * h
    saved = {}
    idx = 0
    max_idx = max(wanted)
    while idx <= max_idx:
        frame = proc.stdout.read(frame_size)
        if len(frame) < frame_size:
            break
        if idx in wanted:
            for n in wanted[idx]:
                path = crop_and_save_pgm(frame, w, h, os.path.join(tmpdir, f"ev{n:04d}.pgm"))
                if path:
                    saved[n] = path
        idx += 1
    proc.stdout.close()
    code = proc.wait()
    said.seek(0)
    said = said.read().decode("utf-8", "replace")[-4000:]
    # Its drive dropped out, or ffmpeg was ended: subtitles that stop half way would stay
    # so, an .srt beside a film is never written again. (ffmpeg ends with 0 when a file
    # cannot be read on, and says so only in words: src/media/cutshort.js.)
    if idx <= max_idx and (code != 0 or re.search(
            r"Input/output error|Error (?:during )?demuxing[^\n]*: (?!Invalid data)", said)):
        sys.exit(f"the film could not be read to its end: {said.strip()[-200:] or code}")
    return saved

def crop_and_save_pgm(frame, w, h, path):
    """Crop to the text bounding box (dark pixels on white) and save as PGM.
    Returns None if the frame is blank (e.g. a 'clear subtitle' packet)."""
    rows = [y for y in range(h) if min(frame[y * w:(y + 1) * w]) < 100]
    if len(rows) < 3:
        return None
    y0, y1 = max(rows[0] - 20, 0), min(rows[-1] + 20, h - 1)

    cols = [x for x in range(0, w, 4) if min(frame[y0 * w + x:(y1 + 1) * w:w]) < 100]
    if not cols:
        return None
    x0, x1 = max(cols[0] - 24, 0), min(cols[-1] + 24, w - 1)

    cw, ch = x1 - x0 + 1, y1 - y0 + 1
    body = b"".join(frame[y * w + x0:y * w + x0 + cw] for y in range(y0, y1 + 1))
    with open(path, "wb") as f:
        f.write(b"P5\n%d %d\n255\n" % (cw, ch) + body)
    return path

def ocr_image(tesseract, path, lang):
    out = subprocess.run(
        [tesseract, path, "stdout", "--psm", "6", "-l", lang],
        capture_output=True, text=True, encoding="utf-8", errors="replace")
    return clean_text(out.stdout or "")

def clean_text(text):
    lines = []
    for line in text.splitlines():
        line = line.replace("|", "I").replace("‘", "'").replace("’", "'")
        line = re.sub(r"\s+", " ", line).strip()
        line = re.sub(r"^[~_\-=.,'\"]+$", "", line)  # junk-only lines
        if line:
            lines.append(line)
    return "\n".join(lines)

def fmt_time(t):
    ms = int(round(t * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"

def main():
    # (a film's name can hold letters this console's code page has not: no reason to fail)
    sys.stdout.reconfigure(errors="replace")
    if len(sys.argv) < 2:
        sys.exit(__doc__ or "usage: bitmap-subs-to-srt.py <video> [track] [lang]")
    video = sys.argv[1]
    track = int(sys.argv[2]) if len(sys.argv) > 2 else 0
    lang = sys.argv[3] if len(sys.argv) > 3 else "eng"

    srt_path = os.path.splitext(video)[0] + ".srt"
    if os.path.exists(srt_path):
        sys.exit(f"refusing to overwrite existing {srt_path}")

    tesseract = find_tesseract()
    w, h, events = probe(video, track)
    print(f"{len(events)} subtitle events, canvas {w}x{h}")

    with tempfile.TemporaryDirectory() as tmpdir:
        print("rendering subtitle bitmaps (one ffmpeg pass)...")
        saved = render_and_grab_frames(video, track, w, h, events, tmpdir)
        print(f"{len(saved)} events have visible text, running OCR...")

        with ThreadPoolExecutor(max_workers=6) as pool:
            texts = dict(zip(saved.keys(), pool.map(
                lambda p: ocr_image(tesseract, p, lang), saved.values())))

    entries = []
    for n, (start, end) in enumerate(events):
        text = texts.get(n, "")
        if text:
            entries.append((start, end, text))

    # (an empty file would be the film's subtitle from then on)
    if not entries:
        sys.exit("no text could be read off the pictures")

    # (whole or not at all: a full disk left half of it there for good)
    part = srt_path + ".part"
    try:
        with open(part, "w", encoding="utf-8") as f:
            for i, (start, end, text) in enumerate(entries, 1):
                f.write(f"{i}\n{fmt_time(start)} --> {fmt_time(end)}\n{text}\n\n")
        os.replace(part, srt_path)
    except OSError:
        if os.path.exists(part):
            os.remove(part)
        raise

    print(f"wrote {len(entries)} cues -> {srt_path}")

if __name__ == "__main__":
    main()
