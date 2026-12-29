import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Asset } from 'expo-asset';
import { setAudioModeAsync, useAudioPlaylist, useAudioPlaylistStatus } from 'expo-audio';
import { playbackOrder, syncPlaylist } from './playlistSync';
import {
  queueReducer,
  restoreQueue,
  saveQueue,
  sleepRemaining,
  type SleepChoice,
  type Track,
} from './queue';

const SESSION_KEY = 'music-player.session.v1';
const PLAYBACK_ERROR = 'Couldn’t play this track. Try again or skip to the next song.';

function lockScreenCover(track: Track) {
  const cover = Asset.fromModule(track.cover);
  // Media3 needs a file URL. Expo can copy a packaged drawable into its cache.
  return Platform.OS === 'android' && !cover.uri.includes(':') ? Asset.fromURI(cover.uri) : cover;
}

function lockScreenInfo(track: Track) {
  const cover = lockScreenCover(track);
  const uri = cover.localUri || cover.uri;
  return {
    title: track.title,
    artist: track.artist,
    albumTitle: track.album,
    // Android packaged drawables can be bare resource names, not valid URLs.
    artworkUrl: /^(file|https?|blob):/.test(uri) ? uri : undefined,
  };
}

function source(src: Track['src']) {
  if (typeof src === 'string') return { uri: src };
  const asset = Asset.fromModule(src);
  return { uri: asset.localUri || asset.uri };
}

// On web a preloaded element can fire loadeddata before it becomes current.
function canSeek(player: ReturnType<typeof useAudioPlaylist>) {
  return player.isLoaded || (Platform.OS === 'web' && player.duration > 0);
}

