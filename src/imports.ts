import AsyncStorage from '@react-native-async-storage/async-storage';
import { getDocumentAsync } from 'expo-document-picker';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import type { Track } from './queue';
import { describeFile, mp3Credits, supported } from './filenames';
import { newAudio, type AudioSource } from './importSelection';
import { deleteWebImport, readWebImports, updateWebImport, writeWebImports } from './importStore';

// Keep the legacy key and folder where the app sandbox is reused.
const storageKey = 'skycue.imports.v1';
const localId = /^local-[a-z0-9]+-[a-z0-9]+$/;
type Entry = Pick<Track, 'id' | 'title' | 'artist'> & { ext: string; art: number };
const webTracks = new Map<string, { track: Track; blob: Blob }>();
const temporaryIds = new Set<string>();
let webLoaded = false;
let storageUnavailable = false;

export function tabOnlyImports() {
  return Platform.OS === 'web' && storageUnavailable;
}

// Keep read-modify-write operations on the manifest in order, even after a failed import.
let pending = Promise.resolve();
function serialize<T>(operation: () => Promise<T>) {
  const result = pending.then(operation);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}

function validEntry(e: Entry) {
  return (
    e &&
    typeof e.id === 'string' &&
    localId.test(e.id) &&
    typeof e.ext === 'string' &&
    supported.test(e.ext) &&
    typeof e.title === 'string' &&
    typeof e.artist === 'string' &&
    Number.isSafeInteger(e.art) &&
    e.art >= 0
  );
}

async function entries(): Promise<Entry[]> {
  try {
    const raw = await AsyncStorage.getItem(storageKey);
    if (raw === null) return [];
    const value = JSON.parse(raw);
    if (Array.isArray(value)) return value.filter(validEntry);
  } catch {
    // Never overwrite an unreadable manifest with a new selection.
  }
  throw new Error('Couldn’t read your imported music. Restart Kickfox and try again.');
}

// The sandbox root can change on iOS. Persist only generated names and rebuild
// paths under the app’s import directory, never from a user-supplied path or URI.
function folder() {
  return new Directory(Paths.document, 'skycue-audio');
}

function storedFile(entry: Entry) {
  if (!localId.test(entry.id) || !supported.test(entry.ext)) throw new Error('Invalid track.');
  return new File(folder(), entry.id + '.' + entry.ext);
}

function toTrack({ id, title, artist, art }: Entry, src: string, covers: number[]): Track {
  return { id, title, artist, src, duration: 0, cover: covers[art % covers.length], album: 'Imported' };
}

export async function loadImports(covers: number[]): Promise<Track[]> {
  if (Platform.OS === 'web') {
    return serialize(async () => {
      if (!webLoaded) {
        try {
          for (const { entry, blob } of await readWebImports()) {
            if (!validEntry(entry) || webTracks.has(entry.id)) continue;
            webTracks.set(entry.id, { track: toTrack(entry, URL.createObjectURL(blob), covers), blob });
          }
        } catch {
          storageUnavailable = true;
        }
        webLoaded = true;
      }
      return [...webTracks.values()].map(({ track }) => track);
    });
  }
  try {
    await pending;
    return (await entries()).flatMap((entry) => {
      const file = storedFile(entry);
      return file.size > 0 ? [toTrack(entry, file.uri, covers)] : [];
    });
  } catch {
    // An unavailable library should not prevent playback of bundled tracks.
    return [];
  }
}

async function metadata(
  source: AudioSource & { asset: { name: string }; info: ReturnType<typeof describeFile> },
  art: number,
): Promise<Entry> {
  const { asset, read, size } = source;
  let { info } = source;
  if (info.ext === 'mp3' && info.artist === 'Unknown artist') {
    try {
      const tags = mp3Credits(await read(0, Math.min(size, 128 * 1024)));
      info = describeFile(asset.name, tags);
    } catch {
      // Missing tags and platform-specific decoders both fall back to the filename.
    }
  }
  return {
    ...info,
    id:
      'local-' +
      Date.now().toString(36) +
      '-' +
      Math.random().toString(36).slice(2, 12).padEnd(10, '0'),
    art,
  };
}

function browserSource(blob: Blob): AudioSource {
  return {
    size: blob.size,
    read: async (offset, count) =>
      new Uint8Array(await blob.slice(offset, offset + count).arrayBuffer()),
  };
}

// Expo's native File.slice reads the entire file before slicing.
function nativeSource(file: File): AudioSource {
  return {
    size: file.size,
    async read(offset, count) {
      const handle = file.open(FileMode.ReadOnly);
      try {
        handle.offset = offset;
        return await handle.readBytes(count);
      } finally {
        handle.close();
      }
    },
  };
}

function pickerCopy(file: File) {
  return file.parentDirectory.uri === new Directory(Paths.cache, 'DocumentPicker').uri;
}

