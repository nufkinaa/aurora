// A card's face (AuroraCardView.kt): blur-up, picture or titled tile, shade, words, bar. Addresses
// arrive resolved from api.ts; native loads what it is handed with the request React Native's own
// <Image> would make, so the caches are shared.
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
  // The titled tile is showing now, and does until a picture is here.
  tile: boolean;
}>;

interface NativeProps extends ViewProps {
  // The picture: absent → the tile.
  uri?: string;
  // JSON of the source's headers ({X-Session, X-Profile}), '' when none.
  headersJson?: string;
  // The server sent the drawn size, so no on-device resize.
  sized?: CT.WithDefault<boolean, false>;
  // What is tried when that one does not come (cardArt.ts `second`), the same way.
  backupUri?: string;
  backupHeadersJson?: string;
  backupSized?: CT.WithDefault<boolean, false>;
  // Nobody knows whether there is such a picture: the tile stands until it is here.
  guess?: CT.WithDefault<boolean, false>;
  // The 16-px placeholder (blur.ts), only when this run has not drawn `uri` yet.
  blurUri?: string;
  // Two lines over the picture's foot. (`sub` may hold two of its own.)
  title?: string;
  sub?: string;
  // An episode: a word over its name, in the watched line's light ("You're here"); a play mark before
  // its last line: its file is on the server; and its picture darker: it is not, while others are.
  // On a poster `here` is a green mark in its corner.
  mine?: string;
  here?: CT.WithDefault<boolean, false>;
  away?: CT.WithDefault<boolean, false>;
  // How far through, 0 to 100; -1 = no bar.
  pct?: CT.WithDefault<CT.Int32, -1>;
  // Continue Watching: a point of light where they are, and a long name takes two lines.
  going?: CT.WithDefault<boolean, false>;
  // The tile's title, drawn when the tile shows.
  tileTitle?: string;
  onImageLoaded?: CT.DirectEventHandler<ImageLoadedEvent>;
  onImageFailed?: CT.DirectEventHandler<ImageFailedEvent>;
}

type ComponentType = HostComponent<NativeProps>;

interface NativeCommands {
  // The server is back: a card that shows its tile asks again.
  again: (viewRef: React.ElementRef<ComponentType>) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({
  supportedCommands: ['again'],
});

export default codegenNativeComponent<NativeProps>('AuroraCard') as ComponentType;
