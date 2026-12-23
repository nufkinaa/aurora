// The remote. On a clean picture: LEFT and RIGHT move through the film, OK pauses, UP opens the subtitles
// and the sound, DOWN the episodes. With the bar up the arrows move the marker only while it holds
// focus: the arrow also moves the focus, and that cannot be stopped, so anywhere else it would do both.
import {useEffect, useRef} from 'react';
import {BackHandler, useTVEventHandler} from 'react-native';
import {acceptTvEvent, noteKey, pressMovedFocus} from '../../focus';
import {overlayOpen} from '../../overlay';
import {nextHost, party} from '../../party';
import {backAction} from '../../playerRules';
import {PHONE, Session} from '../session';
import {hasEpisodes} from './label';

const LEAVE_AGAIN_MS = 6000;

export const useKeys = (p: Session) => {
  // nothing plays, and a page says why
  const dead = () => !!(p.s.error || p.s.loadErr);
  // something else has the remote: a panel, an offer, a card
  const taken = () => dead() || !!(p.s.panel || p.s.upNext || p.s.series || p.s.how || p.s.ended || p.s.slow || p.s.stop);

  useTVEventHandler((evt: {eventType: string; eventKeyAction?: number | string}) => {
    // (a player under another screen hears every key too)
    if (!p.navigation.isFocused()) return;
    noteKey(evt);
    const t = evt.eventType;
    // A held arrow: once when it is known to be held, once when it comes up. Before the filter that
    // makes one event of one press, which would eat the release of a short hold.
    if (!PHONE && (t === 'longLeft' || t === 'longRight')) {
      if (Number(evt.eventKeyAction) === 1) return p.scrubRelease();
      p.lastTouch = Date.now();
      if (overlayOpen() || taken() || !p.s.pictured) return;
      if (!p.s.controls || p.zone === 'scrub' || p.zone === 'skip') return p.scrubHold(t === 'longRight' ? 1 : -1);
      return p.show();
    }
    // (LEFT and RIGHT are answered as they come up: only then is it known whether they were held)
    const side = t === 'left' || t === 'right';
    if (side ? Number(evt.eventKeyAction) === 0 : !acceptTvEvent()) return;
    p.scrubStopGlide();
    if (dead()) return; // (nothing to pause, and nowhere to go)
    p.lastTouch = Date.now();
    if (overlayOpen()) return; // the remote is the sheet's
    // (a film that stopped has nothing to pause: asked for again)
    if (p.s.stop && (t === 'playPause' || t === 'play')) return p.tryAgain();
    // (a remote may send play and pause apart, not only the one key for both)
    if (t === 'playPause' || (t === 'pause' && !p.s.paused) || (t === 'play' && p.s.paused)) return p.toggle();
    if (t === 'play' || t === 'pause') return;
    const move = (dir: 1 | -1) => (PHONE ? p.skip(dir) : p.scrubTap(dir));
    if (t === 'fastForward' || t === 'rewind') return move(t === 'rewind' ? -1 : 1);
    if (taken() || (!PHONE && !p.s.pictured)) return;
    if (t === 'menu' && !PHONE) return p.open('gear');
    if (!p.s.controls) {
      if (t === 'left' || t === 'right') return move(t === 'right' ? 1 : -1);
      if (t === 'select') {
        // a button over the film has the focus: the press is its own
        if (p.zone === 'skip' || p.zone === 'note') return;
        return p.toggle();
      }
      // (up or down to such a button, or back from it)
      if (!PHONE && (t === 'up' || t === 'down') && pressMovedFocus()) return;
      if (t === 'up' && !PHONE) return p.open('sound');
      if (t === 'down' && !PHONE && hasEpisodes(p)) return p.open('episodes');
      return p.show();
    }
    if (p.zone === 'skip' && (t === 'left' || t === 'right')) return move(t === 'right' ? 1 : -1);
    if (p.zone === 'scrub') {
      if (t === 'left' || t === 'right') return move(t === 'right' ? 1 : -1);
      // (the key is heard as it comes up: one that has just brought the focus here opens nothing)
      if (t === 'up' && !PHONE && !pressMovedFocus()) return p.open('sound');
    }
    p.show();
  });

  const askedAt = useRef(0);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const s = p.s;
      // (it closes only what is seen: not what lies under a page of its own, or under the card of a film
      // that stopped)
      const act = backAction({
        onTop: p.navigation.isFocused(),
        menuOpen: !!s.panel && !dead(),
        upNext: (!!s.upNext || !!s.series || !!s.how || s.skip === 'ask') && !s.ended && !s.stop && !dead(),
        chrome: !PHONE && s.controls && s.pictured && !s.stop,
        playing: !!s.uri && !s.error && !s.ended,
      });
      if (act === 'pass') return false;
      p.lastTouch = Date.now();
      if (p.scrub.open) p.scrubCancel();
      else if (act === 'closeMenu') p.close();
      else if (act === 'dismissUpNext') p.dismissNext();
      else if (act === 'hideChrome') p.hide();
      else {
        // Someone who leads others needs a second press: the first may only have been meant for the bar.
        // (not where there is no film any more: there is no bar to close there)
        const next = p.ours() && party.role === 'host' && !s.ended && !dead() ? nextHost() : null;
        if (!next || Date.now() - askedAt.current < LEAVE_AGAIN_MS) return false;
        askedAt.current = Date.now();
        p.tell(`If you leave, ${next.name} leads. Press Back again to leave`);
      }
      return true;
    });
    return () => sub.remove();
  }, [p]);
};
