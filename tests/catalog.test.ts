import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATALOG_BYTES, linkFor, parseCatalog, type LinkItem } from '../src/catalog.ts';

const track: LinkItem = {
  id: 'A'.repeat(22),
  kind: 'track',
  title: 'Copper Comet',
  artist: 'Violet Orb',
  duration: '3:10',
};
const episode: LinkItem = {
  id: 'b'.repeat(22),
  kind: 'episode',
  title: 'Beyond Io',
  artist: 'Orbital Club',
  duration: '123:59',
};
const list = { name: 'Space hop', playlistId: '0'.repeat(22), items: [episode, track] };
const parse = (value: unknown) => parseCatalog(JSON.stringify(value));

test('preserves order, handles a BOM and builds only Spotify links', () => {
  const catalog = parseCatalog('\uFEFF' + JSON.stringify(list));
  assert.deepEqual(catalog, list);
  assert.equal(linkFor(catalog), 'https://open.spotify.com/playlist/' + list.playlistId);
  assert.equal(linkFor(catalog, episode), 'https://open.spotify.com/episode/' + episode.id);
  assert.equal(linkFor(catalog, track), 'https://open.spotify.com/track/' + track.id);
});

test('raw arrays and named lists work without a playlist destination', () => {
  assert.deepEqual(parse(list.items), { name: 'Imported playlist', items: list.items });
  const catalog = parse({ name: '  Orbit  ', items: [track] });
  assert.equal(catalog.name, 'Orbit');
  assert.equal(linkFor(catalog), null);
  assert.ok(linkFor(catalog, track));
});

test('rejects malformed or oversized input, duplicate IDs and invalid names', () => {
  assert.throws(() => parseCatalog('{'));
  assert.throws(() => parseCatalog(' '.repeat(CATALOG_BYTES) + '[]'), /1 MB/);
  assert.throws(() => parseCatalog('é'.repeat(CATALOG_BYTES / 2 + 1)), /1 MB/);
  for (const bad of [
    null,
    {},
    [],
    [track, track],
    [track, null],
    Array(5001).fill(track),
    { items: [track] },
    { ...list, name: ' ' },
    { ...list, name: 'a'.repeat(101) },
    { ...list, url: 'https://example.org' },
  ])
    assert.throws(() => parse(bad));
});

test('rejects unsafe destinations even if parsing is bypassed', () => {
  for (const id of ['a'.repeat(21), 'a'.repeat(23), 'a'.repeat(21) + '/', 'https://example.org']) {
    assert.throws(() => parse({ ...list, playlistId: id }));
    assert.throws(() => parse([{ ...track, id }]));
    assert.equal(linkFor({ ...list, playlistId: id }), null);
    assert.equal(linkFor(list, { ...track, id }), null);
  }
  assert.equal(linkFor(list, { ...track, kind: '../' } as unknown as LinkItem), null);
});

test('validates every credit, duration and kind and rejects URL fields', () => {
  for (const bad of [
    { kind: 'album' },
    { title: '\n' },
    { artist: 'x'.repeat(301) },
    { title: 1 },
    { artist: 'file:///song' },
    { url: 'https://example.org' },
    { duration: '2:60' },
    { duration: 42 },
    { duration: '2:4' },
    { duration: '12345:00' },
  ])
    assert.throws(() => parse([episode, { ...track, ...bad }]), /item 2/);
});
