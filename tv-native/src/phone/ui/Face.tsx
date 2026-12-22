// Somebody's face: their picture, else the one they chose on their colour.
import React from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import {imgSrc, Profile} from '../../api';
import {colors} from '../theme';

type Who = {[K in 'avatar' | 'color' | 'avatarImage' | 'name']?: Profile[K] | null} | null;

export default function Face({who, size = 42}: {who?: Who; size?: number}) {
  const src = who?.avatarImage ? imgSrc(who.avatarImage) : null;
  return (
    <View style={[s.box, {width: size, height: size, borderRadius: size / 3.6, backgroundColor: who?.color || '#3a3560'}]} importantForAccessibility="no-hide-descendants">
      {src ? (
        <Image source={src} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0} />
      ) : (
        <Text style={[s.sign, {fontSize: size * 0.52, lineHeight: size * 0.72}]} allowFontScaling={false}>
          {who?.avatar || who?.name?.[0] || ''}
        </Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({box: {alignItems: 'center', justifyContent: 'center', overflow: 'hidden'}, sign: {color: colors.text, fontWeight: '700'}});
