export type AudioSource = {
  size: number;
  read: (offset: number, count: number) => Promise<Uint8Array>;
};

// Credits can change, and different performances can share a filename. Only
// skip a file if all its bytes match, without buffering a whole recording.
async function identical(a: AudioSource, b: AudioSource) {
  const chunk = 256 * 1024;
  for (let offset = 0; offset < a.size; offset += chunk) {
    const count = Math.min(chunk, a.size - offset);
    const left = await a.read(offset, count);
    const right = await b.read(offset, count);
    if (left.length !== count || right.length !== count)
      throw new Error('Couldn’t read the entire audio file. Try selecting it again.');
    for (let i = 0; i < count; i++) if (left[i] !== right[i]) return false;
  }
  return true;
}

export async function newAudio<T extends AudioSource>(existing: AudioSource[], selected: T[]) {
  const bySize = new Map<number, AudioSource[]>();
  function remember(source: AudioSource) {
    const group = bySize.get(source.size);
    if (group) group.push(source);
    else bySize.set(source.size, [source]);
  }
  existing.forEach(remember);
  const added: T[] = [];
  nextFile: for (const source of selected) {
    if (!Number.isSafeInteger(source.size) || source.size <= 0)
      throw new Error('Choose audio files that aren’t empty.');
    for (const other of bySize.get(source.size) ?? []) {
      if (await identical(source, other)) continue nextFile;
    }
    remember(source);
    added.push(source);
  }
  return added;
}
