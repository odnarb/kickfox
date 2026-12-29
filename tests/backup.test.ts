import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BACKUP_BYTES, encodeLibrary, mergeLibrary } from '../src/backup.ts';

const a = { id: 'slipstream', title: 'Slipstream', artist: 'Arc Relay', src: 123, cover: 17 };
const b = {
  id: 'local-a-b',
  title: 'Équinoxe',
  artist: 'Night Band',
  src: 'file:///private/user/song.mp3',
  cover: 2,
};
const c = { id: 'local-a-c', title: 'Unlisted', artist: 'Not shared', src: 'https://example.net/audio' };
const destination = { id: 'local-b-d', title: '  E\u0301QUINOXE  ', artist: 'night   BAND' };
const songList = [a, b, c];
const mixes = [{ name: 'Road Trip', ids: [b.id, a.id, b.id, 'stale'] }];
const liked = new Set([a.id, b.id, 'stale']);
const json = encodeLibrary(songList, mixes, liked);

test('library export saves only referenced metadata, with a format version and UTC date', () => {
  const value = JSON.parse(json);
  assert.equal(value.format, 'personal-music-library');
  assert.equal(value.version, 1);
  assert.equal(new Date(value.exportedAt).toISOString(), value.exportedAt);
  assert.deepEqual(value.playlists, [{ name: 'Road Trip', ids: [b.id, a.id] }]);
  assert.deepEqual(value.favorites, [a.id, b.id]);
  assert.deepEqual(value.tracks, [
    { id: a.id, title: a.title, artist: a.artist },
    { id: b.id, title: b.title, artist: b.artist },
  ]);
  assert.doesNotMatch(json, /file:|https?:|src|cover|private|stale|Unlisted/);
});

test('restoring resolves exact ids before normalized credits and protects existing favorites', () => {
  const result = mergeLibrary(
    json,
    [{ ...a, title: 'Renamed locally' }, destination],
    [],
    new Set([a.id]),
  );
  assert.deepEqual(result, {
    mixes: [{ name: 'Road Trip', ids: [destination.id, a.id] }],
    addedMixes: 1,
    addedLikes: [destination.id],
    matched: 2,
    skipped: 0,
  });
});

test('same-name collisions get a numbered copy, and repeated imports are idempotent', () => {
  const original = [
    { name: 'road trip', ids: [a.id] },
    { name: 'Road Trip (2)', ids: [b.id] },
  ];
  const first = mergeLibrary(json, songList, original, new Set());
  assert.equal(original.length, 2);
  assert.deepEqual(first.mixes, [...original, { name: 'Road Trip (3)', ids: [b.id, a.id] }]);
  const next = mergeLibrary(json, songList, first.mixes, new Set(first.addedLikes));
  assert.deepEqual(next.mixes, first.mixes);
  assert.equal(next.addedMixes, 0);
  assert.deepEqual(next.addedLikes, []);
});

test('ambiguous credits and missing audio are skipped without empty placeholders', () => {
  const dup = { ...destination, id: 'copy' };
  const partial = mergeLibrary(json, [a, destination, dup], [], new Set());
  assert.equal(partial.skipped, 1);
  assert.deepEqual(partial.mixes, [{ name: 'Road Trip', ids: [a.id] }]);
  const absent = mergeLibrary(json, [], [], new Set());
  assert.deepEqual(absent.mixes, []);
  assert.deepEqual(absent.addedLikes, []);
  assert.equal(absent.skipped, 2);
});

test('merge leaves existing playlists untouched on malformed or oversized files', () => {
  const data = JSON.parse(json);
  const invalid = [
    'not json',
    'null',
    '{}',
    ' '.repeat(BACKUP_BYTES + 1),
    'é'.repeat(BACKUP_BYTES / 2 + 1),
    ...[
      { version: 2 },
      { format: 'other' },
      { exportedAt: 'yesterday' },
      { tracks: [null] },
      { tracks: [...data.tracks, data.tracks[0]] },
      { tracks: [{ ...a, id: '../x' }] },
      { tracks: [{ ...a, title: '' }, b] },
      { favorites: ['unknown'] },
      { favorites: [], playlists: [{ name: 'Example', ids: ['unknown'] }] },
      { favorites: 'string' },
      { playlists: [{ name: ' ', ids: [] }] },
      { playlists: [{ name: 'Bad\nLabel', ids: [] }] },
      { playlists: [{ name: 'x'.repeat(51), ids: [] }] },
      { playlists: [null] },
      { playlists: Array(501).fill({ name: 'Empty', ids: [] }) },
    ].map((patch) => JSON.stringify({ ...data, ...patch })),
  ];
  const original = JSON.stringify(mixes);
  for (const input of invalid) {
    assert.throws(() => mergeLibrary(input, songList, mixes, liked), /backup/);
  }
  assert.equal(JSON.stringify(mixes), original);
});

test('copy labels honor the UI length limit, including emoji, and duplicate references collapse', () => {
  const name = 'z'.repeat(45) + '🎵123';
  const copy = { ...b, id: 'local-second' };
  const source = encodeLibrary([b, copy], [{ name, ids: [b.id, copy.id] }], new Set([b.id, copy.id]));
  const result = mergeLibrary(source, [destination, a], [{ name, ids: [a.id] }], new Set());
  assert.deepEqual(result.mixes[1], { name: 'z'.repeat(45) + ' (2)', ids: [destination.id] });
  assert.deepEqual(result.addedLikes, [destination.id]);
});
