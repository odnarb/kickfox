import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchCatalog } from '../src/catalogMatch.ts';
const spotify = Array.from({ length: 4 }, (_, i) => ({
  title: 'Song ' + i,
  artist: 'Session Band',
  id: 'link-' + i,
}));

test('only imported items match and playback follows catalog order regardless of import order', () => {
  const local = [
    { ...spotify[3], id: 'local-last' },
    { ...spotify[1], id: 'bundled' },
    { ...spotify[0], id: 'local-first' },
    { ...spotify[2], id: 'local-middle' },
  ];
  assert.deepEqual(
    [...matchCatalog(spotify, local)],
    [
      [spotify[0].id, 'local-first'],
      [spotify[2].id, 'local-middle'],
      [spotify[3].id, 'local-last'],
    ],
  );
  assert.equal(matchCatalog(spotify, []).size, 0);
});

test('credits require both fields and tolerate only case, spacing and canonical Unicode differences', () => {
  const row = { id: 'remote', title: 'Équinoxe (Live)', artist: 'A, B' };
  const song = { id: 'local-f', title: ' e\u0301QUINOXE   (Live) ', artist: '  a,\t B ' };
  assert.equal(matchCatalog([row], [song]).get('remote'), 'local-f');
  for (const mismatch of [
    { title: 'Équinoxe' },
    { title: 'Equinoxe (Live)' },
    { artist: 'A' },
    { artist: 'B, A' },
    { artist: ' ' },
  ]) {
    assert.equal(matchCatalog([row], [{ ...song, ...mismatch }]).size, 0);
  }
  assert.equal(matchCatalog([{ ...row, artist: '' }], [{ ...song, artist: '' }]).size, 0);
});

test('duplicates on either side are skipped without suppressing unrelated matches', () => {
  const a = { ...spotify[0], id: 'local-a' };
  const b = { ...spotify[1], id: 'local-b' };
  const duplicate = { ...a, id: 'local-copy', title: a.title.toUpperCase() };
  const third = { ...a, id: 'local-third' };
  const onlyB = [[spotify[1].id, b.id]];
  assert.deepEqual([...matchCatalog(spotify, [a, duplicate, b, third])], onlyB);
  assert.deepEqual([...matchCatalog([...spotify, { ...spotify[0], id: 'other' }], [a, b])], onlyB);
  assert.equal(matchCatalog(spotify, [a, b]).size, 2);
});
