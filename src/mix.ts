import type { Track } from './queue';

// Build once per tap. Playback owns a snapshot, so a like or a skip never
// changes what the listener already saw in Up next.
export function makeMix(
  tracks: Track[],
  liked: ReadonlySet<string>,
  history: string[],
  current?: string,
  random = Math.random,
) {
  const recent = new Set(history.slice(0, 12));
  const artist = (t: Track) => t.artist.trim().toLowerCase();
  const pool = [...new Map(tracks.map((t) => [t.id, t])).values()];
  const result: string[] = [];
  let last = '';
  while (pool.length && result.length < 30) {
    let best = -Infinity,
      index = 0;
    const favoriteSlot = result.length % 3 === 0;
    for (let i = 0; i < pool.length; i++) {
      const t = pool[i];
      let score = random();
      if (result.length === 0 && t.id === current) score -= 12;
      if (last && artist(t) === last) score -= 6;
      if (liked.has(t.id) === favoriteSlot) score += 2;
      if (!recent.has(t.id)) score += favoriteSlot ? 1 : 3;
      if (score > best) {
        index = i;
        best = score;
      }
    }
    const [chosen] = pool.splice(index, 1);
    result.push(chosen.id);
    last = artist(chosen);
  }
  return result;
}
