// The picture that carries Home and a title's page, cut along the horizon and lit as far as the
// viewer is through the title (AuroraHeroArtView.kt). Its React children (a trailer) lie in the
// picture's place, under its light. On Home it fades with the AuroraSlideColumn that shares `link`. Addresses arrive resolved.
import {codegenNativeCommands, codegenNativeComponent} from 'react-native';
import type {CodegenTypes as CT, HostComponent, ViewProps} from 'react-native';
import type * as React from 'react';

interface NativeProps extends ViewProps {
  // The AuroraSlideColumn this art follows (same string on both).
  link?: string;
  // The picture, its headers as JSON; the fallback is asked for when there is none or it fails
  // (a poster, so blurred on the box by `fallbackBlur` dp).
  uri?: string;
  headersJson?: string;
  fallbackUri?: string;
  fallbackHeadersJson?: string;
  fallbackBlur?: CT.WithDefault<CT.Float, 0>;
  // How far through (0 to 1): the light's length and the sun's place. `power` is its strength.
  progress?: CT.WithDefault<CT.Double, 0>;
  power?: CT.WithDefault<CT.Double, 1>;
  // How far (dp) the edge falls from the middle to the sides.
  bend?: CT.WithDefault<CT.Double, 0>;
  // How much of the width the picture takes, at the right, its left side and its foot fading into the
  // sky the words stand on. 1 = all of it, under a shade.
  stands?: CT.WithDefault<CT.Double, 1>;
  // The React children (a film) are what is looked at: the picture, which lies over them until then, goes.
  moving?: CT.WithDefault<boolean, false>;
  // Column offset (dp) at which the art is gone, and from which it is whole. Both 0 = never fades.
  fadeOutAt?: CT.WithDefault<CT.Double, 0>;
  fadeInAt?: CT.WithDefault<CT.Double, 0>;
}

type ComponentType = HostComponent<NativeProps>;

interface NativeCommands {
  // Where the film in the picture is, for the light on the horizon under it: its number (another film, another
  // number), where it is and how long it is (ms), whether it runs. The light goes on from there by itself, and
  // goes out when `moving` ends, the picture changes or the column leaves.
  film: (viewRef: React.ElementRef<ComponentType>, film: CT.Int32, at: CT.Double, of: CT.Double, runs: boolean) => void;
}

export const Commands: NativeCommands = codegenNativeCommands<NativeCommands>({
  supportedCommands: ['film'],
});

export default codegenNativeComponent<NativeProps>('AuroraHeroArt') as ComponentType;
