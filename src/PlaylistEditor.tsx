import React, { useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Track } from './queue';
import { Icon, Key, Tap, u, coral, ink, paper, mist } from './visuals';

type Playlist = { name: string; ids: string[] };
type Props = {
  tracks: Track[];
  initial: Playlist;
  taken: string[];
  onSave: (mix: Playlist) => void;
};

// Match playlist names the same way as a library restore does.
const normalize = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

function nameIssue(name: string, taken: string[]) {
  if (!name) return 'Enter a playlist name.';
  if (name.length > 50) return 'Use 50 characters or fewer.';
  if (/[\u0000-\u001f\u007f]/.test(name)) return 'Remove special control characters.';
  if (taken.some((other) => normalize(other) === normalize(name))) return 'That name is already in use.';
  return '';
}

export default function PlaylistEditor({ tracks, initial, taken, onSave }: Props) {
  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const [ids, setIds] = useState(() => [...new Set(initial.ids.filter((id) => byId.has(id)))]);
  const [draft, rename] = useState(initial.name);
  const [attempted, setAttempted] = useState(false);
  const [query, setQuery] = useState('');
  const nameField = useRef<React.ComponentRef<typeof TextInput>>(null);
  const list = useRef<FlatList<Track>>(null);
  const name = draft.trim();
  const issue = nameIssue(name, taken);
  const filter = normalize(query);
  const selected = useMemo(() => new Set(ids), [ids]);

  const rows = useMemo(() => {
    // Search results stay in place while several matching tracks are selected.
    if (filter) return tracks.filter((t) => normalize(t.title + ' ' + t.artist).includes(filter));
    const ordered = ids.map((id) => byId.get(id)).filter((t): t is Track => !!t);
    return ordered.concat(tracks.filter((t) => !selected.has(t.id)));
  }, [tracks, filter, byId, ids, selected]);

  function save() {
    if (issue) {
      setAttempted(true);
      nameField.current?.focus();
      return;
    }
    onSave({ name, ids: ids.filter((id) => byId.has(id)) });
  }

  function search(value: string) {
    setQuery(value);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }

  function toggle(id: string) {
    setIds((prev) => (prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id]));
  }

  function move(id: string, step: -1 | 1) {
    setIds((prev) => {
      const from = prev.indexOf(id);
      const to = from + step;
      if (from < 0 || to < 0 || to >= prev.length) return prev;
      const next = [...prev];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
  }

  function song({ item, index }: { item: Track; index: number }) {
    const picked = selected.has(item.id);
    return (
      <View>
        {!filter && index === ids.length && <Text style={[u.meta, s.heading]}>Add songs</Text>}
        <View style={u.row}>
          <Tap
            selected={picked}
            label={
              (picked ? 'Remove ' : 'Add ') + item.title + (picked ? ' from playlist' : ' to playlist')
            }
            style={[u.row, u.ell, s.song]}
            onPress={() => toggle(item.id)}
          >
            <View style={[s.mark, picked && s.checked]}>
              <Icon name={picked ? 'check' : 'plus'} color={picked ? ink : paper} size={17} />
            </View>
            <View style={u.ell}>
              <Text numberOfLines={1} style={u.name}>
                {item.title}
              </Text>
              <Text numberOfLines={1} style={u.meta}>
                {item.artist}
              </Text>
            </View>
          </Tap>
          {picked && !filter && ids.length > 1 && (
            <View style={u.row}>
              {index > 0 ? (
                <Key
                  label={'Move ' + item.title + ' up'}
                  name="up"
                  size={20}
                  onPress={() => move(item.id, -1)}
                />
              ) : (
                <View style={u.key} />
              )}
              {index < ids.length - 1 ? (
                <Key
                  label={'Move ' + item.title + ' down'}
                  name="down"
                  size={20}
                  onPress={() => move(item.id, 1)}
                />
              ) : (
                <View style={u.key} />
              )}
            </View>
          )}
        </View>
      </View>
    );
  }

  return (
    <View style={s.root}>
      <View style={[u.row, { gap: 10 }]}>
        <TextInput
          ref={nameField}
          style={[s.field, u.ell, { paddingHorizontal: 13 }]}
          accessibilityLabel="Playlist name"
          placeholder="Playlist name"
          placeholderTextColor={mist}
          autoFocus={!initial.name}
          value={draft}
          onChangeText={rename}
          returnKeyType="done"
          onSubmitEditing={save}
        />
        <Tap label="Save playlist" style={[u.button, issue ? { opacity: 0.55 } : null]} onPress={save}>
          <Text style={[u.name, { color: ink }]}>Save</Text>
        </Tap>
      </View>
      {!!issue && (attempted || draft.length > 0) && (
        <Text accessibilityLiveRegion="polite" style={[u.meta, s.error]}>
          {issue}
        </Text>
      )}
      {tracks.length > 7 && (
        <View style={[u.row, s.search]}>
          <Icon name="search" size={19} color={mist} />
          <TextInput
            style={[s.field, u.ell]}
            placeholder="Find songs or artists"
            accessibilityLabel="Find songs or artists"
            placeholderTextColor={mist}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            value={query}
            onChangeText={search}
          />
          {!!query && (
            <Key label="Clear song search" name="close" size={19} onPress={() => search('')} />
          )}
        </View>
      )}
      {(!!ids.length || !!filter) && (
        <Text accessibilityLiveRegion="polite" style={[u.meta, s.heading]}>
          {ids.length} {ids.length === 1 ? 'song' : 'songs'} in playlist
        </Text>
      )}
      <FlatList
        ref={list}
        data={rows}
        style={s.list}
        renderItem={song}
        keyExtractor={(song) => song.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          <Text style={u.meta}>{filter ? 'No matching songs.' : 'Import music to add songs.'}</Text>
        }
      />
    </View>
  );
}

const s = StyleSheet.create({
  root: { flexShrink: 1, minHeight: 0 },
  list: { flexGrow: 0, flexShrink: 1, maxHeight: 410 },
  field: { backgroundColor: ink, color: paper, borderRadius: 12, height: 48, fontSize: 16 },
  search: { backgroundColor: ink, borderRadius: 12, paddingLeft: 13, gap: 10, marginTop: 10 },
  error: { color: '#FFB6A6', marginTop: 6 },
  heading: { marginTop: 13, marginBottom: 5, fontWeight: '600' },
  song: { minHeight: 60, gap: 11, paddingVertical: 5 },
  mark: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#7183A5',
  },
  checked: { backgroundColor: coral, borderColor: coral },
});
