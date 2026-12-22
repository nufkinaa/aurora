// The poster card. Two native views draw it inside one Focusable (AuroraCardView.kt):
//
//   the ART view    blur-up, picture, titled tile, shade, the words, pills and progress bar;
//   the FOCUS view  the brighten, a label-less poster's shade and the ✕, faded in with the
//                   ring (Focusable's `focusOverlay`).
//
// This file decides WHAT is drawn (the addresses, the words, the tags) and holds the look:
// the StyleSheet below is handed to the native side once, as the `decor` (cardDecor.ts), so
// Kotlin holds no style value of its own. Loading, retrying and giving up on a picture is
// native too; it reports back here.
//
// Interior measures are the website's card × 0.70, except icon boxes (× 1.0) and type,
// which never goes below 14dp unless a rule below says so.
import React from 'react';
import {processColor, StyleSheet, Text, View} from 'react-native';
import processBackgroundImage from 'react-native/Libraries/StyleSheet/processBackgroundImage';
import processBoxShadow from 'react-native/Libraries/StyleSheet/processBoxShadow';
import Focusable from './Focusable';
import {artPath, artPx, imgSrc, HeroItem} from '../api';
import {cardArt, CARD_W, CARD_H, WIDE_W, WIDE_H, COMPACT_W, COMPACT_H, FRAME_W, FRAME_H} from '../cardArt';
import {onMessage} from '../realtime';
import {trackError} from '../usage';
import {blurOf, markDrawn, wasDrawn} from '../blur';
import {openPeek} from '../overlay';
import theme from '../theme';
import {firstPoster} from '../telemetry'; // [analytics]
import {registerCardDecor} from '../nativeUi';
import {buildDecor, CardStyles} from '../cardDecor';
import {cardLinesShown, ltr, WORDS as HH} from '../householdRecs'; // [household]
import AuroraCard, {Commands as CardCommands, ImageFailedEvent, ImageLoadedEvent, ImageRetryEvent} from '../specs/AuroraCardNativeComponent';

const {colors, radius, cardAura} = theme;

// NEW: added in the last week, and not started yet.
const NEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// The sizes live in cardArt.ts, shared with the prefetcher, which must ask for the same address.
export {CARD_W, CARD_H, WIDE_W, WIDE_H, COMPACT_W, COMPACT_H, FRAME_W, FRAME_H};

type CardProps = {
  item: HeroItem;
  // Position in the shelf, handed back through onFocus, so a row needs no closure per card
  // (a new callback identity would defeat the memo).
  index?: number;
  onPress: (item: HeroItem) => void;
  // This card gained focus. Must be stable across renders or it defeats the memo.
  onFocus?: (item: HeroItem, index: number) => void;
  // Continue Watching only: draws the ✕, which only advertises the gesture (LONG-PRESS OK).
  // It is not a D-pad stop.
  onRemove?: (item: HeroItem) => void;
  hasTVPreferredFocus?: boolean;
  wide?: boolean;
  // Continue Watching's card: 16:10, the frame you stopped on, the title set large and
  // what is left under it.
  frame?: boolean;
  hideLabel?: boolean;
  // Draw the film / series corner tag, on rows that mix the two.
  showKind?: boolean;
  // First card of its row, or column 0 of a grid: LEFT from here opens the nav rail.
  edgeLeft?: boolean;
  // LEFT from here stays put (Focusable's holdLeft).
  holdLeft?: boolean;
  // Last column of a grid: RIGHT from here opens Browse's filter panel.
  edgeRight?: boolean;
  // The smaller poster. A landscape or frame card ignores it.
  compact?: boolean;
  // No hold-OK peek: the card already sits inside a sheet, and overlay.ts holds one sheet.
  noPeek?: boolean;
  // [household] Draw the card's own line under its title (`item.meta`: "From Dana and Avi").
  caption?: boolean;
  // Forwarded to the Focusable (requestTVFocus).
  ref?: React.Ref<View>;
};

// [household] A recommended card's words in three one-line lines: the title, "From Dana",
// "and 2 others". The third is held open with a no-break space when there is one sender, so
// every title in the row sits at the same height. `ltr`: a Hebrew title starts at the left
// like every other word on the card.
const HOLD = '\u00a0';
const metaParts = (title: string | null | undefined, meta: string, from?: {name?: string | null}[] | null): [string, string, string] => {
  const [a, b] = cardLinesShown(meta, from);
  return [ltr(String(title ?? '')), a, b || HOLD];
};

