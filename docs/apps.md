# The Android apps

`tv-native/` builds two apps from one React Native project: Android TV (`com.auroratv`) and Android phone (`com.aurora.phone`). Both need Android 7 or newer. The server offers them at `/download` and `/download/phone`, and shows them on `/install`.

## Using them with your own server

The server's address is built into the app; it never asks. The apps in this repository look for the author's server, so change the list at the top of `tv-native/src/api.ts` and build your own. The addresses are tried in order:

```ts
export const SERVER_CANDIDATES = [
  'https://aurora.example.com',
  'http://192.168.1.50:4000',
];
```

## Building

You need Node 22, a JDK (`JAVA_HOME`) and the Android SDK (compile SDK 36).

1. Once: make a signing key and copy `tv-native/android/keystore.properties.example` to `keystore.properties` beside it. Keep the key safe: Android only updates an app that is signed with the same one.
2. In `tv-native/`: `npm ci --legacy-peer-deps`.
3. The TV app: `build-apk.bat`. It builds the app and copies it to `public/aurora-tv.apk`. On macOS or Linux run `./gradlew assembleRelease` in `tv-native/android` and copy `app/build/outputs/apk/release/app-release.apk` there yourself.
4. The phone app: `gradlew assembleRelease -Paurora=phone` in `tv-native/android`, then copy `app/build/outputs/apk/release/aurora-phone-release.apk` to `public/aurora-phone.apk`.

## What is compiled ahead

A TV or phone that gets the app from your server, not from a store, runs it uncompiled until it has had a night on its charger. `tv-native/android/app/src/main/baseline-prof.txt` lists the code that runs hot: it goes into the APK, and Gradle writes it a second time as a `.dm` file, which Android 9 and newer use while they install an update. Publish it beside the APK:

```
node tools/app-profile.js public/aurora-tv.apk tv-native/android/app/build/outputs/apk/release/baselineProfiles/0/app-release.dm public/aurora-tv.dm
node tools/app-profile.js public/aurora-phone.apk tv-native/android/app/build/outputs/apk/release/baselineProfiles/0/aurora-phone-release.dm public/aurora-phone.dm
```

An update works without it. The list is made from what a device really ran: walk through every page, then `adb shell cmd package dump-profiles --dump-classes-and-methods com.auroratv` and pull `/data/misc/profman/com.auroratv-primary.prof.txt`. Every line of methods needs an `H`: Android compiles no others, whatever `S` and `P` say.

## A new version

Raise `versionCode` and `versionName` in `tv-native/android/app/build.gradle`, and the same version in `tv-native/src/update.ts`. The words shown with the update are in `public/tv-version.json` and `public/phone-version.json`. TVs and phones are offered the version the server reads out of the published file itself, so they never hear about a build that is not there.

`node tools/release.js` does all of this for a full release: it merges, builds, checks the signatures, tests, tags and publishes. Its options are at the top of the file; `--dry-run` only checks and prints.
