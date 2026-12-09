import React from 'react';
import {StyleSheet, Text, View} from 'react-native';

// A source's picture and sound formats as badges, "Dolby Vision", "HDR10+",
// "Dolby Atmos", "DTS:X"…, read off the release name by the server
// (src/media/formats.js, `stream.formats`). The site's `.src-fmts` (ui.js
// formatPills, glass.css): picture warm, sound cool, the top formats filled,
// Dolby Vision gold into pink. Text only, never a logo.

const PICTURE = ['Dolby Vision', 'HDR10+', 'HDR10', 'HLG'];
const TOP = ['Dolby Vision', 'HDR10+', 'Dolby Atmos', 'DTS:X'];

// The release tags the badges already say: the row's words drop them when
// the list came with formats (an older server's list keeps them).
export const FORMAT_TAGS = ['DV', 'HDR', 'Atmos', 'TrueHD', 'DTS-HD', 'DTS', 'DD+'];
export const wordsTags = (tags: string[] | null | undefined, formats: string[] | null | undefined) =>
  (tags || []).filter(t => !Array.isArray(formats) || !FORMAT_TAGS.includes(t));

export function FormatPills({formats, size = 'tv'}: {formats?: string[] | null; size?: 'tv' | 'phone'}) {
  const list = (formats || []).filter(Boolean);
  if (!list.length) return null;
  const big = size === 'tv';
  return (
    <View style={[st.wrap, big ? st.wrapTv : st.wrapPhone]} accessible accessibilityLabel={`Formats: ${list.join(', ')}`}>
      {list.map(f => {
        const pic = PICTURE.includes(f);
        const top = TOP.includes(f);
        return (
          <View
            key={f}
            style={[
              st.pill,
              big ? st.pillTv : st.pillPhone,
              pic ? st.pic : st.snd,
              top && (pic ? st.picTop : st.sndTop),
              f === 'Dolby Vision' && st.dv,
            ]}>
            <Text style={[st.text, big ? st.textTv : st.textPhone, {color: f === 'Dolby Vision' ? '#fde68a' : pic ? '#fcd34d' : '#7dd3fc'}]}>
              {f.toUpperCase()}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const st = StyleSheet.create({
  wrap: {flexDirection: 'row', flexWrap: 'wrap'},
  wrapTv: {gap: 8, marginTop: 6},
  wrapPhone: {gap: 6, marginTop: 6},
  pill: {borderWidth: 1, borderRadius: 6, overflow: 'hidden'},
  pillTv: {paddingHorizontal: 9, paddingVertical: 2},
  pillPhone: {paddingHorizontal: 7, paddingVertical: 2},
  pic: {borderColor: 'rgba(252,211,77,0.38)'},
  snd: {borderColor: 'rgba(125,211,252,0.36)'},
  picTop: {backgroundColor: 'rgba(252,211,77,0.14)'},
  sndTop: {backgroundColor: 'rgba(125,211,252,0.14)'},
  dv: {
    borderColor: 'rgba(253,230,138,0.5)',
    experimental_backgroundImage: 'linear-gradient(90deg, rgba(252,211,77,0.2), rgba(244,114,182,0.16))',
  },
  text: {fontWeight: '800', letterSpacing: 0.8},
  textTv: {fontSize: 12},
  textPhone: {fontSize: 10.5},
});