// [household] The tile after the household row's 15th card ("Show all recommended", only
// when there are more): the card's own size, edge, focus and lift, a violet tint and an arrow
// in a ring — the household's colour, as on the title page and the hold-OK sheet — instead of
// the grey tile of a poster that failed to load, which it used to be. One per row: plain RN.
function ShowAllTile({
  index,
  onPress,
  onFocus,
  hasTVPreferredFocus,
  edgeRight,
  item,
  ref,
}: Pick<CardProps, 'index' | 'onPress' | 'onFocus' | 'hasTVPreferredFocus' | 'edgeRight' | 'item' | 'ref'>) {
  return (
    <Focusable
      uiId="home.hh.all"
      scaleTo={1.055}
      lift={cardAura.lift}
      ringWidth={cardAura.edge.width}
      ringColor={cardAura.edge.color}
      shadow={cardAura.shadow}
      hasTVPreferredFocus={hasTVPreferredFocus}
      ref={ref}
      edgeRight={edgeRight}
      onPress={() => onPress(item)}
      onFocusChange={onFocus ? f => f && onFocus(item, index ?? 0) : undefined}
      focusOverlay={<View style={styles.brighten} />}
      style={[styles.card, styles.allTile]}>
      {/* two Texts and nothing else (the ring is the glyph's own box): the tile mounts and
          unmounts as a held key runs the row to its end and back, so it is kept as light as a
          native card (an Svg arrow and two wrapper views cost the hold a few late frames, Mi TV) */}
      <Text style={styles.allRing}>›</Text>
      <Text style={styles.allText} numberOfLines={3}>
        {item.title || HH.showAll}
      </Text>
    </Focusable>
  );
}

// The address reduced to its shape (the route and the size asked for), never the title.
const shapeOf = (uri: string) =>
  uri.replace(/^https?:\/\/[^/]+/, '').replace(/u=[^&]+/, 'u=…').replace(/\/img\/[A-Za-z0-9]{12}/, '/img/<id>').slice(0, 60);

let DECOR: string | null = null;
/** The StyleSheet below as the native card reads it: handed over once per launch, the cards
 *  then carry its short key (cardDecor.ts). */
const decorOf = (): string => {
  if (DECOR == null) {
    DECOR = registerCardDecor(
      buildDecor(
        styles as unknown as CardStyles,
        s => StyleSheet.flatten(s as never) as Record<string, unknown>,
        {color: c => processColor(c as never) as number | null | undefined, boxShadow: processBoxShadow, backgroundImage: processBackgroundImage},
        {size: 11, film: colors.kindFilm, series: colors.kindSeries},
      ),
    );
  }
  return DECOR;
};

