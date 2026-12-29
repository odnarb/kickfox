import { makeMix } from './mix';
import React, { useMemo, useState } from 'react';
import { FlatList, Image, ImageBackground, Platform, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Lockup, Icon, Key, Tap, u, clock, ink, coral, mist, paper } from './visuals';
import { covers, type Player } from './music';
import type { LinkItem, Catalog } from './catalog';
import type { Track } from './queue';
import SpotifyPlaylist from './SpotifyPlaylist';
import { tabOnlyImports } from './imports';
import { Search } from './Search';

export type Page =
  | 'playing'
  | 'library'
  | 'queue'
  | 'spotify'
  | 'liked'
  | 'mix'
  | 'history'
  | 'settings';
export type Mix = { name: string; ids: string[] };
type Props = {
  volumeControl: React.ReactNode;
  catalog: Catalog | null;
  sort: number;
  chooseSort: (value: number) => void;
  initialQuery: string;
  searchPlaylist: (query: string) => void;
  p: Player;
  page: Page;
  go: (page: Page) => void;
  top: number;
  bottom: number;
  wide: boolean;
  options: (t: Track) => void;
  importFiles: () => void;
  openSpotify: (s?: LinkItem) => void;
  lastUri: string;
  saveMix: () => void;
  mixes: Mix[];
  mixIndex: number;
  showMix: (index: number) => void;
  deleteMix: () => void;
  editMix: (i?: number) => void;
  clearHistory: () => void;
  settings: React.ReactNode;
};
const matches = (t: { title: string; artist: string }, query: string) =>
  (t.title + ' ' + t.artist).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());

