import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  Pressable,
  Animated,
  Easing,
  Image,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Lockup, Icon, Key, Tap, u, clock, paper, coral, ink } from './visuals';
import type { Player } from './music';

function Scene({ cover, height, full = false }: { cover: number; height: number; full?: boolean }) {
  const fade = useRef(new Animated.Value(1)).current;
  const reduce = useRef(false);
  const [previous, setPrevious] = useState(cover);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => (reduce.current = v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => (reduce.current = v));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (previous === cover || reduce.current) {
      fade.setValue(1);
      setPrevious(cover);
      return;
    }
    fade.setValue(0);
    const move = Animated.timing(fade, {
      toValue: 1,
      duration: 460,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    });
    move.start(({ finished }) => {
      if (finished) setPrevious(cover);
    });
    return () => move.stop();
  }, [cover, fade, previous]);
  return (
    <View style={[s.scene, { height }]} pointerEvents="none">
      <Image source={previous} style={s.work} resizeMode="cover" fadeDuration={0} />
      <Animated.Image
        source={cover}
        style={[s.work, { opacity: fade }]}
        resizeMode="cover"
        fadeDuration={0}
      />
      <LinearGradient
        style={StyleSheet.absoluteFill}
        colors={['#06133899', '#0814310A', '#08143100', '#0C173328', '#0C1733DA', ink]}
        locations={full ? [0, 0.1, 0.6, 0.77, 0.96, 1] : [0, 0.17, 0.5, 0.65, 0.87, 1]}
      />
    </View>
  );
}

function Scrubber({ p }: { p: Player }) {
  const [width, setWidth] = useState(1);
  const [preview, setPreview] = useState<number | null>(null);
  const x = useRef(0);
  const value = preview ?? p.time;
  const pos = Math.min(1, Math.max(0, value / (p.duration || 1)));
  const limit = (px: number) => (Math.max(0, Math.min(px, width)) / width) * p.duration;
  const start = (e: GestureResponderEvent) => {
    x.current = e.nativeEvent.pageX - e.nativeEvent.locationX;
    setPreview(limit(e.nativeEvent.locationX));
  };
  const move = (e: GestureResponderEvent) => limit(e.nativeEvent.pageX - x.current);
  useEffect(() => setPreview(null), [p.current?.id]);
  return (
    <View
      accessibilityRole="adjustable"
      accessibilityLabel="Playback position"
      accessible
      accessibilityValue={{
        min: 0,
        max: Math.ceil(p.duration),
        now: Math.floor(value),
        text: clock(value) + ' of ' + clock(p.duration),
      }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) =>
        p.seek(value + (e.nativeEvent.actionName === 'increment' ? 10 : -10))
      }
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      testID="seek"
      style={s.scrub}
      onStartShouldSetResponder={() => true}
      onResponderGrant={start}
      onResponderMove={(e) => setPreview(move(e))}
      onResponderRelease={(e) => {
        p.seek(move(e));
        setPreview(null);
      }}
      onResponderTerminationRequest={() => false}
      onResponderTerminate={() => setPreview(null)}
    >
      <View pointerEvents="none" style={{ width: '100%' }}>
        <View style={s.rail}>
          <View style={[s.fill, { width: (100 * pos + '%') as `${number}%` }]} />
          <View
            style={[
              s.thumb,
              { left: (100 * pos + '%') as `${number}%` },
              preview != null && { transform: [{ scale: 1.34 }] },
            ]}
          />
        </View>
        <View style={u.spread}>
          <Text style={s.timer}>{clock(value)}</Text>
          <Text style={s.timer}>{p.duration ? clock(p.duration) : '–:––'}</Text>
        </View>
      </View>
    </View>
  );
}