function Card({
  item,
  index,
  onPress,
  onFocus,
  onRemove,
  hasTVPreferredFocus,
  wide,
  frame,
  hideLabel,
  showKind,
  edgeLeft,
  holdLeft,
  edgeRight,
  compact,
  noPeek,
  caption,
  ref,
}: CardProps) {
  // Which picture, at which address (cardArt.ts: the prefetcher asks for the same one).
  const {isEpisode, landscape, canFrame, artDp, sizedPath, src, blurKey} = cardArt(item, {wide, frame, compact});
  const prog = item.progress;
  const pct =
    prog && prog.duration > 0 && !prog.finished
      ? Math.min(100, Math.round((prog.position / prog.duration) * 100))
      : null;
  const backupPath =
    !canFrame && /^tt\d+$/.test(String(item.imdbId || ''))
      ? `/img/poster/${item.imdbId}?type=${item.type === 'show' || isEpisode ? 'show' : 'movie'}` +
        (item.showTitle || item.title ? `&t=${encodeURIComponent(String(item.showTitle || item.title).slice(0, 80))}` : '') +
        (item.year ? `&y=${item.year}` : '')
      : null;
  const backup = backupPath ? imgSrc(artPath(backupPath, artPx(artDp)) || backupPath) : null;
  const retryUri = src ? `${src.uri}${src.uri.includes('?') ? '&' : '?'}r=1` : undefined;
  const blur = blurOf(blurKey);
  // [household] the card's line ("From Dana"), when the shelf asks for it
  const metaLine = caption && !frame && !isEpisode && item.meta ? String(item.meta) : '';
  const showLabel = !hideLabel && (landscape || item.upNext || !!metaLine);
  const left =
    frame && prog && pct != null && prog.duration > 0
      ? `${Math.max(1, Math.round((prog.duration - prog.position) / 60))} min left`
      : null;
  const isNew = (!!item.addedAt && Date.now() - item.addedAt < NEW_WINDOW_MS && !prog) || !!item.hh?.unseen;
  const kind = showKind && !landscape && !onRemove && !item.cta;

  // ---- the words ------------------------------------------------------------
  const epLine = isEpisode ? `S${item.season} E${item.episode} · ${item.title}` : '';
  const textMode = !showLabel ? '' : frame ? (isEpisode ? 'frameEp' : 'frame') : isEpisode ? 'labelEp' : metaLine ? 'labelMeta' : 'label';
  const meta = textMode === 'labelMeta' ? metaParts(item.title, metaLine, item.hh?.from) : null;
  const t1 = !showLabel ? '' : meta ? meta[0] : frame ? String((isEpisode ? item.showTitle || item.title : item.title) ?? '') : String((isEpisode ? item.showTitle || '' : item.title) ?? '');
  const t2 = showLabel && isEpisode ? epLine : meta ? meta[1] : '';
  const t3 = meta ? meta[2] : showLabel && frame && left ? `▶  ${left}` : '';

  // ---- the picture's life, as native reports it -----------------------------
  const art = React.useRef<React.ElementRef<typeof AuroraCard> | null>(null);
  // The address native gave up on: the tile shows, with the title on it.
  const [tileUri, setTileUri] = React.useState<string | null>(null);
  const [parked, setParked] = React.useState<string | null>(null);
  const tileShown = !src || tileUri === src.uri;
  // A parked card has stopped asking; it asks again when the server's socket reconnects.
  React.useEffect(() => {
    if (!parked) return;
    return onMessage('welcome', () => {
      if (art.current) CardCommands.unpark(art.current);
      setParked(null);
      setTileUri(t => (t === parked ? null : t));
    });
  }, [parked]);
  const onImageLoaded = React.useCallback((e: {nativeEvent: ImageLoadedEvent}) => {
    const {uri} = e.nativeEvent;
    firstPoster(); // [analytics]
    markDrawn(uri);
    setTileUri(t => (t === uri ? null : t));
  }, []);
  const onImageFailed = React.useCallback((e: {nativeEvent: ImageFailedEvent}) => {
    const {uri, error, tries, tile, parked: p} = e.nativeEvent;
    // (said to the server: a TV with no pictures in a living room cannot be diagnosed from here)
    if (tries === 1) trackError(`image ${shapeOf(uri)}: ${String(error || '').slice(0, 90)}`);
    if (tile) setTileUri(uri);
    if (p) setParked(uri);
  }, []);
  const onImageRetry = React.useCallback((e: {nativeEvent: ImageRetryEvent}) => {
    const {uri} = e.nativeEvent;
    setTileUri(t => (t === uri ? null : t));
  }, []);

  const headersJson = src?.headers ? JSON.stringify(src.headers) : '';
  const backupHeadersJson = backup?.headers ? JSON.stringify(backup.headers) : '';
  const blurUri = blur && src && !wasDrawn(src.uri) ? blur : undefined;
  // Only a card with words, a pill, a bar or a tile title carries the decor: a plain grid
  // poster draws none of it, and handing it over anyway cost the Movies grid frames.
  const tagKind = kind ? (item.type === 'show' ? 'series' : 'film') : '';
  const draws = !!textMode || isNew || !!tagKind || pct != null || tileShown;
  const decor = draws ? decorOf() : undefined;

  // [household] the row's Show all tile (after every hook: a recycled card may change kind)
  if (item.cta) return <ShowAllTile item={item} index={index} onPress={onPress} onFocus={onFocus} hasTVPreferredFocus={hasTVPreferredFocus} edgeRight={edgeRight} ref={ref} />;
  return (
    <Focusable uiId="card.open"
      scaleTo={1.055}
      lift={cardAura.lift}
      ringWidth={cardAura.edge.width}
      ringColor={cardAura.edge.color}
      shadow={cardAura.shadow}
      hasTVPreferredFocus={hasTVPreferredFocus}
      ref={ref}
      edgeLeft={edgeLeft}
      holdLeft={holdLeft}
      edgeRight={edgeRight}
      onPress={() => onPress(item)}
      onLongPress={noPeek || item.cta ? undefined : () => openPeek(item, onRemove)}
      onFocusChange={onFocus ? f => f && onFocus(item, index ?? 0) : undefined}
      focusOverlay={
        onRemove ? (
          <AuroraCard style={styles.layer} brighten shade={showLabel ? 'none' : 'poster'} decor={decorOf()} xGlyph />
        ) : (
          <AuroraCard style={styles.layer} brighten shade={showLabel ? 'none' : 'poster'} />
        )
      }
      style={frame ? styles.cardFrame : landscape ? styles.cardWide : compact ? styles.cardCompact : styles.card}>
      <AuroraCard
        ref={art}
        style={styles.layer}
        uri={src?.uri}
        headersJson={headersJson}
        sized={!!sizedPath || canFrame}
        retryUri={retryUri}
        backupUri={backup?.uri}
        backupHeadersJson={backupHeadersJson}
        blurUri={blurUri}
        tile={!src}
        shade={showLabel ? (frame || metaLine ? 'frame' : 'poster') : 'none'}
        decor={decor}
        textMode={textMode || undefined}
        t1={t1 || undefined}
        t2={t2 || undefined}
        t3={t3 || undefined}
        raised={pct != null || undefined}
        tagNew={isNew || undefined}
        tagKind={tagKind || undefined}
        pct={pct ?? undefined}
        frameBar={(pct != null && !!frame) || undefined}
        tileTitle={tileShown ? String(item.title ?? '') : undefined}
        onImageLoaded={onImageLoaded}
        onImageFailed={onImageFailed}
        onImageRetry={onImageRetry}
      />
    </Focusable>
  );
}