/** Mount once with the initial library, including any previously imported files. */
export function usePlayer(tracks: Track[], volume = 1) {
  const initialLibrary = useRef(tracks);
  const [state, dispatch] = useReducer(queueReducer, tracks, restoreQueue);
  const [ready, setReady] = useState(false);
  const [failure, setFailure] = useState('');
  const { queue, index, request, repeat, shuffle, liked } = state;
  const byId = useMemo(() => new Map(state.tracks.map((t) => [t.id, t])), [state.tracks]);
  const current = byId.get(queue[index]);

  useEffect(() => {
    let live = true;
    const audioMode = setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'doNotMix',
      shouldPlayInBackground: true,
    }).catch(() => {
      /* Foreground playback can still work. */
    });
    const session = AsyncStorage.getItem(SESSION_KEY).catch(() => null);
    Promise.all([session, audioMode]).then(([stored]) => {
      if (!live) return;
      dispatch({ type: 'restore', state: restoreQueue(initialLibrary.current, stored) });
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, []);

  // Keep one media session alive across songs. Only retrying a failed load
  // needs a fresh player. The native queue can advance while JS is suspended.
  const [retry, setRetry] = useState(0);
  const first = initialLibrary.current[0];
  const player = useAudioPlaylist({
    sources: [{ ...source(first.src), name: first.id + '-' + retry }],
    updateInterval: 250,
  });
  const snapshot = useAudioPlaylistStatus(player);
  useEffect(() => {
    // Preloaded browser elements inherit the volume at preload time.
    if (Platform.OS === 'web') player.volume = volume;
  }, [player, volume, current?.id, snapshot.currentIndex]);
  const status =
    snapshot.id === player.id && snapshot.currentIndex === index ? snapshot : player.currentStatus;
  const stopAtEnd = state.sleep === 'end';
  const loaded = useRef<{ player: typeof player; ids: string[] }>({ player, ids: [first.id] });
  const activeSession = useRef<typeof player | null>(null);
  function activateSession(track: Track) {
    if (activeSession.current === player) return;
    try {
      player.setActiveForLockScreen(true, lockScreenInfo(track), {
        showNextTrack: true,
        showPreviousTrack: true,
      });
      activeSession.current = player;
    } catch {
      /* Foreground playback is still available without system controls. */
    }
  }
  useEffect(() => {
    if (!ready || !current) return;
    const { ids } = playbackOrder(queue, index, repeat, stopAtEnd);
    const prior = loaded.current.player === player ? loaded.current.ids : [first.id];
    try {
      // A Media3 controller can receive the new index with its old timeline
      // during multi-step edits. Publish the completed queue as one session.
      const editing = prior.length !== ids.length || prior.some((id, i) => id !== ids[i]);
      const reconnect = editing && Platform.OS === 'android' && activeSession.current === player;
      if (reconnect) {
        player.clearLockScreenControls();
        activeSession.current = null;
      }
      syncPlaylist(
        {
          skipTo: (i) => player.skipTo(i),
          insert: (id, i) => player.insert(source(byId.get(id)!.src), i),
          remove: (i) => player.remove(i),
        },
        prior,
        player.currentIndex,
        ids,
        index,
      );
      loaded.current = { player, ids };
      if (reconnect) activateSession(current);
    } catch {
      setFailure(PLAYBACK_ERROR);
    }
  }, [ready, player, queue, index, stopAtEnd]);
  useEffect(() => {
    // Android's getter reads ExoPlayer off its application thread. The setter
    // marshals to the correct thread and only runs when the mode changes.
    player.loop = playbackOrder(queue, index, repeat, stopAtEnd).loop;
  }, [player, repeat, stopAtEnd]);

  useEffect(() => {
    if (!ready) return;
    const changed = player.addListener('trackChanged', ({ currentIndex }) => {
      // Ignore intermediate indices emitted while inserting or removing items.
      if (player.currentIndex !== currentIndex || queue[currentIndex] === undefined) return;
      dispatch({ type: 'transition', id: queue[currentIndex], queue });
      setFailure('');
    });
    const updates = player.addListener('playlistStatusUpdate', (next) => {
      if (next.currentIndex !== index || next.trackCount !== loaded.current.ids.length) return;
      if ('error' in next && next.error) setFailure(PLAYBACK_ERROR);
      if (next.didJustFinish && next.currentIndex === next.trackCount - 1) {
        dispatch({ type: 'ended', now: Date.now(), request });
      }
    });
    return () => {
      changed.remove();
      updates.remove();
    };
  }, [player, ready, queue, index, request]);

  const duration =
    status.duration > 0 && Number.isFinite(status.duration)
      ? status.duration
      : (current?.duration ?? 0);
  const [applied, setApplied] = useState<typeof request | null>(null);
  const pending = applied !== request;
  const position = pending ? request.position : undefined;
  // A paused seek may resolve before the next status event (especially on web).
  // Reading the playhead in that gap avoids persisting a stale zero on launch.
  const measured = status.playing || position !== undefined ? status.currentTime : player.currentTime;
  const time = position ?? (Number.isFinite(measured) ? measured : 0);
  const error = failure;
  // Chrome can deliver play/pause events after the next tap on the scrubber.
  // The web playlist updates its own playing flag synchronously.
  const playing =
    !error && (pending ? request.play : Platform.OS === 'web' ? player.playing : status.playing);

  // A native play event also catches starts from the lock screen. Never add an
  // item just because the user asked to play it or restored a saved position.
  useEffect(() => {
    if (ready && current && status.currentIndex === index && status.playing && !error) {
      dispatch({ type: 'heard', id: current.id });
    }
  }, [ready, current?.id, index, status.currentIndex, status.playing, error]);
  useEffect(() => {
    if (
      ready &&
      !pending &&
      current &&
      !current.duration &&
      status.currentIndex === index &&
      status.isLoaded &&
      duration
    ) {
      dispatch({ type: 'duration', id: current.id, seconds: duration });
    }
  }, [ready, pending, current, status.currentIndex, index, status.isLoaded, duration]);

  const [clock, setClock] = useState(Date.now);
  function setSleep(choice: SleepChoice) {
    const now = Date.now();
    setClock(now);
    dispatch({ type: 'sleep', choice, now });
  }
  useEffect(() => {
    const deadline = state.sleep;
    if (typeof deadline !== 'number') return;
    // Use a wall-clock deadline, since timers can be suspended in the background.
    const tick = () => {
      const now = Date.now();
      setClock(now);
      if (now >= deadline) dispatch({ type: 'sleepTick', now });
    };
    const interval = setInterval(tick, 1000);
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') tick();
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [state.sleep]);

  const metadata = useRef(current);
  useEffect(() => {
    metadata.current = current;
    if (!ready || !current) return;
    try {
      player.updateLockScreenMetadata(lockScreenInfo(current));
      const cover = lockScreenCover(current);
      if (Platform.OS === 'android' && !cover.uri.includes(':') && !cover.localUri) {
        let cancelled = false;
        void cover
          .downloadAsync()
          .then(() => {
            if (!cancelled) player.updateLockScreenMetadata(lockScreenInfo(current));
          })
          .catch(() => {});
        return () => {
          cancelled = true;
        };
      }
    } catch {
      /* The host may not support native metadata updates. */
    }
  }, [player, ready, current]);

  // Playback is driven only by transport actions. A like, reordering the queue
  // or a background interruption must never revive a paused track.
  useEffect(() => {
    if (!ready || !metadata.current) return;
    let cancelled = false;
    setFailure('');
    const apply = async () => {
      try {
        // Android can end with playWhenReady still set. Pause before rewinding
        // the last item so an exhausted queue doesn't restart on its own.
        if (!request.play) player.pause();
        if (request.position !== undefined) {
          const target =
            player.duration > 0 && request.position > player.duration ? 0 : request.position;
          if (target || player.currentTime > 0) await player.seekTo(target);
        }
        if (cancelled) return;
        if (request.play && !player.playing && metadata.current) {
          activateSession(metadata.current);
          player.play();
        }
      } catch {
        if (!cancelled) setFailure(PLAYBACK_ERROR);
      } finally {
        if (!cancelled) setApplied(request);
      }
    };
    // iOS may ignore a seek until the item is ready. Keep the restored position
    // through an immediate press of Play while the player's still loading.
    if (request.position && !canSeek(player)) {
      const sub = player.addListener('playlistStatusUpdate', (next) => {
        if (canSeek(player) && next.currentIndex === player.currentIndex) {
          sub.remove();
          void apply();
        }
      });
      return () => {
        cancelled = true;
        sub.remove();
      };
    }
    void apply();
    return () => {
      cancelled = true;
    };
  }, [player, request, ready]);

  // Some browser decoders report neither a duration nor an explicit error.
  useEffect(() => {
    if (!ready || status.isLoaded || !(request.play || request.position)) return;
    const timeout = setTimeout(() => {
      if (!canSeek(player) && !player.playing) setFailure(PLAYBACK_ERROR);
    }, 8000);
    return () => clearTimeout(timeout);
  }, [player, ready, status.isLoaded, request, current?.id]);

  // Persist transport changes immediately and a checkpoint every five seconds.
  // The background handler reads the latest position, even between checkpoints.
  const latest = useRef({ state, time, ready });
  useEffect(() => {
    latest.current = { state, time, ready };
  }, [state, time, ready]);
  const save = () => {
    const value = latest.current;
    if (!value.ready) return;
    void AsyncStorage.setItem(SESSION_KEY, saveQueue(value.state, value.time)).catch(() => {});
  };
  const bucket = Math.floor(time / 5);
  useEffect(save, [state, bucket, ready, playing]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') save();
    });
    return () => {
      sub.remove();
      save();
    };
  }, []);

  // ExoPlayer enters the idle state after a decoder error. Start a fresh
  // playlist for the next transport request, including a skip away from it.
  function transport(action: Parameters<typeof queueReducer>[1]) {
    if (error) setRetry((v) => v + 1);
    dispatch(action);
  }
  function control(play: boolean, target = position) {
    if (!ready || !current) return;
    transport({ type: 'control', play, position: target });
  }
  function seek(seconds: number) {
    if (!Number.isFinite(seconds)) return;
    control(playing, Math.max(0, Math.min(duration || Infinity, seconds)));
  }
  function select(id: string) {
    if (id === current?.id) control(true);
    else transport({ type: 'select', id });
  }

  return {
    ready,
    current,
    tracks: state.tracks,
    queue,
    index,
    shuffle,
    repeat,
    liked,
    history: state.history,
    clearHistory: () => dispatch({ type: 'clearHistory' }),
    sleep: sleepRemaining(state.sleep, clock),
    setSleep,
    playing,
    time,
    duration,
    error,
    seek,
    select,
    toggle: () => control(!playing),
    pause: () => control(false),
    next: () => transport({ type: 'next' }),
    prev: () => transport({ type: 'prev', time }),
    shuffleToggle: () => dispatch({ type: 'shuffle' }),
    cycleRepeat: () => dispatch({ type: 'repeat' }),
    like: (id: string) => dispatch({ type: 'like', id }),
    playNext: (id: string) => dispatch({ type: 'playNext', id }),
    addToQueue: (id: string) => dispatch({ type: 'addToQueue', id }),
    moveQueued: (id: string, direction: -1 | 1) => dispatch({ type: 'moveQueued', id, direction }),
    removeQueued: (id: string) => dispatch({ type: 'removeQueued', id }),
    updateTrack: (track: Track) => dispatch({ type: 'updateTrack', track }),
    add: (tracks: Track[]) => dispatch({ type: 'add', tracks }),
    remove: (id: string) => dispatch({ type: 'remove', id, playing }),
    setQueue: (ids: string[], startId?: string) => transport({ type: 'setQueue', ids, startId }),
  };
}
