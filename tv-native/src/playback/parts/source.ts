// What the native player is given: the address, how much it keeps ahead, the headers. The library folds
// all of it into ONE source object, and a new object is a new source that starts at zero: so nothing
// here may be made again while the address is the same.
import {useMemo} from 'react';
import {SelectedTrack, SelectedTrackType} from 'react-native-video';
import {assetUrl, mediaHeaders} from '../../api';
import {deviceInfo} from '../../perfTier';
import {fileAt, streamKbpsOf} from '../lineRoom';
import {lowRamBuffers} from '../memCap';
import {tuning, TUNING_DEFAULTS} from '../tuning';
import {PHONE, Session} from '../session';

// Deep: a busy Wi-Fi moment or a seeking disk must not become a stall.
const BUFFER = {
  minBufferMs: 50000,
  maxBufferMs: 120000,
  bufferForPlaybackMs: 2000,
  bufferForPlaybackAfterRebufferMs: 8000,
  backBufferDurationMs: 30000,
};
// On a box with little memory the same times, but it stops filling at a share of the app's memory and
// keeps less behind. Below 8 s ahead it goes on loading whatever the memory says (patched in the
// library: a buffer that can never reach its own threshold would stall for good).
const BUFFER_LOW_RAM = {
  ...BUFFER,
  backBufferDurationMs: 10000,
  maxHeapAllocationPercent: 0.45,
  minBufferMemoryReservePercent: 0.1,
};
// One object for each distinct setting, ever.
const tunedBuffers = new Map<string, Record<string, number>>();
const buffersFor = (lowRam: boolean, bytesPerSec: number) => {
  const base = lowRam ? BUFFER_LOW_RAM : BUFFER;
  const t = tuning();
  const cap = lowRam
    ? lowRamBuffers(t, {memoryClassMb: deviceInfo()?.memoryClass || 0, bytesPerSec, backBufferMs: BUFFER_LOW_RAM.backBufferDurationMs})
    : null;
  const same =
    t.startBufferMs === TUNING_DEFAULTS.startBufferMs &&
    t.rebufferMs === TUNING_DEFAULTS.rebufferMs &&
    (!cap || (cap.heapShare === BUFFER_LOW_RAM.maxHeapAllocationPercent && cap.backBufferMs === BUFFER_LOW_RAM.backBufferDurationMs));
  if (same) return base;
  const key = `${lowRam ? 1 : 0}|${t.startBufferMs}|${t.rebufferMs}|${cap ? `${cap.heapShare}|${cap.backBufferMs}` : ''}`;
  let made = tunedBuffers.get(key);
  if (!made) {
    made = {...base, bufferForPlaybackMs: t.startBufferMs, bufferForPlaybackAfterRebufferMs: t.rebufferMs};
    if (cap) {
      made.maxHeapAllocationPercent = cap.heapShare;
      made.backBufferDurationMs = cap.backBufferMs;
    }
    tunedBuffers.set(key, made);
  }
  return made;
};

// A stream only trickles at first: patient, instead of an error on the first slow piece.
const MIN_LOAD_RETRY = 50;

// The film's own subtitles stay off in the native player: they are drawn here, in the person's look,
// and an MKV's default track would be a second copy under them.
export const NO_NATIVE_TEXT: SelectedTrack = {type: SelectedTrackType.DISABLED};

// (by the rate of what plays: the lighter picture of a heavy film leaves room for more of it)
const buffersOf = (p: Session) => buffersFor(p.lowRam, streamKbpsOf(p.s.onServer ? p.codec : '', fileAt(p.s.uri, p.s.item)) * 125);
/** Seconds of film the player keeps behind the picture. */
export const keptBehind = (p: Session) => buffersOf(p).backBufferDurationMs / 1000;

export const useSource = (p: Session) => {
  const {uri} = p.s;
  return useMemo(() => {
    if (!uri) return undefined;
    const it = p.s.item;
    return {
      uri,
      headers: mediaHeaders(),
      bufferConfig: buffersOf(p),
      minLoadRetryCount: MIN_LOAD_RETRY,
      // only for the address it was made for: the same file again after an error comes with its own place
      ...(p.startAt && p.startAt.uri === uri ? {startPosition: p.startAt.ms} : {}),
      // what the phone's lock screen shows
      ...(PHONE
        ? {
            metadata: {
              title: it?.showTitle || p.title,
              subtitle: it?.season != null ? `S${it.season} E${it.episode}${p.epTitle ? ` · ${p.epTitle}` : ''}` : it?.year ? String(it.year) : '',
              artist: 'Aurora',
              imageUri: assetUrl(it?.cover || it?.backdrop || p.stream?.cover || null) || undefined,
            },
          }
        : {}),
    };
  }, [p, uri]);
};
