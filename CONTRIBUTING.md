# Contributing to Aurora

One Node server, a plain JavaScript website with no build step, and a React Native app for Android TV and Android phones.

## Get it running

You need Node 22.13 or newer.

```bash
git clone https://github.com/nufkinaa/aurora.git
cd aurora
npm install
cp config.example.json config.json   # point it at any folder with a video file
cp .env.example .env                 # set AURORA_ADMIN_PASSWORD
npm start                            # http://localhost:4000
```

Website changes (`public/`) show on a refresh. Server changes need a restart. ffmpeg, aria2 and Tesseract are optional; without them the parts that need them are off. The apps have their own guide: [tv-native/README.md](tv-native/README.md).

## Before you open a pull request

1. `npm test` passes. If you touched the website, run its browser tests for that page too: [docs/testing.md](docs/testing.md).
2. You tried the change: in a browser, at phone width, and with the keyboard arrows if it can be focused.
3. If you changed an API route, both users of it still work: the website (`public/js/`) and the apps (`tv-native/src/api.ts`).
4. The description says what was wrong or missing and how you checked it.

One fix or feature per pull request.

## Code

- Match what is around you. Plain CommonJS on the server, plain ES modules in `public/js/`; no framework, TypeScript only in `tv-native/`.
- Comments say why, not what.
- No new dependency without a very good reason: the server has four.
- Words in the interface are plain, short and friendly.

## Useful without code

Bug reports with steps to reproduce, and playback reports that name the device, the browser and the file's format.

Questions: [open an issue](https://github.com/nufkinaa/aurora/issues). Security problems: [SECURITY.md](SECURITY.md).
