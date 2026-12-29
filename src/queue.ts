/** Tracks may be bundled Metro assets or user-selected local files. */
export type Track = {
  id: string;
  title: string;
  artist: string;
  src: number | string;
  cover: number;
  duration: number;
  album?: string;
};

export type Repeat = 'off' | 'all' | 'one';
export type SleepChoice = 15 | 30 | 45 | 60 | 'end' | null;
type SleepTimer = number | 'end' | null; // Absolute deadline in ms, or the current song's end.
const HISTORY_LIMIT = 40;

export function sleepRemaining(timer: SleepTimer, now: number) {
  return typeof timer === 'number' ? Math.max(0, Math.ceil((timer - now) / 1000)) : timer;
}

export type QueueState = {
  tracks: Track[];
  queue: string[];
  order: string[]; // Natural order, retained while shuffled.
  index: number;
  shuffle: boolean;
  repeat: Repeat;
  liked: Set<string>;
  history: string[];
  sleep: SleepTimer;
  request: { play: boolean; position?: number };
};

type Action =
  | { type: 'restore'; state: QueueState }
  | { type: 'select' | 'like' | 'playNext' | 'addToQueue' | 'removeQueued' | 'heard'; id: string }
  | { type: 'moveQueued'; id: string; direction: -1 | 1 }
  | { type: 'updateTrack'; track: Track }
  | { type: 'remove'; id: string; playing: boolean }
  | { type: 'add'; tracks: Track[] }
  | { type: 'setQueue'; ids: string[]; startId?: string }
  | { type: 'transition'; id: string; queue: string[] }
  | { type: 'duration'; id: string; seconds: number }
  | { type: 'next' | 'repeat' | 'shuffle' | 'clearHistory' }
  | { type: 'sleep'; choice: SleepChoice; now: number }
  | { type: 'sleepTick'; now: number }
  | { type: 'ended'; now?: number; request?: QueueState['request'] }
  | { type: 'prev'; time: number }
  | { type: 'control'; play: boolean; position?: number };

function validIds(value: unknown, allowed: Set<string>) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((v): v is string => allowed.has(v)))];
}

function uniqueTracks(tracks: Track[], existing: Track[] = []) {
  const ids = new Set(existing.map((t) => t.id));
  return tracks.filter((t) => {
    if (!t.id || ids.has(t.id)) return false;
    ids.add(t.id);
    return true;
  });
}

/** Reconcile a saved session with the actual library. Never restore a playing state. */
export function restoreQueue(library: Track[], json?: string | null): QueueState {
  const tracks = uniqueTracks(library);
  const ids = new Set(tracks.map((t) => t.id));
  let saved: Record<string, unknown> = {};
  try {
    const value = json && JSON.parse(json);
    if (value && typeof value === 'object') saved = value;
  } catch {
    /* Ignore a corrupted session and open the default playlist. */
  }
  const prior = validIds(saved.queue, ids);
  const queue = prior.length ? prior : [...ids];
  const natural = validIds(saved.order, new Set(queue));
  const shuffle = saved.shuffle === true && natural.length === queue.length;
  const cursor = typeof saved.id === 'string' ? queue.indexOf(saved.id) : -1;
  const index = queue.length ? Math.max(0, cursor) : -1;
  const duration = tracks.find((t) => t.id === queue[index])?.duration;
  const resume =
    cursor >= 0 &&
    typeof saved.time === 'number' &&
    Number.isFinite(saved.time) &&
    saved.time > 0 &&
    (!duration || saved.time < duration)
      ? saved.time
      : 0;
  return {
    tracks,
    queue,
    order: shuffle ? natural : queue,
    shuffle,
    index,
    liked: new Set(validIds(saved.liked, ids)),
    history: validIds(saved.history, ids).slice(0, HISTORY_LIMIT),
    sleep: null,
    repeat: saved.repeat === 'one' || saved.repeat === 'all' ? saved.repeat : 'off',
    request: { play: false, position: resume },
  };
}

export function saveQueue(s: QueueState, time: number) {
  return JSON.stringify({
    id: s.queue[s.index],
    queue: s.queue,
    order: s.order,
    time,
    shuffle: s.shuffle,
    repeat: s.repeat,
    liked: [...s.liked],
    history: s.history,
  });
}

function start(s: QueueState, index: number, play = true): QueueState {
  // Explicit skips change the song that "end of this song" referred to.
  return { ...s, index, sleep: s.sleep === 'end' ? null : s.sleep, request: { play, position: 0 } };
}

function reorder(s: QueueState, id?: string): QueueState {
  const queue = [...s.order];
  if (!queue.length) return { ...s, queue, index: -1 };
  const index = id == null ? 0 : Math.max(0, queue.indexOf(id));
  if (!s.shuffle) return { ...s, queue, index };
  queue.unshift(...queue.splice(index, 1));
  // Keep the selected track at the front. Shuffle the rest with Fisher-Yates.
  for (let i = queue.length - 1; i > 1; i--) {
    const j = 1 + Math.floor(Math.random() * i);
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }
  return { ...s, queue, index: 0 };
}

