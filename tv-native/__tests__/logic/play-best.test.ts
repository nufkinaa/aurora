// What a chosen source hands the player (src/playBest.ts).
import {
  runtimeToSeconds,
  streamPlayItem,
} from '../../src/playBest';
import type {Stream} from '../../src/api';

const st = (o: Partial<Stream>): Stream =>
  ({infoHash: 'h'.repeat(40), fileIdx: 0, filename: '', release: '', provider: null, quality: '1080p', qualityLabel: '', tags: [], cam: false, dubbed: false, seeders: 10, sizeString: '2 GB', sizeBytes: 2e9, languages: [], ...o}) as Stream;

describe('what the player is handed', () => {
  const film = {type: 'movie' as const, imdbId: 'tt1', title: 'Film', year: 2020, runtime: '1h 52min', poster: '/p.jpg'};
  test("a film: the server's stream routes, the true runtime, card metadata", () => {
    const pi = streamPlayItem(st({infoHash: 'abc', fileIdx: 2}), film);
    expect(pi).toMatchObject({
      id: 'torrent|abc|2',
      videoUrl: '/stream/torrent/abc/2',
      transcodeBase: '/stream/torrent/hls/abc/2',
      isTorrent: true,
      type: 'movie',
      imdbId: 'tt1',
      duration: 112 * 60,
      needsTranscode: false,
      transcodeV: 'copy',
      cover: '/p.jpg',
      year: 2020,
    });
    expect(pi.season).toBeUndefined();
  });
  test('an episode carries its season and episode — what the player fetches its subtitles by', () => {
    const pi = streamPlayItem(st({}), {...film, type: 'series', season: 2, episode: 5});
    expect(pi).toMatchObject({type: 'show', season: 2, episode: 5, imdbId: 'tt1'});
  });
  test("the release's own name rides along — the server ranks subtitle files against it (fix-subs)", () => {
    expect(streamPlayItem(st({filename: 'Film.2020.1080p.WEB-DL.GRP.mkv', release: 'Film 2020'}), film).release).toBe('Film.2020.1080p.WEB-DL.GRP.mkv');
    expect(streamPlayItem(st({release: 'Film 2020'}), film).release).toBe('Film 2020');
    expect(streamPlayItem(st({}), film).release).toBeUndefined();
  });
  test('release tags pick the remux up front: audio → copy, picture → h264', () => {
    expect(streamPlayItem(st({tags: ['DTS']}), film)).toMatchObject({needsTranscode: true, transcodeV: 'copy'});
    expect(streamPlayItem(st({tags: ['H.265', 'Atmos']}), film)).toMatchObject({needsTranscode: true, transcodeV: 'h264'});
  });
  test('runtimes', () => {
    expect(runtimeToSeconds('152 min')).toBe(152 * 60);
    expect(runtimeToSeconds(45)).toBe(45 * 60);
    expect(runtimeToSeconds(null)).toBe(0);
  });
});
