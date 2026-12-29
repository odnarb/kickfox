import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queueReducer as reduce, restoreQueue, saveQueue, type Track } from '../src/queue.ts';

const songs: Track[] = [...'abcd'].map((id, i) => ({
  id,
  title: id.toUpperCase(),
  artist: 'Test',
  src: i,
  cover: i,
  duration: 60,
}));
const local = { ...songs[0], id: 'local', src: 'file:///music/example.mp3' };

test('new library opens paused, accepts new local files and ignores duplicate IDs', () => {
  const empty = restoreQueue([]);
  assert.equal(empty.index, -1);
  assert.equal(reduce(empty, { type: 'next' }), empty);
  const initial = reduce(empty, { type: 'add', tracks: [...songs, songs[0], local] });
  assert.deepEqual(initial.queue, ['a', 'b', 'c', 'd', 'local']);
  assert.equal(initial.index, 0);
  assert.deepEqual(initial.request, { play: false, position: 0 });
  assert.equal(reduce(initial, { type: 'add', tracks: [local] }), initial);
});

test('select uses the active playlist or restores the whole library for a different song', () => {
  const initial = restoreQueue(songs);
  const list = reduce(initial, { type: 'setQueue', ids: ['c', 'a', 'c', 'unknown'], startId: 'a' });
  assert.deepEqual(list.queue, ['c', 'a']);
  assert.equal(list.index, 1);
  assert.equal(list.request.play, true);
  assert.equal(reduce(list, { type: 'setQueue', ids: [] }), list);
  assert.equal(reduce(list, { type: 'select', id: 'missing' }), list);
  const selected = reduce(list, { type: 'select', id: 'b' });
  assert.deepEqual(selected.queue, initial.queue);
  assert.equal(selected.index, 1);
});

test('manual next and previous wrap, or restart the current song after three seconds', () => {
  const initial = restoreQueue(songs);
  const last = reduce(initial, { type: 'prev', time: 1 });
  assert.equal(last.index, songs.length - 1);
  const restart = reduce(last, { type: 'prev', time: 10 });
  assert.equal(restart.index, last.index);
  assert.deepEqual(restart.request, { play: true, position: 0 });
  assert.equal(reduce(restart, { type: 'next' }).index, 0);
});

test('automatic advance stops at the last song unless repeat all or one is active', () => {
  const first = restoreQueue(songs);
  assert.equal(reduce(first, { type: 'ended' }).index, 1);
  const last = reduce(first, { type: 'select', id: 'd' });
  const stopped = reduce(last, { type: 'ended' });
  assert.equal(stopped.index, 3);
  assert.deepEqual(stopped.request, { play: false, position: 0 });
  const loopAll = reduce(last, { type: 'repeat' });
  const wrapped = reduce(loopAll, { type: 'ended' });
  assert.equal(wrapped.index, 0);
  assert.equal(wrapped.request.play, true);
  const loopOne = reduce(loopAll, { type: 'repeat' });
  const again = reduce(loopOne, { type: 'ended' });
  assert.equal(again.index, 3);
  assert.equal(again.request.play, true);
  assert.equal(reduce(again, { type: 'repeat' }).repeat, 'off');
});

test('shuffle retains current playback and play-next moves the song in both orders', () => {
  const active = reduce(restoreQueue(songs), { type: 'select', id: 'c' });
  const shuffled = reduce(active, { type: 'shuffle' });
  assert.equal(shuffled.queue[0], 'c');
  assert.deepEqual([...shuffled.queue].sort(), active.queue);
  const updated = reduce(shuffled, { type: 'playNext', id: 'a' });
  assert.equal(updated.queue[1], 'a');
  const natural = reduce(updated, { type: 'shuffle' });
  assert.deepEqual(natural.queue, ['b', 'c', 'a', 'd']);
  assert.equal(natural.index, 1);
  assert.equal(natural.request, active.request);
  assert.deepEqual(active.queue, ['a', 'b', 'c', 'd']);
});

