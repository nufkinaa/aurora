# The Android apps

One React Native project ([react-native-tvos](https://github.com/react-native-tvos/react-native-tvos), ExoPlayer) that builds two apps:

| App | Starts in | Its screens | Package |
|---|---|---|---|
| Android TV | `index.js` | `src/screens/`, `src/components/` | `com.auroratv` |
| Android phone | `index.phone.js` | `src/phone/` | `com.aurora.phone` |

They share the API client (`src/api.ts`), the player (`src/playback/`) and the rules in `src/`. Native code is in `android/app/src/main/java`. Android 7 or newer.

## Set up

You need Node 22, a JDK 17 or newer (`JAVA_HOME`) and the Android SDK (compile SDK 36).

```sh
cd tv-native
npm ci --legacy-peer-deps      # also applies patches/
npm test                       # logic tests, no device needed
npx tsc --noEmit -p .
```

## Point it at your server

The server's address is built in; the app never asks. It is the list `SERVER_CANDIDATES` in `src/api.ts`, tried in order:

```ts
export const SERVER_CANDIDATES = [
  'https://aurora.example.com',
  'http://192.168.1.50:4000',
];
```

## Build

1. Once: make a signing key and copy `android/keystore.properties.example` to `android/keystore.properties`. Keep the key: Android only updates an app signed with the same one.
2. TV: `build-apk.bat` builds the APK and copies it to `public/aurora-tv.apk`, where the server offers it at `/download`. On macOS or Linux: `cd android && ./gradlew assembleRelease`, then copy `app/build/outputs/apk/release/app-release.apk` yourself.
3. Phone: `cd android && ./gradlew assembleRelease -Paurora=phone`, then copy `app/build/outputs/apk/release/aurora-phone-release.apk` to `public/aurora-phone.apk` (served at `/download/phone`).

Raise `versionCode` and `versionName` in `android/app/build.gradle` for every build you install, and the matching version in `src/update.ts`. TVs and phones are offered the version the server reads out of the published APK. `tools/release.js` in the repository's root does all of this for a real release.

`bash tools/build-phone-qa.sh` makes a phone test build that can only reach a private server on this computer (through `adb reverse tcp:4000 tcp:4000`).

## Pictures

Gradients and glows are drawn once into small PNGs, because weak TV boxes redraw soft shapes on every frame. The scripts in `tools/` make them: `gen_ambient.py`, `gen_side_scrim.py`, `gen-gradients.js` (page background and shades), `gen_play_kit.py`, `gen_phone_play.py` (the game screens), `gen_phone_sky.py` (the phone's sky). The logo comes from `docs/brand/`.
