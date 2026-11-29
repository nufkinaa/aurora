#!/bin/sh
# Streaming round 3 (docs/qa/streaming-round-3/web.md): far seeks and the standard
# seek set on 8, 5 and 3 Mbit/s, the H.264 ladder (jit), the HEVC-copy ladder (hevc)
# and the copy-first MP4 (mp4), for one build — rule zero: every cell at least as
# good as master.
#
#   sh tools/stream-net-rig/round3.sh <label> [--tree E:/frozen/master] [--set k=v ...] [sets...]
#
# sets: far seek drop (default: far seek). Rows go to .runs/<label>-<set>.jsonl.
set -e
L="$1"; shift
EXTRA=""
while [ $# -gt 0 ]; do
  case "$1" in
    --tree) EXTRA="$EXTRA --tree $2"; shift 2 ;;
    --set) EXTRA="$EXTRA --set $2"; shift 2 ;;
    *) break ;;
  esac
done
SETS="${*:-far seek}"
export MSYS_NO_PATHCONV=1
R="node tools/stream-net-rig/run.js $EXTRA"
SEEKS="seek@20:+10,seek@35:0.5,seek@55:-10,seek@70:0.15"
FAR="seek@20:0.23,seek@38:0.62,seek@56:0.37,seek@74:0.81"
for s in $SETS; do
  case "$s" in
    far) $R --label "$L-far" --profiles 8M,5M,3M --titles jit,hevc,mp4 --runs 2 --watch 100 --events "$FAR" ;;
    seek) $R --label "$L-seek" --profiles 8M,5M,3M --titles jit,hevc,mp4 --runs 2 --watch 100 --events "$SEEKS" ;;
    drop) $R --label "$L-drop" --profiles drop --titles jit,hevc,mp4 --runs 2 --watch 150 --at mp4=390,hevc=546,jit=218 ;;
  esac
done
