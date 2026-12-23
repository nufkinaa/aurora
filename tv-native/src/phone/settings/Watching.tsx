// Settings, Watching: what happens by itself, what Aurora knows you like, films with others.
import React from 'react';
import {openChoose, openJoinParty} from '../../overlay';
import {useHouse} from '../../settings';
import {pushPhone} from '../nav';
import {Go, Part, Shared, Toggle} from './parts';

export default function Watching({prefs, save, kid, profileId}: Shared) {
  const {house, muted, recommend, hearAgain} = useHouse(profileId, kid === null);
  return (
    <>
      <Part>
        <Toggle uiId="settings.autoplay" label="Play the next episode by itself" sub="It starts a few seconds after the credits begin." on={prefs.autoplayNext} set={autoplayNext => save({autoplayNext})} />
        <Toggle uiId="settings.skipintros" label="Always skip intros" sub="Recaps too. You can always go back." on={prefs.skipIntros} set={skipIntros => save({skipIntros})} />
        {kid === null ? <Toggle uiId="settings.smartnext" label="Have the next episode ready" sub="Aurora fetches it while you watch, so it starts at once." on={prefs.smartDownloads} set={smartDownloads => save({smartDownloads})} /> : null}
        <Toggle uiId="settings.trailers" label="Trailers on Home" sub="On a TV or a computer, what Aurora suggests shows its trailer after a few seconds, without sound." on={prefs.homeTrailers} set={homeTrailers => save({homeTrailers})} />
      </Part>
      <Part title="What you like">
        <Go uiId="settings.taste" label="Pick a few you loved" sub="Home learns from them." onPress={() => pushPhone('Taste')} />
        <Go uiId="settings.history" label="What you've watched" onPress={() => pushPhone('Settings', {page: 'watched'})} />
        <Go uiId="settings.wrapped" label="Your year in Aurora" sub="Your hours, your number one, and what kind of viewer you are." onPress={() => pushPhone('Wrapped')} />
        {house && kid === null ? <Toggle uiId="settings.hh.toggle" label="Let people recommend to you" sub="Movies and shows from the others here, on your Home." on={house.on} set={recommend} /> : null}
        {house && kid === null ? <Go uiId="settings.hh.sent" label="What you recommended" sub="And what came of it." onPress={() => pushPhone('Household', {tab: 'sent'})} /> : null}
        {house?.on && muted.length ? (
          <Go
            uiId="settings.hh.mute"
            label="People you muted"
            value={String(muted.length)}
            onPress={() => openChoose({title: 'Hear from them again?', sub: "What they recommend does not reach you. They aren't told.", options: muted.map(p => ({id: p.id, label: p.name})), value: '', onPick: hearAgain})}
          />
        ) : null}
      </Part>
      <Part title="With others">
        <Go uiId="settings.party" label="Join somebody's movie" sub="With the four letters on their screen." onPress={openJoinParty} />
      </Part>
    </>
  );
}
