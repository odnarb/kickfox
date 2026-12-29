import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playbackOrder, syncPlaylist } from '../src/playlistSync.ts';
import { queueReducer, restoreQueue } from '../src/queue.ts';

const tracks = [...'abcde'].map((id, src) => ({
  id,
  title: id,
  artist: 'Artist',
  src,
  cover: 0,
  duration: 0,
}));

test('queue edits retain the active recording and keep native indices valid', () => {
  for (const from of ['abc', 'c', 'bcad', 'dbeac']) {
    for (const to of ['ab', 'c', 'cdbe', 'dbeac', 'ecabd', 'bcd', 'abcd']) {
      for (let target = 0; target < to.length; target++) {
        const entries = [...from].map((id) => ({ id }));
        let playing = entries[0];
        const original = entries.find((entry) => entry.id === to[target]);
        syncPlaylist(
          {
            skipTo(i) {
              assert.ok(entries[i]);
              playing = entries[i];
            },
            insert(id, i) {
              assert.ok(i >= 0 && i <= entries.length);
              entries.splice(i, 0, { id });
            },
            remove(i) {
              assert.ok(entries[i]);
              assert.notEqual(entries[i], playing);
              entries.splice(i, 1);
            },
          },
          [...from],
          0,
          [...to],
          target,
        );
        assert.equal(entries.map((t) => t.id).join(''), to);
        assert.equal(playing, entries[target]);
        if (original) assert.equal(playing, original);
      }
    }
  }
});

test('the media engine honors end of song ahead of all repeat modes', () => {
  for (const mode of ['off', 'one', 'all'] as const) {
    const queue = ['a', 'b', 'c'];
    assert.deepEqual(playbackOrder(queue, 1, mode, true), { ids: ['a', 'b'], loop: 'none' });
    const normal = playbackOrder(queue, 1, mode, false);
    assert.equal(normal.ids, queue);
    assert.equal(normal.loop, { off: 'none', one: 'single', all: 'all' }[mode]);
  }
});

test('system transitions do not restart playback, and stale events cannot switch songs', () => {
  const initial = restoreQueue(tracks);
  const next = queueReducer(initial, { type: 'transition', queue: initial.queue, id: 'c' });
  assert.equal(next.index, 2);
  assert.equal(next.request, initial.request);
  const changed = queueReducer(next, { type: 'playNext', id: 'e' });
  assert.equal(queueReducer(changed, { type: 'transition', queue: initial.queue, id: 'd' }), changed);
  assert.equal(queueReducer(changed, { type: 'duration', id: 'd', seconds: 35 }), changed);
  assert.equal(
    queueReducer(changed, { type: 'duration', id: 'c', seconds: 42 }).tracks[2].duration,
    42,
  );
});

test('importing songs never expands an active playlist', () => {
  const initial = restoreQueue(tracks.slice(0, 3));
  const next = queueReducer(initial, { type: 'add', tracks: tracks.slice(3) });
  assert.equal(next.tracks.length, 5);
  assert.equal(next.queue, initial.queue);
  assert.equal(next.order, initial.order);
  assert.equal(next.request, initial.request);
});
