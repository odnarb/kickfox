import type { Repeat } from './queue';

export function playbackOrder(queue: string[], index: number, repeat: Repeat, stopAtEnd: boolean) {
  // Enforce the end timer in the media engine even if JS is asleep.
  return {
    ids: stopAtEnd ? queue.slice(0, index + 1) : queue,
    loop: stopAtEnd || repeat === 'off' ? 'none' : repeat === 'one' ? 'single' : 'all',
  } as const;
}

type Playlist = {
  skipTo(index: number): void;
  insert(id: string, index: number): void;
  remove(index: number): void;
};

/** Edit around the selected recording. Never remove it, even during shuffle. */
export function syncPlaylist(
  player: Playlist,
  previous: string[],
  current: number,
  desired: string[],
  target: number,
) {
  const id = desired[target];
  if (!id) return;
  let anchor = previous.indexOf(id);
  if (anchor < 0) {
    anchor = previous.length;
    player.insert(id, anchor);
  }
  if (current !== anchor) player.skipTo(anchor);
  if (previous === desired) return;

  // Keep unchanged edges of each range. Edit the tail first so that changes
  // before the playhead cannot invalidate the indices used for the tail.
  function replace(start: number, oldIds: string[], newIds: string[]) {
    let left = 0,
      a = oldIds.length,
      b = newIds.length;
    while (left < a && left < b && oldIds[left] === newIds[left]) left++;
    while (a > left && b > left && oldIds[a - 1] === newIds[b - 1]) {
      a--;
      b--;
    }
    for (let i = a - 1; i >= left; i--) player.remove(start + i);
    for (let i = left; i < b; i++) player.insert(newIds[i], start + i);
  }
  replace(anchor + 1, previous.slice(anchor + 1), desired.slice(target + 1));
  replace(0, previous.slice(0, anchor), desired.slice(0, target));
}
