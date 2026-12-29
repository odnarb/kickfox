import PlaylistEditor from './src/PlaylistEditor';
import { Timer, Settings, SongEditor, timerLabel } from './src/ListeningTools';
import React, { useEffect, useRef, useState } from 'react';
import {
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import NowPlaying from './src/NowPlaying';
import Library, { type Mix, type Page } from './src/Library';
import { Brand, Icon, Key, Tap, coral, ink, mist, paper, u, type SymbolName } from './src/visuals';
import { usePlayer } from './src/usePlayer';
import { loadImports, pickImports, removeImport, tabOnlyImports } from './src/imports';
import { covers, originals } from './src/music';
import { linkFor, parseCatalog, type Catalog, type LinkItem } from './src/catalog';
import { pickCatalog } from './src/jsonFiles';
import type { Track } from './src/queue';

const PREFS = 'kickfox.preferences.v1';
const CATALOG = 'kickfox.catalog.v1';
type Prefs = {
  lastUri: string;
  auto: boolean;
  mixes: Mix[];
  art: Record<string, number>;
  sort: number;
  volume: number;
};
type Start = { library: Track[]; prefs: Prefs; catalog: Catalog | null };
const defaults: Prefs = { lastUri: '', auto: false, mixes: [], art: {}, sort: 0, volume: 1 };
async function init(): Promise<Start> {
  const [extra, json, catalog] = await Promise.all([
    loadImports(covers),
    AsyncStorage.getItem(PREFS)
      .then((value) => value ?? AsyncStorage.getItem('skycue.preferences.v1'))
      .catch(() => null),
    AsyncStorage.getItem(CATALOG)
      .then((raw) => (raw ? parseCatalog(raw) : null))
      .catch(() => null),
  ]);
  let prefs = defaults;
  try {
    const stored = JSON.parse(json || '{}');
    prefs = {
      art: stored.art && typeof stored.art === 'object' ? stored.art : {},
      auto: stored.auto === true,
      lastUri: catalog && typeof stored.lastUri === 'string' ? stored.lastUri : '',
      sort: [0, 1, 2, 3].includes(stored.sort) ? stored.sort : 0,
      volume:
        typeof stored.volume === 'number' && stored.volume >= 0 && stored.volume <= 1
          ? stored.volume
          : 1,
      mixes: Array.isArray(stored.mixes)
        ? stored.mixes.filter((m: Mix) => typeof m?.name === 'string' && Array.isArray(m.ids))
        : [],
    };
  } catch {
    /* Unreadable settings should not prevent listening. */
  }
  const bundled = originals.map((t) => ({ ...t, cover: covers[prefs.art[t.id]] ?? t.cover }));
  return { library: [...bundled, ...extra], prefs, catalog };
}
export default function App() {
  const [data, set] = useState<Start>();
  const [loaded, error] = useFonts({ Manrope: require('./assets/Manrope-Bold.ttf') });
  useEffect(() => {
    init().then(set);
  }, []);
  return (
    <SafeAreaProvider style={{ backgroundColor: ink }}>
      <StatusBar style="light" />
      {data && (loaded || error) ? <MusicApp {...data} /> : <Loading />}
    </SafeAreaProvider>
  );
}
function Loading() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <Brand size={78} />
    </View>
  );
}

type Sheet =
  | 'options'
  | 'track'
  | 'create'
  | 'mixes'
  | 'remove'
  | 'delete'
  | 'sleep'
  | 'song'
  | 'clear'
  | 'forget';
