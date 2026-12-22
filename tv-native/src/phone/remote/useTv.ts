// A TV as the remote shows it: one step ahead of it. A press is drawn at once, and an older word from the
// TV does not take it back while ours is on its way.
import {useEffect, useRef, useState} from 'react';
import type {RemoteState} from '../../remote/protocol';
import {uiHit} from '../../telemetry';
import {showToast} from '../../toast';
import {phoneNative} from '../native';
import {command, Device} from './controller';
import {livePosition} from './playOnTv';
import {skipTo} from './remoteRules';

const SEEK_HOLDS_MS = 3000;
const SKIP_HOLDS_MS = 2500;

export function useTv(d: Device | null, state: RemoteState | null) {
  const now = state?.now || null;
  const v = useRef({id: '', position: 0, at: 0, duration: 0, paused: true, buffering: false, muted: false, heldTo: 0, toggling: false, muting: false}).current;
  const [, draw] = useState(0);

  const heard = useRef<RemoteState | null>(null);
  if (state !== heard.current) {
    heard.current = state;
    if (now) {
      if (v.id !== now.id || Date.now() > v.heldTo) {
        v.position = now.position || 0;
        v.at = d?.heardAt || Date.now();
      }
      v.id = now.id;
      v.duration = now.duration || 0;
      v.buffering = !!now.buffering;
      if (!v.toggling) v.paused = !!now.paused;
    } else v.id = '';
    if (!v.muting) v.muted = !!state?.volume?.muted;
  }

  const live = useRef({d, gone: false});
  live.current.d = d;
  useEffect(() => () => void (live.current.gone = true), []);

  const [tv] = useState(() => {
    const redraw = () => {
      if (!live.current.gone) draw(n => n + 1);
    };
    const buzz = () => phoneNative.haptic('tick');
    const at = () => livePosition(v, v.at);
    const cmd = async (what: string, args: Record<string, unknown> = {}) => {
      const to = live.current.d;
      if (!to) return {ok: false};
      const r = await command(to.deviceId, what, args);
      if (!r.ok && r.error !== 'slow-down') showToast(r.message || "That didn't work");
      return r;
    };
    // (it stays where it was put until the TV is there too)
    const land = (to: number, ms: number) => {
      v.position = to;
      v.at = Date.now();
      v.heldTo = v.at + ms;
      redraw();
    };
    return {
      cmd,
      at,
      toggle: async () => {
        buzz();
        v.position = at();
        v.at = Date.now();
        const was = v.paused;
        v.paused = !was;
        v.toggling = true;
        redraw();
        const r = await cmd('toggle');
        v.toggling = false;
        if (!r.ok) v.paused = was;
        redraw();
      },
      mute: async () => {
        buzz();
        const was = v.muted;
        v.muted = !was;
        v.muting = true;
        redraw();
        const r = await cmd('mute', {on: v.muted});
        v.muting = false;
        if (!r.ok) v.muted = was;
        redraw();
      },
      skip: (by: number) => {
        buzz();
        land(skipTo(at(), by, v.duration), SKIP_HOLDS_MS);
        cmd('skip', {by});
      },
      seek: (to: number) => {
        uiHit('remote.seek', 'touch');
        buzz();
        land(to, SEEK_HOLDS_MS);
        cmd('seek', {to: Math.round(to * 10) / 10});
      },
      press: (key: string) => {
        buzz();
        cmd('key', {key});
      },
      volume: (step: 1 | -1) => {
        buzz();
        cmd('volume', {step});
      },
    };
  });
  return {...tv, d, paused: v.paused, muted: v.muted, duration: v.duration, still: v.paused || v.buffering};
}
export type Tv = ReturnType<typeof useTv>;