test('likes and playlist edits leave the transport alone, including a paused seek', () => {
  const sought = reduce(restoreQueue(songs), { type: 'control', position: 45, play: false });
  const liked = reduce(sought, { type: 'like', id: 'c' });
  assert.ok(liked.liked.has('c'));
  assert.equal(liked.request, sought.request);
  assert.equal(sought.liked.size, 0);
  assert.equal(reduce(liked, { type: 'like', id: 'c' }).liked.size, 0);
  assert.equal(reduce(liked, { type: 'playNext', id: 'a' }), liked);
  assert.equal(reduce(liked, { type: 'playNext', id: 'c' }).request, sought.request);
});

test('restore preserves the filtered playlist, exact shuffle, repeat, likes and paused position', () => {
  let state = reduce(restoreQueue(songs), { type: 'setQueue', ids: ['b', 'c', 'd'], startId: 'c' });
  state = reduce(state, { type: 'shuffle' });
  state = reduce(state, { type: 'repeat' });
  state = reduce(state, { type: 'like', id: 'd' });
  const restored = restoreQueue(songs, saveQueue(state, 15.25));
  assert.deepEqual(restored, { ...state, request: { play: false, position: 15.25 } });
  const natural = reduce(restored, { type: 'shuffle' });
  assert.deepEqual(natural.queue, ['b', 'c', 'd']);
  assert.equal(natural.index, 1);
});

test('invalid or stale storage never resumes the wrong song or seeks past its duration', () => {
  const first = restoreQueue(songs);
  assert.deepEqual(restoreQueue(songs, '{'), first);
  assert.deepEqual(restoreQueue(songs, 'null'), first);
  assert.deepEqual(restoreQueue(songs, saveQueue(first, 62)), first);
  const missing = restoreQueue(
    songs,
    JSON.stringify({
      id: 'deleted',
      queue: ['c', 'deleted', 'c'],
      liked: ['deleted'],
      time: 20,
      shuffle: true,
      order: ['deleted'],
      repeat: 'invalid',
    }),
  );
  assert.deepEqual(missing.queue, ['c']);
  assert.equal(missing.request.position, 0);
  assert.equal(missing.liked.size, 0);
  assert.equal(missing.repeat, 'off');
  assert.equal(missing.shuffle, false);
});

test('removing a track preserves the current song or advances when that song is removed', () => {
  const list = reduce(restoreQueue(songs), { type: 'setQueue', ids: ['a', 'b', 'c'], startId: 'b' });
  const shifted = reduce(list, { type: 'remove', id: 'a', playing: true });
  assert.equal(shifted.queue[shifted.index], 'b');
  assert.equal(shifted.request, list.request);
  const advanced = reduce(shifted, { type: 'remove', id: 'b', playing: true });
  assert.equal(advanced.queue[advanced.index], 'c');
  assert.equal(advanced.request.play, true);
  const outside = reduce(advanced, { type: 'remove', id: 'c', playing: true });
  assert.deepEqual(outside.queue, ['d']);
  assert.equal(outside.request.play, false);
  assert.equal(reduce(outside, { type: 'remove', id: 'd', playing: false }).index, -1);
});

test('queue moves and removals preserve playing item, its position and library entries', () => {
  const original = reduce(restoreQueue(songs), { type: 'select', id: 'b' });
  const reordered = reduce(original, { type: 'moveQueued', id: 'c', direction: 1 });
  assert.deepEqual(reordered.queue, ['a', 'b', 'd', 'c']);
  assert.deepEqual(reordered.order, reordered.queue);
  assert.deepEqual(original.queue, ['a', 'b', 'c', 'd']);
  assert.equal(reordered.request, original.request);
  assert.equal(reordered.index, 1);
  for (const id of ['a', 'b', 'missing']) {
    assert.equal(reduce(reordered, { type: 'moveQueued', id, direction: 1 }), reordered);
    assert.equal(reduce(reordered, { type: 'removeQueued', id }), reordered);
  }
  assert.equal(reduce(reordered, { type: 'moveQueued', id: 'd', direction: -1 }), reordered);
  assert.equal(reduce(reordered, { type: 'moveQueued', id: 'c', direction: 1 }), reordered);
  const smaller = reduce(reordered, { type: 'removeQueued', id: 'd' });
  assert.deepEqual(smaller.queue, ['a', 'b', 'c']);
  assert.deepEqual(smaller.order, smaller.queue);
  assert.equal(smaller.tracks, original.tracks);
  assert.equal(smaller.request, original.request);
  const appended = reduce(smaller, { type: 'addToQueue', id: 'd' });
  assert.deepEqual(appended.queue, original.queue);
  const moved = reduce(appended, { type: 'addToQueue', id: 'a' });
  assert.deepEqual(moved.queue, ['b', 'c', 'd', 'a']);
  assert.equal(moved.index, 0);
  assert.equal(moved.request, original.request);
  assert.equal(reduce(moved, { type: 'addToQueue', id: 'b' }), moved);
  assert.equal(reduce(moved, { type: 'addToQueue', id: 'missing' }), moved);
});

