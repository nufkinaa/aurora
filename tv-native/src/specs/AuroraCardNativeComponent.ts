// The card's drawn layers (AuroraCardView.kt), twice per card inside its Focusable: the ART layer
// (blur-up, picture, tile, shade, words) and the FOCUS layer (brighten, focus shade, ✕) as the
// Focusable's overlay. Addresses arrive resolved from api.ts; native loads what it is handed with
// the request React Native's own <Image> would make, so the caches are shared.
import {codegenNativeCommands, codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, HostComponent, ViewProps} from 'react-native';
import type * as React from 'react';

/** `uri` is always the FIRST address; `shown` the one that loaded or failed. */
export type ImageLoadedEvent = Readonly<{uri: string; shown: string}>;
export type ImageFailedEvent = Readonly<{
  uri: string;
  shown: string;
  error: string;
  // 1 on the first failure of this address (the one Card.tsx reports).
  tries: CT.Int32;
  // The titled tile is showing now.
  tile: boolean;
  // Three slow rounds failed: nothing more until the `unpark` command.
  parked: boolean;
}>;
/** A slow round (30 s / 120 s / 480 s) expired: back to the first address, tile gone. */
export type ImageRetryEvent = Readonly<{uri: string; round: CT.Int32}>;

export interface NativeProps extends ViewProps {
  // The picture: absent → the tile.
  uri?: string;
  // JSON of the source's headers ({X-Session, X-Profile}), '' when none.
  headersJson?: string;
  // The server sent the drawn size, so no on-device resize.
  sized?: CT.WithDefault<boolean, false>;
  // The once cache-busted retry.
  retryUri?: string;
  // The server's backup poster chain, sized.
  backupUri?: string;
  backupHeadersJson?: string;
  // The 16-px placeholder (blur.ts), only when this run has not drawn `uri` yet.
  blurUri?: string;
  // 'none' | 'poster' | 'frame', drawn over the picture.
  shade?: CT.WithDefault<string, 'none'>;
  // The white @0.055 wash (the focus layer).
  brighten?: CT.WithDefault<boolean, false>;
  // No picture at all: draw the titled tile.
  tile?: CT.WithDefault<boolean, false>;
  // The words, pills and bar: src/cardDecor.ts's JSON of Card.tsx's styles, the same on every card.
  // Absent on a card that has none of them.
  decor?: string;
  // '' | 'label' (t1) | 'labelEp' (show, episode) | 'labelMeta' (title, two lines) | 'frame' (t1, t3)
  // | 'frameEp' (t1, t2, t3)
  textMode?: CT.WithDefault<string, ''>;
  t1?: string;
  t2?: string;
  t3?: string;
  // the label sits higher over a progress bar (labelRaised)
  raised?: CT.WithDefault<boolean, false>;
  tagNew?: CT.WithDefault<boolean, false>;
  // '' | 'film' | 'series'
  tagKind?: CT.WithDefault<string, ''>;
  // 0..100, −1 = no bar
  pct?: CT.WithDefault<CT.Int32, -1>;
  // the frame card's bar (progressFrame)
  frameBar?: CT.WithDefault<boolean, false>;
  // the tile's title, drawn when the tile shows
  tileTitle?: string;
  // the ✕ (the focus layer of a removable card)
  xGlyph?: CT.WithDefault<boolean, false>;
  onImageLoaded?: CT.DirectEventHandler<ImageLoadedEvent>;
  onImageFailed?: CT.DirectEventHandler<ImageFailedEvent>;
  onImageRetry?: CT.DirectEventHandler<ImageRetryEvent>;
}

type ComponentType = HostComponent<NativeProps>;

interface NativeCommands {
  // The server is back: a parked card asks again.
  unpark: (viewRef: React.ElementRef<ComponentType>) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({
  supportedCommands: ['unpark'],
});

export default codegenNativeComponent<NativeProps>('AuroraCard') as ComponentType;
