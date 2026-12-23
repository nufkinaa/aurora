import {api, ApiError, GoneTitle} from '../../api';

// A file that has gone since the list it was pressed on (deleted, tidied up, replaced): the same title
// from the file there is of it now. Not in a party: all of it watches one file.
export const itemOf = (id: string, profileId: string, party: boolean) =>
  api.itemToPlay(id, profileId, party).catch((e: ApiError) => {
    const now = e.gone?.now;
    if (party || !now) throw e;
    return api.itemToPlay(now, profileId);
  });
// ... and without one: which title it was, and the way to get it again.
export const goneErr = (w: GoneTitle) => ({
  title: `${w.title}${w.season != null ? ` S${w.season} E${w.episode}` : ''} isn't on Aurora any more`,
  retry: false,
  again: w.imdbId ? {id: w.imdbId, imdbId: w.imdbId, type: w.type, title: w.title, season: w.season, episode: w.episode, source: 'stream' as const} : undefined,
});
/** Asked again when a film does not play: null, or that its file has gone. */
export const whyNot = (id: string, profileId: string) =>
  api.item(id, profileId, true).then(
    () => null,
    (e: ApiError) => (e.gone?.was ? goneErr(e.gone.was) : null),
  );
