import React, { useState } from 'react';
import { View, Text, ScrollView, Switch, TextInput, Image, Platform, StyleSheet } from 'react-native';
import { Icon, Key, Tap, u, coral, paper, mist, ink, clock, type SymbolName } from './visuals';
import { covers, originals, type Player } from './music';
import type { Track } from './queue';
import type { Catalog } from './catalog';
import type { Mix } from './Library';
import { exportLibrary, importLibrary } from './backupFiles';
import { tabOnlyImports, updateImport } from './imports';

export function timerLabel(sleep: Player['sleep']) {
  return sleep === 'end' ? 'End of song' : sleep === null ? 'Off' : clock(sleep);
}

export function Timer({ p, close }: { p: Player; close: () => void }) {
  return (
    <View>
      <Text style={[u.meta, { marginBottom: 14 }]}>
        {p.sleep === null ? 'Pause playback automatically.' : 'Active · ' + timerLabel(p.sleep)}
      </Text>
      {([15, 30, 45, 60, 'end', null] as const).map((option) => {
        const title =
          option === null ? 'Turn off timer' : option === 'end' ? 'End of song' : option + ' minutes';
        return (
          <Tap
            label={title}
            key={title}
            onPress={() => {
              p.setSleep(option);
              close();
            }}
            style={[u.row, { minHeight: 52, gap: 14 }]}
          >
            <Icon
              name={option === null ? 'close' : 'moon'}
              size={20}
              color={option === null ? mist : coral}
            />
            <Text style={u.name}>{title}</Text>
          </Tap>
        );
      })}
    </View>
  );
}

export function SongEditor({ track, save }: { track: Track; save: (track: Track) => void }) {
  const [title, setTitle] = useState(track.title),
    [artist, setArtist] = useState(track.artist),
    [cover, pick] = useState(track.cover);
  const [error, fail] = useState(''),
    [busy, work] = useState(false);
  const imported = track.id.startsWith('local-');
  const submit = async () => {
    if (busy || !title.trim()) return;
    work(true);
    const next = { ...track, cover, title: title.trim(), artist: artist.trim() || 'Unknown artist' };
    try {
      if (imported) await updateImport(next, covers);
      save(next);
    } catch (e) {
      work(false);
      fail(e instanceof Error ? e.message : 'Could not save this song.');
    }
  };
  return (
    <View>
      {imported && (
        <>
          <Text style={u.meta}>Song title</Text>
          <TextInput
            style={s.input}
            accessibilityLabel="Song title"
            maxLength={140}
            value={title}
            onChangeText={setTitle}
          />
          <Text style={u.meta}>Artist</Text>
          <TextInput
            style={s.input}
            accessibilityLabel="Artist"
            maxLength={140}
            value={artist}
            onChangeText={setArtist}
          />
        </>
      )}
      <Text style={[u.meta, { marginBottom: 10 }]}>Artwork for this song</Text>
      <View style={[u.row, { gap: 8, marginBottom: 20 }]}>
        {covers.map((art, i) => {
          const active = art === cover;
          const scene = ['Lakeside', 'Waterfall', 'Coast', 'Aurora'][i];
          return (
            <Tap
              key={i}
              label={scene + ' artwork'}
              selected={active}
              style={{ flex: 1, gap: 6, alignItems: 'center' }}
              onPress={() => pick(art)}
            >
              <Image
                source={art}
                style={{
                  width: '100%',
                  height: 110,
                  borderRadius: 10,
                  borderWidth: active ? 2 : 0,
                  borderColor: coral,
                  opacity: active ? 1 : 0.72,
                }}
              />
              <Text style={[u.meta, { fontSize: 12, color: active ? coral : mist }]} numberOfLines={1}>
                {scene}
              </Text>
            </Tap>
          );
        })}
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: coral }}>
          {error}
        </Text>
      )}
      <Tap
        label="Save song"
        style={[u.button, { opacity: title.trim() && !busy ? 1 : 0.45 }]}
        onPress={submit}
      >
        <Text style={[u.name, { color: ink }]}>{busy ? 'Saving…' : 'Save song'}</Text>
      </Tap>
    </View>
  );
}