test('manual moves survive a shuffled session and preserve the original unshuffled order', () => {
  const shuffled = reduce(restoreQueue(songs), { type: 'shuffle' });
  const [a, first, second, third] = shuffled.queue;
  const moved = reduce(shuffled, { type: 'moveQueued', id: second, direction: -1 });
  assert.deepEqual(moved.queue, [a, second, first, third]);
  assert.deepEqual(moved.order, ['a', 'b', 'c', 'd']);
  const removed = reduce(moved, { type: 'removeQueued', id: first });
  assert.deepEqual(removed.queue, [a, second, third]);
  assert.ok(!removed.order.includes(first));
  const appended = reduce(removed, { type: 'addToQueue', id: first });
  const restored = restoreQueue(songs, saveQueue(appended, 12.5));
  assert.deepEqual(restored.queue, [a, second, third, first]);
  assert.equal(restored.request.position, 12.5);
  assert.equal(restored.shuffle, true);
  assert.equal(restored.order.at(-1), first);
  assert.deepEqual(reduce(restored, { type: 'shuffle' }).queue, restored.order);
});

test('history records distinct audible starts, filters stale IDs, persists and clears', () => {
  let state = restoreQueue(songs, JSON.stringify({ history: ['c', 'c', 'invalid', 'd'] }));
  assert.deepEqual(state.history, ['c', 'd']);
  state = reduce(state, { type: 'control', play: true });
  state = reduce(state, { type: 'control', play: false, position: 22 });
  assert.deepEqual(state.history, ['c', 'd']);
  assert.equal(reduce(state, { type: 'heard', id: 'b' }), state);
  state = reduce(state, { type: 'heard', id: 'a' });
  assert.equal(reduce(state, { type: 'heard', id: 'a' }), state);
  state = reduce(state, { type: 'select', id: 'd' });
  assert.deepEqual(state.history, ['a', 'c', 'd']);
  state = reduce(state, { type: 'heard', id: 'd' });
  const loaded = restoreQueue(songs, saveQueue(state, 20));
  assert.deepEqual(loaded.history, ['d', 'a', 'c']);
  const removed = reduce(loaded, { type: 'remove', id: 'a', playing: false });
  assert.deepEqual(removed.history, ['d', 'c']);
  const cleared = reduce(removed, { type: 'clearHistory' });
  assert.deepEqual(restoreQueue(songs, saveQueue(cleared, 20)).history, []);
  assert.equal(cleared.request, removed.request);
});

test('history is limited to the 40 most recent unique songs', () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ ...songs[0], id: String(i) }));
  let state = restoreQueue(many);
  for (const track of many) {
    state = reduce(state, { type: 'select', id: track.id });
    state = reduce(state, { type: 'heard', id: track.id });
  }
  const recent = many.map((t) => t.id).reverse();
  assert.deepEqual(state.history, recent.slice(0, 40));
  assert.deepEqual(restoreQueue(many, JSON.stringify({ history: recent })).history, state.history);
});

test('editing a song changes display metadata only, keeping audio and transport intact', () => {
  const original = reduce(restoreQueue([local]), { type: 'control', play: true, position: 22 });
  const track = { ...local, title: 'Beat', artist: 'Pulse', cover: 4, duration: 3, src: 'wrong' };
  const edited = reduce(original, { type: 'updateTrack', track });
  assert.deepEqual(edited.tracks[0], { ...local, title: 'Beat', artist: 'Pulse', cover: 4 });
  assert.equal(edited.request, original.request);
  assert.equal(edited.queue, original.queue);
  assert.equal(reduce(edited, { type: 'updateTrack', track: songs[0] }), edited);
});
