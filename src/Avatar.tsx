import { themed } from './theme';
import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
export function Avatar({
  photo,
  name,
  size = 46,
}: {
  photo?: string;
  name: string;
  size?: number;
}) {
  const { styles } = useStyles();
  const shape = { width: size, height: size, borderRadius: size / 2 };
  return photo ? (
    <Image style={shape} source={{ uri: 'data:image/jpeg;base64,' + photo }} />
  ) : (
    <View style={[styles.circle, shape]}>
      <Text style={[styles.initial, { fontSize: size * 0.42 }]}>
        {Array.from(name.trim())[0]?.toUpperCase() ?? '+'}
      </Text>
    </View>
  );
}
const useStyles = themed(c =>
  StyleSheet.create({
    circle: {
      backgroundColor: c.avatar,
      alignItems: 'center',
      justifyContent: 'center',
    },
    initial: { fontWeight: '600', color: c.accent },
  }),
);
