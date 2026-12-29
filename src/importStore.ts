// Browser-only IndexedDB access. One transaction owns the full selection so a
// quota error never leaves half of an album or audio without its metadata.
type SavedEntry = {
  id: string;
  artist: string;
  title: string;
  ext: string;
  art: number;
};
type Stored = SavedEntry & { order: number };

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('music-player.imports', 1);
    let expired = false;
    const blocked = () => {
      clearTimeout(timer);
      expired = true;
      reject(new Error('Browser storage unavailable.'));
    };
    // Some webviews block IndexedDB during startup. Do not block the whole player.
    const timer = setTimeout(blocked, 5000);
    request.onblocked = request.onerror = blocked;
    request.onupgradeneeded = () => {
      if (expired) return request.transaction?.abort();
      request.result.createObjectStore('tracks', { keyPath: 'id' });
      request.result.createObjectStore('audio');
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      if (expired) request.result.close();
      else resolve(request.result);
    };
  });
}

async function transaction(
  mode: IDBTransactionMode,
  run: (tracks: IDBObjectStore, audio: IDBObjectStore) => void,
) {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['tracks', 'audio'], mode);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('Browser could not save this change.'));
      try {
        run(tx.objectStore('tracks'), tx.objectStore('audio'));
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  } finally {
    db.close();
  }
}

export async function readWebImports() {
  const saved: { entry: Stored; blob: Blob }[] = [];
  await transaction('readonly', (tracks, audio) => {
    const query = tracks.getAll();
    query.onsuccess = () => {
      for (const entry of query.result as Stored[]) {
        if (typeof entry?.id !== 'string') continue;
        const file = audio.get(entry.id);
        file.onsuccess = () => {
          if (file.result instanceof Blob && file.result.size > 0)
            saved.push({ entry, blob: file.result });
        };
      }
    };
  });
  return saved.sort((a, b) => a.entry.order - b.entry.order);
}

export function writeWebImports(entries: SavedEntry[], blobs: (Blob | undefined)[]) {
  return transaction('readwrite', (tracks, audio) => {
    const order = Date.now() * 1000;
    entries.forEach((entry, i) => {
      const file = blobs[i];
      if (!file?.size) throw new Error('Missing file.');
      // Avoid persisting absolute paths or temporary blob URLs from the file picker.
      audio.add(new Blob([file], { type: file.type }), entry.id);
      tracks.add({ ...entry, order: order + i });
    });
  });
}

export function updateWebImport(id: string, change: Pick<SavedEntry, 'title' | 'artist' | 'art'>) {
  return transaction('readwrite', (tracks) => {
    const current = tracks.get(id);
    current.onsuccess = () => {
      if (!current.result) return tracks.transaction.abort();
      tracks.put({ ...current.result, ...change });
    };
  });
}

export function deleteWebImport(id: string) {
  return transaction('readwrite', (tracks, audio) => {
    audio.delete(id);
    tracks.delete(id);
  });
}
