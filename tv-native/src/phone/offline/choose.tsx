// How big a download is: asked once, kept on this phone, changed in Settings. And, for a film that also
// speaks the language you read, which of the two.
import React from 'react';
import {closeOverlay, openPanel, overlayOpen} from '../../overlay';
import Line from '../ui/Line';
import Sheet, {useCloseSheet} from '../ui/Sheet';
import {fits, fmtSize, OfflineQuality, pickOption, sizeRows, soundLabel} from './rules';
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
  if (o.free) {
    const {free, times} = o;
    size = await askOne(
      `${times > 1 ? "They don't" : "It doesn't"} fit at that size`,
      `There is room for ${fmtSize(free)} on this device. This is for this download only.`,
      sizeRows(o.options, times).filter(r => fits(o.options, r.id, times, free)),
    );
    if (!size) return null;
  }
  if (!size) {
    const rows = sizeRows(o.options, o.times);
    size = rows.length ? await askOne('How big should downloads be?', 'Asked once. You can change it in Settings.', rows) : 'original';
    if (!size) return null;
    if (rows.length) setOfflinePrefs({quality: size});
  }
  if (!o.sounds.length || pickOption(o.options, size)?.whole) return {size, sound: null};
  const sound = await askOne(
    'Which language?',
    'A download holds one.',
    o.sounds.flatMap((t, id) => (t.commentary ? [] : [{id, label: soundLabel(t)}])),
  );
  return sound === null ? null : {size, sound};
};
