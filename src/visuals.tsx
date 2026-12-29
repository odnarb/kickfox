import React from 'react';
import { Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

export const ink = '#0C1733',
  coral = '#FF7443',
  paper = '#FCFCFF',
  mist = '#B6C3DC';
const strokes = {
  speaker: 'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14',
  muted: 'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6',
  up: 'M4 16l8-8 8 8',
  moon: 'M20.8 13.4A9 9 0 0 1 10.6 3.2 9 9 0 1 0 20.8 13.4Z',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l4 2',
  sliders: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z',
  edit: 'M4 15L16 3l5 5-12 12-6 1zM13 6l5 5',
  sort: 'M3 6h18M3 12h12M3 18h6',
  save: 'M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5',
  restore: 'M12 16V3m-5 5 5-5 5 5M3 16v5h18v-5',
  landscape: 'M3 4h18v16H3zM3 17l6-6 4 4 3-3 5 5M16 8h.5',
  down: 'M4 8l8 8 8-8',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  close: 'M5 5l14 14M5 19L19 5',
  plus: 'M12 4v16M4 12h16',
  external: 'M6 18L18 6M7 6h11v11',
  repeat: 'M17 2l3.5 3.5L17 9M20 5.5H7A4 4 0 003 9.5V11m4 11l-3.5-3.5L7 15m-3 3.5h13a4 4 0 004-4V13',
  shuffle:
    'M2 6h2.5c5.8 0 8.3 12 14 12h3M18 15l3.5 3-3.5 3M2 18h2c2.4 0 4.2-2.1 5.5-3.6M14 9.4c1.6-2.2 2.7-3.4 4.8-3.4h2.7M18 3l3.5 3-3.5 3',
  heart:
    'M20.7 5.7a5.45 5.45 0 00-7.7 0l-1 1-1-1a5.45 5.45 0 00-7.7 7.7l8.7 8.3 8.7-8.3a5.45 5.45 0 000-7.7Z',
  queue: 'M3 5h18M3 11h18M3 17h9',
  library: 'M4 4v16M9 4v16M14 4l6 16',
  playNext: 'M4 5h16M4 11h9M4 17h6m8-4v8m-4-4h8',
  delete: 'M3 6h18m-12 0V3h6v3m-10 0l1.3 15h11.4L19 6M10 10v7m4-7v7',
  search: 'M16.2 16.2L21 21M18 10.5a7.5 7.5 0 11-15 0 7.5 7.5 0 0115 0Z',
  check: 'M4 12l5 5L20 6',
  note: 'M9 17V5l11-2v12M9 9l11-2M9 17c0 4-6 5-6 1.7S9 15 9 17m11-2c0 4-6 5-6 1.7s6-3.7 6-1.7',
  list: 'M3 5h18M3 12h18M3 19h18',
};
const fills = {
  play: 'M6 3.5Q6 1.5 7.9 2.6L21 10.9q1.6 1.1 0 2.2L7.9 21.4Q6 22.5 6 20.5Z',
  pause:
    'M5 4Q5 3 6 3H9Q10 3 10 4V20Q10 21 9 21H6Q5 21 5 20ZM14 4Q14 3 15 3H18Q19 3 19 4V20Q19 21 18 21H15Q14 21 14 20Z',
  next: 'M3.5 4q0-1.8 1.55-.8L17 11V4a1.5 1.5 0 013 0v16a1.5 1.5 0 01-3 0v-7L5.05 20.8Q3.5 22 3.5 20Z',
  prev: 'M20.5 4q0-1.8-1.55-.8L7 11V4a1.5 1.5 0 00-3 0v16a1.5 1.5 0 003 0v-7l11.95 7.8Q20.5 22 20.5 20Z',
};
export type SymbolName = keyof typeof strokes | keyof typeof fills | 'more';
export function Icon({
  name,
  size = 24,
  color = paper,
  solid = false,
}: {
  name: SymbolName;
  size?: number;
  color?: string;
  solid?: boolean;
}) {
  return (
    <Svg accessible={false} width={size} height={size} viewBox="0 0 24 24" fill="none">
      {name === 'more' ? (
        [4, 12, 20].map((cx) => <Circle key={cx} cx={cx} cy={12} r={2} fill={color} />)
      ) : name in fills ? (
        <Path d={fills[name as keyof typeof fills]} fill={color} />
      ) : (
        <Path
          d={strokes[name as keyof typeof strokes]}
          fill={solid ? color : 'none'}
          strokeWidth={name === 'heart' ? 1.7 : 2.1}
          stroke={color}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
      {name === 'queue' && <Path d="M16 14l6 3.5-6 3.5Z" fill={color} />}
    </Svg>
  );
}
export function Brand({ size = 33 }: { size?: number }) {
  return (
    <Image
      source={require('../assets/icon.png')}
      style={{ width: size, height: size, borderRadius: size * 0.222 }}
    />
  );
}
export function Lockup({ compact = false }: { compact?: boolean }) {
  return (
    <View
      accessible
      accessibilityLabel="Kickfox"
      style={{ flexDirection: 'row', alignItems: 'center', gap: compact ? 7 : 9 }}
    >
      <Brand size={compact ? 28 : 34} />
      <Image
        source={require('../assets/wordmark.png')}
        style={{ width: compact ? 95 : 116, height: compact ? 19 : 23 }}
        resizeMode="contain"
      />
    </View>
  );
}
export function Tap({
  label,
  onPress,
  style,
  children,
  selected,
  testID,
}: {
  label: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
  selected?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      aria-pressed={selected}
      testID={testID}
      onPress={onPress}
      style={({ pressed }) => [style, pressed && { opacity: 0.68 }]}
    >
      {children}
    </Pressable>
  );
}
type KeyProps = {
  label: string;
  onPress: () => void;
  name: SymbolName;
  color?: string;
  size?: number;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
  one?: boolean;
};
export function Key({ label, onPress, name, color, size, selected, style, one }: KeyProps) {
  return (
    <Tap label={label} onPress={onPress} selected={selected} style={[u.key, style]}>
      <Icon
        name={name}
        size={size}
        color={color ?? (selected ? coral : paper)}
        solid={name === 'heart' && selected}
      />
      {one && (
        <Text style={{ position: 'absolute', fontSize: 11, fontWeight: 'bold', color: coral }}>1</Text>
      )}
      {selected && (name === 'shuffle' || name === 'repeat') && <View style={u.dot} />}
    </Tap>
  );
}
export const u = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  spread: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  key: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  dot: {
    height: 4,
    width: 4,
    backgroundColor: coral,
    borderRadius: 2,
    position: 'absolute',
    bottom: 0,
  },
  h1: { color: paper, fontFamily: 'Manrope', fontSize: 32, lineHeight: 42, letterSpacing: -1 },
  h2: { color: paper, fontFamily: 'Manrope', fontSize: 21, letterSpacing: -0.45 },
  name: { fontWeight: '600', fontSize: 16, color: paper },
  meta: { fontSize: 14, color: mist, lineHeight: 20 },
  line: { height: 1, backgroundColor: '#FFFFFF15', marginVertical: 12 },
  thumb: { width: 50, height: 50, borderRadius: 8 },
  ell: { flex: 1, minWidth: 0 },
  button: {
    justifyContent: 'center',
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    backgroundColor: coral,
    borderRadius: 25,
    paddingHorizontal: 19,
    minHeight: 48,
  },
});
export function clock(seconds: number) {
  seconds = Math.max(0, Math.floor(seconds)) || 0;
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