export default React.memo(Card);

const styles = StyleSheet.create({
  // No overflow:'hidden' — `.card` is explicitly not clipped (components.css:237-241),
  // and clipping here would cut the focus treatment off every card.
  // The site's hairline: `outline: 1px solid rgba(226,229,238,.3)` on every
  // card (glass.css, 2026-10-06) — a light edge that lifts the artwork off the
  // page. Drawn as the card's own border, inside the radius.
  card: {width: CARD_W, height: CARD_H, borderRadius: radius.m, backgroundColor: colors.bgRaised, borderWidth: 1, borderColor: 'rgba(226,229,238,0.3)'},
  cardCompact: {width: COMPACT_W, height: COMPACT_H, borderRadius: radius.m, backgroundColor: colors.bgRaised, borderWidth: 1, borderColor: 'rgba(226,229,238,0.3)'},
  cardWide: {width: WIDE_W, height: WIDE_H, borderRadius: radius.m, backgroundColor: colors.bgRaised, borderWidth: 1, borderColor: 'rgba(226,229,238,0.3)'},
  cardFrame: {width: FRAME_W, height: FRAME_H, borderRadius: radius.m, backgroundColor: colors.bgRaised, borderWidth: 1, borderColor: 'rgba(226,229,238,0.3)'},
  // Both native views fill the card's padding box.
  layer: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0},
  // The frame card's words — glass.css `.card.wide .card-label`: 16/16/24 → ×0.7.
  frameLabel: {position: 'absolute', left: 11, right: 11, bottom: 17},
  frameTitle: {color: colors.text, fontSize: 17, fontWeight: '800', letterSpacing: -0.2, lineHeight: 20, textShadowColor: 'rgba(0,0,0,0.6)', textShadowOffset: {width: 0, height: 1}, textShadowRadius: 10},
  frameSub: {color: 'rgba(243,244,248,0.84)', fontSize: 13, fontWeight: '600', marginTop: 1},
  frameMeta: {color: 'rgba(243,244,248,0.8)', fontSize: 13, fontWeight: '600', marginTop: 3},
  progressFrame: {left: 11, right: 11, bottom: 9, height: 3},
  fallbackCentre: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    // components.css:336 `padding: 14px` inside `.card-fallback`, a card
    // interior at ×0.70 → 10 (02-home finding 8: it was converted at 0.505).
    padding: 10,
  },
  fallbackText: {color: colors.textDim, fontSize: 14, fontWeight: '700', textAlign: 'center'},
  brighten: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: theme.card.brighten,
    borderRadius: radius.m,
  },

  // `.card-label` 12/12/10 → 8/8/7. Type is 0.9rem = 14.4 and `.card-sub`
  // 0.75rem = 12; both land on the 14dp floor (P13's one exception — type inside
  // a card stays reading-tier).
  label: {position: 'absolute', left: 8, right: 8, bottom: 7},
  // `.card-progress ~ .card-label { bottom: 20 }` → 14.
  labelRaised: {bottom: 14},
  labelText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: {width: 0, height: 1},
    textShadowRadius: 6,
  },
  labelSub: {
    color: colors.textDim,
    fontSize: 14,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowOffset: {width: 0, height: 1},
    textShadowRadius: 6,
  },
  // [household] "From Dana" / "and 2 others" under the title: the household's violet (the
  // title page's and the hold-OK sheet's "Recommended by …"), lifted a step so it reads at 3 m
  // over the frame shade, a weight under the title's; tight under it, as one block.
  // No text shadow: these two lines sit in the foot of the frame shade (0.95 → 0.72), dark under
  // any poster, and a blurred shadow is drawn again on every frame a shelf moves — with it on both
  // lines a held key across the row had more late frames than before the pass (Mi TV A/B).
  labelMeta: {
    color: '#b3a8ff',
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 17,
  },
  // [household] the Show all tile
  allTile: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderColor: 'rgba(139,123,255,0.42)',
    backgroundColor: '#1d1b3a',
  },
  allRing: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1.5,
    borderColor: 'rgba(179,168,255,0.75)',
    backgroundColor: 'rgba(139,123,255,0.22)',
    color: colors.text,
    fontSize: 30,
    lineHeight: 40,
    fontWeight: '300',
    textAlign: 'center',
    overflow: 'hidden',
  },
  allText: {color: colors.text, fontSize: 15, lineHeight: 19, fontWeight: '800', textAlign: 'center', marginTop: 14},

  // `.card-tag` top 10 → 7, padding 3/8 → 2/6, radius 7 → 5. The fill is the
  // authored rgba(6,8,16,0.72); `backdrop-filter: blur(4px)` has no RN equivalent
  // and is dropped rather than compensated for by darkening the fill.
  tag: {
    position: 'absolute',
    top: 7,
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 5,
    backgroundColor: 'rgba(6,8,16,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  tagLeft: {left: 7, maxWidth: 81},
  // 0.62rem = 9.92px, raised to the 14dp floor (P11/P14: the width problem is
  // solved by dropping the kind tag's WORD, never by shrinking type).
  // letter-spacing 0.12em on 14dp = 1.68.
  tagText: {color: '#cbd2e6', fontSize: 14, fontWeight: '900', letterSpacing: 1.68},
  // NEW is a quieter pill than the kind tag (elia, 2026-10-09: "a bit
  // smaller"): 11dp type, 1/5 insets - still readable at 3 m, no longer the
  // loudest thing on the card.
  tagNew: {backgroundColor: colors.accentStrong, borderColor: 'transparent', paddingVertical: 1, paddingHorizontal: 5, borderRadius: 4},
  tagNewText: {color: colors.white, fontSize: 11, letterSpacing: 1.2},
  // `.card-tag.kind` right 10 → 7. gap 4 → 3 is moot with the word gone.
  tagKind: {left: undefined, right: 7, flexDirection: 'row', alignItems: 'center'},
  kindFilm: {borderColor: 'rgba(240,198,126,0.32)'},
  kindSeries: {borderColor: 'rgba(127,209,232,0.32)'},

  // `.card-remove` — 30dp box and 15dp glyph at ×1.0 (P18, an icon box), but the
  // INSET is a card interior measure and takes ×0.70: 8 → 6. `:hover`'s red is
  // dropped; there is no pointer and this is never focused, so it has no state to
  // paint it in.
  remove: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeGlyph: {color: colors.text, fontSize: 15, fontWeight: '800'},

  // `.card-progress` 12/12/8 → 8/8/6. The 4dp height is RULE B at ×1.0: it is a
  // graphic line, not an interior measure, and ×0.70 would give 2.8dp — thinner
  // than the focus ring it sits beside.
  progress: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 6,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    overflow: 'hidden',
  },
  // The site's timeline (glass.css .scrubber-fill): the violet → cyan → mint
  // ramp with a glow, and a lit bead at its head (elia, 2026-10-07: "make the
  // resume watching timeline match how it looks really, with the green and
  // the dot").
  progressFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: '#8cffbe',
    experimental_backgroundImage: 'linear-gradient(90deg, #8b7bff, #7fd1e8, #8cffbe)',
    boxShadow: '0 0 10px rgba(140,255,190,0.55)',
  },
  // The glass look's capsule head: a lit bead at the end of the fill.
  progressHead: {
    position: 'absolute',
    right: -3,
    top: -2,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#ffffff',
    boxShadow: '0 0 8px rgba(255,255,255,0.9)',
  },
});