type SettingsProps = {
  volumeControl: React.ReactNode;
  catalog: Catalog | null;
  importCatalog: () => void;
  forgetCatalog: () => void;
  p: Player;
  mixes: Mix[];
  auto: boolean;
  setAuto: (value: boolean) => void;
  setMixes: (v: Mix[]) => void;
  sleep: () => void;
  clear: () => void;
};
export function Settings({
  p,
  mixes,
  auto,
  setAuto,
  setMixes,
  sleep,
  clear,
  catalog,
  importCatalog,
  forgetCatalog,
  volumeControl,
}: SettingsProps) {
  const [notice, report] = useState('');
  const [busy, work] = useState(false);
  const backup = async (restore: boolean) => {
    if (busy) return;
    work(true);
    report('');
    try {
      if (restore) {
        const result = await importLibrary(p.tracks, mixes, p.liked);
        if (!result) return;
        setMixes(result.mixes);
        result.addedLikes.forEach((id) => p.like(id));
        const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's');
        report(
          'Added ' +
            count(result.addedMixes, 'playlist') +
            ' and ' +
            count(result.addedLikes.length, 'favorite') +
            '. Matched ' +
            count(result.matched, 'song') +
            '.' +
            (result.skipped
              ? ' Skipped ' +
                count(result.skipped, 'unmatched song') +
                '. Import missing files and restore again.'
              : ''),
        );
      } else {
        await exportLibrary(p.tracks, mixes, p.liked);
        report(
          Platform.OS === 'web'
            ? 'Backup ready. Check your downloads.'
            : 'Backup prepared for sharing.',
        );
      }
    } catch (e) {
      report(e instanceof Error ? e.message : 'Could not finish the backup.');
    } finally {
      work(false);
    }
  };
  const row = (icon: SymbolName, title: string, fn: () => void, caption?: string) => (
    <Tap label={title} style={[u.row, s.item]} onPress={fn}>
      <Icon name={icon} size={21} color={coral} />
      <Text style={[u.name, u.ell]}>{title}</Text>
      {!!caption && <Text style={u.meta}>{caption}</Text>}
      <Icon name="right" color={mist} size={17} />
    </Tap>
  );
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 22, paddingBottom: 30 }}>
      <Text style={u.h1}>Settings</Text>
      <Text style={s.section}>Playback</Text>
      {volumeControl && (
        <View style={[u.spread, s.item]}>
          <Text style={u.name}>Volume</Text>
          {volumeControl}
        </View>
      )}
      <View style={[u.row, s.item, { paddingVertical: 10 }]}>
        <View style={u.ell}>
          <Text style={u.name}>Play on launch</Text>
          <Text style={[u.meta, { marginTop: 3 }]}>Resume local music when allowed.</Text>
        </View>
        <Switch
          accessibilityLabel="Play on launch"
          trackColor={{ true: coral, false: '#40516B' }}
          value={auto}
          onValueChange={setAuto}
        />
      </View>
      {row('moon', 'Sleep timer', sleep, timerLabel(p.sleep))}
      {row('history', 'Clear history', clear, String(p.history.length))}
      <Text style={s.section}>Library backup</Text>
      <Text style={u.meta}>
        Save your playlists and likes in a JSON file. Audio stays on this device. Import your songs
        first on a new device, then restore the backup.
      </Text>
      {row('save', 'Export backup', () => backup(false))}
      {row('restore', 'Restore backup', () => backup(true))}
      {(busy || !!notice) && (
        <Text style={[u.meta, { color: paper, marginTop: 12 }]} accessibilityLiveRegion="polite">
          {busy ? 'Working…' : notice}
        </Text>
      )}
      <Text style={s.section}>Spotify playlist</Text>
      <Text style={u.meta}>
        {catalog
          ? catalog.name + ' · ' + catalog.items.length + ' links saved on this device.'
          : 'Import a JSON list of Spotify links to match songs you already own. No login or streaming.'}
      </Text>
      {row('list', catalog ? 'Replace playlist links' : 'Import playlist links', importCatalog)}
      {catalog && row('delete', 'Remove playlist links', forgetCatalog)}
      <Text style={s.section}>Storage</Text>
      <Text style={u.meta}>
        {p.tracks.length - originals.length} imports · {p.liked.size} likes · {mixes.length} playlists
      </Text>
      <Text style={[u.meta, { marginTop: 8 }]}>
        {Platform.OS === 'web'
          ? tabOnlyImports()
            ? 'Browser storage is unavailable. New imports last only in this tab.'
            : 'Music stays in this browser. Clearing site data can delete imported copies.'
          : 'Audio you import is copied into Kickfox. Keep your original files if you uninstall.'}
      </Text>
      <Text style={[u.meta, { marginTop: 18, fontSize: 12 }]}>Kickfox 1.0 · Personal library</Text>
    </ScrollView>
  );
}
const s = StyleSheet.create({
  item: { minHeight: 56, borderBottomWidth: 1, borderColor: '#FFFFFF14', gap: 12 },
  section: { ...u.h2, marginTop: 21, marginBottom: 7 },
  input: {
    backgroundColor: '#0b1935',
    fontSize: 17,
    paddingHorizontal: 15,
    borderRadius: 12,
    color: paper,
    minHeight: 49,
    marginBottom: 15,
    marginTop: 5,
  },
});