function MusicApp({ library, prefs: initial, catalog: initialCatalog }: Start) {
  const [prefs, save] = useState(initial);
  const [muted, mute] = useState(false);
  const volume = muted ? 0 : prefs.volume;
  const adjustVolume = (value: number) => {
    mute(false);
    save((v) => ({ ...v, volume: Math.max(0, Math.min(1, value)) }));
  };
  const toggleMute = () => (prefs.volume ? mute(!muted) : adjustVolume(0.5));
  const p = usePlayer(library, volume);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const usable = width - insets.left - insets.right;
  const wide = usable >= 810 && height >= 515;
  const panel = wide ? Math.min(usable * 0.49, Math.max(388, Math.min(590, height * 0.648))) : usable;
  const [catalog, setCatalog] = useState(initialCatalog);
  const [page, setPage] = useState<Page>(initial.lastUri ? 'spotify' : 'playing');
  const [side, setSide] = useState<Page>(initial.lastUri ? 'spotify' : 'library');
  const [sheet, show] = useState<Sheet | null>(null);
  const [selected, select] = useState<Track>();
  const [mixIndex, selectMix] = useState(0);
  const [editing, setEditing] = useState<number>();
  const [message, say] = useState('');
  const [pickIds, pick] = useState<string[]>([]);
  const [spotifyQuery, setSpotifyQuery] = useState('');
  const started = useRef(false);
  const top = insets.top,
    bottom = insets.bottom;
  const visible = wide ? side : page;
  const track = (selected ? p.tracks.find((t) => t.id === selected.id) : undefined) ?? p.current;
  const notify = (s: string) => {
    say(s);
    show(null);
  };
  const go = (dest: Page) => {
    show(null);
    setPage(dest);
    if (dest !== 'playing') setSide(dest);
    if (dest !== 'spotify') setSpotifyQuery('');
  };
  const viewMix = (i: number) => {
    selectMix(i);
    go('mix');
  };
  const back = () => {
    if (sheet) show(null);
    else if (visible !== 'library' && visible !== 'playing') go('library');
    else if (!wide && visible === 'library') go('playing');
    else return false;
    return true;
  };
  useEffect(() => {
    if (!p.ready || started.current) return;
    started.current = true;
    if (initial.auto && !initial.lastUri && p.current) p.toggle();
  }, [p.ready]);
  useEffect(() => {
    if (p.playing) save((v) => (v.lastUri ? { ...v, lastUri: '' } : v));
  }, [p.playing]);
  useEffect(() => {
    void AsyncStorage.setItem(PREFS, JSON.stringify(prefs)).catch(() =>
      say('Could not save preferences on this device.'),
    );
  }, [prefs]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => say(''), 3100);
    return () => clearTimeout(timer);
  }, [message]);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', back);
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        back();
        return;
      }
      const el = e.target as HTMLElement;
      if (
        sheet ||
        !p.ready ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        el?.isContentEditable ||
        ['INPUT', 'TEXTAREA'].includes(el?.tagName)
      )
        return;
      if (e.key === ' ' && el?.closest('button,[role=button]')) return;
      if (e.key.toLowerCase() === 'm' && !e.repeat) toggleMute();
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        adjustVolume(Math.round(volume * 20 + (e.key === 'ArrowUp' ? 1 : -1)) / 20);
      }
      if (e.key === ' ') {
        e.preventDefault();
        p.toggle();
      }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) e.key === 'ArrowRight' ? p.next() : p.prev();
        else p.seek(p.time + (e.key === 'ArrowRight' ? 10 : -10));
      }
    }
    if (Platform.OS === 'web') window.addEventListener('keydown', key);
    return () => {
      sub.remove();
      if (Platform.OS === 'web') window.removeEventListener('keydown', key);
    };
  });
  if (!p.ready || !track || !p.current) return <Loading />;
  const changeCatalog = async (forget = false) => {
    try {
      const next = forget ? null : await pickCatalog();
      if (!forget && !next) return;
      if (next) await AsyncStorage.setItem(CATALOG, JSON.stringify(next));
      else await AsyncStorage.removeItem(CATALOG);
      setCatalog(next);
      save((v) => ({ ...v, lastUri: '' }));
      setSpotifyQuery('');
      go(next ? 'spotify' : 'settings');
      if (!next) notify('Playlist links removed');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not update playlist links.');
    }
  };
  const openSpotify = async (item?: LinkItem) => {
    const url = catalog && linkFor(catalog, item);
    if (!url) return;
    p.pause();
    try {
      if (Platform.OS === 'web') window.open(url, '_blank', 'noopener,noreferrer');
      else await Linking.openURL(url);
      save((prev) => ({ ...prev, lastUri: item?.id || 'playlist' }));
    } catch {
      say('Could not open Spotify. Try again with a connection.');
    }
  };
  const importFiles = async () => {
    show(null);
    if (Platform.OS === 'ios') await new Promise((resolve) => setTimeout(resolve, 380));
    try {
      let skipped = 0;
      const add = await pickImports(covers, (count) => {
        skipped = count;
      });
      if (!add.length && skipped) return notify('Already in your library');
      if (!add.length) return;
      p.add(add);
      go('library');
      notify(
        'Imported ' +
          add.length +
          (add.length === 1 ? ' track' : ' tracks') +
          (skipped ? ' · ' + skipped + ' already in your library' : '') +
          (tabOnlyImports() ? ' · This tab only' : ''),
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Import failed. Check the file and try again.');
    }
  };
  const remove = async () => {
    try {
      await removeImport(track.id);
      p.remove(track.id);
      save((v) => ({
        ...v,
        mixes: v.mixes.map((m) => ({ ...m, ids: m.ids.filter((id) => id !== track.id) })),
      }));
      notify('Removed from Kickfox');
    } catch {
      notify('Could not remove that song. Try again.');
    }
  };
  const create = (ids: string[], i?: number) => {
    setEditing(i);
    pick(ids);
    show('create');
  };
  const saveMix = (mix: Mix) => {
    const i = editing ?? prefs.mixes.length;
    save((v) => {
      const mixes = [...v.mixes];
      mixes[i] = mix;
      return { ...v, mixes };
    });
    notify('Saved ' + mix.name);
    if (visible === 'library') viewMix(i);
  };
  const edit = (i: number, add: boolean) => {
    save((v) => ({
      ...v,
      mixes: v.mixes.map((m, n) =>
        i !== n ? m : { ...m, ids: add ? [...m.ids, track.id] : m.ids.filter((id) => id !== track.id) },
      ),
    }));
    notify((add ? 'Added to ' : 'Removed from ') + prefs.mixes[i].name);
  };
  const action = (name: SymbolName, title: string, fn: () => void, color = paper) => (
    <Tap key={title} label={title} onPress={fn} style={[u.row, { gap: 16, minHeight: 55 }]}>
      <Icon name={name} color={color} size={22} />
      <Text style={[u.name, u.ell, { color }]}>{title}</Text>
    </Tap>
  );
  const options = (t: Track) => {
    select(t);
    show('track');
  };
  const openSleep = () => show('sleep');
  const clearHistory = () => show('clear');
  const pos = p.queue.indexOf(track.id);
  const upcoming = visible === 'queue' && pos > p.index;
  const imported = track.id.startsWith('local-');
  const heading: Record<Sheet, string> = {
    forget: 'Remove playlist links?',
    delete: 'Delete playlist?',
    remove: 'Remove song?',
    mixes: 'Edit playlists',
    clear: 'Clear history?',
    sleep: 'Sleep timer',
    create: editing === undefined ? 'New playlist' : 'Edit playlist',
    song: imported ? 'Edit song' : 'Change artwork',
    options: track.title,
    track: track.title,
  };
  const landscape = !wide && usable >= 570 && height < 515;
  const viewHeight = Math.max(landscape ? top + bottom + 290 : 460, height);
  const volumeControl =
    Platform.OS === 'web' ? (
      <View style={u.row}>
        <Key
          name={volume ? 'speaker' : 'muted'}
          label={volume ? 'Mute' : 'Unmute'}
          size={21}
          onPress={toggleMute}
        />
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          aria-label="Playback volume"
          value={Math.round(volume * 100)}
          onChange={(e) => adjustVolume(Number(e.currentTarget.value) / 100)}
          style={{ width: 112, accentColor: coral, cursor: 'pointer', marginRight: 14 }}
        />
      </View>
    ) : null;
  const now = (
    <NowPlaying
      p={p}
      width={panel}
      timer={openSleep}
      height={viewHeight}
      top={top}
      bottom={bottom}
      wide={wide}
      landscape={landscape}
      menu={() => {
        select(p.current);
        show('options');
      }}
      library={() => go('library')}
      queue={() => go('queue')}
    />
  );
  return (
    <View style={[s.app, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={[s.frame, { maxWidth: 1180 }]}>
        {(wide || page === 'playing') &&
          (height < viewHeight ? <ScrollView style={{ flex: 1 }}>{now}</ScrollView> : now)}
        {(wide || page !== 'playing') && (
          <Library
            p={p}
            page={visible}
            go={go}
            top={top}
            bottom={bottom}
            wide={wide}
            volumeControl={wide && usable - panel >= 470 ? volumeControl : null}
            options={options}
            importFiles={importFiles}
            catalog={catalog}
            sort={prefs.sort}
            chooseSort={(sort) => save((v) => ({ ...v, sort }))}
            openSpotify={openSpotify}
            lastUri={prefs.lastUri}
            saveMix={() => create(p.queue)}
            mixes={prefs.mixes}
            mixIndex={mixIndex}
            showMix={viewMix}
            deleteMix={() => show('delete')}
            editMix={(i) => create(i === undefined ? [] : prefs.mixes[i].ids, i)}
            clearHistory={clearHistory}
            settings={
              <Settings
                p={p}
                volumeControl={volumeControl}
                mixes={prefs.mixes}
                auto={prefs.auto}
                setAuto={(auto) => save((v) => ({ ...v, auto }))}
                setMixes={(mixes) => save((v) => ({ ...v, mixes }))}
                sleep={openSleep}
                clear={clearHistory}
                catalog={catalog}
                importCatalog={() => changeCatalog()}
                forgetCatalog={() => show('forget')}
              />
            }
            initialQuery={spotifyQuery}
            searchPlaylist={(q) => {
              setSpotifyQuery(q);
              go('spotify');
            }}
          />
        )}
      </View>
      {!!message && (
        <View pointerEvents="none" style={[s.notice, { top: top + 58 }]}>
          <Text accessibilityLiveRegion="polite" style={[u.name, { color: ink }]}>
            {message}
          </Text>
        </View>
      )}
      <Modal
        animationType="fade"
        transparent
        visible={!!sheet}
        onRequestClose={() => show(null)}
        statusBarTranslucent
      >
        <KeyboardAvoidingView
          style={s.backdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityRole="button"
            accessibilityLabel="Dismiss"
            onPress={() => show(null)}
          />
          <View
            style={[
              s.sheet,
              {
                paddingBottom: Math.max(20, bottom + 10),
                marginBottom: wide ? 25 : 0,
                borderRadius: wide ? 24 : 0,
              },
            ]}
          >
            <View style={[u.row, { gap: 13 }]}>
              {(sheet === 'options' || sheet === 'track') && (
                <Image source={track.cover} style={u.thumb} />
              )}
              <View style={u.ell}>
                <Text numberOfLines={2} style={u.h2}>
                  {sheet ? heading[sheet] : ''}
                </Text>
                {(sheet === 'track' || sheet === 'options') && (
                  <Text numberOfLines={1} style={u.meta}>
                    {track.artist} · {track.album}
                  </Text>
                )}
              </View>
              <Key label="Close options" name="close" size={22} onPress={() => show(null)} />
            </View>
            <View style={u.line} />
            {sheet === 'create' ? (
              <PlaylistEditor
                initial={{
                  name: editing === undefined ? '' : (prefs.mixes[editing]?.name ?? ''),
                  ids: pickIds,
                }}
                tracks={p.tracks}
                taken={prefs.mixes.filter((m, i) => i !== editing).map((m) => m.name)}
                onSave={saveMix}
              />
            ) : (
              <ScrollView key={sheet} keyboardShouldPersistTaps="handled">
                {sheet === 'sleep' && <Timer p={p} close={() => show(null)} />}
                {(sheet === 'clear' || sheet === 'forget') && (
                  <>
                    <Text style={[u.meta, { fontSize: 16, lineHeight: 23, marginBottom: 22 }]}>
                      {sheet === 'forget'
                        ? 'Remove “' +
                          catalog?.name +
                          '” and its Spotify links from Kickfox? Your local music and saved playlists stay in place.'
                        : 'This clears recently played songs on this device. Your music, likes and playlists stay in place.'}
                    </Text>
                    <Tap
                      label={sheet === 'forget' ? 'Confirm remove links' : 'Confirm clear history'}
                      style={u.button}
                      onPress={() => {
                        if (sheet === 'forget') return void changeCatalog(true);
                        p.clearHistory();
                        notify('History cleared');
                      }}
                    >
                      <Text style={[u.name, { color: ink }]}>
                        {sheet === 'forget' ? 'Remove links' : 'Clear history'}
                      </Text>
                    </Tap>
                  </>
                )}
                {sheet === 'song' && (
                  <SongEditor
                    track={track}
                    save={(next) => {
                      p.updateTrack(next);
                      if (!imported)
                        save((v) => ({
                          ...v,
                          art: { ...v.art, [next.id]: covers.indexOf(next.cover) },
                        }));
                      notify('Saved ' + next.title);
                    }}
                  />
                )}

                {(sheet === 'options' || sheet === 'track') && (
                  <>
                    {sheet === 'options' && action('library', 'Your library', () => go('library'))}
                    {sheet === 'options' &&
                      catalog &&
                      action('external', catalog.name + ' on Spotify', () => go('spotify'))}
                    {upcoming &&
                      pos > p.index + 1 &&
                      action('up', 'Move up', () => {
                        p.moveQueued(track.id, -1);
                        show(null);
                      })}
                    {upcoming &&
                      pos < p.queue.length - 1 &&
                      action('down', 'Move down', () => {
                        p.moveQueued(track.id, 1);
                        show(null);
                      })}
                    {upcoming &&
                      action('close', 'Remove from queue', () => {
                        p.removeQueued(track.id);
                        notify('Removed from queue');
                      })}
                    {track.id !== p.current.id &&
                      pos !== p.queue.length - 1 &&
                      action('queue', pos < 0 ? 'Add to queue' : 'Move to end', () => {
                        p.addToQueue(track.id);
                        notify('Added to end of queue');
                      })}
                    {track.id !== p.current.id &&
                      pos !== p.index + 1 &&
                      action('playNext', 'Play next', () => {
                        p.playNext(track.id);
                        notify('Queued next');
                      })}
                    {action(
                      'heart',
                      p.liked.has(track.id) ? 'Remove from liked songs' : 'Add to liked songs',
                      () => {
                        p.like(track.id);
                        show(null);
                      },
                    )}
                    {action('plus', 'Add to playlist', () => show('mixes'))}
                    {visible === 'mix' &&
                      prefs.mixes[mixIndex]?.ids.includes(track.id) &&
                      action('list', 'Remove from this playlist', () => edit(mixIndex, false))}
                    {action('landscape', imported ? 'Edit song' : 'Change artwork', () => show('song'))}
                    {sheet === 'options' &&
                      action(
                        'moon',
                        p.sleep === null ? 'Sleep timer' : 'Sleep timer · ' + timerLabel(p.sleep),
                        openSleep,
                      )}
                    {sheet === 'options' && action('note', 'Import music', importFiles)}
                    {sheet === 'options' && action('sliders', 'Settings', () => go('settings'))}
                    {imported &&
                      action('delete', 'Remove from Kickfox', () => show('remove'), '#FFB6A6')}
                  </>
                )}
                {sheet === 'mixes' && (
                  <>
                    {action('plus', 'New playlist', () => create([track.id]), coral)}
                    {prefs.mixes.map((m, i) =>
                      action(m.ids.includes(track.id) ? 'check' : 'list', m.name, () =>
                        edit(i, !m.ids.includes(track.id)),
                      ),
                    )}
                  </>
                )}
                {(sheet === 'remove' || sheet === 'delete') && (
                  <>
                    <Text style={[u.meta, { fontSize: 16, lineHeight: 23, marginBottom: 22 }]}>
                      {sheet === 'remove'
                        ? 'Remove “' +
                          track.title +
                          '” from the app and its playlists? Your original file stays where it is.'
                        : 'Delete “' +
                          prefs.mixes[mixIndex]?.name +
                          '”? Its songs stay in your library.'}
                    </Text>
                    <Tap
                      label="Confirm removal"
                      style={u.button}
                      onPress={
                        sheet === 'remove'
                          ? remove
                          : () => {
                              save((v) => ({ ...v, mixes: v.mixes.filter((_, i) => i !== mixIndex) }));
                              go('library');
                            }
                      }
                    >
                      <Text style={[u.name, { color: ink }]}>
                        {sheet === 'remove' ? 'Remove song' : 'Delete playlist'}
                      </Text>
                    </Tap>
                  </>
                )}
              </ScrollView>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}
const s = StyleSheet.create({
  app: { flex: 1, alignItems: 'center', backgroundColor: '#081127' },
  frame: { flex: 1, width: '100%', flexDirection: 'row', backgroundColor: ink },
  backdrop: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: '#03091A9E' },
  sheet: {
    width: '100%',
    maxWidth: 490,
    maxHeight: '88%',
    backgroundColor: '#182745',
    paddingHorizontal: 24,
    paddingTop: 22,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
  },
  notice: {
    position: 'absolute',
    paddingHorizontal: 19,
    paddingVertical: 13,
    backgroundColor: paper,
    borderRadius: 20,
    maxWidth: '92%',
  },
});
