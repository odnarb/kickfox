import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queueReducer as reduce, restoreQueue, saveQueue, sleepRemaining } from '../src/queue.ts';

const songs = ['a', 'b'].map((id, index) => ({
  id,
  artist: 'Sample',
  title: id,
  cover: index,
  duration: 80,
  src: index,
}));
const active = reduce(restoreQueue(songs), { type: 'control', play: true });
const now = 1234567800;
test('sleep choices use absolute time and pause on delayed wakeup without rewinding', () => {
  for (const choice of [15, 30, 45, 60] as const) {
    const timed = reduce(active, { type: 'sleep', choice, now });
    const end = now + choice * 60000;
    assert.equal(sleepRemaining(timed.sleep, now), choice * 60);
    assert.equal(sleepRemaining(timed.sleep, end - 1), 1);
    assert.equal(sleepRemaining(timed.sleep, end + 2000), 0);
    assert.equal(reduce(timed, { type: 'sleepTick', now: end - 1 }), timed);
    const next = reduce(timed, { type: 'next' });
    assert.equal(next.sleep, end);
    const paused = reduce(next, { type: 'sleepTick', now: end + 35000 });
    assert.equal(paused.sleep, null);
    assert.equal(paused.index, next.index);
    assert.deepEqual(paused.request, { play: false });
    const stale = reduce(paused, { type: 'ended', request: next.request, now: end + 35001 });
    assert.equal(stale, paused);
    const resumed = reduce(paused, { type: 'control', play: true });
    assert.equal(reduce(resumed, { type: 'sleepTick', now: end + 35002 }), resumed);
    assert.equal(restoreQueue(songs, saveQueue(timed, 10)).sleep, null);
  }
});

test('cancelling or replacing a timer ignores ticks from the old deadline', () => {
  const first = reduce(active, { type: 'sleep', choice: 15, now });
  const later = reduce(first, { type: 'sleep', choice: 30, now });
  assert.equal(reduce(later, { type: 'sleepTick', now: now + 15 * 60000 }), later);
  const cancelled = reduce(later, { type: 'sleep', choice: null, now });
  assert.equal(sleepRemaining(cancelled.sleep, now), null);
  assert.equal(cancelled.request, active.request);
  assert.equal(reduce(cancelled, { type: 'sleepTick', now: now + 60 * 60000 }), cancelled);
});

test('stopping at song end overrides repeat, survives pause and seeking, and clears on skip', () => {
  const repeat = reduce(reduce(active, { type: 'repeat' }), { type: 'repeat' });
  const end = reduce(repeat, { type: 'sleep', choice: 'end', now });
  const paused = reduce(end, { type: 'control', play: false, position: 56 });
  const playing = reduce(paused, { type: 'control', play: true });
  assert.equal(sleepRemaining(playing.sleep, now), 'end');
  assert.equal(reduce(playing, { type: 'sleepTick', now: now + 3600000 }), playing);
  const finished = reduce(playing, { type: 'ended', now: now + 12000 });
  assert.equal(finished.sleep, null);
  assert.equal(finished.repeat, 'one');
  assert.equal(finished.index, playing.index);
  assert.deepEqual(finished.request, { play: false, position: 0 });
  const next = reduce(playing, { type: 'next' });
  assert.equal(next.sleep, null);
  assert.equal(next.index, 1);
  assert.ok(next.request.play);
});

test('a track finishing after a delayed deadline must stay paused', () => {
  const timed = reduce(active, { type: 'sleep', choice: 15, now });
  const early = reduce(timed, { type: 'ended', now: now + 70000 });
  assert.equal(early.index, 1);
  assert.equal(early.sleep, timed.sleep);
  const late = reduce(timed, { type: 'ended', now: now + 950000 });
  assert.equal(late.index, active.index);
  assert.equal(late.sleep, null);
  assert.equal(late.request.play, false);
});