function Row({
  song,
  active,
  play,
  options,
  playing,
}: {
  song: Track;
  active: boolean;
  play: () => void;
  options: () => void;
  playing: boolean;
}) {
  return (
    <View style={[u.row, { gap: 4 }]}>
      <Tap
        label={(active && playing ? 'Pause ' : 'Play ') + song.title}
        onPress={play}
        style={[u.row, u.ell, { gap: 13, minHeight: 70 }]}
      >
        <View>
          <Image source={song.cover} style={u.thumb} />
          {active && (
            <View style={s.active}>
              <Icon size={22} name={playing ? 'pause' : 'play'} />
            </View>
          )}
        </View>
        <View style={u.ell}>
          <Text numberOfLines={1} style={[u.name, active && { color: coral }]}>
            {song.title}
          </Text>
          <Text style={[u.meta, { marginTop: 3 }]} numberOfLines={1}>
            {song.artist}
          </Text>
        </View>
        <Text style={u.meta}>{song.duration ? clock(song.duration) : ''}</Text>
      </Tap>
      <Key
        name="more"
        color={mist}
        size={20}
        onPress={options}
        label={'Options for ' + song.title}
        style={{ marginRight: -10 }}
      />
    </View>
  );
}
export default function Library({
  volumeControl,
  catalog,
  sort,
  chooseSort,
  initialQuery,
  searchPlaylist,
  p,
  page,
  go,
  top,
  bottom,
  wide,
  options,
  importFiles,
  openSpotify,
  lastUri,
  saveMix,
  mixes,
  mixIndex,
  showMix,
  deleteMix,
  editMix,
  clearHistory,
  settings,
}: Props) {
  const [search, filter] = useState('');
  const orderNames = ['Added', 'Title', 'Artist', 'Newest'];
  const lib = page === 'library',
    queue = page === 'queue',
    mix = page === 'mix',
    recent = page === 'history';
  const byId = useMemo(() => new Map(p.tracks.map((t) => [t.id, t])), [p.tracks]);
  const ordered = (ids: string[]) => ids.map((id) => byId.get(id)).filter((t): t is Track => !!t);
  const liked = useMemo(() => p.tracks.filter((t) => p.liked.has(t.id)), [p.tracks, p.liked]);
  const currentMix = mixes[mixIndex];
  const main = useMemo(() => {
    if (queue) return ordered(p.queue);
    if (recent) return ordered(p.history);
    if (mix) return ordered(currentMix?.ids ?? []);
    if (page === 'liked') return liked;
    if (!lib) return [];
    const list = p.tracks.filter((t) => matches(t, search));
    if (sort === 3) return list.reverse();
    if (sort === 1 || sort === 2) {
      const field = sort === 1 ? 'title' : 'artist';
      list.sort((a, b) => a[field].localeCompare(b[field]) || a.title.localeCompare(b.title));
    }
    return list;
  }, [p.tracks, p.queue, p.history, liked, currentMix, search, sort, page]);
  const items = useMemo(
    () => (queue ? [...main.slice(p.index), ...main.slice(0, p.index)] : main),
    [main, p.index, queue],
  );
  const available = useMemo(
    () => search.trim() && catalog?.items.some((t) => matches(t, search)),
    [search, catalog],
  );
  const title = queue ? 'Queue' : recent ? 'Recently played' : mix ? currentMix?.name : 'Liked songs';
  const start = (song: Track) => {
    if (queue) p.select(song.id);
    else if (song.id === p.current?.id && p.queue.join() === items.map((t) => t.id).join())
      p.select(song.id);
    else
      p.setQueue(
        items.map((t) => t.id),
        song.id,
      );
    go('playing');
  };
  const localPlay = (ids: string[], start: string) => {
    if (p.shuffle) p.shuffleToggle();
    p.setQueue(ids, start);
    go('playing');
  };
  const shortcut = (label: string, icon: 'heart' | 'history', count: number, dest: Page) => (
    <Tap label={label} onPress={() => go(dest)} style={[u.row, s.mix]}>
      <Icon name={icon} color={coral} solid={icon === 'heart'} size={22} />
      <Text style={[u.name, u.ell]}>{label}</Text>
      <Text style={u.meta}>{count}</Text>
      <Icon name="right" color={mist} size={17} />
    </Tap>
  );
  const home = (
    <View>
      <Text style={[u.h1, { marginBottom: 12, marginTop: 4 }]}>Your library</Text>
      <Search placeholder="Find a song or artist" value={search} set={filter} />
      {!search ? (
        <View>
          <Tap
            label="Play Fox Mix"
            onPress={() => {
              const ids = makeMix(p.tracks, p.liked, p.history, p.current?.id);
              if (!ids.length) return;
              if (p.repeat === 'one') p.cycleRepeat();
              localPlay(ids, ids[0]);
            }}
            style={{ marginTop: 16 }}
          >
            <ImageBackground
              source={covers[2]}
              resizeMode="cover"
              imageStyle={{ borderRadius: 16, width: '100%', height: '100%' }}
              style={{ overflow: 'hidden', borderRadius: 16 }}
            >
              <LinearGradient
                colors={['#06102308', '#0a123066', '#060E24F0']}
                locations={[0, 0.46, 1]}
                style={s.banner}
              >
                <View style={[u.spread, { gap: 5 }]}>
                  <View style={u.ell}>
                    <Text style={[u.h2, { fontSize: 27 }]}>Fox Mix</Text>
                    <Text style={[u.meta, { color: '#F3F5FF', marginTop: 4 }]}>
                      {liked.length ? 'Favorites and less recent plays' : 'A fresh mix of your music'}
                    </Text>
                  </View>
                  <View style={s.mixPlay}>
                    <Icon name="play" size={22} color={ink} />
                  </View>
                </View>
              </LinearGradient>
            </ImageBackground>
          </Tap>
          {shortcut('Liked songs', 'heart', liked.length, 'liked')}
          {shortcut('Recently played', 'history', p.history.length, 'history')}
          {catalog && (
            <Tap
              label={catalog.name + ', Spotify playlist'}
              onPress={() => go('spotify')}
              style={[u.row, s.mix]}
            >
              <Icon name="external" size={22} color={coral} />
              <Text numberOfLines={1} style={[u.name, u.ell]}>
                {catalog.name}
              </Text>
              <Text style={u.meta}>Spotify · {catalog.items.length}</Text>
              <Icon name="right" color={mist} size={17} />
            </Tap>
          )}
        </View>
      ) : available ? (
        <Tap
          label="Search Spotify playlist"
          onPress={() => searchPlaylist(search)}
          style={[u.row, { minHeight: 58, gap: 8 }]}
        >
          <Text style={[u.name, u.ell]}>Matches in {catalog?.name}</Text>
          <Icon name="right" size={18} />
        </Tap>
      ) : null}
      {mixes.map((m, i) =>
        search && !m.name.toLowerCase().includes(search.toLowerCase()) ? null : (
          <Tap key={i} label={'Playlist ' + m.name} onPress={() => showMix(i)} style={[u.row, s.mix]}>
            <Icon name="list" color={coral} size={22} />
            <Text style={[u.name, u.ell]} numberOfLines={1}>
              {m.name}
            </Text>
            <Text style={u.meta}>{m.ids.filter((id) => byId.has(id)).length}</Text>
            <Icon name="right" color={mist} size={17} />
          </Tap>
        ),
      )}
      <View style={[u.spread, { marginTop: 12, marginBottom: 1, flexWrap: 'wrap' }]}>
        <Text style={u.h2}>{search ? 'On device' : 'Your music'}</Text>
        <View style={[u.row, { gap: 14 }]}>
          <Tap
            label="Sort music"
            onPress={() => chooseSort((sort + 1) % 4)}
            style={[u.row, { minHeight: 48, gap: 5 }]}
          >
            <Icon name="sort" size={18} color={mist} />
            <Text style={u.meta}>{orderNames[sort]}</Text>
          </Tap>
          <Tap label="Add audio files" style={[u.row, { minHeight: 48, gap: 3 }]} onPress={importFiles}>
            <Icon name="plus" size={16} color={coral} />
            <Text style={[u.name, { color: coral, fontSize: 15 }]}>Import</Text>
          </Tap>
        </View>
      </View>
    </View>
  );
  const collection = (
    <View>
      <Text style={[u.h1, { marginBottom: 16 }]}>{title}</Text>
      {!!items.length && !queue && (
        <Tap
          label="Play playlist"
          style={[u.button, { alignSelf: 'flex-start', marginBottom: 16 }]}
          onPress={() => start(items[0])}
        >
          <Icon color={ink} name="play" size={19} />
          <Text style={[u.name, { color: ink }]}>Play playlist</Text>
        </Tap>
      )}
      {queue && <Text style={[u.meta, { color: coral }]}>Now playing</Text>}
    </View>
  );
  return (
    <View style={[u.ell, { backgroundColor: '#0C1630', paddingTop: top + 5, paddingBottom: bottom }]}>
      <View style={[u.spread, { paddingHorizontal: 15, minHeight: 56 }]}>
        {lib ? (
          <View style={{ paddingLeft: 6 }}>
            <Lockup />
          </View>
        ) : (
          <Tap
            label="Back to library"
            onPress={() => go('library')}
            style={[u.row, { height: 48, gap: 6 }]}
          >
            <Icon name="left" />
            <Text style={u.name}>Library</Text>
          </Tap>
        )}
        {lib ? (
          <View style={u.row}>
            {volumeControl}
            <Key name="sliders" label="Settings" onPress={() => go('settings')} />
            <Key name="plus" label="New playlist" onPress={() => editMix()} />
          </View>
        ) : queue ? (
          <Tap
            label="Save queue as playlist"
            style={[u.row, { gap: 6, minHeight: 48, paddingHorizontal: 7 }]}
            onPress={saveMix}
          >
            <Icon name="plus" size={18} />
            <Text style={u.name}>Save playlist</Text>
          </Tap>
        ) : mix ? (
          <View style={u.row}>
            <Key name="edit" label="Edit playlist" onPress={() => editMix(mixIndex)} />
            <Key name="delete" label="Delete playlist" onPress={deleteMix} />
          </View>
        ) : recent && items.length > 0 ? (
          <Tap label="Clear history" style={[u.row, { minHeight: 48 }]} onPress={clearHistory}>
            <Text style={[u.name, { color: coral }]}>Clear history</Text>
          </Tap>
        ) : null}
      </View>
      {page === 'spotify' && catalog ? (
        <SpotifyPlaylist
          catalog={catalog}
          initialQuery={initialQuery}
          openSpotify={openSpotify}
          lastUri={lastUri}
          tracks={p.tracks}
          playLocal={localPlay}
        />
      ) : page === 'settings' ? (
        settings
      ) : (
        <FlatList
          key={page}
          data={items}
          keyExtractor={(t) => t.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[s.pad, { paddingBottom: 24 }]}
          ListHeaderComponent={lib ? home : collection}
          ListEmptyComponent={
            <Text style={[u.meta, { marginVertical: 12 }]}>
              {lib
                ? 'No matching songs on this device.'
                : mix
                  ? 'Use the pencil above to add songs.'
                  : recent
                    ? 'Your last 40 local songs will appear here.'
                    : 'Tap the heart on a song to save it here.'}
            </Text>
          }
          ListFooterComponent={
            lib && !search ? (
              <View>
                <Tap
                  label="Create a playlist"
                  onPress={() => editMix()}
                  style={[u.row, { minHeight: 54, gap: 9 }]}
                >
                  <Icon name="plus" size={20} color={coral} />
                  <Text style={[u.name, { color: coral }]}>New playlist</Text>
                </Tap>
                <Text style={[u.meta, { fontSize: 13, marginTop: 8 }]}>
                  {Platform.OS === 'web'
                    ? tabOnlyImports()
                      ? 'Browser storage unavailable. New imports last only in this tab.'
                      : 'Imported music is stored in this browser.'
                    : 'Imported audio stays on this device.'}
                </Text>
              </View>
            ) : undefined
          }
          renderItem={({ item: t, index: i }) => (
            <View>
              {queue && i === 1 && p.index < items.length - 1 && (
                <>
                  <View style={u.line} />
                  <Text style={[u.h2, { marginBottom: 9 }]}>Up next</Text>
                </>
              )}
              {queue && i === items.length - p.index && (
                <>
                  <View style={u.line} />
                  <Text style={[u.h2, { marginBottom: 9 }]}>Earlier</Text>
                </>
              )}
              <Row
                song={t}
                active={p.current?.id === t.id}
                playing={p.playing}
                play={() => (p.current?.id === t.id && p.playing ? p.toggle() : start(t))}
                options={() => options(t)}
              />
              {queue && i === 0 && p.index === items.length - 1 && (
                <Text style={u.meta}>
                  {p.repeat === 'off' ? 'You’re on the last song.' : 'Repeat is on.'}
                </Text>
              )}
            </View>
          )}
        />
      )}
      {!wide && (
        <View style={s.mini}>
          <View
            pointerEvents="none"
            style={[
              s.progress,
              {
                width: (Math.min(1, p.time / (p.duration || Infinity)) * 100 + '%') as `${number}%`,
              },
            ]}
          />
          <Tap
            label="Return to Now playing"
            style={[u.row, u.ell, { gap: 12, minHeight: 65 }]}
            onPress={() => go('playing')}
          >
            <Image source={p.current!.cover} style={[u.thumb, { width: 43, height: 43 }]} />
            <View style={u.ell}>
              <Text numberOfLines={1} style={u.name}>
                {p.current!.title}
              </Text>
              <Text numberOfLines={1} style={u.meta}>
                {p.current!.artist}
              </Text>
            </View>
          </Tap>
          <Key
            name={p.playing ? 'pause' : 'play'}
            label={p.playing ? 'Pause' : 'Play'}
            onPress={p.toggle}
            size={25}
          />
          <Key name="next" label="Next song" onPress={p.next} size={25} />
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  pad: { paddingHorizontal: 22 },
  active: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#0610266F',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  banner: { minHeight: 128, padding: 18, justifyContent: 'flex-end' },
  mixPlay: {
    width: 46,
    height: 46,
    backgroundColor: coral,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progress: { position: 'absolute', left: 0, bottom: 0, height: 3, backgroundColor: coral },
  mix: { minHeight: 54, borderBottomWidth: 1, borderColor: '#FFFFFF15', gap: 14 },
  mini: {
    overflow: 'hidden',
    marginHorizontal: 12,
    marginVertical: 7,
    borderRadius: 14,
    paddingLeft: 12,
    paddingRight: 4,
    alignItems: 'center',
    flexDirection: 'row',
    backgroundColor: '#213151',
  },
});
