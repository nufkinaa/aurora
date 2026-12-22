// How big a download is: asked once, kept on this phone, changed in Settings. And, for a film that also
// speaks the language you read, which of the two.
import React from 'react';
import {closeOverlay, openPanel, overlayOpen} from '../../overlay';
import Line from '../ui/Line';
import Sheet, {useCloseSheet} from '../ui/Sheet';
import {OfflineQuality, sizeRows, soundLabel} from './rules';
import {Chooser, setOfflinePrefs} from './store';

type Row<T> = {id: T; label: string; sub?: string | null; size?: string};
function Rows<T>({rows, onPick}: {rows: Row<T>[]; onPick: (id: T) => void}) {
  const close = useCloseSheet();
  return (
    <>
      {rows.map(r => (
        <Line
          key={String(r.id)}
          last
          uiId={r.size === undefined ? 'download.sound' : 'download.size'}
          label={r.label}
          sub={r.sub}
          value={r.size}
          onPress={() => {
            onPick(r.id);
            close();
          }}
        />
      ))}
    </>
  );
}
const askOne = <T,>(title: string, sub: string, rows: Row<T>[]) =>
  new Promise<T | null>(done => {
    if (overlayOpen()) return done(null);
    let picked: T | null = null;
    openPanel(
      <Sheet
        title={title}
        sub={sub}
        onClose={() => {
          closeOverlay();
          done(picked);
        }}>
        <Rows rows={rows} onPick={id => (picked = id)} />
      </Sheet>,
    );
  });

export const choose: Chooser = async o => {
  let size: OfflineQuality | null = o.size;
  if (!size) {
    const rows = sizeRows(o.options, o.times);
    size = rows.length > 1 ? await askOne('How big should downloads be?', 'Asked once. You can change it in Settings.', rows) : rows[0]?.id || 'original';
    if (!size) return null;
    if (rows.length > 1) setOfflinePrefs({quality: size});
  }
  if (!o.sounds.length) return {size, sound: null};
  const sound = await askOne(
    'Which language?',
    'A download holds one.',
    o.sounds.flatMap((t, id) => (t.commentary ? [] : [{id, label: soundLabel(t)}])),
  );
  return sound === null ? null : {size, sound};
};
/** (its name is not asked about: the question is the same for every title) */
export const chooseQuality = (_name?: string): Chooser => choose;