export async function pickImports(
  covers: number[],
  onDuplicates?: (skipped: number) => void,
): Promise<Track[]> {
  const result = await getDocumentAsync({
    type: 'audio/*',
    multiple: true,
    copyToCacheDirectory: true,
    base64: false,
  }).catch(() => {
    throw new Error('Couldn’t open those files. Check available space and try again.');
  });
  if (result.canceled || !result.assets.length) return [];
  const { assets } = result;
  return serialize(async () => {
    const copies: File[] = [];
    const web = Platform.OS === 'web';
    const retained = new Set<string>();
    try {
      const existing = web ? [] : await entries();
      const saved = web
        ? [...webTracks.values()].map(({ blob }) => browserSource(blob))
        : existing.map((entry) => nativeSource(storedFile(entry)));
      const selected = assets.map((asset) => {
        if (web && !asset.file) throw new Error('Couldn’t read that file in this browser.');
        const source = web ? browserSource(asset.file!) : nativeSource(new File(asset.uri));
        if (asset.size && asset.size > 0 && asset.size !== source.size)
          throw new Error('Incomplete audio file. Check available space and try again.');
        return { asset, info: describeFile(asset.name), ...source };
      });
      const fresh = await newAudio(saved, selected).catch(() => {
        throw new Error('Couldn’t read the selected audio. Check that the files are available.');
      });
      if (fresh.length < assets.length) onDuplicates?.(assets.length - fresh.length);
      if (!fresh.length) return [];
      const offset = web ? webTracks.size : existing.length;
      const batch: Entry[] = [];
      for (const [i, source] of fresh.entries()) {
        batch.push(await metadata(source, offset + i));
      }
      if (web) {
        // With base64 disabled the picker already created a blob URL for each file.
        const tracks = batch.map((entry, i) => toTrack(entry, fresh[i].asset.uri, covers));
        if (!storageUnavailable) {
          try {
            await writeWebImports(
              batch,
              fresh.map(({ asset }) => asset.file),
            );
          } catch {
            // Keep the playable selection for this tab if the user declined storage
            // access or ran out of space. Don't claim that it was saved.
            storageUnavailable = true;
          }
        }
        if (storageUnavailable) tracks.forEach((t) => temporaryIds.add(t.id));
        tracks.forEach((track, i) => {
          const { asset } = fresh[i];
          retained.add(asset.uri);
          webTracks.set(track.id, { track, blob: asset.file! });
        });
        return tracks;
      }
      folder().create({ idempotent: true });
      for (const [i, entry] of batch.entries()) {
        const target = storedFile(entry);
        if (target.exists) throw new Error('Please select your tracks again.');
        copies.push(target);
        const source = new File(fresh[i].asset.uri);
        // Move only the picker's disposable copy. Never move a provider's original.
        if (pickerCopy(source)) await source.move(target, { overwrite: false });
        else await source.copy(target, { overwrite: false });
        if (target.size !== fresh[i].size) throw new Error('Couldn’t save the entire audio file.');
      }
      await AsyncStorage.setItem(storageKey, JSON.stringify([...existing, ...batch]));
      return batch.map((entry, i) => toTrack(entry, copies[i].uri, covers));
    } catch (error) {
      for (const copy of copies) {
        try {
          if (copy.exists) copy.delete();
        } catch {
          /* Preserve the initial error. */
        }
      }
      if (copies.length)
        throw new Error('Couldn’t save your music. Check available space and try again.');
      throw error;
    } finally {
      for (const { uri } of assets) {
        if (web) {
          if (!retained.has(uri)) URL.revokeObjectURL(uri);
        } else {
          try {
            const file = new File(uri);
            if (pickerCopy(file) && file.exists) file.delete();
          } catch {
            // The OS can reclaim any leftover picker cache.
          }
        }
      }
    }
  });
}

export async function updateImport(track: Track, covers: number[]): Promise<void> {
  const id = track.id;
  const art = covers.indexOf(track.cover);
  const change = { title: track.title.trim(), artist: track.artist.trim() || 'Unknown artist', art };
  if (!localId.test(id) || art < 0 || !change.title)
    throw new Error('Check the song title and artwork.');
  return serialize(async () => {
    if (Platform.OS === 'web') {
      const original = webTracks.get(id);
      if (!original) throw new Error('Track no longer available.');
      if (!temporaryIds.has(id)) await updateWebImport(id, change);
      original.track = {
        ...original.track,
        title: change.title,
        artist: change.artist,
        cover: track.cover,
      };
      return;
    }
    const all = await entries();
    const original = all.find((entry) => entry.id === id);
    if (!original || !storedFile(original).exists) throw new Error('Track no longer available.');
    await AsyncStorage.setItem(
      storageKey,
      JSON.stringify(all.map((entry) => (entry.id === id ? { ...entry, ...change } : entry))),
    );
  });
}

export async function removeImport(id: string): Promise<void> {
  if (!localId.test(id)) return;
  return serialize(async () => {
    if (Platform.OS === 'web') {
      if (!temporaryIds.has(id)) await deleteWebImport(id);
      temporaryIds.delete(id);
      const url = webTracks.get(id)?.track.src;
      if (typeof url === 'string') URL.revokeObjectURL(url);
      webTracks.delete(id);
      return;
    }
    const all = await entries();
    const entry = all.find((item) => item.id === id);
    if (!entry) return;
    const file = storedFile(entry);
    await AsyncStorage.setItem(storageKey, JSON.stringify(all.filter((item) => item.id !== id)));
    try {
      if (file.exists) file.delete();
    } catch (error) {
      await AsyncStorage.setItem(storageKey, JSON.stringify(all));
      throw error;
    }
  });
}
