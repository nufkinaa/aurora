# The Aurora TV app and the Android phone app

One react-native-tvos project, two apps:

- **TV** (`com.auroratv`): entry `index.js` → `App.tsx`, screens in `src/screens`.
- **Phone** (`com.aurora.phone`): entry `index.phone.js` → `src/phone/PhoneApp.tsx`.

They share `src/*.ts` (api, storage, rules), `src/AppRoot.tsx` and the player
(`src/playback/Player.tsx`). Neither builds for iOS.

```sh
npm ci --legacy-peer-deps      # postinstall applies patches/
npx tsc --noEmit -p .
npx jest -c jest.logic.config.js
cd android && ./gradlew assembleRelease                  # TV
cd android && ./gradlew assembleRelease -Paurora=phone   # phone
```

Release builds need `android/keystore.properties` (copy the `.example`).
`tools/` bakes the pictures in `src/assets` and `src/phone/assets`.
