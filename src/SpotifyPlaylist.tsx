import React, { useMemo, useState } from 'react';
import { FlatList, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { matchCatalog } from './catalogMatch';
import type { Catalog, LinkItem } from './catalog';
import type { Track } from './queue';
import { Search } from './Search';
import { coral, Icon, ink, Key, mist, paper, Tap, u } from './visuals';

type Props = {
  catalog: Catalog;
  initialQuery: string;
  lastUri: string;
  openSpotify: (item?: LinkItem) => void;
  tracks: Track[];
  playLocal: (ids: string[], start: string) => void;
};

export default function SpotifyPlaylist({
  catalog,
  initialQuery,
  lastUri,
  openSpotify,
  tracks,
  playLocal,
}: Props) {
  const [search, filter] = useState(initialQuery);
  const [onlyLocal, showLocal] = useState(false);
  const { height, fontScale } = useWindowDimensions();
  const numbered = useMemo(() => catalog.items.map((t, i) => ({ ...t, n: i + 1 })), [catalog]);
  const matches = useMemo(() => matchCatalog(catalog.items, tracks), [catalog, tracks]);
  const ids = useMemo(() => [...matches.values()], [matches]);
  const local = ids.length > 0;
  const localFilter = local && onlyLocal;
  const query = search.trim().toLowerCase();
  const items = useMemo(
    () =>
      numbered.filter(
        (song) =>
          (!localFilter || matches.has(song.id)) &&
          (song.title + ' ' + song.artist).toLowerCase().includes(query),
      ),
    [query, localFilter, matches, numbered],
  );
  const last = catalog.items.find((t) => t.id === lastUri);
  const fullLastRow = local || !catalog.playlistId;
  const short = height < 560 || fontScale > 1.2;
  const header = (
    <View style={short ? undefined : s.pad}>
      <Text numberOfLines={2} style={u.h1}>
        {catalog.name}
      </Text>
      <Text style={[u.meta, { marginTop: 4 }]}>
        {numbered.length} {numbered.length === 1 ? 'item' : 'items'} · Spotify
      </Text>
      <View style={[u.row, s.actions, !local && !catalog.playlistId && !last && { marginTop: 0 }]}>
        {local && (
          <Tap
            label="Play local matches"
            onPress={() => playLocal(ids, ids[0])}
            style={[u.button, s.play]}
          >
            <Icon name="play" size={17} color={ink} />
            <Text style={[u.name, s.buttonText]}>Play local · {ids.length}</Text>
          </Tap>
        )}
        {catalog.playlistId && (
          <Tap
            onPress={() => openSpotify()}
            style={[u.button, { backgroundColor: paper }, local && s.play]}
            label="Open playlist in Spotify"
          >
            <Text style={[u.name, { color: ink }, local && s.buttonText]}>Open in Spotify</Text>
            <Icon name="external" size={local ? 17 : 19} color={ink} />
          </Tap>
        )}
        {last && (
          <Tap
            style={
              fullLastRow
                ? [u.row, s.lastRow]
                : [u.ell, { justifyContent: 'center', minHeight: 48, minWidth: 88 }]
            }
            label={'Reopen ' + last.title + ' in Spotify'}
            onPress={() => openSpotify(last)}
          >
            <Text style={[u.meta, { fontSize: 12 }]}>Last opened</Text>
            <Text numberOfLines={1} style={[u.name, { color: coral }, fullLastRow && u.ell]}>
              {last.title}
            </Text>
            {fullLastRow && <Icon name="external" size={16} color={mist} />}
          </Tap>
        )}
      </View>
      <Search placeholder="Search this playlist" value={search} set={filter} />
      <View style={[u.row, { gap: 10, minHeight: 48 }]}>
        <Text style={[u.meta, u.ell, s.hint]}>
          {query
            ? items.length +
              (items.length === 1 ? ' result' : ' results') +
              (local ? '' : '  ·  Tracks open in Spotify.')
            : local
              ? 'Play your files or open Spotify.'
              : 'Tracks open in Spotify.'}
          {!local &&
            !query &&
            ' Import your own files with matching titles and artists to play them here.'}
        </Text>
        {local && (
          <Tap
            label="Show only local matches"
            selected={localFilter}
            onPress={() => showLocal(!localFilter)}
            style={[u.row, { gap: 5, minHeight: 48 }]}
          >
            {localFilter && <Icon name="check" size={16} color={coral} />}
            <Text style={[u.name, { fontSize: 14, color: localFilter ? coral : paper }]}>
              On device · {ids.length}
            </Text>
          </Tap>
        )}
      </View>
    </View>
  );

  return (
    <>
      {!short && header}
      <FlatList
        data={items}
        ListHeaderComponent={short ? header : undefined}
        contentContainerStyle={s.pad}
        keyExtractor={(item) => item.id}
        initialNumToRender={12}
        keyboardShouldPersistTaps="handled"
        getItemLayout={short ? undefined : (_, i) => ({ length: 65, offset: 65 * i, index: i })}
        ListEmptyComponent={<Text style={u.meta}>No matches. Try a different song or artist.</Text>}
        renderItem={({ item }) => {
          const id = matches.get(item.id);
          const title = item.title + ' by ' + item.artist;
          const external = 'Open ' + title + ' in Spotify';
          return (
            <View style={u.row}>
              <Tap
                label={id ? 'Play ' + title + ' locally' : external}
                onPress={() => (id ? playLocal(ids, id) : openSpotify(item))}
                style={[u.row, u.ell, s.item]}
              >
                {id ? (
                  <View style={s.localBadge}>
                    <Icon name="play" size={16} color={ink} />
                  </View>
                ) : (
                  <Text style={[u.meta, s.number]}>{item.n}</Text>
                )}
                <View style={u.ell}>
                  <Text numberOfLines={1} style={[u.name, item.id === lastUri && { color: coral }]}>
                    {item.title}
                  </Text>
                  <Text numberOfLines={1} style={[u.meta, { marginTop: 3 }]}>
                    {item.kind === 'episode' ? 'Episode  ·  ' : ''}
                    {item.artist}
                  </Text>
                </View>
                <Text style={u.meta}>{item.duration}</Text>
                {!id && <Icon name="external" size={17} color={mist} />}
              </Tap>
              {id && (
                <Key
                  label={external}
                  name="external"
                  onPress={() => openSpotify(item)}
                  size={17}
                  color={mist}
                  style={{ marginRight: -15 }}
                />
              )}
            </View>
          );
        }}
      />
    </>
  );
}

const s = StyleSheet.create({
  pad: { paddingHorizontal: 22 },
  actions: { gap: 9, flexWrap: 'wrap', marginVertical: 14 },
  play: { flexGrow: 1, minHeight: 48, paddingHorizontal: 12, gap: 6 },
  buttonText: { fontSize: 14, color: ink },
  lastRow: { width: '100%', minHeight: 44, gap: 10 },
  hint: { fontSize: 13, marginVertical: 9, lineHeight: 18 },
  item: { height: 65, gap: 11 },
  number: { width: 27, textAlign: 'center', fontVariant: ['tabular-nums'] },
  localBadge: {
    width: 27,
    height: 27,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: coral,
  },
});
