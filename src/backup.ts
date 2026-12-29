/** Portable, versioned metadata only. Audio must already be in the destination library. */
type Song = { id: string; title: string; artist: string };
type Mix = { name: string; ids: string[] };
type LibraryBackup = {
  format: 'personal-music-library';
  version: 1;
  exportedAt: string;
  tracks: Song[];
  playlists: Mix[];
  favorites: string[];
};

export const BACKUP_BYTES = 2 * 1024 * 1024;
const maxSongs = 10000;
const maxPlaylists = 500;
const maxReferences = 50000;
const maxName = 50;

function invalid(): never {
  throw new Error('Choose a valid version 1 music library backup.');
}

const normalize = (text: string) => text.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const songKey = (song: Song) => JSON.stringify([normalize(song.artist), normalize(song.title)]);
const isLabel = (v: unknown, limit: number) =>
  typeof v === 'string' && v.length <= limit && v.trim() && !/[\u0000-\u001f\u007f]/.test(v);

function checkSize(text: string) {
  if (text.length > BACKUP_BYTES || new TextEncoder().encode(text).length > BACKUP_BYTES) {
    throw new Error('Library backups can be up to 2 MB.');
  }
}

// Check every reference before merging. An incomplete file must never trigger a partial restore.
function parse(text: string): LibraryBackup {
  checkSize(text);
  let data: LibraryBackup;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return invalid();
  }
  if (
    data?.format !== 'personal-music-library' ||
    data.version !== 1 ||
    typeof data.exportedAt !== 'string' ||
    data.exportedAt.length !== 24 ||
    !Number.isFinite(Date.parse(data.exportedAt)) ||
    new Date(data.exportedAt).toISOString() !== data.exportedAt ||
    !Array.isArray(data.tracks) ||
    data.tracks.length > maxSongs ||
    !Array.isArray(data.playlists) ||
    data.playlists.length > maxPlaylists
  )
    invalid();
  const known = new Set<string>();
  for (const song of data.tracks) {
    if (
      typeof song?.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(song.id) ||
      known.has(song.id) ||
      !isLabel(song.title, 512) ||
      !isLabel(song.artist, 512)
    )
      invalid();
    known.add(song.id);
  }
  let references = 0;
  function checkIds(ids: string[]) {
    if (!Array.isArray(ids) || ids.length > maxSongs) invalid();
    references += ids.length;
    if (references > maxReferences || ids.some((id) => !known.has(id))) invalid();
  }
  checkIds(data.favorites);
  for (const list of data.playlists) {
    if (!isLabel(list?.name, maxName)) invalid();
    checkIds(list.ids);
  }
  return data;
}

export function encodeLibrary(tracks: Song[], mixes: Mix[], liked: ReadonlySet<string>): string {
  const present = new Set(tracks.map((t) => t.id));
  const needed = new Set<string>();
  function keep(ids: string[]) {
    const valid = [...new Set(ids.filter((id) => present.has(id)))];
    valid.forEach((id) => needed.add(id));
    return valid;
  }
  const playlists = mixes.map(({ name, ids }) => ({ name, ids: keep(ids) }));
  const favorites = keep([...liked]);
  const data: LibraryBackup = {
    format: 'personal-music-library',
    version: 1,
    exportedAt: new Date().toISOString(),
    // Explicitly allowlist the fields shared with the destination device.
    tracks: tracks
      .filter((t) => needed.has(t.id))
      .map(({ id, title, artist }) => ({ id, title, artist })),
    playlists,
    favorites,
  };
  const json = JSON.stringify(data);
  try {
    parse(json);
  } catch {
    throw new Error('Some library data exceeds the supported backup limits.');
  }
  return json;
}

export function mergeLibrary(json: string, tracks: Song[], mixes: Mix[], liked: ReadonlySet<string>) {
  const backup = parse(json);
  const currentIds = new Set(tracks.map((t) => t.id));
  const byCredit = new Map<string, string | null>();
  for (const song of tracks) {
    const key = songKey(song);
    // Never guess between two recordings with the same title and artist.
    byCredit.set(key, byCredit.has(key) ? null : song.id);
  }
  const matched = new Map<string, string>();
  for (const ref of backup.tracks) {
    const id = currentIds.has(ref.id) ? ref.id : byCredit.get(songKey(ref));
    if (id) matched.set(ref.id, id);
  }
  const remap = (ids: string[]) => [
    ...new Set(ids.map((id) => matched.get(id)).filter((id): id is string => !!id)),
  ];

  const merged = [...mixes];
  const byName = new Map(mixes.map((m) => [normalize(m.name), m.ids]));
  for (const list of backup.playlists) {
    const ids = remap(list.ids);
    if (list.ids.length && !ids.length) continue;
    const base = list.name.trim();
    let name = base;
    for (let copy = 2; ; copy++) {
      const key = normalize(name);
      const prior = byName.get(key);
      if (!prior) {
        merged.push({ name, ids });
        byName.set(key, ids);
        break;
      }
      // A previously restored copy might already exist under a numbered name.
      if (prior.length === ids.length && prior.every((id, i) => ids[i] === id)) break;
      const suffix = ' (' + copy + ')';
      const prefix = base.slice(0, maxName - suffix.length).replace(/[\ud800-\udbff]$/, '');
      name = prefix.trimEnd() + suffix;
    }
  }
  return {
    mixes: merged,
    addedMixes: merged.length - mixes.length,
    addedLikes: remap(backup.favorites).filter((id) => !liked.has(id)),
    matched: matched.size,
    skipped: backup.tracks.length - matched.size,
  };
}