type Props = {
  p: Player;
  width: number;
  height: number;
  top: number;
  bottom: number;
  wide: boolean;
  landscape: boolean;
  library: () => void;
  queue: () => void;
  menu: () => void;
  timer: () => void;
};
export default function NowPlaying({
  p,
  width,
  height,
  top,
  bottom,
  wide,
  landscape,
  library,
  menu,
  timer,
  queue,
}: Props) {
  const track = p.current!;
  const [full, expand] = useState(false);
  useEffect(() => {
    if (!full) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      expand(false);
      return true;
    });
    return () => sub.remove();
  }, [full]);
  const small = height - top - bottom < 700;
  const compact = height - top - bottom < 550;
  const playSize = compact ? 56 : small ? 68 : 78;
  const inset = landscape || width < 360 ? 18 : Math.min(44, Math.round(width * 0.062));
  const nextId =
    p.repeat === 'one'
      ? track.id
      : (p.queue[p.index + 1] ?? (p.repeat === 'all' ? p.queue[0] : undefined));
  const next = p.tracks.find((t) => t.id === nextId);
  const [controlHeight, measure] = useState(small ? 295 : 340);
  const worldHeight = Math.min(
    height,
    Math.max(200, height - controlHeight + Math.min(165, height * 0.19)),
  );
  const pan = PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 14 || g.dy > 14,
    onPanResponderRelease: (_, g) => {
      if (g.dy > 60 && g.dy > Math.abs(g.dx)) full ? expand(false) : library();
      else if (g.dx < -55) p.next();
      else if (g.dx > 55) p.prev();
    },
  });
  if (full && !p.error)
    return (
      <View style={{ width, height, backgroundColor: ink }}>
        <Scene cover={track.cover} height={height} full />
        <View style={{ flex: 1 }} {...pan.panHandlers}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Return to player"
            style={StyleSheet.absoluteFill}
            onPress={() => expand(false)}
          />
          <View
            style={{
              position: 'absolute',
              top: top + 10,
              right: 16,
              backgroundColor: '#07102788',
              borderRadius: 30,
            }}
          >
            <Key name="close" label="Close artwork" onPress={() => expand(false)} />
          </View>
        </View>
        <View
          style={[
            u.row,
            { gap: 10, paddingHorizontal: inset, paddingBottom: Math.max(bottom + 12, 26) },
          ]}
        >
          <Tap style={u.ell} label="Show full controls" onPress={() => expand(false)}>
            <Text style={u.h2} numberOfLines={1}>
              {track.title}
            </Text>
            <Text style={u.meta} numberOfLines={1}>
              {track.artist}
            </Text>
          </Tap>
          <Key
            name={p.playing ? 'pause' : 'play'}
            label={p.playing ? 'Pause' : 'Play'}
            onPress={p.toggle}
            style={s.play}
          />
          <Key name="next" label="Next song" onPress={p.next} />
        </View>
      </View>
    );
  return (
    <View
      style={{
        width,
        height,
        overflow: 'hidden',
        backgroundColor: ink,
        flexDirection: landscape ? 'row' : 'column',
      }}
    >
      <View style={{ flex: 1 }}>
        <Scene cover={track.cover} height={landscape ? height : worldHeight} full={landscape} />
        <View
          style={[
            u.spread,
            { marginTop: top + (compact ? 0 : 6), paddingHorizontal: Math.max(inset - 11, 6) },
          ]}
        >
          <Key name={wide ? 'library' : 'down'} size={26} label="Open library" onPress={library} />
          <Tap label="Browse library" onPress={library} style={s.heading}>
            {wide ? (
              <Text style={[u.name, { fontSize: 17 }]}>Now playing</Text>
            ) : landscape && width < 660 ? (
              <Text style={u.name}>Kickfox</Text>
            ) : (
              <Lockup compact />
            )}
          </Tap>
          <Key name="more" label="More options" size={23} onPress={menu} />
        </View>
        <View style={{ flex: 1 }} {...pan.panHandlers}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View artwork"
            style={StyleSheet.absoluteFill}
            onPress={() => expand(true)}
          />
          {p.sleep !== null && (
            <Tap
              label="Active sleep timer"
              onPress={timer}
              style={[
                u.row,
                {
                  alignSelf: 'flex-end',
                  marginRight: inset,
                  minHeight: 42,
                  paddingHorizontal: 12,
                  borderRadius: 24,
                  gap: 6,
                  backgroundColor: '#071027CC',
                },
              ]}
            >
              <Icon name="moon" size={17} />
              <Text style={[u.name, { fontSize: 14 }]}>
                {p.sleep === 'end' ? 'End of song' : clock(p.sleep)}
              </Text>
            </Tap>
          )}
        </View>
      </View>
      <View
        style={[
          { paddingHorizontal: inset, paddingBottom: Math.max(14, bottom + 7) },
          landscape && {
            width: Math.max(315, width * 0.54),
            paddingTop: top,
            justifyContent: 'center',
          },
        ]}
        onLayout={(e) => measure(e.nativeEvent.layout.height)}
      >
        {p.error ? (
          <Text accessibilityRole="alert" style={[u.meta, { color: '#FFC8BA' }]}>
            {p.error}
          </Text>
        ) : null}
        <View style={[u.row, { gap: 10 }]}>
          <View style={u.ell}>
            <Text
              style={[
                u.h1,
                { fontSize: small ? 30 : Math.min(width * 0.09, 40), lineHeight: small ? 39 : 49 },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.68}
            >
              {track.title}
            </Text>
            <Text style={[s.artist, { fontSize: small ? 18 : 20 }]} numberOfLines={1}>
              {track.artist}
            </Text>
          </View>
          <Key
            name="heart"
            size={31}
            label={p.liked.has(track.id) ? 'Unlike song' : 'Like song'}
            selected={p.liked.has(track.id)}
            onPress={() => p.like(track.id)}
            style={{ marginRight: -7 }}
          />
        </View>
        <View style={{ marginTop: small ? 1 : 12 }}>
          <Scrubber p={p} />
        </View>
        <View
          style={[
            u.spread,
            {
              marginHorizontal: -6,
              marginTop: compact ? 2 : small ? 6 : 14,
              marginBottom: compact ? 9 : small ? 18 : 30,
            },
          ]}
        >
          <Key
            name="shuffle"
            size={24}
            label="Shuffle"
            selected={p.shuffle}
            onPress={p.shuffleToggle}
          />
          <Key name="prev" size={33} label="Previous song" onPress={p.prev} />
          <Tap
            label={p.playing ? 'Pause' : 'Play'}
            onPress={p.toggle}
            style={[s.play, { height: playSize, width: playSize }]}
          >
            <Icon name={p.playing ? 'pause' : 'play'} size={playSize * 0.49} />
          </Tap>
          <Key name="next" size={33} label="Next song" onPress={p.next} />
          <Key
            name="repeat"
            size={25}
            label={'Repeat ' + p.repeat}
            selected={p.repeat !== 'off'}
            one={p.repeat === 'one'}
            onPress={p.cycleRepeat}
          />
        </View>
        <Tap
          label="Open queue"
          onPress={queue}
          style={[s.up, { minHeight: compact ? 52 : small ? 62 : 70 }]}
        >
          {next ? (
            <Image
              source={next.cover}
              style={{ width: compact ? 38 : 46, height: compact ? 38 : 46, borderRadius: 7 }}
            />
          ) : (
            <Icon name="note" />
          )}
          <View style={u.ell}>
            <Text style={[u.meta, { fontSize: 13, lineHeight: 17 }]}>
              {next ? 'Up next' : 'End of queue'}
            </Text>
            <Text numberOfLines={1} style={[u.name, { marginTop: 2 }]}>
              {next ? next.title + '  ·  ' + next.artist : 'View queue'}
            </Text>
          </View>
          <Icon name="queue" size={25} />
        </Tap>
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  scene: { position: 'absolute', left: 0, right: 0, top: 0, overflow: 'hidden' },
  work: { ...StyleSheet.absoluteFill, height: '100%', width: '100%' },
  heading: { height: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  artist: { color: '#F1F4FF', marginTop: 1 },
  scrub: { height: 54, paddingTop: 18, userSelect: 'none', cursor: 'pointer' },
  rail: { height: 4, backgroundColor: '#FFFFFF44', borderRadius: 2, marginHorizontal: 4 },
  fill: { height: 4, borderRadius: 2, backgroundColor: coral },
  thumb: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: paper,
    position: 'absolute',
    top: -5,
    marginLeft: -7,
  },
  timer: {
    fontSize: 13,
    color: '#E8EDFF',
    marginTop: 10,
    fontVariant: ['tabular-nums'],
    fontWeight: '500',
  },
  play: {
    backgroundColor: '#FF510C',
    borderRadius: 100,
    justifyContent: 'center',
    alignItems: 'center',
  },
  up: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingRight: 17,
    gap: 13,
    borderRadius: 14,
    backgroundColor: '#FFFFFF10',
    borderWidth: 1,
    borderColor: '#FFFFFF1F',
  },
});
