// The poster card: a picture in a Focusable. This file decides WHAT is drawn (the addresses, the
// words, how far through); AuroraCardView.kt draws it, and loads, retries and gives up on the
// picture, and reports back here. Words lie on the picture's foot, and only where the picture does
// not say them itself: a landscape card, or a shelf that has something to add ("From Dana").
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Focusable from './Focusable';
import Icon from './Icon';
import {artPath, artPx, imgSrc, HeroItem} from '../api';
import {cardArt, CARD_W, CARD_H, WIDE_W, WIDE_H, COMPACT_W, COMPACT_H, FRAME_W, FRAME_H, LYING_SCALE} from '../cardArt';
import {onMessage} from '../realtime';
import {trackError} from '../usage';
import {blurOf, markDrawn, wasDrawn} from '../blur';
import {goingWords} from '../leadWords';
import {openPeek} from '../overlay';
import theme from '../theme';
import {firstPoster} from '../telemetry'; // [analytics]
import {cardLinesShown, ltr, WORDS as HH} from '../householdRecs'; // [household]
import AuroraCard, {Commands as CardCommands, ImageFailedEvent, ImageLoadedEvent, ImageRetryEvent} from '../specs/AuroraCardNativeComponent';

const {colors, radius, cardAura} = theme;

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
  // Continue Watching only: its hold-OK sheet offers to take the title off the row.
  onRemove?: (item: HeroItem) => void;
  hasTVPreferredFocus?: boolean;
  wide?: boolean;
  // Continue Watching's card: 16:9, the frame you stopped on, the title and the episode on it.
  frame?: boolean;
  hideLabel?: boolean;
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
  // A few words at the picture's foot ("New episode"), under the title's name: they cover the poster's own.
  mark?: string | null;
  // Forwarded to the Focusable (requestTVFocus).
  ref?: React.Ref<View>;
};

// The tile at the end of a row that has more elsewhere: the household's, a series of films'.
export const ALL_IN_ORDER = 'all-in-order';
const ShowAllTile = ({index, onPress, onFocus, hasTVPreferredFocus, edgeRight, item, ref}: Pick<CardProps, 'index' | 'onPress' | 'onFocus' | 'hasTVPreferredFocus' | 'edgeRight' | 'item' | 'ref'>) => (
  <Focusable
    uiId={item.id === ALL_IN_ORDER ? 'detail.franchise' : 'home.hh.all'}
    light
    shadow={cardAura.shadow}
    hasTVPreferredFocus={hasTVPreferredFocus}
    ref={ref}
    edgeRight={edgeRight}
    onPress={() => onPress(item)}
    onFocusChange={onFocus ? f => f && onFocus(item, index ?? 0) : undefined}
    style={[styles.card, styles.allTile]}>
    <Icon name="arrow" size={30} color={colors.textDim} />
    <Text style={styles.allText} numberOfLines={3}>
      {item.title || HH.showAll}
    </Text>
  </Focusable>
);

