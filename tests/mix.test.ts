import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeMix } from '../src/mix.ts';
const tracks = Array.from({ length: 55 }, (_, i) => ({
  id: 't' + i,
  title: 'Song ' + i,
  artist: 'Artist ' + (i % 7),
  duration: 60,
  cover: 1,
  src: 1,
}));
test('a personal mix alternates artists when possible and keeps unplayed music in rotation', () => {
  const mixes = makeMix(tracks, new Set(['t0', 't1', 't8', 't4']), ['t0', 't1', 't2'], 't0', () => 0.4);
  assert.equal(mixes.length, 30);
  assert.equal(mixes[0], 't4');
  assert.ok(!['t0', 't1', 't2'].includes(mixes[1]));
  assert.equal(new Set(mixes).size, 30);
  for (let i = 1; i < mixes.length; i++)
    assert.notEqual(Number(mixes[i].slice(1)) % 7, Number(mixes[i - 1].slice(1)) % 7);
  assert.equal(tracks[0].id, 't0');
});
test('a mix works without likes, does not repeat IDs and avoids starting the current song again', () => {
  assert.deepEqual(makeMix([], new Set(), []), []);
  assert.deepEqual(makeMix([tracks[0], tracks[0]], new Set(), [], 't0'), ['t0']);
  assert.deepEqual(makeMix(tracks.slice(0, 2), new Set(), [], 't0'), ['t1', 't0']);
});