export function queueReducer(s: QueueState, action: Action): QueueState {
  const id = s.queue[s.index];
  const total = s.queue.length;
  switch (action.type) {
    case 'restore':
      return action.state;
    case 'transition': {
      // The platform already changed tracks. A new play/seek command here would
      // rewind automatic transitions and resume media paused by the OS.
      if (action.queue !== s.queue || action.id === id) return s;
      const index = s.queue.indexOf(action.id);
      return index < 0 ? s : { ...s, index, sleep: s.sleep === 'end' ? null : s.sleep };
    }
    case 'duration': {
      if (id !== action.id || !Number.isFinite(action.seconds) || action.seconds <= 0) return s;
      const tracks = s.tracks.map((t) => (t.id === id ? { ...t, duration: action.seconds } : t));
      return { ...s, tracks };
    }
    case 'control':
      return { ...s, request: { play: action.play, position: action.position } };
    case 'select': {
      if (action.id === id) return { ...s, request: { play: true } };
      const index = s.queue.indexOf(action.id);
      if (index >= 0) return start(s, index);
      if (!s.tracks.some((t) => t.id === action.id)) return s;
      return queueReducer(s, { type: 'setQueue', ids: s.tracks.map((t) => t.id), startId: action.id });
    }
    case 'setQueue': {
      const order = validIds(action.ids, new Set(s.tracks.map((t) => t.id)));
      if (!order.length) return s;
      const next = reorder({ ...s, order }, action.startId);
      return start(next, next.index);
    }
    case 'next':
      return total ? start(s, (s.index + 1) % total) : s;
    case 'prev':
      if (!total) return s;
      return start(s, action.time > 3 ? s.index : (s.index || total) - 1);
    case 'sleep':
      return {
        ...s,
        sleep: typeof action.choice === 'number' ? action.now + action.choice * 60_000 : action.choice,
      };
    case 'sleepTick':
      if (sleepRemaining(s.sleep, action.now) !== 0) return s;
      return { ...s, sleep: null, request: { play: false } };
    case 'ended':
      // A delayed finish notification must not override a newer skip or timer pause.
      if (!total || (action.request && action.request !== s.request)) return s;
      if (s.sleep === 'end' || sleepRemaining(s.sleep, action.now ?? 0) === 0) {
        return start({ ...s, sleep: null }, s.index, false);
      }
      if (s.repeat === 'one') return start(s, s.index);
      if (s.index === total - 1 && s.repeat === 'off') return start(s, s.index, false);
      return start(s, (s.index + 1) % total);
    case 'repeat':
      return { ...s, repeat: s.repeat === 'off' ? 'all' : s.repeat === 'all' ? 'one' : 'off' };
    case 'shuffle':
      return reorder({ ...s, shuffle: !s.shuffle }, id);
    case 'like': {
      if (!s.tracks.some((t) => t.id === action.id)) return s;
      const liked = new Set(s.liked);
      if (!liked.delete(action.id)) liked.add(action.id);
      return { ...s, liked };
    }
    case 'heard':
      if (!id || action.id !== id || s.history[0] === id) return s;
      return { ...s, history: [id, ...s.history.filter((v) => v !== id)].slice(0, HISTORY_LIMIT) };
    case 'clearHistory':
      return { ...s, history: [] };
    case 'updateTrack': {
      const { title, artist, cover } = action.track;
      if (!s.tracks.some((t) => t.id === action.track.id)) return s;
      const tracks = s.tracks.map((t) =>
        t.id === action.track.id ? { ...t, title, artist, cover } : t,
      );
      return { ...s, tracks };
    }
    case 'removeQueued':
      if (s.queue.indexOf(action.id) <= s.index) return s;
      return {
        ...s,
        queue: s.queue.filter((v) => v !== action.id),
        order: s.order.filter((v) => v !== action.id),
      };
    case 'moveQueued': {
      const from = s.queue.indexOf(action.id);
      const to = from + action.direction;
      if (from <= s.index || to <= s.index || to >= total) return s;
      const queue = [...s.queue];
      [queue[from], queue[to]] = [queue[to], queue[from]];
      // While shuffled, moving a song rearranges that specific shuffled sequence.
      return { ...s, queue, order: s.shuffle ? s.order : queue };
    }
    case 'playNext':
    case 'addToQueue': {
      if (!id || id === action.id || !s.tracks.some((t) => t.id === action.id)) return s;
      const insert = (list: string[]) => {
        const result = list.filter((v) => v !== action.id);
        if (action.type === 'addToQueue') result.push(action.id);
        else result.splice(result.indexOf(id) + 1, 0, action.id);
        return result;
      };
      const queue = insert(s.queue);
      return { ...s, queue, order: insert(s.order), index: queue.indexOf(id) };
    }
    case 'add': {
      const added = uniqueTracks(action.tracks, s.tracks);
      if (!added.length) return s;
      // Imports belong in the library, never at the end of a selected playlist.
      if (s.queue.length) return { ...s, tracks: [...s.tracks, ...added] };
      const ids = added.map((t) => t.id);
      return {
        ...s,
        tracks: [...s.tracks, ...added],
        queue: [...s.queue, ...ids],
        order: [...s.order, ...ids],
        index: Math.max(0, s.index),
      };
    }
    case 'remove': {
      const tracks = s.tracks.filter((t) => t.id !== action.id);
      if (tracks.length === s.tracks.length) return s;
      const liked = new Set(s.liked);
      liked.delete(action.id);
      const queue = s.queue.filter((v) => v !== action.id);
      const order = s.order.filter((v) => v !== action.id);
      const history = s.history.filter((v) => v !== action.id);
      const next = { ...s, tracks, queue, order, liked, history };
      if (action.id !== id) return { ...next, index: queue.indexOf(id) };
      if (queue.length) return start(next, s.index % queue.length, action.playing);
      const remaining = reorder({ ...next, order: tracks.map((t) => t.id) });
      return start(remaining, remaining.index, false);
    }
  }
}