// The address reduced to its shape (the route and the size asked for), never the title.
const shapeOf = (uri: string) =>
  uri.replace(/^https?:\/\/[^/]+/, '').replace(/u=[^&]+/, 'u=…').replace(/\/img\/[A-Za-z0-9]{12}/, '/img/<id>').slice(0, 60);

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
  edgeLeft,
  holdLeft,
  edgeRight,
  compact,
  noPeek,
  caption,
  mark,
  ref,
}: CardProps) {
  // Which picture, at which address (cardArt.ts: the prefetcher asks for the same one).
  const {isEpisode, landscape, second, artDp, sizedPath, src, blurKey} = cardArt(item, {wide, frame, compact});
  const prog = item.progress;
  const pct =
    prog && prog.duration > 0 && !prog.finished
      ? Math.min(100, Math.round((prog.position / prog.duration) * 100))
      : null;
  const backupPath =
    second ||
    (/^tt\d+$/.test(String(item.imdbId || ''))
      ? `/img/poster/${item.imdbId}?type=${item.type === 'show' || isEpisode ? 'show' : 'movie'}` +
        (item.showTitle || item.title ? `&t=${encodeURIComponent(String(item.showTitle || item.title).slice(0, 80))}` : '') +
        (item.year ? `&y=${item.year}` : '')
      : null);
  const backup = backupPath ? imgSrc(artPath(backupPath, artPx(artDp)) || backupPath) : null;
  const retryUri = src ? `${src.uri}${src.uri.includes('?') ? '&' : '?'}r=1` : undefined;
  const blur = blurOf(blurKey);
  // ---- the words ------------------------------------------------------------
  // [household] the card's own line ("From Dana and 2 others"), when the shelf asks for it
  const line = caption && !frame && !isEpisode && item.meta ? cardLinesShown(String(item.meta), item.hh?.from).filter(Boolean).join(' ') : '';
  const says = !hideLabel && (landscape || item.upNext || !!line);
  const name = ltr(String((isEpisode && item.showTitle) || item.title || ''));
  const title = says || mark ? name : '';
  // (in Continue Watching it says how much is left; the name of the episode the ring is on stands beside the heading)
  const going = frame ? goingWords(item) : null;
  const sub = mark ? ltr(mark) : !says ? '' : going ? [going.number, going.much].filter(Boolean).join(' · ') : isEpisode ? `S${item.season} E${item.episode}${item.title && item.title !== item.showTitle ? ` · ${item.title}` : ''}` : line;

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
  // [household] the row's Show all tile (after every hook: a recycled card may change kind)
  if (item.cta) return <ShowAllTile item={item} index={index} onPress={onPress} onFocus={onFocus} hasTVPreferredFocus={hasTVPreferredFocus} edgeRight={edgeRight} ref={ref} />;
  return (
    <Focusable uiId="card.open"
      light
      scaleTo={frame || landscape ? LYING_SCALE : undefined}
      shadow={cardAura.shadow}
      hasTVPreferredFocus={hasTVPreferredFocus}
      ref={ref}
      edgeLeft={edgeLeft}
      holdLeft={holdLeft}
      edgeRight={edgeRight}
      onPress={() => onPress(item)}
      onLongPress={noPeek || item.cta ? undefined : () => openPeek(item, onRemove)}
      onFocusChange={onFocus ? f => f && onFocus(item, index ?? 0) : undefined}
      style={frame ? styles.cardFrame : landscape ? styles.cardWide : compact ? styles.cardCompact : styles.card}>
      <AuroraCard
        ref={art}
        style={styles.layer}
        uri={src?.uri}
        headersJson={headersJson}
        sized={!!sizedPath}
        retryUri={retryUri}
        backupUri={backup?.uri}
        backupHeadersJson={backupHeadersJson}
        blurUri={blurUri}
        tile={!src}
        title={title || undefined}
        sub={sub || undefined}
        pct={pct ?? undefined}
        going={frame}
        tileTitle={tileShown ? [name, sub].filter(Boolean).join('\n') : undefined}
        onImageLoaded={onImageLoaded}
        onImageFailed={onImageFailed}
        onImageRetry={onImageRetry}
      />
    </Focusable>
  );
}

export default React.memo(Card);

const styles = StyleSheet.create({
  // No overflow:'hidden': it would cut the ring and the shadow off every card.
  card: {width: CARD_W, height: CARD_H, borderRadius: radius.m, borderWidth: 0, backgroundColor: colors.picture},
  cardCompact: {width: COMPACT_W, height: COMPACT_H, borderRadius: radius.m, borderWidth: 0, backgroundColor: colors.picture},
  cardWide: {width: WIDE_W, height: WIDE_H, borderRadius: radius.m, borderWidth: 0, backgroundColor: colors.picture},
  cardFrame: {width: FRAME_W, height: FRAME_H, borderRadius: radius.m, borderWidth: 0, backgroundColor: colors.picture},
  layer: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0},
  allTile: {alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 12, backgroundColor: colors.bgRaised},
  allText: {color: colors.text, fontSize: 16, lineHeight: 20, fontWeight: '700', textAlign: 'center'},
});
