// The phone app's window and device (android .../phone/PhoneModule.kt, the
// "AuroraPhone" module — registered only in the phone build). Every call is
// safe when the module is missing (jest, a TV build): it does nothing.
import {DeviceEventEmitter, NativeModules} from 'react-native';

/** Where a drawing begins and ends inside its picture, 0 to 1. */
export type Ink = {left: number; right: number; bottom: number};

type Native = {
  setPip(on: boolean, w: number, h: number): void;
  filmPage?(on: boolean): void;
  enterPip(): Promise<boolean>;
  isInPip(): Promise<boolean>;
  setKeepAwake(on: boolean): void;
  setImmersive(on: boolean): void;
  setBrightness(v: number): void;
  getBrightness(): Promise<number>;
  setOrientation(mode: 'auto' | 'landscape' | 'portrait'): void;
  watchTurns?(on: boolean): void;
  getVolume(): Promise<number>;
  setVolume(v: number): void;
  haptic(kind: 'tick' | 'long' | 'confirm'): void;
  pickAndUploadPhoto?(url: string, headers: Record<string, string>): Promise<string | null>;
  googlePkce?(): Promise<{verifier: string; challenge: string}>;
  openAuthTab?(url: string): Promise<boolean>;
  inkOf?(uri: string, headers: Record<string, string> | null): Promise<Ink>;
  shareView?(tag: number, width: number, fileName: string, title: string, text: string): Promise<boolean>;
  getConstants?: () => {sdk: number; pipSupported: boolean; clock24?: boolean};
  sdk?: number;
  pipSupported?: boolean;
};

const N: Native | undefined = (NativeModules as {AuroraPhone?: Native}).AuroraPhone;

export const phoneNative = {
  available: !!N,
  /** the phone's clock counts to 24 */
  clock24: (): boolean | undefined => N?.getConstants?.().clock24,
  pipSupported: (): boolean => {
    try {
      const c = N?.getConstants ? N.getConstants() : (N as {pipSupported?: boolean} | undefined);
      return !!c?.pipSupported;
    } catch {
      return false;
    }
  },
  setPip: (on: boolean, w = 16, h = 9) => N?.setPip(on, w, h),
  /** The film's page came, or went: with none left the small window closes. */
  filmPage: (on: boolean) => N?.filmPage?.(on),
  enterPip: async () => (N ? N.enterPip().catch(() => false) : false),
  isInPip: async () => (N ? N.isInPip().catch(() => false) : false),
  setKeepAwake: (on: boolean) => N?.setKeepAwake(on),
  setImmersive: (on: boolean) => N?.setImmersive(on),
  setBrightness: (v: number) => N?.setBrightness(v),
  getBrightness: async () => (N ? N.getBrightness().catch(() => 0.5) : 0.5),
  setOrientation: (m: 'auto' | 'landscape' | 'portrait') => N?.setOrientation(m),
  getVolume: async () => (N ? N.getVolume().catch(() => 0.5) : 0.5),
  setVolume: (v: number) => N?.setVolume(v),
  /** A drawn name's own margins, so it can stand where it is meant to. */
  inkOf: (src: {uri: string; headers?: Record<string, string>}): Promise<Ink> => (N?.inkOf ? N.inkOf(src.uri, src.headers || null) : Promise.reject(new Error('not here'))),
  haptic: (kind: 'tick' | 'long' | 'confirm' = 'tick') => N?.haptic(kind),
  /** Settings → Upload a photo: Android's photo picker, the picture made smaller (longest
   *  side 1024, JPEG, under 2 MB) and POSTed to `url` with `headers` as its raw body.
   *  Resolves the server's answer (JSON text), null when the picker was closed; rejects
   *  with a sentence (the server's refusal, or why it could not be read or sent). */
  pickAndUploadPhoto: (url: string, headers: Record<string, string>): Promise<string | null> =>
    N?.pickAndUploadPhoto ? N.pickAndUploadPhoto(url, headers) : Promise.reject(new Error("This phone can't pick a photo here.")),
  /** [auth-round] A fresh PKCE pair for Google in a Custom Tab: 32 bytes of SecureRandom
   *  (base64url, 43 characters) and base64url(SHA-256) of it. Rejects without the module. */
  googlePkce: (): Promise<{verifier: string; challenge: string}> =>
    N?.googlePkce ? N.googlePkce() : Promise.reject(new Error('no secure random source here')),
  /** [auth-round] Opens a web page in a Custom Tab; false = nothing on this phone can. */
  openAuthTab: async (url: string): Promise<boolean> => (N?.openAuthTab ? N.openAuthTab(url).catch(() => false) : false),
  /** What stands on the page, as a picture `width` pixels wide, to Android's share sheet with its words;
   *  false when it could not go. */
  shareView: async (tag: number, width: number, fileName: string, title: string, text: string): Promise<boolean> =>
    N?.shareView ? N.shareView(tag, width, fileName, title, text).catch(() => false) : false,
};

const hears = <T,>(name: string, fn: (e: T) => void) => {
  const sub = DeviceEventEmitter.addListener(name, fn as never);
  return () => sub.remove();
};
/** The small window came or went. */
export const onPipChange = (fn: (inPip: boolean) => void) => hears<{inPip?: boolean}>('AuroraPip', e => fn(!!e?.inPip));
/** The app is off the screen: locked, behind another one, its small window closed. */
export const onAway = (fn: () => void) => hears('AuroraAway', fn);
/** On the screen again: the app, or its small window when the phone wakes. */
export const onSeen = (fn: () => void) => hears('AuroraSeen', fn);
/** The phone was turned in the hand (`wide`: on its side), while its own rotation lock is off. */
export const onTurn = (fn: (wide: boolean) => void) => {
  const off = hears<{wide?: boolean}>('AuroraTurn', e => fn(!!e?.wide));
  N?.watchTurns?.(true);
  return () => {
    off();
    N?.watchTurns?.(false);
  };
};
